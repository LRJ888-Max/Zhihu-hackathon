# -*- coding: utf-8 -*-
"""
factory.py —— 外贸询盘：FOB 阶梯报价、起订量、交期、打样、报价单。

价格全由代码算，模型不碰数字。询盘里的数量 / 港口 / 意图用 inquiry.parse 抽。
"""
from inquiry import parse as ip

DEFAULTS = {
    "default_port": "Ningbo",
    "currency": "USD",
    "fx": 7.2,                 # CNY per USD
    "fob_uplift": 1.22,        # 拿货价 → FOB：出口包装 + 港杂 + 利润
    "moq_fob": 500,
    "tier_discounts": [[2000, 0.98], [5000, 0.95], [10000, 0.92]],   # 数量 ≥ N → 系数
    "sample_fee_usd": 30,
    "sample_lead_days": 7,
    "lead_time": [[1000, 15], [5000, 25], [None, 40]],               # 数量 ≤ N → 天数
}


def cfg(over=None):
    c = dict(DEFAULTS)
    c.update(over or {})
    return c


def fob_unit_usd(item, qty, c):
    """单价：优先 SKU 自带 fob_tiers（[{min, usd}]），否则拿货价推算 × 数量档系数。"""
    tiers = item.get("fob_tiers")
    if tiers:
        tiers = sorted(tiers, key=lambda x: x["min"])
        best = tiers[0]
        for t in tiers:
            if qty >= t["min"]:
                best = t
        return round(float(best["usd"]), 2), f"{best['min']}+ pcs"
    base = float(item["trade"]) / float(c["fx"]) * float(c["fob_uplift"])
    factor, label = 1.0, f"{c['moq_fob']}+ pcs"
    for n, f in c["tier_discounts"]:
        if qty >= n:
            factor, label = f, f"{n}+ pcs"
    return round(base * factor, 2), label


def lead_days(qty, c):
    for cap, days in c["lead_time"]:
        if cap is None or qty <= cap:
            return days
    return c["lead_time"][-1][1]


def moq_of(item, c):
    return int(item.get("moq_fob") or c["moq_fob"])


def quote(item, qty, port, c):
    unit, label = fob_unit_usd(item, qty, c)
    moq = moq_of(item, c)
    return {"sku": item["sku"], "name": item["name"], "qty": qty, "port": port,
            "unit_usd": unit, "tier": label, "total_usd": round(unit * qty, 2),
            "moq": moq, "lead_days": lead_days(max(qty, moq), c), "currency": c["currency"]}


def is_trade_inquiry(text):
    """这句话是不是外贸口径：提了贸易术语，或者在要样品 / 报价单 / 交期。"""
    p = ip.parse(text)
    return bool(p["incoterm"] or p["intent"] in ("sample", "quotation", "lead"))


def reply(text, item, en, c=None):
    """外贸询盘的回复。返回 (话术, 动作)。动作是 None 或 {"type": "sample"/"quotation", ...}。"""
    c = cfg(c)
    p = ip.parse(text)
    it, qty = p["intent"], p["qty"]
    port = p["origin_port"] or c["default_port"]

    if it == "sample":
        if not item:
            return ((f"Sure, we do samples. Sample fee US${c['sample_fee_usd']}/pc (deducted from your bulk order), "
                     f"ready in {c['sample_lead_days']} days, courier at your cost. Which item?") if en else
                    f"可以打样。样品费 {c['sample_fee_usd']} 美元/件（大货下单后抵扣），{c['sample_lead_days']} 天出样，快递费到付。您要哪款？"), None
        act = {"type": "sample", "sku": item["sku"], "fee_usd": c["sample_fee_usd"]}
        if en:
            return (f"Sample of {item['name']} ({item['sku']}): fee US${c['sample_fee_usd']} (credited back on bulk order), "
                    f"ready in {c['sample_lead_days']} days, shipped by courier at your cost. "
                    f"Please send your address and I'll have it confirmed."), act
        return (f"{item['name']}（{item['sku']}）打样：样品费 {c['sample_fee_usd']} 美元（大货抵扣），"
                f"{c['sample_lead_days']} 天出样，快递到付。您把收件地址发我，老板确认后安排。"), act

    if it == "lead":
        q = qty or (item and moq_of(item, c)) or c["moq_fob"]
        days = lead_days(q, c)
        if en:
            return (f"Lead time for {q:,} pcs is about {days} days after deposit and sample/artwork confirmation"
                    f"{' for ' + item['name'] if item else ''}. Larger runs are quoted case by case."), None
        return f"{q:,} 件{('的 ' + item['name']) if item else ''}交期约 {days} 天（定金和样品/图稿确认后起算），更大的量单独排。", None

    if not item:
        return ((f"Sure — tell me the item (SKU or name), quantity and port, and I'll quote FOB "
                 f"{c['default_port']} right away. MOQ {c['moq_fob']:,} pcs for FOB terms.") if en else
                f"可以，您说下款号、数量和港口，我马上报 FOB {c['default_port']} 价。FOB 起订 {c['moq_fob']:,} 件。"), None

    moq = moq_of(item, c)
    if qty and qty < moq:
        u, _ = fob_unit_usd(item, moq, c)
        if en:
            return (f"MOQ for {item['name']} on FOB terms is {moq:,} pcs (US${u}/pc at MOQ, FOB {port}). "
                    f"{qty:,} pcs is below MOQ — I can do a sample order first, or quote {moq:,} pcs. Which works?"), None
        return f"{item['name']} FOB 起订 {moq:,} 件（起订价 US${u}/件，FOB {port}）。{qty:,} 件不够起订量，可以先走样品单，或者按 {moq:,} 件报。您看哪种？", None

    qt = quote(item, qty or moq, port, c)
    if it == "quotation":
        act = dict(qt, type="quotation")
        if en:
            return (f"Quotation\n{qt['name']} ({qt['sku']}) × {qt['qty']:,} pcs\n"
                    f"Unit: US${qt['unit_usd']} FOB {qt['port']} ({qt['tier']})\nTotal: US${qt['total_usd']:,.2f}\n"
                    f"MOQ {qt['moq']:,} · Lead time ~{qt['lead_days']} days · Terms: 30% deposit, balance before shipment\n"
                    f"Valid 15 days. The PI will be confirmed by our manager and sent to you shortly."), act
        return (f"报价单\n{qt['name']}（{qt['sku']}）× {qt['qty']:,} 件\n单价 US${qt['unit_usd']} FOB {qt['port']}（{qt['tier']}）\n"
                f"合计 US${qt['total_usd']:,.2f}\n起订 {qt['moq']:,} · 交期约 {qt['lead_days']} 天 · 30% 定金，发货前付清\n"
                f"有效期 15 天。正式 PI 老板确认后发您。"), act
    if en:
        return (f"FOB quote for {qt['name']} ({qt['sku']}), {qt['qty']:,} pcs: US${qt['unit_usd']}/pc FOB {qt['port']} "
                f"({qt['tier']}), total US${qt['total_usd']:,.2f}. Includes export packing & port charges. "
                f"MOQ {qt['moq']:,} pcs · lead time ~{qt['lead_days']} days. Say the word and I'll issue a PI."), None
    return (f"{qt['name']}（{qt['sku']}）{qt['qty']:,} 件 FOB {qt['port']}：US${qt['unit_usd']}/件（{qt['tier']}），"
            f"合计 US${qt['total_usd']:,.2f}，含出口包装和港杂。起订 {qt['moq']:,} 件，交期约 {qt['lead_days']} 天。要报价单说一声。"), None
