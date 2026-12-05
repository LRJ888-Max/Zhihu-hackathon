# -*- coding: utf-8 -*-
"""
quote.py —— F21 确定性报价引擎（演示版）

价格、起订量、交期全部由本文件按「参数文件 + 演示商品目录 + 汇率快照」算出。
本模块不调用任何语言模型，也不联网；模型最多负责措辞，措辞里出现的金额要过 price_guard。

流程
  compute_quote     出报价草稿，status 为 draft / fx_stale / below_moq / needs_human
  confirm_quote     业务员确认 → 冻结副本 + 封签（seal）；汇率过期必须显式确认风险
  recompute         只用快照里冻结的参数、汇率、商品行重算，数字必须和快照一致
  quote_sheet_text / price_guard / order_ref   只接受已确认、封签完好、重算一致的报价

报价骨架改编自队员自有项目的工厂报价模块和本仓库 main 分支 dianxiaoli_lite/factory.py：
保留 SKU 查找、MOQ、FOB 阶梯价、打样、交期、报价单；去掉了聊天接入、待办队列、物流单号推送。
只用 Python 标准库。
"""
import copy
import hashlib
import json
import os
import re
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Context, Decimal, InvalidOperation, localcontext

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PARAMS_PATH = os.path.join(HERE, "params", "demo-2026-12.json")
DEFAULT_CATALOG_PATH = os.path.join(HERE, "catalog.demo.json")
DEFAULT_MARKETS_PATH = os.path.normpath(os.path.join(HERE, "..", "F20", "markets.json"))

SCHEMA = "F21.quote/1"
STATUSES = ("draft", "fx_stale", "below_moq", "needs_human")
TAX_TOPICS = ("关税", "对华附加", "增值税", "小额包裹")   # 只取税费类，政策 / 合规不进报价单
ROUNDING_TEXT = "单价用十进制精确计算，按 ROUND_HALF_UP（四舍五入）保留 {p} 位小数；合计 = 已取整单价 × 数量，保留 {p} 位；汇率按来源原值参与计算，不取整"

# 所有金额运算都在这个上下文里做，不受调用方改全局 decimal 设置的影响
_CTX = Context(prec=28, rounding=ROUND_HALF_UP)
_ROUNDING_MODES = {"ROUND_HALF_UP": ROUND_HALF_UP}

# 出现任何一条，报价不给数字，必须人工处理
_HUMAN_CODES = {"unknown_item", "ambiguous_item", "missing_quantity", "incoterm_unsupported", "port_unsupported",
                "currency_unsupported", "params_out_of_window", "fx_unavailable", "fx_pair_mismatch",
                "fx_future_dated", "tiers_currency_missing", "item_blocked", "below_margin"}
# 确认时追加的字段；比对重算结果时跳过
_CONFIRM_KEYS = ("status", "computed_status", "confirmed", "confirmed_by", "confirmed_at", "risk_ack", "seal")
_FX_RAW_KEYS = ("pair", "base", "quote", "rate", "display", "as_of", "source", "data_version", "source_file")


class QuoteError(Exception):
    """报价流程拒绝执行：未确认、已过期、被改过、状态不对等。"""


class ParamsError(QuoteError):
    """参数文件不合格。"""


class CatalogError(QuoteError):
    """商品目录不合格。"""


class FxError(QuoteError):
    """汇率取不到或不合格。"""


