# -*- coding: utf-8 -*-
"""explore.get_revenue_breakdown — bóc tách doanh số/sản lượng linh hoạt (Mục 8).

AN TOÀN SQL: dimension chỉ nhận từ DIMS (whitelist dict cứng) → KHÔNG BAO GIỜ
nội suy input người dùng vào câu SQL. measure/compare/fmt cũng whitelist. Mọi
giá trị lọc (item_group, ngày, kênh) truyền qua tham số %s.
Doanh số loại opening; boxes = sii.qty WHERE uom IN box. Không margin.
Chỉ đọc hoá đơn trên ERPNext: số hệ thống cũ chỉ có theo tháng, không bóc tách được theo ngày bất kỳ (xem hist).
"""

from __future__ import annotations

import csv
import io

import frappe
from frappe import _
from frappe.utils import flt, getdate

from pkd.api._history import month_label, with_history
from pkd.api.utils import (
	BOX_UOMS,
	CHANNEL_KEYS,
	CHANNEL_LABELS,
	_guard,
	channel_map,
	groups_of,
	growth_pct,
	shift_range,
)

# Whitelist chiều phân tích → mảnh SQL CỐ ĐỊNH (không phải input người dùng).
DIMS = {
	"channel": {"level": "invoice", "sql": "si.customer_group", "special": "channel", "label": "Kênh"},
	"customer": {"level": "invoice", "sql": "si.customer", "lookup": "customer", "label": "Khách hàng"},
	"outlet": {
		"level": "invoice",
		"sql": "si.shipping_address_name",
		"require_channel": "mt",
		"label": "Siêu thị (địa chỉ giao)",
	},
	"item_group": {"level": "line", "sql": "sii.item_group", "label": "Nhóm hàng"},
	"item": {"level": "line", "sql": "sii.item_code", "lookup": "item", "label": "Mặt hàng"},
	"month": {"level": "invoice", "sql": "DATE_FORMAT(si.posting_date, '%%Y-%%m')", "label": "Tháng"},
	"territory": {"level": "invoice", "sql": "si.territory", "label": "Tỉnh/Khu vực"},
}
MEASURES = ("amount", "boxes")
COMPARES = (None, "", "prev", "yoy")
FORMATS = ("json", "csv")


def _series(cfg, measure, date_from, date_to, channel, item_group, forward=None) -> dict:
	"""Trả {key: value} cho 1 khoảng ngày. Mảnh SQL lấy từ cfg (whitelist). Hoá đơn không ghi chiều đang xem (khu vực, điểm giao, mã
	hàng): khoá "", để các dòng cộng lại đúng bằng tổng. forward (chỉ chiều Tháng) = (n, "DAY" | "MONTH"): tính tháng của ngày hoá đơn
	dời tới n ngày / tháng — kỳ so sánh phải nằm cùng dòng với phần tương ứng của kỳ này (utils.shift_range)."""
	use_line = (measure == "boxes") or (item_group is not None) or (cfg["level"] == "line")
	params = {"df": date_from, "dt": date_to}
	where = [
		"si.docstatus = 1",
		"IFNULL(si.is_opening, 'No') != 'Yes'",
		"si.posting_date BETWEEN %(df)s AND %(dt)s",
	]
	if channel:
		params["groups"] = tuple(groups_of(channel)) or ("__none__",)
		where.append("si.customer_group IN %(groups)s")
	if item_group is not None:
		params["ig"] = item_group
		where.append("sii.item_group = %(ig)s")

	if measure == "boxes":
		val = "SUM(sii.qty)"
		params["uoms"] = tuple(BOX_UOMS)
		where.append("sii.uom IN %(uoms)s")
		frm = "`tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent"
	elif use_line:
		val = "SUM(sii.net_amount)"
		frm = "`tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent"
	else:
		val = "SUM(si.net_total)"
		frm = "`tabSales Invoice` si"

	grp = cfg["sql"]  # mảnh cố định từ whitelist DIMS
	if forward:
		params["shift"] = int(forward[0])
		grp = grp.replace("si.posting_date", f"DATE_ADD(si.posting_date, INTERVAL %(shift)s {'MONTH' if forward[1] == 'MONTH' else 'DAY'})")
	# grp/val/frm đều là literal từ whitelist — an toàn; mọi giá trị đi qua %()s.
	q = (
		f"SELECT {grp} AS k, {val} AS v FROM {frm} "
		f"WHERE {' AND '.join(where)} "
		f"GROUP BY {grp}"
	)
	# Kênh: gộp customer_group → kênh; nhóm ngoài mọi kênh → "Khác".
	cmap = channel_map() if cfg.get("special") == "channel" else None
	out: dict = {}
	for r in frappe.db.sql(q, params, as_dict=True):
		key = (r.k or "") if cmap is None else (cmap.get(r.k) or "khac")
		out[key] = out.get(key, 0.0) + flt(r.v)
	return out


