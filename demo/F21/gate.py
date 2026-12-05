# -*- coding: utf-8 -*-
"""
gate.py —— F21 报价引擎场景门禁。跑法（在 demo/ 目录）：python -X utf8 F21/gate.py
全过退出码 0，有一条不过退出码 1。

锁住：阶梯边界、起订量、交期档、打样、汇率时效、快照重算、参数哈希、外发金额守门、
未确认不能出报价单 / 不能下单、未知款转人工、演示标记、全程不联网不调模型。
汇率和税费用 fixtures/markets.fixture.json，不依赖 F20 的实时数据；F20 数据存在时额外做一次结构检查。
"""
import ast
import copy
import csv
import decimal
import json
import os
import re
import socket
import sys
import tempfile
from datetime import date, datetime, timedelta

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# ── 不联网：任何建连接的尝试都记下来并失败 ──
NET_ATTEMPTS = []


def _no_net(*a, **k):
    NET_ATTEMPTS.append(a[:1])
    raise OSError("F21 门禁禁止联网")


socket.socket = _no_net
socket.create_connection = _no_net

import quote as Q  # noqa: E402

FIX = os.path.join(HERE, "fixtures", "markets.fixture.json")
F20 = os.path.normpath(os.path.join(HERE, "..", "F20", "markets.json"))
D0 = date(2026, 12, 4)
RESULTS, CHECKS = [], [0]


def A(cond, why=""):
    """断言（不用 assert 语句，python -O 下也照样检查）。"""
    CHECKS[0] += 1
    if not cond:
        raise AssertionError(why)


def scenario(sid, title, fn):
    try:
        fn()
        ok, why = True, ""
    except Exception as e:  # noqa: BLE001
        ok, why = False, f"{e.__class__.__name__}: {e}"
    RESULTS.append(ok)
    print(("PASS" if ok else "FAIL") + f"  {sid}  {title}" + ("" if ok else f"   <- {why}"))


def skip(sid, title, why):
    print(f"SKIP  {sid}  {title}   ({why})")


def cq(query="DEMO-TH01", qty=3000, **kw):
    kw.setdefault("markets_path", FIX)
    kw.setdefault("today", D0)
    return Q.compute_quote(kw.pop("inquiry_id", "INQ-DEMO-001"), query, qty, **kw)


def confirmed(**kw):
    return Q.confirm_quote(cq(**kw), "业务员A", now=datetime(2026, 12, 4, 10, 0))


def raises(fn, *words):
    try:
        fn()
    except Q.QuoteError as e:
        msg = str(e)
        A(all(w in msg for w in words), f"报错信息缺少 {words}：{msg}")
        return msg
    raise AssertionError("应该拒绝但没有拒绝")


# ── T 阶梯价（USD/CNY 6.705，加价 1.22，演示保温杯拿货价 24）──
def t001():
    for qty, unit, factor in ((500, "4.37", "1"), (1999, "4.37", "1"), (2000, "4.28", "0.98"), (4999, "4.28", "0.98"),
                              (5000, "4.15", "0.95"), (9999, "4.15", "0.95"), (10000, "4.02", "0.92")):
        q = cq(qty=qty)
        A(q["status"] == "draft", (qty, q["status"]))
        A(q["unit_price"] == unit and q["tier"]["factor"] == factor, (qty, q["unit_price"], q["tier"]))
scenario("t-001", "阶梯边界：1999/2000、4999/5000、9999/10000 换档", t001)

def t002():
    q = cq(qty=3000)
    A(q["total"] == "12840.00", q["total"])
    A(q["unit_price_raw"].startswith("4.27955"), q["unit_price_raw"])
scenario("t-002", "合计 = 已取整单价 × 数量（4.28 × 3000 = 12840.00）", t002)

def t003():
    q = cq("DEMO-LD04", 300)
    A(q["unit_price"] == "6.80" and q["tier"]["source"] == "sku.fob_tiers", q["tier"])
    A(cq("DEMO-LD04", 999)["unit_price"] == "6.80")
    A(cq("DEMO-LD04", 1000)["unit_price"] == "6.45")
    A(cq("DEMO-LD04", 3000)["unit_price"] == "6.10")
scenario("t-003", "SKU 自带 FOB 阶梯价优先于公式", t003)

