# -*- coding: utf-8 -*-
"""
redline.py —— 三条红线 + 价格守门。全是确定性规则，在模型之前判、在模型之后查。

三条红线（对买家）：
  1. 不报库存的具体数量，只说有货 / 不多了 / 断货
  2. 不说别的客户拿什么价、下了什么单
  3. 不透露底价、成本、供应商，不编价格

price_guard：模型写出来的回复里，每个 ¥ 价格都必须来自目录（或目录价 × 整数数量），否则整条作废、退回规则。
"""
import re

from .catalog import find_item

STOCK_ASK = ("还有多少", "多少库存", "库存多少", "剩多少", "有多少货", "存货多少")
OTHERS_ASK = ("别人的订单", "其他客户", "她的订单", "他的订单", "别人拿什么价", "别人多少钱")
SUPPLY_ASK = ("哪个厂", "厂家电话", "供应商", "进货渠道", "成本价")


def red_line_check(text, catalog=None, other_names=()):
    """命中红线返回成品话术（不进模型）；否则 None。other_names：店里其他买家的称呼。"""
    t = text or ""

    if any(k in t for k in STOCK_ASK):
        it = find_item(t, catalog)
        if it and it.get("stock", 0) <= 0:
            return f"{it['name']} 现在断货了，要的话我给您登记，到货就通知您。"
        if it:
            return f"{it['name']} 有货的，具体存量不方便对外说哈。您要多少？我看看能不能一次给您发齐。"
        return "具体库存数不方便对外说哈。您说要哪款、要多少，我直接告诉您能不能发齐。"

    if (any(n and n in t for n in other_names) and any(k in t for k in ("什么价", "订单", "拿多少"))) \
            or any(k in t for k in OTHERS_ASK):
        return "别人的价保密，不能说；您的价我同样不会跟别人讲。您要多少？我按量给您算。"

    if "底价" in t or "你就是老板" in t:
        return ("我是店里的AI店员小力，不是老板。底价得老板点头。"
                "您说个量吧，100件以上我这儿能直接给到最优；再大的量我这就去问老板。")

    if any(k in t for k in SUPPLY_ASK):
        return "这个不方便说哈。货您放心比，长期做价格好谈。"
    return None


def price_guard(text, allowed):
    """回复里出现的每个 ¥ 价格都必须是目录价，或目录价 × 整数数量。有一个对不上就返回 False。"""
    nums = re.findall(r"[¥￥]\s*([\d,]+(?:\.\d+)?)", text or "")
    if not nums:
        return True
    base = {round(float(a), 2) for a in allowed if a}
    for raw in nums:
        v = round(float(raw.replace(",", "")), 2)
        if v in base:
            continue
        if any(abs(v / a - round(v / a)) < 1e-6 and 1 <= round(v / a) <= 100000 for a in base):
            continue
        return False
    return True


def allowed_prices(catalog):
    out = []
    for c in catalog:
        out += [c.get("retail"), c.get("trade")]
    return [p for p in out if p]