def _labels(dimension, cfg, keys) -> dict:
	"""Nhãn hiển thị cho các key (lookup customer/item; tháng "2026-12" → "T12/2026"; còn lại = chính key)."""
	if cfg.get("special") == "channel":
		return {k: CHANNEL_LABELS.get(k, k) for k in keys}
	lookup = cfg.get("lookup")
	if lookup == "customer":
		rows = frappe.get_all("Customer", filters={"name": ["in", list(keys)]}, fields=["name", "customer_name"])
		m = {r.name: r.customer_name for r in rows}
		return {k: m.get(k) or k for k in keys}
	if lookup == "item":
		rows = frappe.get_all("Item", filters={"name": ["in", list(keys)]}, fields=["name", "item_name"])
		m = {r.name: r.item_name for r in rows}
		return {k: m.get(k) or k or "(trống)" for k in keys}
	if dimension == "month":
		return {k: month_label(k) for k in keys}
	return {k: (k if k not in (None, "") else "(trống)") for k in keys}


def _build_rows(dimension, cfg, measure, date_from, date_to, channel, item_group, before, limit, no_prev=False) -> tuple:
	"""(rows, {count: đủ số dòng, total, prev_total}): `limit` dòng đầu (None = đủ), tổng thì của mọi dòng. before = kỳ so sánh (từ, đến,
	bước: xem shift_range) | None; có nó thì khoá chỉ có ở kỳ đó (khách đã ngừng mua…) cũng là một dòng, value 0. no_prev: hoá đơn trên
	ERPNext không đủ số của kỳ so sánh → prev_value, growth_pct, prev_total None (không phải 0)."""
	main = _series(cfg, measure, date_from, date_to, channel, item_group)
	prev = None
	if before:
		since, until, step = before
		prev = {} if no_prev else _series(cfg, measure, since, until, channel, item_group, step if dimension == "month" else None)

	was = prev or {}
	ordered = sorted({*main, *was}, key=lambda k: (-main.get(k, 0.0), -was.get(k, 0.0), k))
	labels = _labels(dimension, cfg, ordered[:limit])
	rows = []
	for k in ordered[:limit]:
		v = main.get(k, 0.0)
		row = {"key": k, "label": labels.get(k, k), "value": v}
		if prev is not None:
			row["prev_value"] = None if no_prev else prev.get(k, 0.0)
			row["growth_pct"] = None if no_prev else growth_pct(v, prev.get(k, 0.0))
		rows.append(row)
	totals = {"count": len(ordered), "total": sum(main.values())}
	if prev is not None:
		totals["prev_total"] = None if no_prev else sum(prev.values())
	return rows, totals


def _to_csv(rows, meta) -> str:
	"""Tệp mở bằng Excel. meta của báo cáo: tiêu đề cột nói kỳ so sánh là những ngày nào, cột nào thiếu số."""
	def num(v, digits):
		"""Excel đặt kiểu Việt Nam: phần lẻ sau dấu phẩy; "5400000.0" hay "-2.6" bị đọc thành chữ, không cộng được."""
		v = v if v is None else round(v, digits)
		return v if v is None else int(v) if v == int(v) else str(v).replace(".", ",")

	history, before = meta.get("history") or {}, meta["compare_period"]
	digits = 0 if meta["measure"] == "amount" else 2
	code = "lookup" in DIMS[meta["dimension"]]   # khoá của kênh, tháng… không phải mã người dùng biết
	head = [*(["Mã"] if code else []), meta["dimension_label"],
		("Số thùng" if digits else "Doanh số chưa VAT (đồng)") + (", chỉ hoá đơn trên ERPNext" if history.get("partial") else "")]
	if before:
		days = " – ".join(getdate(before[k]).strftime("%d/%m/%Y") for k in ("from", "to"))
		head += [f"Kỳ so sánh {days}" + (" (chưa đủ số trên ERPNext)" if history.get("prev_partial") else ""), "Tăng trưởng (%)"]

	buf = io.StringIO()
	w = csv.writer(buf)
	w.writerow(head)
	for r in rows:
		w.writerow([*([r["key"]] if code else []), r["label"], num(r["value"], digits),
			*([num(r["prev_value"], digits), num(r["growth_pct"], 1)] if before else [])])
	return buf.getvalue()