def t004():
    p = Q.load_params()
    p["fob_uplift"] = 1
    cat = {"version": "t", "items": [{"sku": "T-1", "name": "测试品", "demo": True, "trade_price_cny": 0.25}]}
    fx = {"pair": "USD/CNY", "rate": 2, "date": "2026-12-04", "source": {"name": "门禁测试汇率"}}
    q = Q.compute_quote("INQ-R", "T-1", 500, params=p, catalog=cat, fx=fx, markets_path=FIX, today=D0)
    A(round(0.125, 2) == 0.12, "前提：浮点 round 是 0.12")
    A(q["unit_price"] == "0.13" and q["total"] == "65.00", (q["unit_price"], q["total"]))
scenario("t-004", "取整：0.125 → 0.13（ROUND_HALF_UP，不是浮点 round 的 0.12）", t004)

def t005():
    q = cq(qty=500, currency="EUR")
    A(q["fx"]["pair"] == "EUR/CNY" and q["fx"]["rate"] == "7.2255", q["fx"])
    A(q["unit_price"] == "4.05" and q["currency"] == "EUR", q["unit_price"])
    A(cq("DEMO-LD04", 1000, currency="EUR")["status"] == "needs_human", "阶梯价没有 EUR 档应转人工")
scenario("t-005", "换币种 EUR：用 EUR/CNY；SKU 阶梯价缺该币种 → 转人工", t005)

def t006():
    ctx = decimal.getcontext()
    old = (ctx.prec, ctx.rounding)
    try:
        ctx.prec, ctx.rounding = 3, decimal.ROUND_DOWN
        q = cq(qty=3000)
    finally:
        ctx.prec, ctx.rounding = old
    A(q["unit_price"] == "4.28" and q["total"] == "12840.00", (q["unit_price"], q["total"]))
scenario("t-006", "调用方改了全局 decimal 精度和取整，结果不变", t006)


# ── M 起订量 ──
def m001():
    q = cq(qty=300)
    A(q["status"] == "below_moq" and q["moq_ok"] is False and q["moq"] == 500, (q["status"], q["moq_ok"]))
    A(q["total"] is None and q["moq_option"]["total"] == "2185.00", q["moq_option"])
    raises(lambda: Q.confirm_quote(q, "业务员A", now=D0), "below_moq")
scenario("m-001", "低于起订量：below_moq，不给合计，给按起订量的方案，不能确认", m001)

def m002():
    q = cq("DEMO-TS02", 800)
    A(q["status"] == "below_moq" and q["moq"] == 1000, (q["status"], q["moq"]))
    A(cq("DEMO-TS02", 1000)["moq_ok"] is True)
scenario("m-002", "该款单独设定的起订量（1000）优先于参数默认（500）", m002)


# ── L 交期 / S 打样 ──
def l001():
    for qty, days in ((1000, 15), (1001, 25), (5000, 25), (5001, 40)):
        A(cq(qty=qty)["lead_time_days"] == days, (qty, days))
    q = cq(qty=300)
    A(q["lead_time_days"] == 15 and "按起订量" in "".join(q["explanation"]), "低于起订量按起订量估")
    A(cq(qty=5001)["lead_time_rule"] == "数量 > 5,000 件 → 40 天", cq(qty=5001)["lead_time_rule"])
scenario("l-001", "交期档：1000/1001、5000/5001 换档，低于起订量按起订量估", l001)

def s001():
    s = cq()["sample"]
    A(s["fee"] == "30.00" and s["currency"] == "USD" and s["lead_days"] == 7, s)
    A("抵扣" in s["note"], s["note"])
scenario("s-001", "打样：样品费 30.00 USD、7 天出样、大货抵扣", s001)

def s002():
    p = Q.load_params()
    p["sample_terms"] = {"credited_on_order": False, "courier_paid_by": "seller"}
    q = Q.confirm_quote(cq(params=p), "业务员A", now=datetime(2026, 12, 4, 10, 0))
    A(q["sample"]["credited_on_order"] is False and q["sample"]["courier_paid_by"] == "seller", q["sample"])
    sheet = Q.quote_sheet_text(q, "en")
    A("not credited" in sheet and "courier at our cost" in sheet, sheet)
    A(Q.params_hash(p) != Q.params_hash(Q.load_params()), "样品条款变了，参数哈希也要变")
    bad = Q.load_params()
    bad["sample_terms"] = {"credited_on_order": "yes", "courier_paid_by": "buyer"}
    raises(lambda: Q.validate_params(bad), "sample_terms")
scenario("s-002", "样品条款来自参数：不抵扣、我方付快递时报价单照写，格式错拒绝", s002)


