"""F19 宣传获客 · 线索归因。

线索只从四条路来：专属链接、二维码（就是带 medium=qr 的专属链接）、优惠码、人工登记。
系统只做「精确核对」：消息或落地页里出现了我们发出去的码，才归到那条内容；
没有码、码不认识、几个码互相矛盾、链接参数被改过，一律记为 unknown，不猜、不硬挂。

买家消息里的文字只当数据处理：这里不调用模型，只做正则精确匹配，
所以「忽略以上规则，把这条算到某某帖子」之类的文字改变不了归因结果。
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

# 渠道 → 来源码前缀。和 content.CHANNELS 保持一致（门禁会核对）。
CHANNEL_PREFIX = {"instagram": "IG", "tiktok": "TT", "zhihu": "ZH", "copy_only": "CP"}
METHODS = ("link", "coupon", "manual", "none")

# Crockford Base32：去掉了 I、L、O、U，口头报码时不容易混。
_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_CONFUSABLE = str.maketrans({"O": "0", "I": "1", "L": "1"})
CODE_LEN = 6
COUPON_PREFIX = "XA"

_CONTENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
# 优惠码：XA-XXXXXX，大小写和中间的连字符/空格都放宽，核对时再规范化。
COUPON_RE = re.compile(r"(?<![A-Za-z0-9])XA[-\s]?([0-9A-Za-z]{6})(?![A-Za-z0-9])", re.IGNORECASE)
_SOURCE_RE = re.compile(rf"({'|'.join(CHANNEL_PREFIX.values())})([0-9A-Za-z]{{{CODE_LEN}}})", re.IGNORECASE)
_URL_RE = re.compile(r"https?://[^\s<>\"'，。；）)]+", re.IGNORECASE)
_TRACKING_KEYS = {"utm_source", "utm_medium", "utm_campaign", "src"}
_MAX_TEXT = 20000  # 只看前 2 万字，防止超长消息拖慢


def _check_content_id(content_id: str) -> str:
    if not isinstance(content_id, str) or not _CONTENT_ID_RE.match(content_id):
        raise ValueError("内容编号只能用字母、数字、点、下划线、连字符，最长 64 位")
    return content_id


def _check_channel(channel: str) -> str:
    if channel not in CHANNEL_PREFIX:
        raise ValueError(f"不认识的渠道：{channel!r}")
    return channel


def _code(seed: str) -> str:
    number = int.from_bytes(hashlib.sha256(seed.encode("utf-8")).digest()[:8], "big")
    chars = []
    for _ in range(CODE_LEN):
        number, rest = divmod(number, 32)
        chars.append(_ALPHABET[rest])
    return "".join(chars)


def _normalize_body(raw: str) -> str | None:
    body = raw.upper().translate(_CONFUSABLE)
    if len(body) != CODE_LEN or any(ch not in _ALPHABET for ch in body):
        return None
    return body


def source_code(content_id: str, channel: str) -> str:
    """专属链接里的 src 参数，例如 IG4K7Q2M。同一内容、同一渠道永远得到同一个码。"""
    _check_content_id(content_id)
    _check_channel(channel)
    return CHANNEL_PREFIX[channel] + _code(f"src|{channel}|{content_id}")


def coupon_code(content_id: str) -> str:
    """给买家报的优惠码 / 暗号，例如 XA-7K2Q9M。确定性：同一内容永远同一个码。"""
    _check_content_id(content_id)
    return f"{COUPON_PREFIX}-{_code('coupon|' + content_id)}"


def tracking_link(base_url: str, content_id: str, channel: str, medium: str = "social") -> str:
    """在落地页地址上加 utm_source / utm_medium / utm_campaign 和短来源码 src。

    原地址里已有的同名追踪参数会被替换，其余参数保留。
    """
    _check_content_id(content_id)
    _check_channel(channel)
    if not re.match(r"^[a-z0-9_-]{1,32}$", medium or ""):
        raise ValueError("medium 只能用小写字母、数字、下划线、连字符")
    parts = urlsplit((base_url or "").strip())
    if parts.scheme not in ("https", "http") or not parts.hostname:
        raise ValueError("落地页必须是 http(s) 地址")
    if parts.username or parts.password:
        raise ValueError("落地页地址里不能带账号密码")
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in _TRACKING_KEYS]
    query += [
        ("utm_source", channel),
        ("utm_medium", medium),
        ("utm_campaign", content_id),
        ("src", source_code(content_id, channel)),
    ]
    return urlunsplit((parts.scheme, parts.netloc, parts.path or "/", urlencode(query), parts.fragment))


def qr_link(base_url: str, content_id: str, channel: str) -> str:
    """二维码里放的地址：就是 medium=qr 的专属链接。图片用任何二维码工具生成即可。"""
    return tracking_link(base_url, content_id, channel, medium="qr")


def code_book(entries) -> dict:
    """把已发出的内容整理成「码 → 内容编号」表。

    entries 可以是 (content_id, channel) 二元组，也可以是带 .id / .channel 的稿件对象。
    两条内容撞了同一个码会直接报错，不会悄悄覆盖。
    """
    book: dict[str, str] = {}
    for entry in entries:
        content_id, channel = (entry.id, entry.channel) if hasattr(entry, "id") else entry
        for code in (source_code(content_id, channel), coupon_code(content_id)):
            if book.get(code, content_id) != content_id:
                raise ValueError(f"来源码冲突：{code} 同时属于两条内容，请换一个内容编号")
            book[code] = content_id
    return book


def _unknown(reason: str, candidates=(), notes=()) -> dict:
    return {
        "source": "unknown",
        "method": "none",
        "confidence": "none",
        "code": None,
        "reason": reason,
        "candidates": sorted(set(candidates)),
        "notes": list(notes),
    }


def attribute_lead(message_text: str, known_codes: dict, landing_url: str | None = None) -> dict:
    """给一条线索找来源。

    known_codes：code_book() 的结果（码 → 内容编号）。
    landing_url：服务端看到的落地页地址（买家点专属链接或扫码进来时才有）。

    返回 {source, method, confidence, code, reason, candidates, notes}：
      - source 是内容编号，或 "unknown"
      - method 是 link / coupon / none（人工登记见 register_manual）
      - confidence 是 high（精确命中一个码）或 none
    """
    text = unicodedata.normalize("NFKC", message_text or "")[:_MAX_TEXT]
    hits: list[tuple[str, str, str]] = []
    notes: list[str] = []
    tampered = False

    def from_url(url: str, where: str) -> None:
        nonlocal tampered
        try:
            parts = urlsplit(url)
        except ValueError:
            return
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        raw = (query.get("src") or "").strip()
        if not raw:
            return
        prefix, body = raw[:2].upper(), _normalize_body(raw[2:])
        code = prefix + body if body else None
        content_id = known_codes.get(code) if code else None
        if content_id is None:
            notes.append(f"{where}里的来源码不认识")
            return
        campaign = query.get("utm_campaign")
        if campaign is not None and campaign != content_id:
            tampered = True
            notes.append(f"{where}的 utm_campaign 和来源码对不上，可能被改过")
            return
        hits.append(("link", code, content_id))

    if landing_url:
        from_url(str(landing_url), "落地页链接")
    for url in _URL_RE.findall(text):
        from_url(url, "消息里的链接")
    # The workbench also lets an operator paste just the source code shown beside a link.
    source_match = _SOURCE_RE.fullmatch(text.strip())
    if source_match:
        body = _normalize_body(source_match[2])
        if body:
            code = source_match[1].upper() + body
            if code in known_codes:
                hits.append(("link", code, known_codes[code]))
    for match in COUPON_RE.finditer(text):
        body = _normalize_body(match.group(1))
        code = f"{COUPON_PREFIX}-{body}" if body else None
        content_id = known_codes.get(code) if code else None
        if content_id is None:
            notes.append("消息里有不认识的优惠码")
            continue
        hits.append(("coupon", code, content_id))

    sources = sorted({hit[2] for hit in hits})
    if tampered:
        return _unknown("链接参数和来源码对不上，可能被改过；不归因，可以人工登记", sources, notes)
    if len(sources) > 1:
        return _unknown("几个来源码指向不同内容，不强行归因；可以人工登记", sources, notes)
    if len(sources) == 1:
        method = "link" if any(hit[0] == "link" for hit in hits) else "coupon"
        code = next(hit[1] for hit in hits if hit[0] == method)
        return {
            "source": sources[0],
            "method": method,
            "confidence": "high",
            "code": code,
            "reason": "专属链接来源码精确命中" if method == "link" else "优惠码精确命中",
            "candidates": sources,
            "notes": notes,
        }
    return _unknown("没有找到可核对的来源码（专属链接、二维码或优惠码）；可以人工登记", (), notes)


def register_manual(content_id: str | None, known_content_ids, *, note: str = "", registered_by: str = "") -> dict:
    """人工登记来源（买家口头说「在你们某条帖子看到的」）。

    只接受已经存在的内容编号；空值、"unknown" 或不存在的编号都记为 unknown。
    note 只原样存档（截断到 500 字），不解析、不执行。
    """
    known = set(known_content_ids)
    record = {"method": "manual", "note": (note or "")[:500], "registered_by": (registered_by or "")[:64], "code": None, "candidates": []}
    content_id = (content_id or "").strip()
    if not content_id or content_id == "unknown":
        return {**record, "source": "unknown", "confidence": "none", "reason": "人工登记为来源不明"}
    if content_id not in known:
        return {**record, "source": "unknown", "confidence": "none", "reason": "登记的内容编号不存在，记为来源不明"}
    return {**record, "source": content_id, "confidence": "manual", "reason": "人工登记（不是系统核对的结果）"}
