# -*- coding: utf-8 -*-
"""
import_csv.py —— 把「商品目录 CSV + 成本 CSV」导入成 F21 报价引擎能用的目录（带版本和导入记录）。

赛期没有企业真实系统，商品和成本用版本化的 Excel / CSV 导入（见《页面调整与运营验收方案 v1.0》第 4 节）。
这里只做导入和校验，不改任何数字：

- 表头缺列、款号重复、成本合计和明细对不上、交期表或阶梯价格式不对 → 整批拒绝，报出第几行哪一列。
- 单款缺东西（新商品未确认、成本表没有这一款、缺起订量、缺交期）→ 这一款照样导入，但记进 blockers，
  报价引擎遇到它直接转人工、不给价格。不替任何空格子补一个「看似合理」的数。
- 每次导入记录：文件名、文件 SHA-256、行数、导入人、导入时间、生效日期、变更摘要。
  报价快照会冻结商品行（含成本明细和成本版本），之后重新导入不改写历史报价。

用法（在 demo/ 目录）：
  python -X utf8 F21/import_csv.py              按 data/ 里的演示文件重新生成 data/catalog.import.json
  python -X utf8 F21/import_csv.py --check      只检查 catalog.import.json 和 CSV 是否同步（门禁用）
只用 Python 标准库。
"""
import csv
import hashlib
import io
import json
import os
import re
import sys
from decimal import Decimal, InvalidOperation

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
DEMO_CATALOG = os.path.join(DATA, "商品目录_演示_2026-12-05.csv")
DEMO_COST = os.path.join(DATA, "成本_演示_2026-12-05.csv")
DEMO_OUT = os.path.join(DATA, "catalog.import.json")
DEMO_META = {
    "imported_by": "演示账号（赛期由队长维护演示目录）",
    "imported_at": "2026-12-05T20:00:00+08:00",
    "effective_from": "2026-12-05",
    "change_summary": "首次导入：12 款演示商品，其中 4 款故意留缺口，用来演示「不能生成确定报价」",
}

CAT_COLS = ("款号", "品名", "英文品名", "品类", "规格", "材质", "计价单位", "英文单位", "英文单位单数",
            "参考HS编码", "装箱数", "外箱尺寸cm", "毛重kg", "起订量", "交期表", "FOB阶梯价USD",
            "库存状态", "认证与资料", "英文别名", "中文关键词", "商品状态", "演示")
COST_PARTS = ("采购价", "包装费", "内陆运输", "港杂报关", "银行及其他")
COST_COLS = ("款号",) + COST_PARTS + ("成本合计", "成本来源")
_SKU = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{1,31}$")
_HS = re.compile(r"^\d{4}\.\d{2}$")


class CatalogImportError(ValueError):
    """整批拒绝：数据格式错，不能靠猜来修。"""


def _rows(path, cols, what):
    raw = open(path, "rb").read()
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    head = tuple(h.strip() for h in (reader.fieldnames or ()))
    miss = [c for c in cols if c not in head]
    if miss:
        raise CatalogImportError(f"{what}缺列：{'、'.join(miss)}")
    rows = []
    for n, r in enumerate(reader, start=2):
        r = {k.strip(): (v or "").strip() for k, v in r.items() if k}
        if any(r.values()):
            rows.append((n, r))
    return raw, rows


def _dec(s, where):
    try:
        d = Decimal(s)
    except InvalidOperation:
        raise CatalogImportError(f"{where} 不是数字：{s!r}") from None
    if not d.is_finite() or d < 0:
        raise CatalogImportError(f"{where} 必须是非负数：{s!r}")
    return d


def _int(s, where):
    if not s.isdigit() or int(s) < 1:
        raise CatalogImportError(f"{where} 必须是正整数：{s!r}")
    return int(s)


def _num_out(d):
    """Decimal → JSON 数字（整数写成 int，避免 9.50 / 9.5 来回变）。"""
    d = d.normalize()
    return int(d) if d == d.to_integral_value() else float(str(d))


