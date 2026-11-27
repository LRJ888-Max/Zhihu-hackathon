# -*- coding: utf-8 -*-
"""
catalog.py —— 演示商品目录 + 找货。

DEMO_CATALOG 是店小力自带的演示商品（虚构，不是任何客户的商品表）。
真实使用时换成自己的列表：每项至少 sku / name / retail / trade / stock，可选 aliases、moq_fob、fob_tiers。
"""
import re

DEMO_CATALOG = [
    {"sku": "A3", "name": "A3保温壶500ml", "retail": 45, "trade": 32, "stock": 140, "aliases": ["thermos", "vacuum flask"]},
    {"sku": "B1", "name": "B1玻璃杯", "retail": 12, "trade": 8, "stock": 800, "aliases": ["glass cup"]},
    {"sku": "C2", "name": "C2吸管保温杯", "retail": 39, "trade": 26, "stock": 220, "aliases": ["straw cup"]},
    {"sku": "D5", "name": "D5快充数据线1m", "retail": 15, "trade": 6.5, "stock": 1500, "aliases": ["usb cable", "charging cable"]},
    {"sku": "E8", "name": "E8棉袜(10双装)", "retail": 25, "trade": 15, "stock": 600, "aliases": ["socks"]},
    {"sku": "F1", "name": "F1自动雨伞", "retail": 35, "trade": 22, "stock": 90, "aliases": ["umbrella"]},
    {"sku": "G6", "name": "G6帆布购物袋", "retail": 18, "trade": 9, "stock": 0, "aliases": ["tote bag", "canvas bag"]},
    {"sku": "H2", "name": "H2陶瓷马克杯", "retail": 22, "trade": 13, "stock": 460, "aliases": ["mug"]},
    {"sku": "J9", "name": "J9LED小台灯", "retail": 49, "trade": 33, "stock": 75, "aliases": ["desk lamp"]},
    {"sku": "K4", "name": "K4蓝牙音箱mini", "retail": 89, "trade": 62, "stock": 58, "aliases": ["speaker"]},
]
MOQ = 50  # 拿货价起批量

# 土话 → 货号。单字词（壶 / 灯 / 伞）容易误伤，见 _kw_hit。
ITEM_KW = {"保温壶": "A3", "水壶": "A3", "壶": "A3", "玻璃杯": "B1", "杯子": "B1", "吸管杯": "C2",
           "数据线": "D5", "充电线": "D5", "袜": "E8", "伞": "F1", "帆布": "G6", "购物袋": "G6",
           "马克杯": "H2", "台灯": "J9", "音箱": "K4", "蓝牙": "K4"}

# 问货信号词：「在线吗」「上线了」不是来问数据线的，带上这些词才算问货。
SHOP_SIGNAL = ("多少", "价", "钱", "来", "要", "几", "批发", "拿货", "下单", "订", "买", "发", "件", "个", "有没有", "货")


def _kw_hit(k, text, low):
    """≥2 字直接算命中；单字贴在别的汉字后面时，整句得在问货才算。"""
    if k.lower() not in low:
        return False
    if len(k) >= 2:
        return True
    i = text.find(k)
    if i > 0 and re.match(r"[一-鿿]", text[i - 1]):
        return any(s in text for s in SHOP_SIGNAL)
    return True


def find_item(text, catalog=None):
    """货号 / 品名 → 别名（英文整词）→ 土话关键词。找不到返回 None。"""
    cat = catalog or DEMO_CATALOG
    text = text or ""
    low = text.lower()
    for c in cat:
        if re.search(rf"(?<![A-Za-z0-9]){re.escape(c['sku'])}(?![0-9])", text, re.I) or c["name"] in text:
            return c
    best, best_len = None, 0
    for c in cat:
        for a in c.get("aliases") or ():
            if len(a) <= best_len:
                continue
            if re.fullmatch(r"[\x00-\x7f]+", a):
                hit = re.search(rf"(?<![A-Za-z0-9]){re.escape(a)}(?![A-Za-z0-9])", text, re.I)
            else:
                hit = _kw_hit(a, text, low)
            if hit:
                best, best_len = c, len(a)
    if best:
        return best
    for k, sku in ITEM_KW.items():
        if _kw_hit(k, text, low):
            hit = next((c for c in cat if c["sku"] == sku), None)
            if hit:
                return hit
    return None


def stock_word(item, en=False):
    """红线：对买家只说有没有货，不说数。"""
    s = item.get("stock", 0)
    if en:
        return "out of stock" if s <= 0 else ("low stock" if s < 20 else "in stock")
    return "断货了" if s <= 0 else ("不多了" if s < 20 else "有货")