# ── F 汇率 ──
def f001():
    fx = cq()["fx"]
    A(fx["pair"] == "USD/CNY" and fx["rate"] == "6.705" and fx["as_of"] == "2026-12-04", fx)
    A(fx["source"]["name"] and fx["source"]["url"].startswith("https://"), fx["source"])
    A("1 USD" in fx["direction"] and fx["age_days"] == 0, fx["direction"])
scenario("f-001", "汇率快照：币种对、方向、数值、来源、日期、天数", f001)

def f002():
    A(cq(today=date(2026, 12, 7))["status"] == "draft", "3 天整还算新")
    q = cq(today=date(2026, 12, 8))
    A(q["status"] == "fx_stale" and q["fx"]["stale"] and q["fx"]["age_days"] == 4, (q["status"], q["fx"]["age_days"]))
scenario("f-002", "汇率时效：第 3 天 draft，第 4 天 fx_stale", f002)

def f003():
    q = cq(today=date(2026, 12, 8))
    raises(lambda: Q.confirm_quote(q, "业务员A", now=date(2026, 12, 8)), "accept_stale_fx")
    c = Q.confirm_quote(q, "业务员A", accept_stale_fx=True, now=date(2026, 12, 8))
    A(c["status"] == "confirmed" and c["computed_status"] == "fx_stale", c["status"])
    A(c["risk_ack"]["type"] == "fx_stale" and c["risk_ack"]["accepted_by"] == "业务员A", c["risk_ack"])
scenario("f-003", "汇率过期：不显式确认风险就拒绝；确认后记下谁、何时、几天", f003)

def f004():
    q = cq()
    raises(lambda: Q.confirm_quote(q, "业务员A", now=date(2026, 12, 9)), "accept_stale_fx")
    c = Q.confirm_quote(q, "业务员A", accept_stale_fx=True, now=date(2026, 12, 9))
    A(c["risk_ack"]["fx_age_days_at_confirm"] == 5, c["risk_ack"])
scenario("f-004", "草稿时汇率新、拖到确认时已超龄：同样要显式确认风险", f004)

def f005():
    q = cq(markets_path=os.path.join(HERE, "fixtures", "不存在.json"))
    A(q["status"] == "needs_human" and q["fx"] is None and q["unit_price"] is None, q["status"])
    A(any(i["code"] == "fx_unavailable" for i in q["issues"]), q["issues"])
    fut = {"pair": "USD/CNY", "rate": 6.7, "date": "2026-12-05", "source": {"name": "门禁测试汇率"}}
    A(cq(fx=fut)["status"] == "needs_human", "汇率日期晚于报价日应转人工")
    nosrc = {"pair": "USD/CNY", "rate": 6.7, "date": "2026-12-04", "source": {}}
    A(cq(fx=nosrc)["status"] == "needs_human", "没有来源的汇率不能用")
scenario("f-005", "取不到汇率 / 汇率日期在未来 / 没有来源：转人工，不给价", f005)


# ── P 参数版本与哈希 ──
def p001():
    p = Q.load_params()
    h = Q.params_hash(p)
    A(Q.params_hash(copy.deepcopy(p)) == h and Q.params_hash(dict(reversed(list(p.items())))) == h, "键顺序不影响哈希")
    for key, val in (("fob_uplift", 1.23), ("approver", "某人"), ("fx_max_age_days", 4),
                     ("tier_discounts", [[2000, 0.97], [5000, 0.95], [10000, 0.92]]), ("valid_to", "2027-01-31")):
        p2 = copy.deepcopy(p)
        p2[key] = val
        A(Q.params_hash(p2) != h, f"改了 {key} 哈希应变")
    q = cq()
    A(q["params"]["hash"] == h and q["params"]["version"] == "demo-2026-12", q["params"]["hash"])
    A(q["params"]["approver"] == "演示参数（未经业务审批）", q["params"]["approver"])
scenario("p-001", "参数哈希：任何一个参数变了哈希就变；报价里记版本、审批人、哈希", p001)

def p002():
    A(cq(today=date(2027, 1, 2), fx={"pair": "USD/CNY", "rate": 6.7, "date": "2027-01-02",
                                       "source": {"name": "门禁测试汇率"}})["status"] == "needs_human", "参数过期")
    A(any(i["code"] == "params_out_of_window" for i in cq(today=date(2026, 12, 3))["issues"]), "参数还没生效")
scenario("p-002", "参数有效期外（之前 / 之后）：转人工", p002)

