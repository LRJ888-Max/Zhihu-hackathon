"""F19 宣传获客 · Instagram 官方 Graph API 发布。

发布流程（Meta 官方两步法）：
  1. POST /{ig-user-id}/media          建媒体容器（图片地址 + 正文）
  2. GET  /{container-id}?fields=status_code  轮询到 FINISHED
  3. POST /{ig-user-id}/media_publish  把容器发布成帖子，返回作品编号（media id）

守门顺序（任何一步不过都不发）：
  事实守门 → 用户确认 → 授权检查 → 真实回执
  - 事实守门：draft.fact_check 通过，且盖章后正文没改过
  - 用户确认：confirm=True，且确认卡（目标账号 + 正文 + 渠道 + 素材）之后什么都没改
  - 授权检查：服务端环境变量里有 IG_USER_ID / IG_ACCESS_TOKEN；先读一次账号名，和确认卡上的目标账号一致才继续
  - 真实回执：只有 media_publish 返回了作品编号，状态才会变成 published

令牌只从服务端环境变量读，只放在 Authorization 请求头里（不进网址、不进日志、不进返回值）；
返回值和报错信息里出现令牌会被替换成「[已隐藏]」。不跟随重定向，只允许发往 Meta 官方接口地址。
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter

from . import content
from .content import CHANNEL_LABELS, STATUS_LABELS, ContentDraft, channel_adapt

logger = logging.getLogger(__name__)

# Graph API 版本：原项目 2026-06 实测 v23.0 可用。Meta 会定期下线旧版本，
# 上线前请按官方更新日志核对：https://developers.facebook.com/docs/graph-api/changelog
GRAPH_API_VERSION = "v23.0"
DEFAULT_GRAPH_HOST = "https://graph.facebook.com"
# 用「Instagram 登录」拿到的令牌走 graph.instagram.com；用 Facebook 登录 / 系统用户令牌走 graph.facebook.com。
ALLOWED_GRAPH_HOSTS = ("https://graph.facebook.com", "https://graph.instagram.com")

ENV_USER_ID = "IG_USER_ID"
ENV_TOKEN = "IG_ACCESS_TOKEN"
ENV_HOST = "IG_GRAPH_HOST"

DEFAULT_TIMEOUT = 30
DEFAULT_POLL_INTERVAL = 2
DEFAULT_POLL_TIMEOUT = 60
# 单帖指标。Meta 在新版本里调整过指标名（例如 impressions 逐步被 views 取代），用前按官方文档核对。
INSIGHT_METRICS = ("reach", "likes", "comments", "saved", "shares")

_ID_RE = re.compile(r"^[0-9]{1,40}(?:_[0-9]{1,40})?$")
_HIDDEN = "[已隐藏]"


# ── 凭证（只在服务端） ───────────────────────────────────────────────────

class _Credentials:
    __slots__ = ("user_id", "_token", "host")

    def __init__(self, user_id: str, token: str, host: str):
        self.user_id = user_id
        self._token = token
        self.host = host

    def auth_header(self) -> dict:
        return {"Authorization": "Bearer " + self._token}

    def scrub(self, obj):
        """把返回值里任何位置出现的令牌换成「[已隐藏]」。"""
        if isinstance(obj, str):
            return obj.replace(self._token, _HIDDEN) if self._token else obj
        if isinstance(obj, dict):
            return {k: self.scrub(v) for k, v in obj.items()}
        if isinstance(obj, (list, tuple)):
            return [self.scrub(v) for v in obj]
        return obj

    def __repr__(self) -> str:
        return "<Instagram 凭证（已隐藏）>"

    __str__ = __repr__


def _read_credentials(env=None):
    env = os.environ if env is None else env
    user_id = str(env.get(ENV_USER_ID) or "").strip()
    token = str(env.get(ENV_TOKEN) or "").strip()
    host = str(env.get(ENV_HOST) or DEFAULT_GRAPH_HOST).strip().rstrip("/")
    missing = [name for name, value in ((ENV_USER_ID, user_id), (ENV_TOKEN, token)) if not value]
    if missing:
        return None, f"服务端没有配置 {'、'.join(missing)}"
    if not re.fullmatch(r"[0-9]{1,40}", user_id):
        return None, f"{ENV_USER_ID} 格式不对（应为纯数字的 Instagram 专业账号编号）"
    if host not in ALLOWED_GRAPH_HOSTS:
        return None, f"{ENV_HOST} 不是 Meta 官方接口地址，拒绝把令牌发过去"
    if any(ch.isspace() for ch in token):
        return None, f"{ENV_TOKEN} 含空白字符，疑似复制错误"
    return _Credentials(user_id, token, host), None


# ── HTTP（标准库 urllib，可替换为测试用的假传输） ─────────────────────────

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # 不跟随重定向，避免令牌被带到别的地址


def urllib_transport(method: str, url: str, headers: dict, data: dict | None = None, timeout: float = DEFAULT_TIMEOUT):
    """默认传输：返回 (HTTP 状态码, JSON 字典)。网络不通时状态码为 0。"""
    body = urllib.parse.urlencode(data).encode("utf-8") if data is not None else None
    request = urllib.request.Request(url, data=body, method=method)
    for key, value in headers.items():
        request.add_unredirected_header(key, value)
    if body is not None:
        request.add_header("Content-Type", "application/x-www-form-urlencoded")
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(request, timeout=timeout) as response:
            status, raw = response.status, response.read(1_000_000)
    except urllib.error.HTTPError as exc:
        status, raw = exc.code, exc.read(1_000_000)
    except (urllib.error.URLError, OSError) as exc:
        return 0, {"error": {"message": f"network: {type(exc).__name__}", "type": "network"}}
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        payload = {"error": {"message": "non-json response", "type": "non_json", "code": status}}
    return status, payload if isinstance(payload, dict) else {"data": payload}


def explain_error(status: int, payload: dict) -> dict:
    """把 Meta 的错误翻成一句中文。返回 {reason, error_code, error_subcode, api_message, network}。"""
    err = payload.get("error") if isinstance(payload, dict) and isinstance(payload.get("error"), dict) else {}
    code, sub = err.get("code"), err.get("error_subcode")
    kind = str(err.get("type") or "")
    message = str(err.get("message") or "")
    low = message.lower()
    network = status == 0 or kind == "network"
    if network:
        reason = "网络不通，没有连上 Meta 接口"
    elif code in (190, 102, 463, 467) or "access token" in low:
        reason = "授权无效或已过期：请在服务端重新生成长期令牌（令牌不会在页面显示）"
    elif code == 10 or (isinstance(code, int) and 200 <= code <= 299):
        reason = "缺少发布权限：令牌需要 instagram_business_content_publish（或旧版 instagram_content_publish），应用要通过 Meta 应用审核"
    elif code in (4, 17, 32, 613):
        reason = "调用太频繁，被 Meta 限流，稍后再试"
    elif "maximum number of posts" in low or "publishing limit" in low:
        reason = "已达到 Instagram 接口发布频次上限（按 24 小时滚动计算），稍后再试"
    elif "aspect ratio" in low:
        reason = "图片比例不符合 Instagram 要求"
    elif code == 9004 or "image" in low or ("media" in low and "url" in low):
        reason = "图片地址无效或 Meta 取不到图：要用公网可访问的 HTTPS 地址，格式用 JPEG"
    elif code == 100:
        reason = "请求参数有误（Meta 错误代码 100）"
    elif code in (1, 2) or status >= 500:
        reason = "Meta 服务暂时出错，稍后再试"
    else:
        reason = f"Meta 返回错误（代码 {code if code is not None else status}）"
    return {
        "reason": reason,
        "error_code": code,
        "error_subcode": sub,
        "api_message": message[:200],
        "network": network,
    }


class _Api:
    def __init__(self, creds: _Credentials, transport, timeout: float):
        self.creds = creds
        self.transport = transport or urllib_transport
        self.timeout = timeout

    def call(self, method: str, path: str, params: dict | None = None):
        url = f"{self.creds.host}/{GRAPH_API_VERSION}/{path}"
        data = None
        if method == "GET" and params:
            url += "?" + urllib.parse.urlencode(params)
        elif method == "POST":
            data = dict(params or {})
        try:
            status, payload = self.transport(method, url, headers=self.creds.auth_header(), data=data, timeout=self.timeout)
        except Exception as exc:  # 注入的传输可能直接抛异常，一律按网络问题处理
            status, payload = 0, {"error": {"message": f"network: {type(exc).__name__}", "type": "network"}}
        if not isinstance(payload, dict):
            payload = {"error": {"message": "unexpected response", "type": "bad_payload"}}
        if not 200 <= status < 300 or "error" in payload:  # 重定向（3xx）也按失败处理
            logger.warning("instagram api error on %s %s", method, path.split("/")[-1] if "/" in path else "node")
            return False, self.creds.scrub(explain_error(status, payload))
        return True, payload


# ── 对外接口 ─────────────────────────────────────────────────────────────

def status(env=None, *, verify: bool = False, transport=None, timeout: float = DEFAULT_TIMEOUT) -> dict:
    """连接状态。不返回令牌，也不返回账号编号。

    verify=False 只看服务端有没有配置；verify=True 会向 Meta 发一次只读请求读账号名。
    能读账号不代表有发布权限：读取授权不是发布授权，发布权限以真实发布回执为准。
    """
    base = {"channel": "instagram", "api_version": GRAPH_API_VERSION, "verified": False, "publish_permission": "未验证"}
    creds, problem = _read_credentials(env)
    if creds is None:
        return {**base, "state": "not_connected", "route": "copy_then_record",
                "reason": problem + "。可以复制文案、人工发布，再登记帖子链接。"}
    if not verify:
        return {**base, "state": "connected", "route": "api_after_confirm",
                "reason": "服务端已配置凭证（未在线校验）。发布仍需事实守门、用户确认和平台回执。"}
    api = _Api(creds, transport, timeout)
    ok, result = api.call("GET", creds.user_id, {"fields": "username"})
    if not ok:
        return creds.scrub({**base, "state": "not_connected", "route": "copy_then_record",
                            "reason": result["reason"], "error_code": result.get("error_code")})
    username = str(result.get("username") or "")
    return creds.scrub({**base, "state": "connected", "verified": True, "route": "api_after_confirm",
                        "account": "@" + username if username else None,
                        "reason": "已向 Meta 校验：能读取账号信息。这不代表有发布权限，发布结果以真实回执为准。"})


def _refuse(draft: ContentDraft, step: str, reason: str) -> dict:
    draft.log("publish_refused", step=step)
    return {"ok": False, "published": False, "status": draft.status, "step": step, "reason": reason, "content_id": draft.id}


def _fail(draft: ContentDraft, creds: _Credentials, step: str, error: dict, *, uncertain: bool = False) -> dict:
    if uncertain:
        reason = "发布请求已发出但没有收到 Meta 回执，状态不确定：请到 Instagram 账号里核对；如果已经出现，用「登记外部链接」记下来，不要重复发布"
    else:
        reason = error["reason"] + "，未发布"
    content.mark_failed(draft, reason)
    return creds.scrub({
        "ok": False,
        "published": False,
        "status": draft.status,
        "step": step,
        "reason": reason,
        "error_code": error.get("error_code"),
        "error_subcode": error.get("error_subcode"),
        "api_message": error.get("api_message"),
        "needs_manual_check": uncertain,
        "content_id": draft.id,
    })


def _is_https(url) -> bool:
    try:
        parts = urllib.parse.urlsplit(str(url or ""))
    except ValueError:
        return False
    return parts.scheme == "https" and bool(parts.hostname) and not parts.username and not parts.password


def _wait_ready(api: _Api, container_id: str, sleep, clock, interval: float, limit: float):
    deadline = clock() + limit
    while True:
        ok, result = api.call("GET", container_id, {"fields": "status_code"})
        if not ok:
            return result
        state = str(result.get("status_code") or "UNKNOWN")
        if state == "FINISHED":
            return True
        if state == "PUBLISHED":
            return {"reason": "这个容器已经被发布过", "uncertain": True, "error_code": None, "error_subcode": None, "api_message": "", "network": False}
        if state in ("ERROR", "EXPIRED"):
            return {"reason": f"Meta 处理图片失败（容器状态 {state}）", "error_code": None, "error_subcode": None, "api_message": "", "network": False}
        if clock() >= deadline:
            return {"reason": "等待 Meta 处理图片超时", "error_code": None, "error_subcode": None, "api_message": "", "network": False}
        sleep(interval)


def publish(draft: ContentDraft, image_url: str, confirm: bool = False, transport=None, *, env=None,
            sleep=time.sleep, clock=time.monotonic, poll_interval: float = DEFAULT_POLL_INTERVAL,
            poll_timeout: float = DEFAULT_POLL_TIMEOUT, timeout: float = DEFAULT_TIMEOUT) -> dict:
    """发一条单图帖。守门顺序：事实守门 → 用户确认 → 授权检查 → 真实回执。

    被拒（任何守门没过）：稿件状态不变，返回 ok=False 和中文原因，不调用接口。
    接口报错：状态变成 failed，返回中文原因；永远不会在没有作品编号时变成 published。
    成功：状态变成 published，返回 Meta 给的 media_id / container_id（和能取到的 permalink）。
    """
    if not isinstance(draft, ContentDraft):
        raise TypeError("publish 只接受 ContentDraft")
    if draft.channel != "instagram":
        return _refuse(draft, "channel", f"这条稿件的渠道是「{CHANNEL_LABELS[draft.channel]}」，不能走 Instagram 接口发布")
    if draft.status == "published":
        return _refuse(draft, "duplicate", "已经发布过，不重复发布")
    if draft.status == "recorded_external":
        return _refuse(draft, "duplicate", "已登记为人工发布，不再走接口发布")

    # 1. 事实守门
    check = draft.fact_check
    if not check:
        return _refuse(draft, "fact_guard", "还没做事实守门")
    if not check.get("ok"):
        return _refuse(draft, "fact_guard", "事实守门没通过：" + "；".join(check.get("reasons", [])[:3]))
    if check.get("digest") != draft.text_digest():
        return _refuse(draft, "fact_guard", "正文在事实守门之后改过，请重新守门")

    # 2. 用户确认
    if confirm is not True:
        return _refuse(draft, "confirm", "需要用户在确认卡上单独确认（目标账号、正文、渠道）后才能发布")
    if draft.status != "confirmed" or not draft.confirmation:
        return _refuse(draft, "confirm", "稿件还没确认")
    if draft.confirmation.get("digest") != draft.card_digest():
        return _refuse(draft, "confirm", "确认之后内容、账号或素材改过，请重新确认")
    if image_url not in draft.asset_refs:
        return _refuse(draft, "confirm", "这张图不在确认卡的素材里")
    if not _is_https(image_url):
        return _refuse(draft, "asset", "图片必须是公网可访问的 HTTPS 地址（Meta 服务器会来取图）")
    adapted = channel_adapt(draft.body, "instagram", draft.hashtags)
    if not adapted["ok"]:
        return _refuse(draft, "channel_limits", "；".join(adapted["reasons"]))

    # 3. 授权检查
    creds, problem = _read_credentials(env)
    if creds is None:
        return _refuse(draft, "credentials", problem + "：Instagram 未连接，可以复制文案人工发布后登记链接")
    api = _Api(creds, transport, timeout)
    ok, account = api.call("GET", creds.user_id, {"fields": "username"})
    if not ok:
        return _fail(draft, creds, "account", account)
    username = str(account.get("username") or "")
    if not username or username.casefold() != content._norm_handle(draft.target_account):
        return _refuse(draft, "account", f"服务端连接的账号（@{username or '未知'}）和确认卡上的目标账号（{draft.target_account}）不一致，未发布")

    # 4. 真实回执
    ok, container = api.call("POST", f"{creds.user_id}/media", {"image_url": image_url, "caption": adapted["text"]})
    if not ok:
        return _fail(draft, creds, "container", container)
    container_id = str(container.get("id") or "")
    if not _ID_RE.match(container_id):
        return _fail(draft, creds, "container", {"reason": "Meta 没有返回有效的容器编号"})
    ready = _wait_ready(api, container_id, sleep, clock, poll_interval, poll_timeout)
    if ready is not True:
        return _fail(draft, creds, "container_status", ready, uncertain=bool(ready.get("uncertain")))
    ok, published = api.call("POST", f"{creds.user_id}/media_publish", {"creation_id": container_id})
    if not ok:
        return _fail(draft, creds, "media_publish", published, uncertain=bool(published.get("network")))
    media_id = str(published.get("id") or "")
    if not _ID_RE.match(media_id):
        return _fail(draft, creds, "media_publish", {"reason": "Meta 没有返回作品编号，不能算发布成功；请到 Instagram 核对，如已出现请登记链接"})

    permalink = None
    ok, info = api.call("GET", media_id, {"fields": "permalink"})
    if ok and _is_https(info.get("permalink")):
        host = urllib.parse.urlsplit(info["permalink"]).hostname or ""
        if host == "instagram.com" or host.endswith(".instagram.com"):
            permalink = info["permalink"]
    content.mark_published(draft, media_id, container_id, permalink)
    return creds.scrub({
        "ok": True,
        "published": True,
        "status": draft.status,
        "label": STATUS_LABELS[draft.status],
        "content_id": draft.id,
        "media_id": media_id,
        "container_id": container_id,
        "permalink": permalink,
    })


def record_external(draft: ContentDraft, url: str, *, note: str = "") -> dict:
    """没连上接口、或用户自己在 App 里发了：登记帖子链接，状态是 recorded_external（不是 published）。"""
    if draft.channel != "instagram":
        return {"ok": False, "status": draft.status, "reason": f"这条稿件的渠道是「{CHANNEL_LABELS[draft.channel]}」"}
    return content.record_external(draft, url, note=note)


def fetch_insights(media_id: str, transport=None, *, env=None, metrics=INSIGHT_METRICS, timeout: float = DEFAULT_TIMEOUT) -> dict:
    """读一条已发布作品的指标（需要 insights 读取权限）。只读，不改任何状态。"""
    media_id = str(media_id or "")
    if not _ID_RE.match(media_id):
        return {"ok": False, "media_id": None, "reason": "作品编号格式不对"}
    creds, problem = _read_credentials(env)
    if creds is None:
        return {"ok": False, "media_id": media_id, "reason": problem}
    api = _Api(creds, transport, timeout)
    ok, result = api.call("GET", f"{media_id}/insights", {"metric": ",".join(metrics)})
    if not ok:
        return creds.scrub({"ok": False, "media_id": media_id, "reason": result["reason"], "error_code": result.get("error_code")})
    values = {}
    for entry in result.get("data", []) if isinstance(result.get("data"), list) else []:
        name = entry.get("name")
        if not name:
            continue
        if isinstance(entry.get("total_value"), dict):
            value = entry["total_value"].get("value")
        else:
            value = sum(v.get("value") for v in entry.get("values", []) if isinstance(v.get("value"), (int, float)))
        values[str(name)] = value
    return creds.scrub({"ok": True, "media_id": media_id, "metrics": values, "data_source": "Instagram Graph API"})


def weekly_summary(drafts, leads=(), transport=None, *, env=None) -> dict:
    """周复盘的数据底稿：每条已发内容的线索数 + 能取到的平台指标。

    排序先看线索数，覆盖和点赞只作参考。人工登记的帖子没有平台数据，照实写。
    归不上的线索记为「未归因」，不硬挂到任何内容上。
    """
    lead_counts = Counter(str(lead.get("source", "unknown")) for lead in leads)
    rows, errors = [], []
    for draft in drafts:
        metrics, data_source = None, None
        if draft.status == "published" and draft.channel == "instagram" and draft.media_id:
            result = fetch_insights(draft.media_id, transport, env=env)
            if result["ok"]:
                metrics, data_source = result["metrics"], "平台接口"
            else:
                errors.append(f"{draft.id}：{result['reason']}")
                data_source = "平台接口读取失败"
        elif draft.status == "recorded_external":
            data_source = "人工登记，无平台数据"
        else:
            continue
        rows.append({
            "content_id": draft.id,
            "channel": draft.channel,
            "status_label": STATUS_LABELS[draft.status],
            "leads": lead_counts.get(draft.id, 0),
            "metrics": metrics,
            "data_source": data_source,
        })
    rows.sort(key=lambda r: (-r["leads"], -((r["metrics"] or {}).get("reach") or 0)))
    return {
        "rows": rows,
        "leads_total": sum(lead_counts.values()),
        "unattributed_leads": lead_counts.get("unknown", 0),
        "errors": errors,
        "note": "排序先看线索数；覆盖、点赞只作参考。归不上的线索记为未归因，不硬挂。",
    }
