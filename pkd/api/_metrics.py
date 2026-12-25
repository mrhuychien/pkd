# -*- coding: utf-8 -*-
"""Chỉ số per-customer dùng chung: segment vòng đời, nhịp tái đặt, SKU mix.

Dùng bởi actions (hàng đợi), channel (dashboard kênh), customer (drill-down).
Mọi doanh số ở đây LOẠI is_opening + docstatus=1 (luật #1). Attribution theo
si.customer_group (snapshot). Không có margin/COGS ở bất kỳ đâu (QĐ #3).
"""

from __future__ import annotations

import frappe
from frappe.utils import add_days, flt, getdate

from pkd.api._history import lifetime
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

	first, last: hoá đơn ERPNext đầu / cuối tới ref; span = History.spans().get(khách) → lần mua đầu / cuối tính cả hệ thống cũ, chưa
	có lần nào → "Chưa mua". rev90 = doanh số 90 ngày tới ref, prev90 = 90 ngày liền trước đó: 0 mà nay có mua là tăng trưởng, None =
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


def segment_map(groups: list[str], ref_date, so=None) -> dict:
	"""{customer: segment} cho mọi khách CÓ ĐƠN thuộc `groups`, tính tại ref_date.

	(Khách "Chưa mua" không có trong map này — cần roster đầy đủ, xem
	customers_in_groups.)

	so (số hệ thống cũ, xem _history): lần mua đầu / cuối tính cả hệ thống cũ — khách quen có hoá đơn ERPNext đầu tiên gần đây
	không phải khách "Mới", khách của kênh chỉ mua ở hệ thống cũ là "Ngủ đông" / "Mất" chứ không phải "Chưa mua". Còn chạm
	tháng của hệ thống cũ thì không xét tăng / giảm (History.unsettled).
	"""
	if not groups:
		return {}
	settings = get_settings()
	ref = getdate(ref_date)
	w90 = add_days(ref, -90)
	w180 = add_days(ref, -180)

	def read(column, who) -> list:
		# Gom per-customer trong 1 query (tránh N+1): last/first order + rev cửa sổ 90/90.
		return list(frappe.db.sql(
			f"""
			SELECT si.customer AS cust,
			       MAX(si.posting_date) AS last_order,
			       MIN(si.posting_date) AS first_order,
			       SUM(CASE WHEN si.posting_date > %(w90)s THEN si.net_total ELSE 0 END) AS rev90,
			       SUM(CASE WHEN si.posting_date > %(w180)s AND si.posting_date <= %(w90)s
			                THEN si.net_total ELSE 0 END) AS prev90
			FROM `tabSales Invoice` si
			WHERE si.docstatus = 1
			  AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date <= %(ref)s
			  AND {column} IN %(who)s
			GROUP BY si.customer
			""",
			{"w90": w90, "w180": w180, "ref": ref, "who": tuple(who)},
			as_dict=True,
		))

	rows, spans, partial = read("si.customer_group", groups), {}, False
	if so:
		spans, partial = so.spans(), so.unsettled(ref)
		seen = {r.cust for r in rows}
		# Khách của kênh chưa có hoá đơn nào mang nhóm của kênh: chỉ mua ở hệ thống cũ, hoặc vừa được chuyển nhóm.
		rest = [c.name for c in customers_in_groups(groups) if c.name not in seen and c.name in spans and spans[c.name][0] <= ref]
		found = {r.cust: r for r in read("si.customer", rest)} if rest else {}
		rows += [found.get(c) or frappe._dict(cust=c, first_order=None, last_order=None, rev90=0, prev90=0) for c in rest]
	return {r.cust: life_segment(spans.get(r.cust), r.first_order, r.last_order, r.rev90, None if partial else r.prev90,
		ref, settings) for r in rows}


def order_stats(groups: list[str], ref_date=None) -> dict:
	"""{customer: {orders, first_order, first_buy, last_order, avg_cycle, days_since}} — nhịp tái đặt.

	avg_cycle = (last-first)/(orders-1) ngày; None nếu < 2 đơn. first_buy: hoá đơn đầu tiên không phải trả hàng (có thể None).
	"""
	if not groups:
		return {}
	ref = getdate(ref_date) if ref_date else getdate(frappe.utils.nowdate())
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust,
		       COUNT(*) AS orders,
		       MIN(si.posting_date) AS first_order,
		       MIN(CASE WHEN IFNULL(si.is_return, 0) = 0 THEN si.posting_date END) AS first_buy,
		       MAX(si.posting_date) AS last_order
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date <= %(ref)s
		  AND si.customer_group IN %(groups)s
		GROUP BY si.customer
		""",
		{"ref": ref, "groups": tuple(groups)},
		as_dict=True,
	)
	out = {}
	for r in rows:
		first_o, last_o = getdate(r.first_order), getdate(r.last_order)
		span = (last_o - first_o).days
		avg_cycle = (span / (r.orders - 1)) if r.orders and r.orders > 1 else None
		out[r.cust] = {
			"orders": r.orders,
			"first_order": first_o,
			"first_buy": getdate(r.first_buy) if r.first_buy else None,
			"last_order": last_o,
			"avg_cycle": avg_cycle,
			"days_since": (ref - last_o).days,
		}
	return out


def sku_group_count(groups: list[str], days: int, ref_date=None) -> dict:
	"""{customer: số nhóm hàng phân biệt} trong `days` ngày gần nhất (SKU mix NPP)."""
	if not groups:
		return {}
	ref = getdate(ref_date) if ref_date else getdate(frappe.utils.nowdate())
	start = add_days(ref, -int(days))
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust, COUNT(DISTINCT sii.item_group) AS n
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(start)s AND %(ref)s
		  AND si.customer_group IN %(groups)s
		GROUP BY si.customer
		""",
		{"start": start, "ref": ref, "groups": tuple(groups)},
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
	"""Tập customer có ít nhất 1 đơn (loại opening) trong [start,end]."""
	if not groups:
		return set()
	rows = frappe.db.sql(
		"""
		SELECT DISTINCT si.customer AS cust
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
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
