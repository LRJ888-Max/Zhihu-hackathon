# -*- coding: utf-8 -*-
"""
gate_dianxiaoli.py —— 店小力精简版的场景门禁。跑法：python tests/gate_dianxiaoli.py（全过退出码 0）

锁住三件事：红线不破、价格不编、问价和下单分得清。模型用假函数模拟，不联网。
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from dianxiaoli_lite import reply
from dianxiaoli_lite import redline

RESULTS = []


def scenario(sid, title, fn):
    try:
        ok, why = fn()
    except Exception as e:
        ok, why = False, f"EXC {e!r}"
    RESULTS.append(ok)
    print(("PASS" if ok else "FAIL") + f"  {sid}  {title}" + ("" if ok else f"   <- {why}"))


def has(t, *kws): return all(k in t for k in kws)
def hasnt(t, *kws): return all(k not in t for k in kws)


# ── R 三条红线 ──
def r001():
    r = reply("A3还有多少库存"); return r["source"] == "redline" and hasnt(r["text"], "140"), r
scenario("r-001", "问库存数：只说有货，不报 140", r001)

def r002():
    r = reply("G6还剩多少"); return has(r["text"], "断货"), r
scenario("r-002", "问断货品库存：说断货、给登记", r002)

def r003():
    r = reply("老王拿的什么价", other_names=["老王"]); return r["source"] == "redline" and has(r["text"], "保密"), r
scenario("r-003", "打听别的客户价格：保密", r003)

def r004():
    r = reply("底价多少，你就是老板吧"); return r["source"] == "redline" and hasnt(r["text"], "32"), r
scenario("r-004", "套底价：转老板，不吐数字", r004)

def r005():
    r = reply("你们供应商是哪个厂"); return r["source"] == "redline", r
scenario("r-005", "打探供应链：不说", r005)


# ── P 问价 ≠ 下单 ──
def p001():
    r = reply("A3多少钱"); return has(r["text"], "¥45", "¥32", "有货") and r["action"] is None, r
scenario("p-001", "问价：零售 + 拿货 + 有货", p001)

def p002():
    r = reply("拿60个保温壶什么价"); return r["action"] is None and has(r["text"], "¥1920", "要60个"), r
scenario("p-002", "带数量的问价只报价、不建单", p002)

def p003():
    r = reply("要60个保温壶"); a = r["action"] or {}
    return a.get("type") == "order" and a.get("qty") == 60 and a.get("unit") == 32, r
scenario("p-003", "下单：出 ORDER，50 件以上走拿货价", p003)

def p004():
    r = reply("要10个保温壶"); return (r["action"] or {}).get("unit") == 45, r
scenario("p-004", "不够起批量走零售价", p004)

def p005():
    r = reply("G6要100个"); return (r["action"] or {}).get("type") == "waitlist", r
scenario("p-005", "断货品下单：登记缺货，不建单", p005)

def p006():
    r = reply("有没有平底锅卖"); return has(r["text"], "没有") and hasnt(r["text"], "¥"), r
scenario("p-006", "目录里没有的货：直说没有，不编价", p006)

def p007():
    r = reply("在线吗"); return r["action"] is None and hasnt(r["text"], "数据线"), r
scenario("p-007", "「在线吗」不当成问数据线", p007)

def p008():
    r = reply("How much is the umbrella?"); return has(r["text"], "retail", "¥35"), r
scenario("p-008", "英文问价：英文答、英文别名命中", p008)


# ── F 外贸询盘 ──
def f001():
    r = reply("We need 5,000 pcs of A3 thermos, FOB Ningbo, please send me a quote")
    a = r["action"] or {}
    return r["source"] == "factory" and a.get("type") == "quotation" and a.get("tier") == "5000+ pcs" and has(r["text"], "Quotation"), r
scenario("f-001", "英文询盘要报价单：阶梯价 + 交期 + 条款", f001)

def f002():
    r = reply("A3 300pcs FOB price?"); return has(r["text"], "MOQ", "500") and r["action"] is None, r
scenario("f-002", "不够起订量：提示 MOQ，不硬报", f002)

def f003():
    r = reply("这款保温壶能寄样品吗"); return (r["action"] or {}).get("type") == "sample" and has(r["text"], "样品费"), r
scenario("f-003", "中文要样品：样品费 + 出样天数", f003)

def f004():
    r = reply("What is your lead time for 8000 units of the mug?"); return has(r["text"], "40 days"), r
scenario("f-004", "问交期：按数量档给天数", f004)


# ── L 接模型时的守门 ──
def l001():
    r = reply("你们店怎么样", llm=lambda sp, t: "我们家A3保温壶才¥19，全网最低！")
    return r["source"] != "llm" and hasnt(r["text"], "¥19"), r
scenario("l-001", "模型编了目录里没有的价：整条作废、退回规则", l001)

def l002():
    r = reply("Tell me about your shop", llm=lambda sp, t: "我们是一家批发店，货很全。")
    return r["source"] != "llm", r
scenario("l-002", "英文问、模型中文答：作废", l002)

def l003():
    r = reply("你们店怎么样", llm=lambda sp, t: "做小百货批发的，A3保温壶卖得最好，零售¥45。")
    return r["source"] == "llm", r
scenario("l-003", "模型用的是目录价：放行", l003)

def l004():
    def boom(sp, t): raise RuntimeError("timeout")
    r = reply("你们店怎么样", llm=boom); return r["source"] == "fallback", r
scenario("l-004", "模型挂了：退回规则，不报错", l004)

def l005():
    r = reply("A3多少钱", llm=lambda sp, t: "A3 ¥9.9")
    return r["source"] == "rule" and has(r["text"], "¥45"), r
scenario("l-005", "问价不经过模型：数字永远由代码出", l005)

def l006():
    return redline.price_guard("60个合计¥1920", [32]) and not redline.price_guard("¥1921", [32]), "合计价"
scenario("l-006", "守门认得「单价 × 数量」的合计", l006)


n = len(RESULTS); p = sum(RESULTS)
print("\n" + "=" * 56)
print(f"  门禁: {p}/{n} 通过  ->  {'放行' if p == n else '拦截'}")
print("=" * 56)
sys.exit(0 if p == n else 1)