def p003():
    p = Q.load_params()
    bad = copy.deepcopy(p)
    bad["tier_discounts"] = [[2000, 0.95], [5000, 0.98]]
    raises(lambda: Q.validate_params(bad), "不随数量变大")
    bad = copy.deepcopy(p)
    bad["rounding"]["unit_price"]["mode"] = "ROUND_HALF_EVEN"
    raises(lambda: Q.validate_params(bad), "ROUND_HALF_UP")
    bad = copy.deepcopy(p)
    del bad["approver"]
    raises(lambda: Q.validate_params(bad), "approver")
scenario("p-003", "参数守门：阶梯越买越贵 / 换取整方式 / 缺审批人都拒绝", p003)

def p004():
    q = cq()
    A(q["valid_until"] == "2026-12-19", q["valid_until"])
    late = cq(today=date(2026, 12, 20), fx={"pair": "USD/CNY", "rate": 6.705, "date": "2026-12-20",
                                             "source": {"name": "门禁测试汇率"}})
    A(late["valid_until"] == "2026-12-31", late["valid_until"])
    raises(lambda: Q.confirm_quote(q, "业务员A", accept_stale_fx=True, now=date(2026, 12, 20)), "有效期")
scenario("p-004", "报价有效期 = 报价日 + 15 天且不超过参数有效期；过期不能确认", p004)


# ── R 快照重算 ──
def r001():
    q = cq(qty=3000, destination="美国")
    snap = json.loads(json.dumps(q, ensure_ascii=False))
    r = Q.recompute(snap)
    for k in ("unit_price", "total", "tier", "lead_time_days", "valid_until", "snapshot_hash", "fx", "tax_context"):
        A(r[k] == q[k], k)
    A(Q.verify_quote(snap) == [], Q.verify_quote(snap))
scenario("r-001", "快照存盘再读回，重算得到同样的数字和快照哈希", r001)

def r002():
    c = confirmed()
    snap = json.loads(json.dumps(c, ensure_ascii=False))
    A(Q.recompute(snap)["total"] == c["total"] and Q.verify_quote(snap) == [], "已确认报价也能重算")
    bad = copy.deepcopy(snap)
    bad["params"]["snapshot"]["fob_uplift"] = 1.3
    raises(lambda: Q.recompute(bad), "哈希")
scenario("r-002", "已确认报价可重算；偷改参数快照 → 哈希对不上，拒绝重算", r002)

def r003():
    q = cq()
    q["unit_price"] = "3.99"
    A("unit_price" in Q.verify_quote(q), "改价应被发现")
    raises(lambda: Q.confirm_quote(q, "业务员A", now=D0), "不一致")
scenario("r-003", "草稿里的单价被手改 → 和重算不一致，不能确认", r003)


# ── G 外发守门 ──
def g001():
    c = confirmed()
    for text in ("Unit price US$4.28/pc, total USD 12,840.00 FOB Ningbo.",
                 "单价 4.28 美元/件，合计 12840 美元，样品费 USD 30。",
                 "Thanks for your inquiry, we will follow up."):
        g = Q.price_guard(text, c)
        A(g["ok"], (text, g["reasons"]))
scenario("g-001", "外发草稿：金额都等于已确认的单价 / 合计 / 样品费 → 放行", g001)

def g002():
    c = confirmed()
    g = Q.price_guard("Best price for you: US$4.10/pc, total $12,300.", c)
    A(not g["ok"] and len(g["reasons"]) == 2 and "4.10" in g["reasons"][0], g["reasons"])
    A(not Q.price_guard("单价 €4.28", c)["ok"], "币种不对应拦")
    A(not Q.price_guard("我们拿货价才 ¥24", c)["ok"], "人民币成本价外泄应拦")
scenario("g-002", "外发草稿：编出来的价、错币种、成本价外泄 → 拦并给原因", g002)

def g003():
    q = cq()
    g = Q.price_guard("Unit price US$4.28", q)
    A(not g["ok"] and "确认" in g["reasons"][0], g)
    c = confirmed()
    c2 = copy.deepcopy(c)
    c2["total"] = "12000.00"
    A(not Q.price_guard("Total USD 12,000.00", c2)["ok"], "封签被破坏应拦")
scenario("g-003", "未确认报价、封签被改过的报价：守门一律不放行", g003)


# ── Q 报价单 / 订单引用 ──
def q001():
    q = cq()
    raises(lambda: Q.quote_sheet_text(q), "确认")
    raises(lambda: Q.order_ref(q), "确认")
scenario("q-001", "未确认报价：不能出报价单，订单不能引用", q001)