# ─────────────────────────────────────────────── 小工具
def _canon(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _sha(obj):
    return hashlib.sha256(_canon(obj).encode("utf-8")).hexdigest()


def _json_copy(obj, err, what):
    """深拷贝并确认只含 JSON 类型（元组变列表），保证快照存盘再读回来哈希不变。"""
    try:
        return json.loads(json.dumps(obj, ensure_ascii=False))
    except (TypeError, ValueError) as e:
        raise err(f"{what}含有不能存成 JSON 的值：{e}") from None


def _num(x, what, err=QuoteError):
    """JSON 数字 → Decimal，经 str() 转换，避免二进制浮点误差。"""
    if isinstance(x, bool) or not isinstance(x, (int, float, str)):
        raise err(f"{what} 不是数字：{x!r}")
    try:
        d = Decimal(str(x))
    except InvalidOperation:
        raise err(f"{what} 不是数字：{x!r}") from None
    if not d.is_finite():
        raise err(f"{what} 不是有限数：{x!r}")
    return d


def _is_int(x, lo=None):
    return isinstance(x, int) and not isinstance(x, bool) and (lo is None or x >= lo)


def _day(x, what, err=QuoteError):
    if isinstance(x, datetime):
        return x.date()
    if isinstance(x, date):
        return x
    try:
        return date.fromisoformat(str(x))
    except ValueError:
        raise err(f"{what} 不是 YYYY-MM-DD 日期：{x!r}") from None


def _label(path):
    """快照里只记「上级目录/文件名」，不记本机绝对路径。"""
    path = os.path.normpath(str(path))
    return os.path.basename(os.path.dirname(path)) + "/" + os.path.basename(path)


def _read_json(path, err, what):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        raise err(f"{what}文件不存在：{_label(path)}") from None
    except (OSError, ValueError) as e:
        raise err(f"{what}文件读不了：{_label(path)}（{e.__class__.__name__}）") from None


def _fmt(d, places=2):
    return f"{Decimal(d):,.{places}f}"


# ─────────────────────────────────────────────── 参数
_PARAM_KEYS = ("version", "approver", "valid_from", "valid_to", "currency", "fx_pair", "fx_max_age_days",
               "incoterms", "default_port", "ports", "fob_uplift", "moq_fob", "tier_discounts", "sample_fee",
               "sample_fee_currency", "sample_lead_days", "lead_time", "quote_valid_days", "rounding")


def validate_params(p):
    """参数守门：缺字段、日期倒挂、阶梯越买越贵、交期表乱序、不支持的取整方式，一律拒绝。"""
    if not isinstance(p, dict):
        raise ParamsError("参数必须是 JSON 对象")
    miss = [k for k in _PARAM_KEYS if k not in p]
    if miss:
        raise ParamsError("参数缺字段：" + "、".join(miss))
    for k in ("version", "approver", "currency", "fx_pair", "default_port", "sample_fee_currency"):
        if not isinstance(p[k], str) or not p[k].strip():
            raise ParamsError(f"参数 {k} 必须是非空字符串")
    if _day(p["valid_from"], "valid_from", ParamsError) > _day(p["valid_to"], "valid_to", ParamsError):
        raise ParamsError("参数 valid_from 晚于 valid_to")
    if p["fx_pair"] != f"{p['currency']}/CNY":
        raise ParamsError("参数 fx_pair 必须是「报价币种/CNY」，例如 USD/CNY")
    cur = p.get("currencies", [p["currency"]])
    if not isinstance(cur, list) or p["currency"] not in cur:
        raise ParamsError("参数 currencies 必须是列表且包含默认币种")
    for k, lo in (("fx_max_age_days", 0), ("moq_fob", 1), ("sample_lead_days", 0), ("quote_valid_days", 1)):
        if not _is_int(p[k], lo):
            raise ParamsError(f"参数 {k} 必须是 ≥{lo} 的整数")
    if not isinstance(p["incoterms"], list) or not p["incoterms"] or not all(isinstance(t, str) for t in p["incoterms"]):
        raise ParamsError("参数 incoterms 必须是非空字符串列表")
    if not isinstance(p["ports"], list) or p["default_port"] not in p["ports"]:
        raise ParamsError("参数 ports 必须是列表且包含 default_port")
    if _num(p["fob_uplift"], "fob_uplift", ParamsError) <= 0:
        raise ParamsError("参数 fob_uplift 必须大于 0")
    if _num(p["sample_fee"], "sample_fee", ParamsError) < 0:
        raise ParamsError("参数 sample_fee 不能为负")
    if not isinstance(p["tier_discounts"], list):
        raise ParamsError("参数 tier_discounts 必须是列表")
    prev_n, prev_f = 0, Decimal(1)
    for row in p["tier_discounts"]:
        if not (isinstance(row, list) and len(row) == 2 and _is_int(row[0], 1)):
            raise ParamsError(f"tier_discounts 行格式应为 [数量, 系数]：{row!r}")
        f = _num(row[1], "tier_discounts 系数", ParamsError)
        if row[0] <= prev_n:
            raise ParamsError("tier_discounts 数量必须严格递增")
        if not (Decimal(0) < f <= prev_f):
            raise ParamsError("tier_discounts 系数必须在 (0, 1] 内且不随数量变大（买得越多不能越贵）")
        prev_n, prev_f = row[0], f
    lt = p["lead_time"]
    if not isinstance(lt, list) or not lt:
        raise ParamsError("参数 lead_time 必须是非空列表")
    prev_cap, prev_days = 0, 0
    for i, row in enumerate(lt):
        last = i == len(lt) - 1
        if not (isinstance(row, list) and len(row) == 2 and _is_int(row[1], 1)):
            raise ParamsError(f"lead_time 行格式应为 [数量上限, 天数]：{row!r}")
        cap, days = row
        if last != (cap is None):
            raise ParamsError("lead_time 只有最后一行的数量上限是 null")
        if cap is not None and not (_is_int(cap, 1) and cap > prev_cap):
            raise ParamsError("lead_time 数量上限必须严格递增")
        if days < prev_days:
            raise ParamsError("lead_time 天数不能随数量变少")
        prev_cap, prev_days = (cap or prev_cap), days
    r = p["rounding"]
    up = r.get("unit_price") if isinstance(r, dict) else None
    if not (isinstance(up, dict) and up.get("mode") in _ROUNDING_MODES and _is_int(up.get("places"), 0) and up["places"] <= 4):
        raise ParamsError("rounding.unit_price 只支持 ROUND_HALF_UP，places 为 0–4")
    if r.get("total") != "unit_price_x_quantity":
        raise ParamsError("rounding.total 只支持 unit_price_x_quantity")
    st = p.get("sample_terms", {})
    if not (isinstance(st, dict) and isinstance(st.get("credited_on_order", False), bool)
            and st.get("courier_paid_by", "buyer") in ("buyer", "seller")):
        raise ParamsError("sample_terms 格式应为 {credited_on_order: true/false, courier_paid_by: buyer/seller}")
    if "min_margin" in p:
        mm = _num(p["min_margin"], "min_margin", ParamsError)
        if not (Decimal(0) <= mm < Decimal(1)):
            raise ParamsError("参数 min_margin 必须在 [0, 1) 内，例如 0.06 表示售价不低于成本的 1.06 倍")
    return p


def _check_lead_table(lt, what, err):
    """交期表 [[数量上限, 天数], …, [null, 天数]]：上限严格递增、天数不随数量变少、只有最后一行上限为 null。"""
    if not isinstance(lt, list) or not lt:
        raise err(f"{what} 必须是非空列表")
    prev_cap, prev_days = 0, 0
    for i, row in enumerate(lt):
        last = i == len(lt) - 1
        if not (isinstance(row, list) and len(row) == 2 and _is_int(row[1], 1)):
            raise err(f"{what} 行格式应为 [数量上限, 天数]：{row!r}")
        cap, days = row
        if last != (cap is None):
            raise err(f"{what} 只有最后一行的数量上限是 null")
        if cap is not None and not (_is_int(cap, 1) and cap > prev_cap):
            raise err(f"{what} 数量上限必须严格递增")
        if days < prev_days:
            raise err(f"{what} 天数不能随数量变少")
        prev_cap, prev_days = (cap or prev_cap), days


def _sample_terms(params):
    """样品条款来自参数（是否抵扣大货、快递费谁出），不在代码里写死商务承诺。"""
    st = params.get("sample_terms") or {}
    credited = bool(st.get("credited_on_order", False))
    courier = st.get("courier_paid_by", "buyer")
    zh = ("大货下单后抵扣" if credited else "不抵扣大货") + "，" + ("快递费由买家承担" if courier == "buyer" else "快递费由我方承担")
    en = ("credited against the bulk order" if credited else "not credited against the bulk order") + "; " + \
         ("courier at buyer's cost" if courier == "buyer" else "courier at our cost")
    return credited, courier, zh, en


def load_params(path=DEFAULT_PARAMS_PATH):
    return validate_params(_read_json(path, ParamsError, "参数"))


def params_hash(params):
    """参数的 SHA-256（键排序后的规范 JSON）。任何一个参数变了，哈希就变。"""
    return _sha(params)


def _params(params):
    if params is None:
        return load_params()
    if isinstance(params, (str, os.PathLike)):
        return load_params(params)
    return validate_params(_json_copy(params, ParamsError, "参数"))


# ─────────────────────────────────────────────── 商品目录
def validate_catalog(cat):
    if isinstance(cat, list):
        cat = {"version": "inline", "items": cat}
    if not isinstance(cat, dict) or not isinstance(cat.get("items"), list) or not cat["items"]:
        raise CatalogError("目录必须有非空的 items 列表")
    seen = set()
    for it in cat["items"]:
        if not isinstance(it, dict) or not isinstance(it.get("sku"), str) or not it["sku"].strip() \
                or not isinstance(it.get("name"), str) or not it["name"].strip():
            raise CatalogError(f"目录条目缺 sku 或 name：{it!r}")
        key = it["sku"].upper()
        if key in seen:
            raise CatalogError(f"目录里 sku 重复：{it['sku']}")
        seen.add(key)
        blockers = it.get("blockers", [])
        if not isinstance(blockers, list) or not all(isinstance(b, str) and b.strip() for b in blockers):
            raise CatalogError(f"{it['sku']} 的 blockers 必须是文字列表（每条写明缺什么）")
        tiers = it.get("fob_tiers")
        if "trade_price_cny" not in it and not tiers and not blockers:
            raise CatalogError(f"{it['sku']} 既没有 trade_price_cny 也没有 fob_tiers，算不出价")
        if "trade_price_cny" in it and _num(it["trade_price_cny"], f"{it['sku']} 拿货价", CatalogError) <= 0:
            raise CatalogError(f"{it['sku']} 拿货价必须大于 0")
        if it.get("price_basis", "purchase") not in ("purchase", "cost"):
            raise CatalogError(f"{it['sku']} 的 price_basis 只能是 purchase（拿货价）或 cost（成本合计）")
        cb = it.get("cost_breakdown")
        if cb is not None:
            if not isinstance(cb, dict) or not cb:
                raise CatalogError(f"{it['sku']} 的 cost_breakdown 必须是非空的 {{项目: 金额}}")
            parts = [_num(v, f"{it['sku']} 成本明细 {k}", CatalogError) for k, v in cb.items()]
            if any(v < 0 for v in parts):
                raise CatalogError(f"{it['sku']} 成本明细不能为负")
            if "trade_price_cny" in it and sum(parts) != _num(it["trade_price_cny"], f"{it['sku']} 成本合计", CatalogError):
                raise CatalogError(f"{it['sku']} 成本合计 {it['trade_price_cny']} 和明细之和 {sum(parts)} 对不上")
        if it.get("price_basis") == "cost" and "trade_price_cny" in it and cb is None:
            raise CatalogError(f"{it['sku']} 按成本合计计价时必须带 cost_breakdown")
        if "lead_time" in it:
            _check_lead_table(it["lead_time"], f"{it['sku']} 的 lead_time", CatalogError)
        for k in ("unit", "unit_en", "unit_en_one"):
            if k in it and (not isinstance(it[k], str) or not it[k].strip()):
                raise CatalogError(f"{it['sku']} 的 {k} 必须是非空文字")
        if tiers:
            if not isinstance(tiers, dict):
                raise CatalogError(f"{it['sku']} 的 fob_tiers 应为 {{币种: [{{min, price}}]}}")
            for ccy, rows in tiers.items():
                if not isinstance(rows, list) or not rows:
                    raise CatalogError(f"{it['sku']} 的 {ccy} 阶梯价不能为空")
                prev_min, prev_price = 0, None
                for row in rows:
                    if not (isinstance(row, dict) and _is_int(row.get("min"), 1)):
                        raise CatalogError(f"{it['sku']} {ccy} 阶梯行应为 {{min, price}}：{row!r}")
                    price = _num(row.get("price"), f"{it['sku']} 阶梯价", CatalogError)
                    if row["min"] <= prev_min or price <= 0 or (prev_price is not None and price > prev_price):
                        raise CatalogError(f"{it['sku']} {ccy} 阶梯必须按数量递增、价格为正且不随数量变贵")
                    prev_min, prev_price = row["min"], price
        if "moq_fob" in it and not _is_int(it["moq_fob"], 1):
            raise CatalogError(f"{it['sku']} 的 moq_fob 必须是正整数")
        for a in it.get("aliases") or []:
            if not isinstance(a, str) or len(a.strip()) < 3:
                raise CatalogError(f"{it['sku']} 的英文别名太短：{a!r}")
        for k in it.get("keywords") or []:
            if not isinstance(k, str) or len(k.strip()) < 2:
                raise CatalogError(f"{it['sku']} 的关键词至少两个字（单字容易误伤）：{k!r}")
    return cat


def load_catalog(path=DEFAULT_CATALOG_PATH):
    return validate_catalog(_read_json(path, CatalogError, "目录"))


def _catalog(catalog):
    if catalog is None:
        return load_catalog()
    if isinstance(catalog, (str, os.PathLike)):
        return load_catalog(catalog)
    return validate_catalog(_json_copy(catalog, CatalogError, "目录"))


def _alias_hit(alias, text):
    # 整词匹配，允许英文复数（tote bags / thermoses）
    return re.search(rf"(?<![A-Za-z0-9]){re.escape(alias)}(?:e?s)?(?![A-Za-z0-9])", text, re.I)


def find_items(text, catalog=None):
    """按 货号 → 品名 → 英文别名 → 中文关键词 逐层找，返回第一层的全部命中 [(item, 命中方式)]。"""
    cat = _catalog(catalog)
    t = (text or "").strip()
    if not t:
        return []
    low = t.lower()
    levels = (
        ("货号", lambda it: re.search(rf"(?<![A-Za-z0-9]){re.escape(it['sku'])}(?![A-Za-z0-9])", t, re.I)),
        ("品名", lambda it: it["name"] in t or bool(it.get("name_en")) and it["name_en"].lower() in low),
        ("英文别名", lambda it: any(_alias_hit(a, t) for a in it.get("aliases") or ())),
        ("关键词", lambda it: any(k.lower() in low for k in it.get("keywords") or ())),
    )
    for how, hit in levels:
        found = [(it, how) for it in cat["items"] if hit(it)]
        if found:
            return found
    return []


def find_item(text, catalog=None):
    """唯一命中才返回商品；找不到或命中多款都返回 None（交给人工）。"""
    found = find_items(text, catalog)
    return found[0][0] if len(found) == 1 else None


# ─────────────────────────────────────────────── 询盘解析（规则，不调模型）
_QTY = re.compile(r"(\d[\d,]*)\s*(?:pcs?|pieces?|units?|sets?|个|件|套|条|双|箱|只)", re.I)
_QTY_LOOSE = re.compile(r"\b(\d{2,7})\b")
_PORT = re.compile(r"\b(ningbo|yiwu|shanghai|shenzhen|guangzhou|qingdao|xiamen|tianjin)\b"
                   r"|(宁波|义乌|上海|深圳|广州|青岛|厦门|天津)", re.I)
_PORT_CN = {"宁波": "Ningbo", "义乌": "Yiwu", "上海": "Shanghai", "深圳": "Shenzhen", "广州": "Guangzhou",
            "青岛": "Qingdao", "厦门": "Xiamen", "天津": "Tianjin"}
_INCOTERM = re.compile(r"(?<![A-Za-z])(fob|cif|cfr|exw|fca|dap|ddp)(?![A-Za-z])", re.I)
_INCOTERM_CN = {"离岸价": "FOB", "到岸价": "CIF", "出厂价": "EXW"}


def parse_qty(text):
    """先找带单位的数量（5,000 pcs / 300件），没有再找 2–7 位裸数字；抽不到返回 0。"""
    text = text or ""
    m = _QTY.search(text.replace(",", ""))
    if m:
        return int(m.group(1))
    m = _QTY_LOOSE.search(text)
    return int(m.group(1)) if m else 0


def normalize_port(port):
    if port is None or not str(port).strip():
        return None
    s = str(port).strip()
    return _PORT_CN.get(s) or s[:1].upper() + s[1:].lower()


def parse_port(text):
    m = _PORT.search(text or "")
    if not m:
        return None
    return normalize_port(m.group(1) or m.group(2))


def parse_incoterm(text):
    text = text or ""
    m = _INCOTERM.search(text)
    if m:
        return m.group(1).upper()
    for cn, term in _INCOTERM_CN.items():
        if cn in text:
            return term
    return None


# ─────────────────────────────────────────────── 汇率（F20 市场数据）
def fx_snapshot(fx, data_version=None, source_file=None):
    """把一条汇率记录规整成快照格式。缺来源、缺日期、汇率不为正，一律拒绝。"""
    if not isinstance(fx, dict):
        raise FxError("汇率必须是对象")
    pair = str(fx.get("pair", "")).upper().replace(" ", "")
    if not re.fullmatch(r"[A-Z]{3}/[A-Z]{3}", pair):
        raise FxError(f"汇率币种对格式不对：{fx.get('pair')!r}")
    rate = _num(fx.get("rate"), "汇率", FxError)
    if rate <= 0:
        raise FxError("汇率必须大于 0")
    as_of = _day(fx.get("as_of") or fx.get("date"), "汇率日期", FxError).isoformat()
    src = fx.get("source") if isinstance(fx.get("source"), dict) else {}
    if not str(src.get("name") or "").strip():
        raise FxError("汇率缺来源名称，不能用")
    base, quote_ccy = pair.split("/")
    return {"pair": pair, "base": base, "quote": quote_ccy, "rate": format(rate, "f"),
            "display": fx.get("display") or f"1 {base} = {rate} {quote_ccy}", "as_of": as_of,
            "source": {k: src.get(k) for k in ("name", "url", "date", "kind")},
            "data_version": fx.get("data_version", data_version), "source_file": fx.get("source_file", source_file)}


def load_fx(pair, markets_path=DEFAULT_MARKETS_PATH):
    """从 F20 markets.json 读一个币种对（如 USD/CNY）。同一币种对有多条时取日期最新的。"""
    want = str(pair or "").upper().replace(" ", "")
    data = _read_json(markets_path, FxError, "市场数据")
    rows = [m["fx"] for m in data.get("markets") or []
            if isinstance(m, dict) and isinstance(m.get("fx"), dict)
            and str(m["fx"].get("pair", "")).upper().replace(" ", "") == want]
    if not rows:
        raise FxError(f"市场数据里没有 {want} 汇率")
    best = max(rows, key=lambda f: str(f.get("date") or ""))
    return fx_snapshot(best, data_version=data.get("version"), source_file=_label(markets_path))


# ─────────────────────────────────────────────── 目的国税费（只展示）
_DEST_ALIASES = {"usa": "US", "u.s.": "US", "u.s.a.": "US", "america": "US", "united states of america": "US",
                 "britain": "UK", "great britain": "UK", "england": "UK", "gb": "UK", "europe": "EU", "欧洲": "EU"}


def tax_context(destination, markets_path=DEFAULT_MARKETS_PATH):
    """目的国的税费条目，原样取自 F20（带来源和日期）。只展示，不参与任何计算；取不到就标「未查询」。"""
    ctx = {"status": "未查询", "display_only": True, "note": "税费只作展示，不参与报价计算",
           "input": str(destination).strip() if destination else None, "market": None, "country": None,
           "nameZh": None, "as_of": None, "data_version": None, "source_file": None, "facts": [], "reason": None}
    if not ctx["input"]:
        ctx["reason"] = "未提供目的国"
        return ctx
    try:
        data = _read_json(markets_path, QuoteError, "市场数据")
    except QuoteError as e:
        ctx["reason"] = str(e)
        return ctx
    key = ctx["input"].lower()
    markets = {m.get("id"): m for m in data.get("markets") or [] if isinstance(m, dict)}
    members = data.get("euMembers") or {}
    member_name = next((c for c, v in members.items() if key in (c.lower(), str(v.get("nameZh", "")).lower())), None)
    if member_name:
        market_id = members[member_name].get("market")
    else:
        market_id = next((mid for mid, m in markets.items()
                          if key in (str(mid).lower(), str(m.get("country") or "").lower(), str(m.get("nameZh") or "").lower())),
                         _DEST_ALIASES.get(key))
    market = markets.get(market_id)
    if not market:
        ctx["reason"] = "F20 市场数据未收录该目的地"
        return ctx
    facts = []
    for f in market.get("facts") or []:
        if f.get("topic") in TAX_TOPICS and not (member_name and f.get("topic") == "增值税"):
            facts.append({k: copy.deepcopy(f.get(k)) for k in ("topic", "label", "value", "note", "sources")})
    if member_name:
        m = members[member_name]
        facts.insert(0, {"topic": "增值税", "label": f"{m.get('nameZh', member_name)}增值税标准税率",
                         "value": f"{m.get('vatStandard')}%",
                         "note": "进口环节按（完税价格 + 关税）计征，B2B 买家通常可以抵扣。",
                         "sources": [copy.deepcopy(data.get("euVatSource"))]})
    ctx.update(status="已查询", market=market_id, country=member_name or market.get("country"),
               nameZh=members[member_name].get("nameZh") if member_name else market.get("nameZh"),
               as_of=market.get("asOf"), data_version=data.get("version"), source_file=_label(markets_path),
               facts=facts, reason=None if facts else "F20 该市场暂无税费条目")
    return ctx


# ─────────────────────────────────────────────── 计算（纯函数，不读文件）
def moq_of(item, params):
    return int(item.get("moq_fob") or params["moq_fob"])


def _unit_price(item, qty, ccy, params, rate, quant, moq):
    """单价：SKU 自带该币种 FOB 阶梯价就用它；否则 拿货价 × 加价系数 × 数量档系数 ÷ 汇率。
    返回 (单价, 未取整值, 档位, 算式) 或 None（SKU 有阶梯价但没有这个币种）。"""
    uz, ue = item.get("unit") or "件", item.get("unit_en") or "pcs"
    tiers = item.get("fob_tiers")
    if tiers:
        rows = tiers.get(ccy)
        if not rows:
            return None
        rows = sorted(rows, key=lambda r: r["min"])
        best = rows[0]
        for r in rows:
            if qty >= r["min"]:
                best = r
        raw = Decimal(str(best["price"]))
        unit = raw.quantize(quant, rounding=ROUND_HALF_UP)
        tier = {"source": "sku.fob_tiers", "min_qty": best["min"], "factor": None,
                "label": f"{best['min']:,}+ {ue}", "label_zh": f"{best['min']:,} {uz}起"}
        formula = f"该款自带 {ccy} FOB 阶梯价：{best['min']:,} {uz}起 {ccy} {raw} → 单价 {ccy} {unit}"
        return unit, raw, tier, formula
    trade = Decimal(str(item["trade_price_cny"]))
    uplift = Decimal(str(params["fob_uplift"]))
    factor, min_qty = Decimal(1), moq
    for n, f in params["tier_discounts"]:
        if qty >= n:
            factor, min_qty = Decimal(str(f)), n
    raw = trade * uplift * factor / rate
    unit = raw.quantize(quant, rounding=ROUND_HALF_UP)
    tier = {"source": "params.tier_discounts", "min_qty": min_qty, "factor": format(factor, "f"),
            "label": f"{min_qty:,}+ {ue}", "label_zh": f"{min_qty:,} {uz}起"}
    basis = "成本合计" if item.get("price_basis") == "cost" else "拿货价"
    formula = (f"单价 = {basis} {trade} 元 × 加价系数 {uplift} × 数量档系数 {factor}（{min_qty:,} {uz}起）"
               f" ÷ 汇率 {rate} = {raw.quantize(Decimal('1e-6'))}… → ROUND_HALF_UP 保留 {-quant.as_tuple().exponent} 位 = {ccy} {unit}")
    return unit, raw, tier, formula


def _lead(qty_basis, params):
    """交期按数量档：数量 ≤ 上限取该档天数；最后一档上限为 null（validate_params 保证）。"""
    prev = None
    for cap, days in params["lead_time"]:
        if cap is None:
            return days, (f"数量 > {prev:,} 件 → {days} 天" if prev else f"任何数量 → {days} 天")
        if qty_basis <= cap:
            return days, f"数量 ≤ {cap:,} 件 → {days} 天"
        prev = cap
    raise ParamsError("lead_time 最后一档必须是 null")


def _build(inputs, lookup, item, params, fx, fx_error, tax):
    with localcontext(_CTX):
        return _build_inner(inputs, lookup, item, params, fx, fx_error, tax)


def _build_inner(inputs, lookup, item, params, fx, fx_error, tax):
    issues = []

    def add(code, msg):
        issues.append({"code": code, "msg": msg})

    quoted_on = _day(inputs["quoted_on"], "报价日")
    places = params["rounding"]["unit_price"]["places"]
    quant = Decimal(f"1e-{places}")
    phash = params_hash(params)
    vf, vt = _day(params["valid_from"], "valid_from"), _day(params["valid_to"], "valid_to")

    # 1 款
    if not lookup["matched"]:
        add("unknown_item", f"目录里找不到「{lookup['query']}」，请人工确认款号")
    elif len(lookup["matched"]) > 1:
        add("ambiguous_item", f"「{lookup['query']}」同时命中 {'、'.join(lookup['matched'])}，请先和买家确认是哪一款")
    elif item and item.get("blockers"):
        add("item_blocked", f"{item['sku']} 不能生成确定报价：{'；'.join(item['blockers'])}。请商品或成本负责人补齐后重新导入")
    uz = (item or {}).get("unit") or "件"
    # 2 数量
    qty = inputs["quantity"]
    qty_ok = _is_int(qty, 1)
    if not qty_ok:
        add("missing_quantity", "缺少有效数量：数量决定价格档位，先问买家要多少件")
    # 3 贸易术语
    incoterm = (inputs["incoterm"] or "").upper() or None
    if incoterm not in params["incoterms"]:
        add("incoterm_unsupported", f"系统只按 {'/'.join(params['incoterms'])} 计算；{incoterm or '未写贸易术语'} "
                                    f"需要目的港、柜型等条件，转人工确认后再报，不估价")
    # 4 港口
    port = normalize_port(inputs["port"])
    port_defaulted = port is None
    if port_defaulted:
        port = params["default_port"]
    if port not in params["ports"]:
        add("port_unsupported", f"起运港 {port} 不在参数允许的港口（{', '.join(params['ports'])}）里，转人工")
    # 5 币种
    ccy = (inputs["currency"] or params["currency"]).upper()
    if ccy not in (params.get("currencies") or [params["currency"]]):
        add("currency_unsupported", f"参数不支持用 {ccy} 报价，转人工")
    pair = f"{ccy}/CNY"
    # 6 参数有效期
    if not (vf <= quoted_on <= vt):
        add("params_out_of_window", f"参数 {params['version']} 的有效期是 {vf} 至 {vt}，报价日 {quoted_on} 不在期内，需要新版参数")
    # 7 汇率
    fx_view = None
    if fx is None:
        add("fx_unavailable", f"取不到 {pair} 汇率（{fx_error or '未提供'}），不能报价")
    else:
        as_of = _day(fx["as_of"], "汇率日期")
        age = (quoted_on - as_of).days
        max_age = params["fx_max_age_days"]
        fx_view = dict(fx, age_days=age, max_age_days=max_age, stale=age > max_age,
                       direction=f"{fx['pair']} = {fx['rate']}：1 {fx['base']} 兑 {fx['rate']} {fx['quote']}；"
                                 f"人民币价 ÷ {fx['rate']} = {fx['base']} 价")
        if fx["pair"] != pair:
            add("fx_pair_mismatch", f"汇率币种对是 {fx['pair']}，报价需要 {pair}，不能混用")
        elif age < 0:
            add("fx_future_dated", f"汇率日期 {as_of} 晚于报价日 {quoted_on}，请核对汇率来源")
        elif age > max_age:
            add("fx_stale", f"汇率是 {as_of} 的，距报价日 {age} 天，超过 {max_age} 天上限："
                            f"请刷新汇率重算，或由人工明确确认汇率风险后再用")

    # 8 价格（只有不需要人工时才算）
    moq = moq_of(item, params) if item else params["moq_fob"]
    unit = raw = tier = formula = None
    if item and not {i["code"] for i in issues} & _HUMAN_CODES:
        got = _unit_price(item, qty, ccy, params, Decimal(fx["rate"]), quant, moq)
        if got is None:
            add("tiers_currency_missing", f"{item['sku']} 的 FOB 阶梯价没有 {ccy} 档（只有 "
                                          f"{'、'.join(sorted(item['fob_tiers']))}），换币种要人工定价")
        else:
            unit, raw, tier, formula = got
            mm = params.get("min_margin")
            if mm is not None and item.get("price_basis") == "cost" and not item.get("fob_tiers"):
                cost = Decimal(str(item["trade_price_cny"]))
                floor = cost * (1 + Decimal(str(mm)))
                got_cny = unit * Decimal(fx["rate"])
                if got_cny < floor:
                    add("below_margin", f"{qty:,} {uz}这一档单价 {ccy} {unit} 折合人民币 {got_cny.quantize(Decimal('0.01'))} 元，"
                                        f"低于成本合计 {cost} 元 ×（1 + 毛利下限 {mm}）= {floor.quantize(Decimal('0.01'))} 元："
                                        f"超出业务员权限，需要有价格审批权限的人决定")
    moq_ok = (qty >= moq) if (item and qty_ok) else None
    if moq_ok is False:
        add("below_moq", f"{qty:,} {uz}低于起订量 {moq:,} {uz}：可以先走样品单，或按起订量报")

    codes = {i["code"] for i in issues}
    if codes & _HUMAN_CODES:
        status = "needs_human"
    elif "below_moq" in codes:
        status = "below_moq"
    elif "fx_stale" in codes:
        status = "fx_stale"
    else:
        status = "draft"

    total = moq_option = lead_days = lead_rule = valid_until = None
    if status == "needs_human":
        unit = raw = tier = formula = None
    else:
        own_lead = item.get("lead_time")
        lead_days, lead_rule = _lead(max(qty, moq), {"lead_time": own_lead} if own_lead else params)
        if own_lead:
            lead_rule = f"该款交期表：{lead_rule}"
        if status == "below_moq":
            m_unit, _, m_tier, _ = _unit_price(item, moq, ccy, params, Decimal(fx["rate"]), quant, moq)
            moq_option = {"quantity": moq, "unit_price": format(m_unit, "f"), "tier": m_tier,
                          "total": format((m_unit * moq).quantize(quant, rounding=ROUND_HALF_UP), "f")}
        else:
            total = (unit * qty).quantize(quant, rounding=ROUND_HALF_UP)
            valid_until = min(quoted_on + timedelta(days=params["quote_valid_days"]), vt).isoformat()

    sample_fee = _num(params["sample_fee"], "sample_fee").quantize(quant, rounding=ROUND_HALF_UP)
    credited, courier, terms_zh, terms_en = _sample_terms(params)
    sample = {"fee": format(sample_fee, "f"), "currency": params["sample_fee_currency"],
              "lead_days": params["sample_lead_days"], "credited_on_order": credited, "courier_paid_by": courier,
              "note": terms_zh, "note_en": terms_en}
    demo = bool(item and item.get("demo"))

    # 9 中文说明
    ex = []
    if item:
        ex.append(f"款：{item['sku']} {item['name']}（按{lookup['how']}找到{'；演示商品，虚构' if demo else ''}）")
    if qty_ok and item:
        ex.append(f"数量 {qty:,} {uz}；起订量 {moq:,} {uz}（{'该款单独设定' if item.get('moq_fob') else '参数默认'}）："
                  f"{'满足' if moq_ok else '不满足'}")
    if item and item.get("cost_breakdown") and status != "needs_human":
        parts = " + ".join(f"{k} {v}" for k, v in item["cost_breakdown"].items())
        ex.append(f"成本明细（{item.get('cost_version') or '未标版本'}，内部数据不外发）：{parts} = {item['trade_price_cny']} 元/{uz}")
    if formula:
        ex.append(formula)
    if total is not None:
        ex.append(f"合计 = {unit} × {qty:,} = {ccy} {_fmt(total, places)}")
    if moq_option:
        ex.append(f"按起订量 {moq:,} {uz}报：单价 {ccy} {moq_option['unit_price']}，合计 {ccy} {_fmt(moq_option['total'], places)}")
    if status != "needs_human":
        ex.append(f"贸易条件 {incoterm} {port}" + ("（买家没指定港口，按默认港口报，其他港口也可以）" if port_defaulted else ""))
        ex.append(f"交期约 {lead_days} 天（{lead_rule}"
                  f"{f'，按起订量 {moq:,} {uz}估' if moq_ok is False else ''}），定金到账且样品/图稿确认后起算，不承诺具体日期")
    ex.append(f"打样：样品费 {sample['currency']} {sample['fee']}/件，{sample['lead_days']} 天出样，{sample['note']}（来自参数 sample_terms）")
    if fx_view:
        ex.append(f"汇率：{fx_view['display']}（{fx_view['source']['name']}，{fx_view['as_of']}，"
                  f"距报价日 {fx_view['age_days']} 天，上限 {fx_view['max_age_days']} 天）")
    ex.append(f"参数：{params['version']}，审批：{params['approver']}，有效期 {vf} 至 {vt}，参数哈希 {phash[:12]}")
    if tax["status"] == "已查询":
        ex.append(f"目的国税费（只展示，不进价格）：{tax['nameZh'] or tax['market']} {len(tax['facts'])} 条，"
                  f"F20 资料版本 {tax['data_version']}")
    else:
        ex.append(f"目的国税费：未查询（{tax['reason']}）")
    if valid_until:
        ex.append(f"报价有效至 {valid_until}（报价日 + {params['quote_valid_days']} 天，且不超过参数有效期）")
    for i in issues:
        ex.append(f"需要处理：{i['msg']}")

    snapshot_hash = _sha({"inputs": inputs, "lookup": lookup, "item": item, "params_hash": phash,
                          "fx": fx, "fx_error": fx_error, "tax_context": tax})
    return {
        "schema": SCHEMA,
        "inquiry_id": inputs["inquiry_id"],
        "quote_version": inputs["quote_version"],
        "quote_id": f"{inputs['inquiry_id']}/v{inputs['quote_version']}",
        "status": status,
        "issues": issues,
        "demo": demo,
        "sku": item["sku"] if item else None,
        "name": item["name"] if item else None,
        "name_en": item.get("name_en") if item else None,
        "quantity": qty if qty_ok else None,
        "moq": moq if item else None,
        "moq_ok": moq_ok,
        "unit_zh": uz,
        "unit_en": (item or {}).get("unit_en") or "pcs",
        "unit_en_one": (item or {}).get("unit_en_one") or "pc",
        "created_by": inputs.get("created_by"),
        "incoterm": incoterm,
        "port": port,
        "port_defaulted": port_defaulted,
        "destination": {k: tax[k] for k in ("input", "market", "country", "nameZh")},
        "currency": ccy,
        "unit_price": format(unit, "f") if unit is not None else None,
        "unit_price_raw": format(raw, "f") if raw is not None else None,
        "tier": tier,
        "total": format(total, "f") if total is not None else None,
        "moq_option": moq_option,
        "lead_time_days": lead_days,
        "lead_time_rule": lead_rule,
        "lead_time_basis": "定金到账且样品/图稿确认后起算" if lead_days else None,
        "sample": sample,
        "fx": fx_view,
        "fx_error": fx_error,
        "tax_context": tax,
        "rounding": ROUNDING_TEXT.format(p=places),
        "params": {"version": params["version"], "approver": params["approver"], "demo": bool(params.get("demo")),
                   "valid_from": params["valid_from"], "valid_to": params["valid_to"], "hash": phash,
                   "snapshot": params},
        "quoted_on": quoted_on.isoformat(),
        "valid_until": valid_until,
        "explanation": ex,
        "inputs": inputs,
        "lookup": lookup,
        "item_snapshot": item,
        "snapshot_hash": snapshot_hash,
        "confirmed": False,
        "confirmed_by": None,
        "confirmed_at": None,
        "risk_ack": None,
        "seal": None,
    }


# ─────────────────────────────────────────────── 对外接口
def compute_quote(inquiry_id, query, quantity, *, destination=None, port=None, incoterm="FOB", currency=None,
                  params=None, catalog=None, fx=None, markets_path=DEFAULT_MARKETS_PATH, today=None, quote_version=1,
                  created_by=None):
    """算一版报价草稿。query 是款号 / 品名 / 英文别名 / 中文关键词（或整句询盘）。

    fx 不传时从 F20 markets.json 读「报价币种/CNY」；传入则必须带 pair / rate / date / source.name。
    created_by 传登录账号的标识（不是手填姓名）；传了以后，同一账号不能确认这一版。
    返回的字典本身就是可存盘的快照，recompute(快照) 能得到同样的数字。"""
    if not isinstance(inquiry_id, str) or not inquiry_id.strip():
        raise QuoteError("inquiry_id 不能为空")
    if created_by is not None and (not isinstance(created_by, str) or not created_by.strip()):
        raise QuoteError("created_by 要么不传，要么是登录账号标识")
    if not _is_int(quote_version, 1):
        raise QuoteError("quote_version 必须是 ≥1 的整数")
    p = _params(params)
    cat = _catalog(catalog)
    quoted_on = _day(today or date.today(), "today")
    q_text = str(query or "")
    found = find_items(q_text, cat)
    item = copy.deepcopy(found[0][0]) if len(found) == 1 else None
    lookup = {"query": q_text, "matched": [it["sku"] for it, _ in found], "how": found[0][1] if found else None,
              "catalog_version": cat.get("version")}
    if isinstance(quantity, str) and quantity.strip().isdigit():
        quantity = int(quantity.strip())
    ccy = str(currency or p["currency"]).upper()
    fx_snap, fx_error = None, None
    try:
        fx_snap = fx_snapshot(_json_copy(fx, FxError, "汇率")) if fx is not None else load_fx(f"{ccy}/CNY", markets_path)
    except FxError as e:
        fx_error = str(e)
    inputs = {"inquiry_id": inquiry_id.strip(), "quote_version": quote_version, "query": q_text,
              "quantity": quantity if _is_int(quantity) else None, "incoterm": incoterm,
              "port": port, "currency": currency, "destination": destination, "quoted_on": quoted_on.isoformat()}
    if created_by is not None:
        inputs["created_by"] = created_by.strip()
    inputs = _json_copy(inputs, QuoteError, "报价输入")
    return _build(inputs, lookup, item, p, fx_snap, fx_error, tax_context(destination, markets_path))


def quote_from_text(inquiry_id, text, **kw):
    """整句询盘 → 报价草稿：款、数量、港口、贸易术语用规则抽，抽不到的交给 compute_quote 判。"""
    return compute_quote(inquiry_id, text, parse_qty(text), port=parse_port(text),
                         incoterm=parse_incoterm(text) or "FOB", **kw)


def recompute(snapshot):
    """只用快照里冻结的参数、汇率、商品行和税费上下文重算，不读任何文件。参数哈希对不上直接拒绝。"""
    if not isinstance(snapshot, dict) or snapshot.get("schema") != SCHEMA:
        raise QuoteError("不是 F21 报价快照")
    pblock = snapshot.get("params") or {}
    params = pblock.get("snapshot")
    if not isinstance(params, dict) or params_hash(params) != pblock.get("hash"):
        raise QuoteError("参数快照和记录的参数哈希对不上，快照可能被改过")
    validate_params(copy.deepcopy(params))
    fx = snapshot.get("fx")
    raw_fx = {k: copy.deepcopy(fx.get(k)) for k in _FX_RAW_KEYS} if fx else None
    return _build(copy.deepcopy(snapshot["inputs"]), copy.deepcopy(snapshot["lookup"]),
                  copy.deepcopy(snapshot.get("item_snapshot")), copy.deepcopy(params), raw_fx,
                  snapshot.get("fx_error"), copy.deepcopy(snapshot["tax_context"]))


def verify_quote(quote):
    """重算后逐字段比对，返回不一致的字段名列表；空列表 = 快照可信。"""
    try:
        fresh = recompute(quote)
    except (QuoteError, KeyError, TypeError) as e:
        return [f"无法重算：{e}"]
    diffs = []
    expected = quote.get("computed_status") if quote.get("confirmed") else quote.get("status")
    if fresh["status"] != expected:
        diffs.append("status")
    for k in sorted(set(fresh) | set(quote)):
        if k not in _CONFIRM_KEYS and _canon(fresh.get(k)) != _canon(quote.get(k)):
            diffs.append(k)
    return diffs


def _seal_of(quote):
    return _sha({k: v for k, v in quote.items() if k != "seal"})


def _as_datetime(now):
    if now is None:
        return datetime.now().astimezone()
    if isinstance(now, datetime):
        return now
    if isinstance(now, date):
        return datetime(now.year, now.month, now.day)
    try:
        return datetime.fromisoformat(str(now))
    except ValueError:
        raise QuoteError(f"确认时间格式不对：{now!r}") from None


def confirm_quote(quote, actor, accept_stale_fx=False, *, now=None):
    """业务员确认报价，返回冻结副本（confirmed_by / confirmed_at / seal）。

    只有 draft 能直接确认；fx_stale（或确认时汇率已超龄）必须 accept_stale_fx=True 并记下风险确认；
    below_moq / needs_human 一律拒绝。数字和快照重算对不上（被人改过）也拒绝。"""
    if not isinstance(actor, str) or not actor.strip():
        raise QuoteError("确认人不能为空：报价只能由人确认")
    if not isinstance(quote, dict):
        raise QuoteError("报价必须是 compute_quote 返回的字典")
    if quote.get("confirmed") or quote.get("status") == "confirmed":
        raise QuoteError("这一版已经确认过；要改价请重新计算出新版本")
    creator = (quote.get("inputs") or {}).get("created_by")
    if creator and actor.strip() == creator:
        raise QuoteError("报价创建人不能确认自己的报价：需要另一位有价格审批权限的账号确认")
    st = quote.get("status")
    if st not in ("draft", "fx_stale"):
        raise QuoteError(f"状态 {st} 不能确认：" + "；".join(i["msg"] for i in quote.get("issues") or []))
    diffs = verify_quote(quote)
    if diffs:
        raise QuoteError("报价和快照重算结果不一致，可能被改过：" + "、".join(diffs))
    when = _as_datetime(now)
    day = when.date()
    if day < _day(quote["quoted_on"], "报价日"):
        raise QuoteError("确认时间早于报价日")
    if day > _day(quote["valid_until"], "有效期"):
        raise QuoteError(f"报价已过有效期（{quote['valid_until']}），请重新计算")
    fx = quote["fx"]
    age_now = (day - _day(fx["as_of"], "汇率日期")).days
    stale_now = age_now > fx["max_age_days"]
    if (st == "fx_stale" or stale_now) and not accept_stale_fx:
        raise QuoteError(f"汇率是 {fx['as_of']} 的，到今天已 {age_now} 天，超过 {fx['max_age_days']} 天上限："
                         f"请刷新汇率重算；确实要用旧汇率，需显式确认风险（accept_stale_fx=True）")
    q = copy.deepcopy(quote)
    q.update(computed_status=st, status="confirmed", confirmed=True, confirmed_by=actor.strip(),
             confirmed_at=when.isoformat(timespec="seconds"))
    if st == "fx_stale" or stale_now:
        q["risk_ack"] = {"type": "fx_stale", "accepted_by": actor.strip(), "accepted_at": q["confirmed_at"],
                         "fx_pair": fx["pair"], "fx_as_of": fx["as_of"], "fx_age_days_at_confirm": age_now,
                         "max_age_days": fx["max_age_days"], "note": "汇率超过时效仍按旧汇率报价，由确认人承担汇率风险"}
    q["seal"] = _seal_of(q)
    return q


def is_confirmed(quote):
    try:
        _require_confirmed(quote)
        return True
    except QuoteError:
        return False


def _require_confirmed(quote):
    if not isinstance(quote, dict) or quote.get("status") != "confirmed" or quote.get("confirmed") is not True:
        raise QuoteError("报价还没有经业务员确认，不能外发、不能下单")
    if quote.get("seal") != _seal_of(quote):
        raise QuoteError("已确认报价的封签对不上，内容被改过")
    diffs = verify_quote(quote)
    if diffs:
        raise QuoteError("已确认报价和快照重算不一致：" + "、".join(diffs))


def order_ref(quote, *, today=None):
    """订单只能引用已确认、未过期的报价版本：返回订单要记的引用信息；未确认 / 被改过 / 已过期直接拒绝。"""
    _require_confirmed(quote)
    day = _day(today or date.today(), "today")
    if day > _day(quote["valid_until"], "有效期"):
        raise QuoteError(f"报价已过有效期（{quote['valid_until']}），不能直接转订单：请重新试算并确认新版本")
    keys = ("inquiry_id", "quote_id", "quote_version", "sku", "quantity", "currency", "unit_price", "total",
            "incoterm", "port", "valid_until", "confirmed_by", "confirmed_at", "seal")
    ref = {k: quote[k] for k in keys}
    ref.update(params_version=quote["params"]["version"], params_hash=quote["params"]["hash"])
    return ref


# ─────────────────────────────────────────────── 外发守门
_NUM_RE = r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"
_CODES = "USD|EUR|GBP|CAD|SGD|AUD|HKD|RMB|CNY"
_AMOUNT = re.compile(
    rf"(?P<pre>US\$|C\$|S\$|A\$|HK\$|(?<![A-Za-z])(?:{_CODES})(?![A-Za-z])|\$|€|£|¥|￥)[ \t]*(?P<n1>{_NUM_RE})"
    rf"|(?P<n2>{_NUM_RE})[ \t]*(?P<suf>(?:{_CODES})(?![A-Za-z])|新加坡元|人民币|美元|欧元|英镑|加元|新元|元)", re.I)
_SYMBOL_CCY = {"US$": {"USD"}, "$": {"USD", "CAD", "SGD", "AUD", "HKD"}, "C$": {"CAD"}, "S$": {"SGD"},
               "A$": {"AUD"}, "HK$": {"HKD"}, "€": {"EUR"}, "£": {"GBP"}, "¥": {"CNY"}, "￥": {"CNY"},
               "RMB": {"CNY"}, "元": {"CNY"}, "人民币": {"CNY"}, "美元": {"USD"}, "欧元": {"EUR"},
               "英镑": {"GBP"}, "加元": {"CAD"}, "新加坡元": {"SGD"}, "新元": {"SGD"}}


def extract_amounts(text):
    """找出文本里所有带币种标记的金额（US$4.28 / USD 4.28 / 4.28 美元 / ¥24 …）。"""
    out = []
    for m in _AMOUNT.finditer(text or ""):
        mark = (m.group("pre") or m.group("suf")).upper()
        num = (m.group("n1") or m.group("n2")).replace(",", "")
        out.append({"raw": m.group(0), "value": num, "currencies": sorted(_SYMBOL_CCY.get(mark, {mark}))})
    return out


def price_guard(text, quote):
    """外发草稿里的每个金额都必须等于已确认报价的单价、合计（或样品费），币种也要对。

    返回 {"ok", "reasons", "amounts"}。报价未确认、封签不对，直接不放行。"""
    try:
        _require_confirmed(quote)
    except QuoteError as e:
        return {"ok": False, "reasons": [str(e)], "amounts": []}
    ccy, places = quote["currency"], len(quote["unit_price"].split(".")[-1]) if "." in quote["unit_price"] else 0
    allowed = [("单价", Decimal(quote["unit_price"]), quote["currency"]),
               ("合计", Decimal(quote["total"]), quote["currency"]),
               ("样品费", Decimal(quote["sample"]["fee"]), quote["sample"]["currency"])]
    allowed_text = "、".join(f"{n} {c} {_fmt(v, places)}" for n, v, c in allowed)
    amounts, reasons = extract_amounts(text), []
    for a in amounts:
        v = Decimal(a["value"])
        same_value = [c for _, av, c in allowed if av == v]
        if any(c in a["currencies"] for c in same_value):
            continue
        if same_value:
            reasons.append(f"「{a['raw']}」币种不对：报价币种是 {ccy}")
        else:
            reasons.append(f"「{a['raw']}」不是已确认报价里的金额（允许：{allowed_text}）")
    return {"ok": not reasons, "reasons": reasons, "amounts": amounts}


def quote_sheet_text(quote, lang="en"):
    """已确认报价 → 纯文本报价单，五要素齐全（款号、数量、单价含币种、贸易条件和港口、起订量）。未确认直接拒绝。"""
    if lang not in ("en", "zh"):
        raise ValueError("lang 只支持 en / zh")
    _require_confirmed(quote)
    q, ccy = quote, quote["currency"]
    places = len(q["unit_price"].split(".")[-1]) if "." in q["unit_price"] else 0
    unit, total, fx = _fmt(q["unit_price"], places), _fmt(q["total"], places), q["fx"]
    rate = f"{Decimal(fx['rate']):.4f}"
    demo = q["demo"] or q["params"]["demo"]
    s = q["sample"]
    if lang == "en":
        lines = (["*** DEMO DATA: fictional item and parameters, not a real offer ***"] if demo else []) + [
            "QUOTATION",
            f"Ref: {q['quote_id']} | Date: {q['quoted_on']} | Valid until: {q['valid_until']}",
            f"Item: {q['sku']} {q['name_en'] or q['name']}",
            f"Quantity: {q['quantity']:,} {q['unit_en']}",
            f"Unit price: {ccy} {unit} / {q['unit_en_one']} ({q['tier']['label']} tier)",
            f"Trade term: {q['incoterm']} {q['port']}",
            f"MOQ: {q['moq']:,} {q['unit_en']}",
            f"Total: {ccy} {total}",
            f"Lead time: about {q['lead_time_days']} days after deposit and sample/artwork confirmation",
            f"Sample: {s['currency']} {s['fee']} / pc, ready in {s['lead_days']} days, {s['note_en']}",
            f"FX reference: {fx['pair']} = {rate} ({fx['as_of']})",
        ]
        if q["risk_ack"]:
            lines.append(f"Note: FX reference dated {fx['as_of']} was used after internal review.")
        lines.append("For reference only, subject to final confirmation.")
    else:
        lines = (["【演示数据：虚构商品和参数，不是真实报价】"] if demo else []) + [
            "报价单",
            f"编号：{q['quote_id']} | 日期：{q['quoted_on']} | 有效期至：{q['valid_until']}",
            f"款号：{q['sku']} {q['name']}",
            f"数量：{q['quantity']:,} {q['unit_zh']}",
            f"单价：{ccy} {unit} / {q['unit_zh']}（{q['tier']['label_zh']}档）",
            f"贸易条件：{q['incoterm']} {q['port']}",
            f"起订量：{q['moq']:,} {q['unit_zh']}",
            f"合计：{ccy} {total}",
            f"交期：约 {q['lead_time_days']} 天，定金到账且样品/图稿确认后起算",
            f"样品：{s['currency']} {s['fee']} / 件，{s['lead_days']} 天出样，{s['note']}",
            f"汇率参考：{fx['pair']} = {rate}（{fx['source']['name']}，{fx['as_of']}）",
        ]
        if q["risk_ack"]:
            lines.append(f"注：汇率为 {fx['as_of']} 数据，经内部确认后使用。")
        lines.append("仅供参考，以最终确认为准。")
    return "\n".join(lines)
