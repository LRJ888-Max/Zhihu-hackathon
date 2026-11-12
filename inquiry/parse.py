# -*- coding: utf-8 -*-
"""
parse.py — 询盘解析的规则兜底：数量、贸易术语、发货港、买家想要什么。

全是确定性规则，不调模型。用法：模型抽取失败或抽错时，用这里的结果兜底；
两边都抽到时，可以拿来互相核对。

改自 Harrison 已有项目里的外贸询盘解析部分，只保留通用的小函数。
还没有的（要新写）：目的国 / 目的港、付款方式、认证要求、买家身份。
"""
import re

_QTY = re.compile(r"(\d[\d,]*)\s*(?:pcs?|pieces?|units?|sets?|个|件|套|条|双|箱|只)", re.I)
_QTY_LOOSE = re.compile(r"\b(\d{2,7})\b")

# 只认中国的发货港。目的港要另写。
_PORT = re.compile(r"\b(ningbo|yiwu|shanghai|shenzhen|guangzhou|qingdao|xiamen|tianjin)\b"
                   r"|(宁波|义乌|上海|深圳|广州|青岛|厦门|天津)", re.I)
_PORT_CN = {"宁波": "Ningbo", "义乌": "Yiwu", "上海": "Shanghai", "深圳": "Shenzhen", "广州": "Guangzhou",
            "青岛": "Qingdao", "厦门": "Xiamen", "天津": "Tianjin"}

# 前后不能是英文字母（specific 里的 cif 不算），但可以贴着中文（FOB价）。
_INCOTERM = re.compile(r"(?<![A-Za-z])(fob|cif|exw)(?![A-Za-z])", re.I)
_INCOTERM_CN = {"离岸价": "FOB", "到岸价": "CIF", "出厂价": "EXW"}

KW_PRICE = ("export price", "factory price", "出口价", "外贸价")
KW_SAMPLE = ("sample", "samples", "打样", "样品", "寄样", "看样")
KW_LEAD = ("lead time", "leadtime", "delivery time", "how long", "how many days", "production time",
           "交期", "多久能出", "多少天", "什么时候能发", "生产周期", "货期")
KW_QUOTE = ("quotation", "proforma", "pi ", " pi", "invoice", "报价单", "形式发票", "quote sheet", "send me a quote")


def parse_qty(text):
    """抽数量。先找带单位的（5,000 pcs / 300件），没有再找一个 2–7 位的裸数字。抽不到返回 0。"""
    text = text or ""
    m = _QTY.search(text.replace(",", ""))
    if m:
        return int(m.group(1))
    m = _QTY_LOOSE.search(text)
    return int(m.group(1)) if m else 0


def parse_origin_port(text, default=None):
    """抽发货港（中英文都认），统一成英文名。没提到返回 default。"""
    m = _PORT.search(text or "")
    if not m:
        return default
    if m.group(1):
        return m.group(1).capitalize()
    return _PORT_CN.get(m.group(2), default)


def parse_incoterm(text):
    """抽贸易术语，返回 "FOB" / "CIF" / "EXW"，没提到返回 None。"""
    text = text or ""
    m = _INCOTERM.search(text)
    if m:
        return m.group(1).upper()
    for cn, term in _INCOTERM_CN.items():
        if cn in text:
            return term
    return None


def intent(text):
    """买家这句话主要想要什么：sample 样品 / quotation 报价单 / lead 交期 / price 问价。认不出返回 None。"""
    t = (text or "").lower()
    if any(k in t for k in KW_SAMPLE):
        return "sample"
    if any(k in t for k in KW_QUOTE):
        return "quotation"
    if any(k in t for k in KW_LEAD):
        return "lead"
    if parse_incoterm(text) or any(k in t for k in KW_PRICE):
        return "price"
    return None


def parse(text):
    """一次抽完，给上层一个固定结构。"""
    return {
        "qty": parse_qty(text),
        "incoterm": parse_incoterm(text),
        "origin_port": parse_origin_port(text),
        "intent": intent(text),
    }