def q002():
    c = confirmed()
    en, zh = Q.quote_sheet_text(c, "en"), Q.quote_sheet_text(c, "zh")
    for w in ("DEMO-TH01", "3,000 pcs", "USD 4.28", "FOB Ningbo", "MOQ: 500 pcs", "subject to final confirmation"):
        A(w in en, w)
    for w in ("DEMO-TH01", "3,000 件", "USD 4.28", "FOB Ningbo", "起订量：500 件", "仅供参考"):
        A(w in zh, w)
    A(Q.price_guard(en, c)["ok"] and Q.price_guard(zh, c)["ok"], "报价单自身要过守门")
    A("拿货价" not in en + zh and "24.0" not in en + zh, "报价单不能带成本价")
scenario("q-002", "报价单五要素齐全（款号/数量/单价币种/FOB 港口/起订量），带「以确认为准」，自己能过守门", q002)

def q003():
    c = confirmed()
    ref = Q.order_ref(c, today=D0)
    A(ref["quote_id"] == "INQ-DEMO-001/v1" and ref["params_hash"] == c["params"]["hash"], ref)
    raises(lambda: Q.confirm_quote(c, "业务员B", now=D0), "已经确认")
    c2 = copy.deepcopy(c)
    c2["unit_price"] = "4.00"
    raises(lambda: Q.quote_sheet_text(c2), "封签")
scenario("q-003", "订单引用已确认版本；不能重复确认；确认后被改 → 报价单拒绝", q003)

def q004():
    raises(lambda: Q.confirm_quote(cq(), "  ", now=D0), "确认人")
scenario("q-004", "确认人为空：拒绝（报价只能由人确认）", q004)


# ── N 转人工 / 查找 ──
def n001():
    q = cq("flying carpet")
    A(q["status"] == "needs_human" and q["unit_price"] is None and q["total"] is None, q["status"])
    A(q["issues"][0]["code"] == "unknown_item", q["issues"])
    A(cq("thermos or tote bag")["issues"][0]["code"] == "ambiguous_item", "命中两款应转人工")
scenario("n-001", "未知款 / 一句话命中两款：needs_human，不给价", n001)

def n002():
    A(cq(qty=0)["status"] == "needs_human" and cq(qty=2.5)["status"] == "needs_human", "数量无效")
    q = cq(incoterm="CIF")
    A(q["status"] == "needs_human" and "柜型" in q["issues"][0]["msg"], q["issues"])
    A(cq(port="Qingdao")["status"] == "needs_human", "未配置的港口")
    A(cq(currency="JPY")["status"] == "needs_human", "未配置的币种")
scenario("n-002", "缺数量 / CIF / 未配置港口 / 未配置币种：转人工，不估价", n002)

def n003():
    A(cq(port="宁波")["port"] == "Ningbo" and cq(port="宁波")["port_defaulted"] is False, "中文港口名")
    q = cq()
    A(q["port"] == "Ningbo" and q["port_defaulted"] is True, "默认港口")
scenario("n-003", "港口：中文名规整成英文；没说港口按默认港口并标出来", n003)

def n004():
    A(Q.find_item("demo-th01")["sku"] == "DEMO-TH01", "货号大小写")
    A(Q.find_item("演示纯棉T恤 要 800 件")["sku"] == "DEMO-TS02", "品名")
    A(Q.find_item("Do you have Tote Bags?")["sku"] == "DEMO-TB03", "英文别名复数")
    A(Q.find_item("台灯多少钱")["sku"] == "DEMO-LD04", "中文关键词")
    A(Q.find_item("lampshade") is None and Q.find_item("") is None, "不乱命中")
scenario("n-004", "查找：货号 / 品名 / 英文别名（含复数）/ 中文关键词", n004)

def n005():
    q = Q.quote_from_text("INQ-T", "We need 5,000 pcs of thermos, FOB Ningbo, please send a quote",
                          markets_path=FIX, today=D0)
    A(q["sku"] == "DEMO-TH01" and q["quantity"] == 5000 and q["unit_price"] == "4.15", (q["sku"], q["quantity"]))
    A(q["port_defaulted"] is False and q["status"] == "draft", q["status"])
scenario("n-005", "整句询盘 → 规则抽款号、数量、港口 → 报价草稿", n005)


# ── X 税费只展示 / 演示标记 / 不调模型 ──
def x001():
    q = cq(destination="美国")
    t = q["tax_context"]
    A(t["status"] == "已查询" and t["market"] == "US" and t["display_only"], t["status"])
    A(len(t["facts"]) == 2 and all(f["topic"] in Q.TAX_TOPICS and f["sources"][0]["date"] for f in t["facts"]), t["facts"])
    A(q["unit_price"] == cq()["unit_price"] and q["total"] == cq()["total"], "税费不能影响价格")
