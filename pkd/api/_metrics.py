# -*- coding: utf-8 -*-
"""Chỉ số per-customer dùng chung: segment vòng đời, nhịp tái đặt, SKU mix.

Dùng bởi actions (hàng đợi), channel (dashboard kênh), manager, customer (drill-down).
Mọi doanh số ở đây LOẠI is_opening + docstatus=1 (luật #1). Không có margin/COGS ở bất kỳ đâu (QĐ #3).
Chỉ số của TỪNG KHÁCH (phân khúc, nhịp đặt, SKU mix) nhận danh sách khách và đọc mọi hoá đơn của họ: khách chuyển kênh
thì đi theo kênh mới, không bị kênh cũ coi là đã nghỉ mua. TIỀN của kênh (revenue_by_customer, active_customers) theo
si.customer_group ghi trên hoá đơn (snapshot).
"""

from __future__ import annotations

import frappe
from frappe.utils import add_days, flt, getdate

from pkd.api._history import lifetime, plus_old, twelve_months
from pkd.api.utils import get_settings

# Xếp hạng segment từ TỐT → XẤU (để phát hiện "rớt segment").
SEGMENT_RANK = {
	"Tăng trưởng": 0,
	"Mới": 1,
	"Ổn định": 2,
	"Suy giảm": 3,
	"Ngủ đông": 4,
	"Mất": 5,
	"Chưa mua": 6,
}


def life_segment(span, first, last, rev90, prev90, ref, settings) -> str:
	"""Phân khúc vòng đời của một khách tại ngày `ref` — một luật cho mọi màn (thứ tự ưu tiên theo frappe-sales-analytics).

	first, last: ngày mua đầu / cuối của order_stats(); span = History.spans().get(khách) → lần mua đầu / cuối tính cả hệ thống cũ,
	chưa có lần nào → "Chưa mua". rev90 = doanh số 90 ngày tới ref, prev90 = 90 ngày liền trước đó: 0 mà nay có mua là tăng trưởng, None =
	chưa so được nên không xét tăng / giảm. Khách quen có hoá đơn ERPNext đầu tiên trong 90 ngày qua cũng vậy: kỳ trước của họ
	nằm ở hệ thống cũ."""
	if first and (ref - getdate(first)).days <= 90:
		prev90 = None
	first, last = lifetime(span, first, last)
	if not last:
		return "Chưa mua"
	days_since = (ref - min(last, ref)).days
	if days_since > (settings.ngay_mat or 90):
		return "Mất"
	if days_since > (settings.ngay_ngu_dong or 30):
		return "Ngủ đông"
	if (ref - first).days <= 90:
		return "Mới"
	if prev90 is not None and flt(rev90) > flt(prev90) * (settings.nguong_tang_truong or 1.2):
		return "Tăng trưởng"
	if prev90 is not None and flt(rev90) < flt(prev90) * (settings.nguong_suy_giam or 0.8):
		return "Suy giảm"
	return "Ổn định"


def rev_90(customers, ref, so=None) -> dict:
	"""{khách: (doanh số 90 ngày tới ref, 90 ngày liền trước đó)} cho life_segment(); ngày thứ 90 chỉ thuộc một kỳ. Kỳ trước None khi
	180 ngày qua còn chạm tháng của hệ thống cũ (History.unsettled)."""
	partial = bool(so) and so.unsettled(ref)
	rows = frappe.db.sql(
		"""
		SELECT customer, SUM(CASE WHEN posting_date > %(w90)s THEN net_total ELSE 0 END) AS cur,
		       SUM(CASE WHEN posting_date > %(w90)s THEN 0 ELSE net_total END) AS prev
		FROM `tabSales Invoice`
		WHERE docstatus = 1
		  AND IFNULL(is_opening, 'No') != 'Yes'
		  AND posting_date > %(w180)s AND posting_date <= %(ref)s
		  AND customer IN %(who)s
		GROUP BY customer
		""",
		{"who": tuple(customers), "ref": ref, "w90": add_days(ref, -90), "w180": add_days(ref, -180)}, as_dict=True)
	got = {r.customer: (flt(r.cur), None if partial else flt(r.prev)) for r in rows}
	return {k: got.get(k, (0.0, None if partial else 0.0)) for k in customers}