def _lead(s, where):
    """「1000:15|5000:25|*:35」→ [[1000, 15], [5000, 25], [None, 35]]；「*:30」→ [[None, 30]]。"""
    table = []
    for part in s.split("|"):
        cap, sep, days = part.strip().partition(":")
        if not sep:
            raise CatalogImportError(f"{where} 格式应为「数量:天数|…|*:天数」：{s!r}")
        table.append([None if cap.strip() == "*" else _int(cap.strip(), where), _int(days.strip(), where)])
    if table[-1][0] is not None or any(c is None for c, _ in table[:-1]):
        raise CatalogImportError(f"{where} 最后一段必须是「*:天数」，且只有最后一段用 *：{s!r}")
    return table


def _tiers(s, where):
    """「300:7.90|1000:7.50」→ [{"min": 300, "price": 7.9}, …]"""
    rows = []
    for part in s.split("|"):
        qty, sep, price = part.strip().partition(":")
        if not sep:
            raise CatalogImportError(f"{where} 格式应为「起订数量:单价|…」：{s!r}")
        rows.append({"min": _int(qty.strip(), where), "price": _num_out(_dec(price.strip(), where))})
    return rows


def _split(s):
    return [x.strip() for x in s.split("|") if x.strip()]


def import_catalog(catalog_csv, cost_csv, *, imported_by, imported_at, effective_from, change_summary):
    """返回 F21 目录字典：{version, demo, manifest, items}。格式错误抛 CatalogImportError，单款缺口记进 blockers。"""
    for k, v in (("导入人", imported_by), ("导入时间", imported_at), ("生效日期", effective_from), ("变更摘要", change_summary)):
        if not isinstance(v, str) or not v.strip():
            raise CatalogImportError(f"导入记录缺{k}")
    cat_raw, cat_rows = _rows(catalog_csv, CAT_COLS, "商品目录")
    cost_raw, cost_rows = _rows(cost_csv, COST_COLS, "成本表")
    if not cat_rows:
        raise CatalogImportError("商品目录是空的")

    costs, warnings = {}, []
    for n, r in cost_rows:
        where = f"成本表第 {n} 行"
        sku = r["款号"].upper()
        if not sku:
            raise CatalogImportError(f"{where} 缺款号")
        if sku in costs:
            raise CatalogImportError(f"{where} 款号 {r['款号']} 重复")
        parts = {k: _dec(r[k], f"{where}「{k}」") for k in COST_PARTS if r[k] != ""}
        missing = [k for k in COST_PARTS if r[k] == ""]
        if missing:
            raise CatalogImportError(f"{where} 成本明细缺「{'、'.join(missing)}」：没有的项请填 0，不能留空")
        total = _dec(r["成本合计"], f"{where}「成本合计」")
        if sum(parts.values()) != total:
            raise CatalogImportError(f"{where} 成本合计 {total} 和明细之和 {sum(parts.values())} 对不上")
        if total <= 0:
            raise CatalogImportError(f"{where} 成本合计必须大于 0")
        costs[sku] = (parts, total, r["成本来源"])

    items, seen, blocked = [], set(), []
    for n, r in cat_rows:
        where = f"商品目录第 {n} 行"
        sku = r["款号"]
        if not _SKU.match(sku):
            raise CatalogImportError(f"{where} 款号格式不对（字母、数字、短横线，2–32 位）：{sku!r}")
        if sku.upper() in seen:
            raise CatalogImportError(f"{where} 款号 {sku} 重复")
        seen.add(sku.upper())
        for col in ("品名", "计价单位", "商品状态"):
            if not r[col]:
                raise CatalogImportError(f"{where} 缺「{col}」")
        if r["参考HS编码"] and not _HS.match(r["参考HS编码"]):
            raise CatalogImportError(f"{where} 参考HS编码应为 6 位「NNNN.NN」：{r['参考HS编码']!r}")
        it = {"sku": sku, "name": r["品名"], "name_en": r["英文品名"] or None, "demo": r["演示"] == "是",
              "category": r["品类"], "spec": r["规格"], "material": r["材质"],
              "unit": r["计价单位"], "unit_en": r["英文单位"] or "pcs", "unit_en_one": r["英文单位单数"] or "pc",
              "hs_code_ref": r["参考HS编码"] or None,
              "packing": {"per_carton": _int(r["装箱数"], f"{where}「装箱数」") if r["装箱数"] else None,
                          "carton_cm": r["外箱尺寸cm"] or None,
                          "gross_kg": _num_out(_dec(r["毛重kg"], f"{where}「毛重kg」")) if r["毛重kg"] else None},
              "stock_status": r["库存状态"] or None, "compliance_note": r["认证与资料"] or None,
              "aliases": _split(r["英文别名"]), "keywords": _split(r["中文关键词"]),
              "catalog_status": r["商品状态"]}
        blockers = []
        if r["商品状态"] != "已确认":
            blockers.append(f"商品状态是「{r['商品状态']}」，商品负责人还没确认")
        if r["起订量"]:
            it["moq_fob"] = _int(r["起订量"], f"{where}「起订量」")
        else:
            blockers.append("缺起订量")
        if r["交期表"]:
            it["lead_time"] = _lead(r["交期表"], f"{where}「交期表」")
        else:
            blockers.append("缺交期")
        if r["FOB阶梯价USD"]:
            it["fob_tiers"] = {"USD": _tiers(r["FOB阶梯价USD"], f"{where}「FOB阶梯价USD」")}
        cost = costs.get(sku.upper())
        if cost:
            parts, total, source = cost
            it.update(price_basis="cost", trade_price_cny=_num_out(total),
                      cost_breakdown={k: _num_out(v) for k, v in parts.items()},
                      cost_version=os.path.basename(cost_csv), cost_source=source)
        elif not it.get("fob_tiers"):
            blockers.append("缺成本（成本表里没有这个款号）")
        else:
            blockers.append("缺成本（成本表里没有这个款号），无法核对阶梯价是否低于成本")
        if blockers:
            it["blockers"] = blockers
            blocked.append({"sku": sku, "blockers": blockers})
        items.append(it)
    for sku in costs:
        if sku not in seen:
            warnings.append(f"成本表里的 {sku} 在商品目录里找不到，已忽略")

    digest = hashlib.sha256(cat_raw + b"\0" + cost_raw).hexdigest()
    files = [{"name": os.path.basename(p), "sha256": hashlib.sha256(raw).hexdigest(), "rows": len(rows)}
             for p, raw, rows in ((catalog_csv, cat_raw, cat_rows), (cost_csv, cost_raw, cost_rows))]
    return {
        "demo": all(it["demo"] for it in items),
        "_note": "由 F21/import_csv.py 从 CSV 生成，不要手改；改数据请改 CSV 后重新导入。演示数据：款号、价格、成本全部虚构。",
        "version": f"import-{effective_from}-{digest[:8]}",
        "manifest": {"files": files, "imported_by": imported_by, "imported_at": imported_at,
                     "effective_from": effective_from, "change_summary": change_summary,
                     "cost_version": os.path.basename(cost_csv), "items": len(items),
                     "blocked": blocked, "warnings": warnings},
        "items": items,
    }