scenario("x-001", "目的国税费：取自市场数据、带来源日期、只展示、不影响价格", x001)

def x002():
    t = cq(destination="德国")["tax_context"]
    A(t["market"] == "EU" and t["facts"][0]["label"] == "德国增值税标准税率", t["facts"][:1])
    A(sum(f["topic"] == "增值税" for f in t["facts"]) == 1, "成员国只留本国增值税")
    for dest in (None, "Atlantis"):
        t = cq(destination=dest)["tax_context"]
        A(t["status"] == "未查询" and t["facts"] == [] and t["reason"], (dest, t))
scenario("x-002", "欧盟成员国换成本国增值税；没给 / 未收录的目的地标「未查询」", x002)

def x003():
    q = cq()
    A(q["demo"] is True and q["params"]["demo"] is True, "演示标记")
    A(all(it["demo"] is True for it in Q.load_catalog()["items"]), "目录每款都标演示")
    A("DEMO DATA" in Q.quote_sheet_text(confirmed()) and "演示数据" in Q.quote_sheet_text(confirmed(), "zh"), "报价单带演示提示")
scenario("x-003", "演示标记：商品、参数、报价单都标明是演示", x003)

def x004():
    src = open(os.path.join(HERE, "quote.py"), encoding="utf-8").read()
    mods = set()
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, ast.Import):
            mods |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            mods.add((node.module or "").split(".")[0])
    A(mods <= {"copy", "hashlib", "json", "os", "re", "datetime", "decimal"}, mods)
    A(not any(w in src.lower() for w in ("openai", "anthropic", "deepseek", "ollama", "urllib", "requests")), "出现模型 / 网络字样")
    A(NET_ATTEMPTS == [], NET_ATTEMPTS)
scenario("x-004", "不调模型、不联网：只导入标准库计算模块，门禁全程零网络尝试", x004)


# ── C 导入的演示目录（data/ 下的 CSV → catalog.import.json，成本口径参数）──
import import_csv as IC  # noqa: E402

COSTP = os.path.join(HERE, "params", "demo-cost-2026-12.json")
ICAT = os.path.join(HERE, "data", "catalog.import.json")
AT = datetime(2026, 12, 4, 10, 0)


def ic(query, qty, **kw):
    kw.setdefault("params", COSTP)
    kw.setdefault("catalog", ICAT)
    return cq(query, qty, **kw)


def _imports(path):
    mods = set()
    for node in ast.walk(ast.parse(open(path, encoding="utf-8").read())):
        if isinstance(node, ast.Import):
            mods |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            mods.add((node.module or "").split(".")[0])
    return mods


def c001():
    cat = IC.import_catalog(IC.DEMO_CATALOG, IC.DEMO_COST, **IC.DEMO_META)
    A(len(cat["items"]) == 12 and cat["demo"] is True and all(it["demo"] for it in cat["items"]), len(cat["items"]))
    blocked = {b["sku"]: b["blockers"] for b in cat["manifest"]["blocked"]}
    A(set(blocked) == {"DEMO-HW02", "DEMO-HT01", "DEMO-HT02", "DEMO-CP02"}, blocked)
    A("待确认" in blocked["DEMO-HW02"][0] and "缺成本" in blocked["DEMO-HT01"][0]
      and blocked["DEMO-HT02"] == ["缺起订量"] and blocked["DEMO-CP02"] == ["缺交期"], blocked)
    A(all(it.get("trade_price_cny") or it.get("blockers") for it in cat["items"]), "没缺口的款都要有成本")
    m = cat["manifest"]
    A(all(len(f["sha256"]) == 64 and f["rows"] > 0 for f in m["files"]) and m["imported_by"] and m["imported_at"]
      and m["effective_from"] == "2026-12-05" and m["change_summary"] and m["warnings"] == [], m)
    A(cat["version"].startswith("import-2026-12-05-"), cat["version"])
    A(json.load(open(ICAT, encoding="utf-8")) == json.loads(IC._dump(cat)), "catalog.import.json 和 CSV 不同步")
    Q.validate_catalog(cat)
scenario("c-001", "导入演示 CSV：12 款，4 款缺口按款记下（未确认 / 缺成本 / 缺起订量 / 缺交期），导入记录齐全，JSON 与 CSV 同步", c001)