def monthly_average(customers, today, so=None) -> dict:
	"""{khách: thực bán bình quân một tháng trong 12 tháng gần nhất} — một con số cho mọi màn, không theo kỳ đang xem: để xếp hạng A / B / C
	và tính giá trị rủi ro. 12 tháng như twelve_months(), chia theo số ngày nên tháng đang chạy không kéo số xuống. so: cộng số hệ thống
	cũ; có tháng không hệ thống nào đủ số → None cho mọi khách."""
	customers = tuple(customers)
	start, end, days = twelve_months(today)
	sold = {r["customer"]: flt(r["amount"]) for r in frappe.db.sql(
		"""
		SELECT customer, SUM(net_total) AS amount FROM `tabSales Invoice`
		WHERE docstatus = 1 AND IFNULL(is_opening, 'No') != 'Yes' AND posting_date BETWEEN %s AND %s AND customer IN %s
		GROUP BY customer
		""", (start, end, customers), as_dict=True)}
	if so:
		old = so.window(start, end, by="customer", customers=customers)
		if old["gap"]:
			return dict.fromkeys(customers)
		sold = plus_old(sold, old["rows"])
	return {c: sold.get(c, 0.0) / days * 365 / 12 for c in customers}


def rank_of(monthly) -> str | None:
	"""Hạng A / B / C của một khách theo monthly_average(), ngưỡng ở PKD Settings; None khi thiếu số."""
	s = get_settings()
	if monthly is None:
		return None
	return "A" if monthly >= (flt(s.hang_a_vnd) or 200_000_000) else "B" if monthly >= (flt(s.hang_b_vnd) or 100_000_000) else "C"


def order_stats(customers, ref_date=None) -> dict:
	"""{khách: {first, last, times, orders, avg_cycle, days_since, late}} — nhịp đặt hàng trên hoá đơn ERPNext tới `ref_date`, một cách
	tính cho mọi màn. Khách chưa mua lần nào không có mặt.

	Một lần mua = một NGÀY có hoá đơn bán: tách mấy hoá đơn trong ngày vẫn là một lần; phiếu trả hàng và hoá đơn đầu kỳ (công nợ chuyển
	sang) không phải lần mua. times: số lần; orders: số hoá đơn bán; avg_cycle = (last − first) / (times − 1) ngày, None khi mới mua một
	lần; late: đã nghỉ lâu hơn avg_cycle × he_so_qua_nhip."""
	customers = tuple(customers)
	if not customers:
		return {}
	ref = getdate(ref_date) if ref_date else getdate(frappe.utils.nowdate())
	slack = flt(get_settings().he_so_qua_nhip) or 1.5
	out = {}
	for r in frappe.db.sql(
		"""
		SELECT customer, MIN(posting_date) AS first, MAX(posting_date) AS last, COUNT(DISTINCT posting_date) AS times, COUNT(*) AS orders
		FROM `tabSales Invoice`
		WHERE docstatus = 1
		  AND IFNULL(is_opening, 'No') != 'Yes'
		  AND IFNULL(is_return, 0) = 0
		  AND posting_date <= %(ref)s
		  AND customer IN %(who)s
		GROUP BY customer
		""",
		{"ref": ref, "who": customers},
		as_dict=True,
	):
		first, last, times = getdate(r["first"]), getdate(r["last"]), int(r["times"])
		cycle, quiet = (last - first).days / (times - 1) if times > 1 else None, (ref - last).days
		out[r["customer"]] = {"first": first, "last": last, "times": times, "orders": int(r["orders"]), "avg_cycle": cycle,
			"days_since": quiet, "late": bool(cycle) and quiet > cycle * slack}
	return out