@frappe.whitelist()
def get_item_groups():
	"""Tên các nhóm hàng cho ô chọn ở Khám phá, Tết, Chỉ tiêu. Ba màn lọc đúng nhóm ghi trên dòng hoá đơn, không gồm nhóm con, nên
	nhóm cha chỉ có mặt khi có mặt hàng hay dòng hoá đơn gắn thẳng vào nó: chọn nhóm cha khác thì số nào cũng ra 0. Tài khoản cổng
	chỉ có vai Sales Dashboard, không đọc được danh mục này qua frappe.client."""
	_guard()
	return frappe.db.sql(
		"""
		SELECT ig.name FROM `tabItem Group` ig
		WHERE ig.is_group = 0
		  OR EXISTS (SELECT 1 FROM `tabItem` i WHERE i.item_group = ig.name)
		  OR EXISTS (SELECT 1 FROM `tabSales Invoice Item` sii WHERE sii.item_group = ig.name)
		ORDER BY ig.name
		""",
		as_dict=True,
	)


@frappe.whitelist()
def get_revenue_breakdown(
	dimension,
	date_from,
	date_to,
	channel=None,
	item_group=None,
	measure="amount",
	compare=None,
	fmt="json",
	limit=500,
	hist=None,
):
	"""Bóc tách theo `dimension`. Trả rows[{key,label,value,prev_value?,growth_pct?}] (`limit` dòng đầu)
	+ meta {count, total, prev_total?: của MỌI dòng, xem _build_rows; period, compare_period: {from, to}}; fmt='csv' → {filename, csv: đủ
	mọi dòng}. item_group rỗng = mọi nhóm hàng. compare: "prev" | "yoy", kỳ so sánh xem utils.shift_range.

	hist=1 và có số hệ thống cũ → meta.history {cutover, label, partial: hoá đơn trên ERPNext không đủ số của kỳ đang xem (có tháng
	của số cũ, hay tháng không hệ thống nào đủ số), prev_partial: của kỳ so sánh → prev_value, growth_pct = None}."""
	_guard()

	if dimension not in DIMS:
		frappe.throw(_("Chiều phân tích không hợp lệ: {0}").format(dimension))
	if measure not in MEASURES:
		frappe.throw(_("Đơn vị đo không hợp lệ: {0}").format(measure))
	if compare not in COMPARES:
		frappe.throw(_("Kiểu so sánh không hợp lệ: {0}").format(compare))
	if fmt not in FORMATS:
		frappe.throw(_("Định dạng không hợp lệ: {0}").format(fmt))
	if channel and channel not in CHANNEL_KEYS:
		frappe.throw(_("Kênh không hợp lệ: {0}").format(channel))

	cfg = DIMS[dimension]
	if cfg.get("require_channel") and channel != cfg["require_channel"]:
		frappe.throw(
			_("Chiều '{0}' yêu cầu chọn kênh '{1}'.").format(dimension, cfg["require_channel"])
		)

	date_from, date_to = getdate(date_from), getdate(date_to)
	if date_from > date_to:
		frappe.throw(_("Khoảng ngày bị ngược: ngày bắt đầu sau ngày kết thúc."))
	compare, item_group = compare or None, item_group or None   # ô "Tất cả" gửi lên chuỗi rỗng
	try:
		limit = max(1, min(int(limit), 2000))
	except (TypeError, ValueError):
		limit = 500

	return with_history(hist, lambda so: _breakdown(
		dimension, cfg, measure, date_from, date_to, channel, item_group, compare, limit, fmt, so))


def _breakdown(dimension, cfg, measure, date_from, date_to, channel, item_group, compare, limit, fmt, so) -> dict:
	before = shift_range(date_from, date_to, compare) if compare else None
	history = None
	if so:
		# Kỳ này đã thiếu số thì kỳ so sánh, sớm hơn, cũng thiếu.
		history = {**so.meta(), "partial": so.touches(date_from, date_to), "prev_partial": bool(before) and so.touches(*before[:2])}
	rows, totals = _build_rows(dimension, cfg, measure, date_from, date_to, channel, item_group, before, None if fmt == "csv" else limit,
		no_prev=bool(history) and history["prev_partial"])

	meta = {
		"measure": measure,
		"dimension": dimension,
		"dimension_label": cfg["label"],
		"period": {"from": str(date_from), "to": str(date_to)},
		"compare": compare,
		"compare_period": {"from": str(before[0]), "to": str(before[1])} if before else None,
		**totals,
		**({"history": history} if history else {}),
	}

	if fmt == "csv":
		filename = f"pkd_{dimension}_{measure}_{date_from}_{date_to}.csv"
		return {"filename": filename, "csv": _to_csv(rows, meta)}

	return {"rows": rows, "meta": meta}