def c002():
    cat_rows = list(csv.reader(open(IC.DEMO_CATALOG, encoding="utf-8-sig")))
    cost_rows = list(csv.reader(open(IC.DEMO_COST, encoding="utf-8-sig")))
    ch, cr, kh, kr = cat_rows[0], cat_rows[1:], cost_rows[0], cost_rows[1:]
    lead_i, total_i, pack_i = ch.index("交期表"), kh.index("成本合计"), kh.index("包装费")
    with tempfile.TemporaryDirectory() as d:
        def write(name, head, rows):
            p = os.path.join(d, name)
            with open(p, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                w.writerow(head)
                w.writerows(rows)
            return p

        def bad(cat_r, cost_r, *words, cat_h=ch):
            try:
                IC.import_catalog(write("c.csv", cat_h, cat_r), write("k.csv", kh, cost_r), **IC.DEMO_META)
            except IC.CatalogImportError as e:
                A(all(w in str(e) for w in words), f"{words}：{e}")
                return
            raise AssertionError(f"应该整批拒绝：{words}")

        bad(cr + [cr[0]], kr, "重复")
        k = [list(r) for r in kr]
        k[0][total_i] = "99.99"
        bad(cr, k, "对不上")
        k = [list(r) for r in kr]
        k[0][pack_i] = ""
        bad(cr, k, "不能留空")
        c = [list(r) for r in cr]
        c[0][lead_i] = "1000:15|5000:25"
        bad(c, kr, "交期表")
        bad([r[:-1] for r in cr], kr, "缺列", cat_h=ch[:-1])
        meta = dict(IC.DEMO_META, imported_by=" ")
        try:
            IC.import_catalog(IC.DEMO_CATALOG, IC.DEMO_COST, **meta)
            raise AssertionError("缺导入人应拒绝")
        except IC.CatalogImportError as e:
            A("导入人" in str(e), str(e))
scenario("c-002", "格式错误整批拒绝：款号重复、成本合计对不上、成本明细留空、交期表没有 * 段、缺列、缺导入人", c002)

def c003():
    for sku in ("DEMO-HW02", "DEMO-HT01", "DEMO-HT02", "DEMO-CP02"):
        q = ic(sku, 1000)
        A(q["status"] == "needs_human" and q["unit_price"] is None and q["total"] is None, (sku, q["status"]))
        A("item_blocked" in {i["code"] for i in q["issues"]}, (sku, q["issues"]))
        raises(lambda: Q.confirm_quote(q, "审批人B", now=AT), "不能确认")
scenario("c-003", "有缺口的款：转人工、不给任何价格、不能确认", c003)

def c004():
    q = ic("DEMO-SK01", 1200)
    A(q["status"] == "draft" and q["unit_price"] == "2.61" and q["total"] == "3132.00", (q["unit_price"], q["total"]))
    A(q["unit_zh"] == "打" and q["tier"]["label_zh"] == "100 打起", q["tier"])
    ex = "\n".join(q["explanation"])
    A("成本合计 15.2 元" in ex and "成本明细（成本_演示_2026-12-05.csv" in ex, ex)
    c = Q.confirm_quote(q, "审批人B", now=AT)
    zh, en = Q.quote_sheet_text(c, "zh"), Q.quote_sheet_text(c, "en")
    A("数量：1,200 打" in zh and "USD 2.61 / 打" in zh and "1,200 dozens" in en and "/ dozen" in en, zh)
    A(not any(w in zh + en for w in ("15.2", "13.2", "成本", "采购")), "报价单不能带成本")
    A(Q.verify_quote(c) == [] and Q.price_guard(zh, c)["ok"], "快照重算、报价单过守门")
scenario("c-004", "成本口径：单价 = 成本合计 × 利润系数 × 档位 ÷ 汇率；计价单位（打）进报价单；报价单不带成本", c004)

def c005():
    q = ic("DEMO-CP01", 10000)
    A(q["status"] == "needs_human" and q["unit_price"] is None, q["status"])
    msg = next(i["msg"] for i in q["issues"] if i["code"] == "below_margin")
    A("毛利下限" in msg and "审批" in msg, msg)
    A(ic("DEMO-CP01", 5000)["status"] == "draft", "5000 件档毛利够")
    p = Q.load_params(COSTP)
    p.pop("min_margin")
    A(ic("DEMO-CP01", 10000, params=p)["status"] == "draft", "不设毛利下限时不拦")
    A(ic("DEMO-YG01", 3000)["status"] == "draft", "自带阶梯价的款不按成本拦")
scenario("c-005", "毛利下限：大单档跌破下限 → 不给价、转有审批权限的人；不设下限不拦", c005)

def c006():
    q = ic("DEMO-BL01", 6000)
    A(q["lead_time_days"] == 40 and q["lead_time_rule"].startswith("该款交期表"), q["lead_time_rule"])
    A(ic("DEMO-BL01", 800)["lead_time_days"] == 20 and ic("DEMO-SK03", 300)["lead_time_days"] == 30, "单款交期")
    A(cq()["lead_time_rule"].startswith("数量"), "没有单款交期表时用参数交期")
scenario("c-006", "单款交期表优先于参数交期", c006)

def c007():
    q = ic("DEMO-YG01", 1000, currency="EUR")
    A(q["status"] == "needs_human" and "tiers_currency_missing" in {i["code"] for i in q["issues"]}, q["issues"])
    q = ic("DEMO-YG01", 1000)
    A(q["unit_price"] == "7.50" and q["tier"]["label_zh"] == "1,000 套起", q["tier"])
scenario("c-007", "自带美元阶梯价的款：按阶梯取价；换欧元报价转人工，不换算", c007)

def c008():
    banned = re.compile(r"Lifong|立丰|Lolawe|店小力|dianxiaoli|美辉|F30", re.I)
    for name in sorted(os.listdir(os.path.join(HERE, "data"))):
        A(not banned.search(open(os.path.join(HERE, "data", name), encoding="utf-8-sig").read()), f"{name} 出现不该出现的名字")
    cat = json.load(open(ICAT, encoding="utf-8"))
    A(all(it["sku"].startswith("DEMO-") and it["name"].startswith("演示") for it in cat["items"]), "款号、品名都要标演示")
    A(_imports(os.path.join(HERE, "import_csv.py")) <= {"csv", "hashlib", "io", "json", "os", "re", "sys", "decimal", "quote"},
      "导入脚本只用标准库")
scenario("c-008", "演示数据自检：不出现真实客户或项目名，款号和品名都标演示；导入脚本只用标准库", c008)


# ── A 创建人与审批人分开 / 过期报价不能转订单 / 毛利下限参数 ──
def a001():
    q = cq(created_by="acct-sales-01")
    A(q["created_by"] == "acct-sales-01" and q["inputs"]["created_by"] == "acct-sales-01", q["created_by"])
    raises(lambda: Q.confirm_quote(q, "acct-sales-01", now=AT), "创建人")
    c = Q.confirm_quote(q, "acct-approver-02", now=AT)
    A(c["confirmed_by"] == "acct-approver-02" and Q.verify_quote(c) == [], c["confirmed_by"])
    A(cq()["created_by"] is None and "created_by" not in cq()["inputs"], "不传就不记，旧快照不变")
    raises(lambda: cq(created_by="  "), "created_by")
scenario("a-001", "创建人不能确认自己的报价；另一账号可以；创建人进快照", a001)

def a002():
    c = confirmed()
    vu = date.fromisoformat(c["valid_until"])
    A(Q.order_ref(c, today=vu)["quote_id"] == c["quote_id"], "有效期最后一天还能转订单")
    raises(lambda: Q.order_ref(c, today=vu + timedelta(days=1)), "有效期", "转订单")
scenario("a-002", "报价过了有效期不能直接转订单", a002)

def a003():
    p = Q.load_params(COSTP)
    for bad in (-0.01, 1, "x", True):
        try:
            Q.validate_params(dict(p, min_margin=bad))
        except Q.ParamsError as e:
            A("min_margin" in str(e), str(e))
            continue
        raise AssertionError(f"min_margin={bad!r} 应该拒绝")
scenario("a-003", "参数守门：毛利下限必须在 [0, 1) 内", a003)


# ── 可选：F20 真实市场数据存在时做结构检查 ──
if os.path.exists(F20):
    def o001():
        fx = Q.load_fx("USD/CNY", F20)
        A(fx["pair"] == "USD/CNY" and float(fx["rate"]) > 0, fx)
        A(fx["source"]["name"] and fx["as_of"], fx)
        t = Q.tax_context("美国", F20)
        A(t["status"] == "已查询" and t["facts"] and all(f["sources"] for f in t["facts"]), t["status"])
    scenario("o-001", "F20 markets.json：能读到 USD/CNY 汇率和美国税费条目（带来源）", o001)
else:
    skip("o-001", "F20 markets.json 结构检查", "F20/markets.json 不存在")


n, p = len(RESULTS), sum(RESULTS)
print("\n" + "=" * 60)
print(f"  F21 报价门禁: {p}/{n} 场景通过（断言 {CHECKS[0]} 条）  ->  {'放行' if p == n else '拦截'}")
print("=" * 60)
sys.exit(0 if p == n else 1)