def segment_map(customers, ref_date, so=None, stats=None) -> dict:
	"""{khách: phân khúc tại ref_date} của các khách đã từng mua (chưa mua lần nào: không có mặt). stats: order_stats() cùng ngày, đã có sẵn.

	so (số hệ thống cũ, xem _history): lần mua đầu / cuối tính cả hệ thống cũ — khách quen có hoá đơn ERPNext đầu tiên gần đây
	không phải khách "Mới", khách chỉ mua ở hệ thống cũ là "Ngủ đông" / "Mất" chứ không phải "Chưa mua"."""
	customers = tuple(customers)
	if not customers:
		return {}
	settings, ref = get_settings(), getdate(ref_date)
	stats = order_stats(customers, ref) if stats is None else stats
	revenue = rev_90(customers, ref, so)
	spans = {k: v for k, v in so.spans().items() if v[0] <= ref} if so else {}
	out = {}
	for c in customers:
		s = stats.get(c) or {}
		if s or c in spans:
			out[c] = life_segment(spans.get(c), s.get("first"), s.get("last"), *revenue[c], ref, settings)
	return out


def sku_group_count(customers, days: int, ref_date=None) -> dict:
	"""{khách: số nhóm hàng đã mua} trong `days` ngày gần nhất (SKU mix NPP); khách không mua gì trong đó: không có mặt."""
	customers = tuple(customers)
	if not customers:
		return {}
	ref = getdate(ref_date) if ref_date else getdate(frappe.utils.nowdate())
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust, COUNT(DISTINCT sii.item_group) AS n
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND IFNULL(si.is_return, 0) = 0
		  AND si.posting_date BETWEEN %(start)s AND %(ref)s
		  AND si.customer IN %(who)s
		GROUP BY si.customer
		""",
		{"start": add_days(ref, -int(days)), "ref": ref, "who": customers},
		as_dict=True,
	)
	return {r.cust: r.n for r in rows}


def customers_in_groups(groups: list[str]) -> list[dict]:
	"""Roster khách hiện thuộc `groups` (Customer.customer_group hiện tại).

	Dùng cho coverage & "Chưa mua" — đây là ẢNH HIỆN TẠI (khác attribution
	doanh số theo snapshot hoá đơn), đúng ngữ nghĩa "khách của kênh bây giờ".
	"""
	if not groups:
		return []
	return frappe.get_all(
		"Customer",
		filters={"customer_group": ["in", groups], "disabled": 0},
		fields=["name", "customer_name"],
	)


def revenue_by_customer(groups: list[str], start, end) -> dict:
	"""{customer: doanh số net_total TRƯỚC thuế} trong [start,end] (loại opening)."""
	if not groups:
		return {}
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust, SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		GROUP BY si.customer
		""",
		{"s": start, "e": end, "g": tuple(groups)},
		as_dict=True,
	)
	return {r.cust: flt(r.amt) for r in rows}


def active_customers(groups: list[str], start, end) -> set:
	"""Tập customer có ít nhất 1 đơn (loại opening, trả hàng) trong [start,end]."""
	if not groups:
		return set()
	rows = frappe.db.sql(
		"""
		SELECT DISTINCT si.customer AS cust
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND IFNULL(si.is_return, 0) = 0
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		""",
		{"s": start, "e": end, "g": tuple(groups)},
		as_dict=True,
	)
	return {r.cust for r in rows}


def customer_names(names: list[str]) -> dict:
	"""{customer: customer_name} — 1 query IN, None-safe."""
	names = [n for n in set(names) if n]
	if not names:
		return {}
	rows = frappe.get_all(
		"Customer", filters={"name": ["in", names]}, fields=["name", "customer_name"]
	)
	return {r.name: r.customer_name for r in rows}
