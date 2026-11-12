# -*- coding: utf-8 -*-
"""
gate.py — 场景门禁：一批固定输入，锁死期望输出。改完代码跑一遍，全过才算完。

跑法：python tests/gate.py     （全过退出码 0，有一条不过退出码 1）

写法：每个场景一个函数，返回 (是否通过, 出错时给人看的说明)，再用 scenario() 登记。
下面的询盘句子是为测试造的，不是真实询盘。

以后要补的（等规则库和分级写好）：
  - 20–30 封询盘，每封锁定应该判 红 / 黄 / 绿
  - 演示用的那次「绿 → 补一条信息 → 红」必须是这里的一条场景，现场才不会翻车
  - 每条风险结论的来源链接都在检索结果里（引用守门）
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from inquiry import parse as ip
from inquiry import lang

RESULTS = []


def scenario(sid, title, fn):
    try:
        ok, why = fn()
    except Exception as e:
        ok, why = False, f"EXC {e!r}"
    RESULTS.append((sid, title, ok, why))
    print(("PASS" if ok else "FAIL") + f"  {sid}  {title}" + ("" if ok else f"   <- {why}"))


def has(t, *kws): return all(k in t for k in kws)
def hasnt(t, *kws): return all(k not in t for k in kws)


# ── A 解析 ──
def p001():
    r = ip.parse("Hi, we need 5,000 pcs of this model, FOB Ningbo. Please send me a quote.")
    return r == {"qty": 5000, "incoterm": "FOB", "origin_port": "Ningbo", "intent": "quotation"}, r
scenario("p-001", "英文询盘：数量 + FOB + 港口 + 要报价单", p001)

def p002():
    r = ip.parse("这款要300件，从义乌发，离岸价多少")
    return r == {"qty": 300, "incoterm": "FOB", "origin_port": "Yiwu", "intent": "price"}, r
scenario("p-002", "中文询盘：数量 + 离岸价 + 港口", p002)

def p003():
    r = ip.parse("Can you send samples first? What is the lead time for 2000 units?")
    return r["qty"] == 2000 and r["intent"] == "sample", r
scenario("p-003", "同时问样品和交期：样品优先", p003)

def p004():
    r = ip.parse("What is your production time for 800 sets, CIF?")
    return r["qty"] == 800 and r["incoterm"] == "CIF" and r["intent"] == "lead", r
scenario("p-004", "问交期 + CIF", p004)

def p005():
    r = ip.parse("Hello, are you a manufacturer?")
    return r == {"qty": 0, "incoterm": None, "origin_port": None, "intent": None}, r
scenario("p-005", "什么都没提：全空，不乱猜", p005)

def p006():
    r = ip.parse("We need a specific offer for our market.")
    return r["incoterm"] is None and r["intent"] is None, r
scenario("p-006", "specific 里的 cif 不当贸易术语", p006)

def p008():
    r = ip.parse("这款FOB价多少，要1000个")
    return r["incoterm"] == "FOB" and r["intent"] == "price" and r["qty"] == 1000, r
scenario("p-008", "FOB 贴着中文也认", p008)

def p007():
    return ip.parse_qty(None) == 0 and ip.parse_incoterm("") is None and ip.intent(None) is None, "空输入"
scenario("p-007", "空输入不报错", p007)


# ── B 回复语言 ──
def l001():
    inq = "Hello, please quote 500 pcs FOB Shanghai."
    return lang.language_mismatch(inq, "您好，500 件的报价如下，请查收。"), "英文询盘 + 中文回复"
scenario("l-001", "英文询盘出了中文草稿：拦", l001)

def l002():
    inq = "Hello, please quote 500 pcs FOB Shanghai."
    return not lang.language_mismatch(inq, "Thanks for your inquiry. Our quotation is attached."), "英文对英文"
scenario("l-002", "英文询盘出英文草稿：过", l002)

def l003():
    return not lang.language_mismatch("这款300件什么价", "您好，这款的报价如下。"), "中文对中文"
scenario("l-003", "中文询盘出中文草稿：过", l003)

def l004():
    return not lang.language_mismatch("Hello, please quote 500 pcs.", ""), "空回复"
scenario("l-004", "回复为空不算语言错", l004)


n = len(RESULTS); p = sum(1 for r in RESULTS if r[2])
print("\n" + "=" * 56)
print(f"  门禁: {p}/{n} 通过  ->  {'放行' if p == n else '拦截'}")
print("=" * 56)
sys.exit(0 if p == n else 1)
