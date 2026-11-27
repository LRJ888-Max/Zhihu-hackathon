# -*- coding: utf-8 -*-
"""
engine.py —— 买家对话主流程：规则先判，模型后说，守门最后查，挂了退回规则。

  1. 红线（库存数 / 别人的价 / 底价成本）→ 直接回成品话术，不进模型
  2. 外贸询盘（FOB / CIF / 样品 / 报价单 / 交期）→ factory.reply，数字全由代码算
  3. 问价 → 报零售 + 拿货价 + 有没有货，不建单（「拿60个什么价」只是问）
  4. 下单（「要60个」）→ 出 ORDER 动作；断货 → WAITLIST
  5. 其余：有模型就交给模型，回来过 price_guard，不过就退回规则；没模型就给规则兜底话

返回 {"text": 回复, "action": 动作或 None, "source": "redline"/"factory"/"rule"/"llm"/"fallback"}
"""
import re

from inquiry import lang
from . import catalog as cg
from . import factory
from . import redline
from .prompt import SYSTEM_PROMPT, knowledge_lines

PRICE_Q = ("什么价", "多少钱", "怎么卖", "什么价格", "价格", "啥价", "how much", "price")
ORDER_Q = ("要", "来", "拿", "订", "下单", "order", "take", "want", "need")
_QTY = re.compile(r"(\d+)\s*(?:个|件|套|条|双|箱|只|pcs?|pieces?|units?)?", re.I)


def _is_en(text):
    return lang.latin_heavy(text)


def _qty(text, item):
    t = text or ""
    if item:
        t = re.sub(re.escape(item["sku"]), " ", t, flags=re.I)
        t = t.replace(item["name"], " ")
    m = _QTY.search(t)
    return int(m.group(1)) if m else 0


def _out(text, source, action=None):
    return {"text": text, "action": action, "source": source}


def _price_text(item, en):
    w = cg.stock_word(item, en)
    if en:
        return f"{item['name']}: retail ¥{item['retail']}, wholesale ¥{item['trade']} from {cg.MOQ}pcs. {w.capitalize()}. How many do you need?"
    return f"{item['name']} 零售¥{item['retail']}，{cg.MOQ}件起走拿货价¥{item['trade']}，{w}。要几件？"


def _rule(text, catalog, item, en):
    """不靠模型的回复。"""
    low = (text or "").lower()
    qty = _qty(text, item)
    if item and any(k in low for k in PRICE_Q):
        if qty:
            unit = item["trade"] if qty >= cg.MOQ else item["retail"]
            total = round(unit * qty, 2)
            if en:
                return _out(f"{qty} pcs of {item['name']}: ¥{unit}/pc, ¥{total} in total. "
                            f"Say \"I'll take {qty}\" and I'll log the order.", "rule")
            return _out(f"{item['name']} {qty}件 单价¥{unit}，合计¥{total}。要的话说「要{qty}个」我给您记单。", "rule")
        return _out(_price_text(item, en), "rule")
    if item and qty and any(k in low for k in ORDER_Q):
        if item.get("stock", 0) <= 0:
            return _out((f"{item['name']} is out of stock. I've put you on the waitlist for {qty} pcs." if en else
                         f"{item['name']} 断货了，给您登记 {qty} 件，到货第一时间叫您。"),
                        "rule", {"type": "waitlist", "sku": item["sku"], "qty": qty})
        unit = item["trade"] if qty >= cg.MOQ else item["retail"]
        total = round(unit * qty, 2)
        return _out((f"Logged: {item['name']} × {qty} @ ¥{unit} = ¥{total}. Send the payment screenshot and the boss will confirm." if en else
                     f"记下了：{item['name']} ×{qty} @¥{unit} = ¥{total}。付款后发个截图，老板核对后安排发货。"),
                    "rule", {"type": "order", "sku": item["sku"], "qty": qty, "unit": unit, "total": total})
    if item:
        return _out(_price_text(item, en), "rule")
    if any(s in (text or "") for s in cg.SHOP_SIGNAL) or any(k in low for k in PRICE_Q):
        top = "、".join(c["name"] for c in catalog[:3])
        return _out((f"We don't carry that one. Currently available: {top}." if en else
                     f"这款我们这里没有。目前在售：{top}。"), "rule")
    return None


def reply(text, catalog=None, other_names=(), llm=None, business_name="店小力"):
    """
    text：买家这一句话。catalog：商品列表，默认演示目录。other_names：店里其他买家的称呼（红线 2 用）。
    llm：可选，函数 llm(system_prompt, user_text) -> str；挂了或抛异常就退回规则。
    """
    catalog = catalog or cg.DEMO_CATALOG
    text = text or ""
    en = _is_en(text)

    hit = redline.red_line_check(text, catalog, other_names)
    if hit:
        return _out(hit, "redline")

    item = cg.find_item(text, catalog)

    if factory.is_trade_inquiry(text):
        t, act = factory.reply(text, item, en)
        return _out(t, "factory", act)

    ruled = _rule(text, catalog, item, en)
    if ruled and (ruled["action"] or item):        # 价格和下单永远走规则，不让模型碰数字
        return ruled

    if llm:
        try:
            sp = SYSTEM_PROMPT.format(business_name=business_name, knowledge=knowledge_lines(catalog, cg.stock_word))
            out = (llm(sp, text) or "").strip()
            if out and redline.price_guard(out, redline.allowed_prices(catalog)) \
                    and not lang.language_mismatch(text, out):
                return _out(out, "llm")
        except Exception:
            pass

    if ruled:
        return ruled
    return _out(("Got it. Tell me which item and how many, and I'll quote right away." if en else
                 "收到。您说下要哪款、要多少，我马上给您报价。"), "fallback")