def _dump(cat):
    return json.dumps(cat, ensure_ascii=False, indent=2) + "\n"


def main(argv):
    cat = import_catalog(DEMO_CATALOG, DEMO_COST, **DEMO_META)
    sys.path.insert(0, HERE)
    import quote as Q  # noqa: E402  导入结果还要过报价引擎自己的目录守门
    Q.validate_catalog(json.loads(_dump(cat)))
    text = _dump(cat)
    if "--check" in argv:
        current = open(DEMO_OUT, encoding="utf-8").read().replace("\r\n", "\n") if os.path.exists(DEMO_OUT) else ""
        if current != text:
            print("data/catalog.import.json 和 CSV 不同步：请在 demo/ 下运行 python -X utf8 F21/import_csv.py", file=sys.stderr)
            return 1
        print(f"演示商品目录已同步：{len(cat['items'])} 款，{len(cat['manifest']['blocked'])} 款有缺口不能报价。")
        return 0
    with open(DEMO_OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"已生成 data/catalog.import.json：{len(cat['items'])} 款，版本 {cat['version']}")
    for b in cat["manifest"]["blocked"]:
        print(f"  不能报价 {b['sku']}：{'；'.join(b['blockers'])}")
    for w in cat["manifest"]["warnings"]:
        print(f"  提醒：{w}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
