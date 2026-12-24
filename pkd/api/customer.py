# -*- coding: utf-8 -*-
"""customer.get_customer_detail — hồ sơ 1 khách (blueprint Mục 8).

Quyền = _guard() (QĐ #2: trong phòng ai cũng xem như nhau, không scope theo khách).
Doanh số loại opening; công nợ giữ opening. Không margin. Display từ salep try/except.
hist=1 (xem _history): 12 tháng, hạng, phân khúc, cơ cấu nhóm hàng tính cả hệ thống cũ, thêm doanh số từng năm. Số đơn, nhịp
đặt hàng, siêu thị, hoá đơn chỉ có trên ERPNext.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import add_months, add_days, flt, get_first_day, getdate, nowdate

from pkd.api._history import growth, month_label, plus_old, twelve_months, with_history
from pkd.api._metrics import life_segment
from pkd.api.report import _fiscal_years, with_old_years
from pkd.api.utils import _guard, channel_of_group, get_settings, iso, pct


def _net(customer, start, end) -> float:
	"""Thực bán trên hoá đơn ERPNext của một khách trong [start, end]."""
	return flt(frappe.db.sql(
		"""
		SELECT SUM(net_total) FROM `tabSales Invoice`
		WHERE docstatus = 1 AND IFNULL(is_opening, 'No') != 'Yes' AND customer = %(c)s AND posting_date BETWEEN %(s)s AND %(e)s
		""",
		{"c": customer, "s": start, "e": end},
	)[0][0])


def yearly_sales(customer, so, today) -> list[dict]:
	"""Doanh số từng năm tài chính của khách, từ năm mua đầu đến nay (mới → cũ), gồm số hệ thống cũ: [{label "2025-2026", net,
	running: năm đang chạy, pct: tăng trưởng so năm liền trước (năm đã xong, đủ số), gap: năm có tháng không hệ thống nào đủ số,
	since: "T1/2023" khi chỉ thiếu các tháng đầu năm (số cũ bắt đầu giữa năm) | None}]."""
	first_invoice = frappe.db.sql("""SELECT MIN(posting_date) FROM `tabSales Invoice` WHERE docstatus = 1
		AND IFNULL(is_opening, 'No') != 'Yes' AND customer = %s""", customer)[0][0]
	old = so.months(f"{so.first}-01", so.end, customers=[customer]) if so.first else {}
	out = []
	for f in with_old_years(_fiscal_years(), so):
		start, end = getdate(f["year_start_date"]), getdate(f["year_end_date"])
		if start > today:
			continue
		net = sum(v["net"] for m, v in old.items() if str(start)[:7] <= m <= str(end)[:7])
		if first_invoice and getdate(first_invoice) <= end:
			net += _net(customer, start, end)
		gap = so.window(start, min(end, today))["gap"]
		out.append({"label": f["name"], "net": net, "running": end >= today, "gap": bool(gap),
			"since": month_label(f"{so.first}-01") if gap and so.first and max(gap) < so.first <= str(end)[:7] else None})
	while out and not out[-1]["net"]:
		out.pop()
	for cur, prev in zip(out, [*out[1:], None]):
		cur["pct"] = growth(cur["net"], prev["net"]) if prev and not (cur["running"] or cur["gap"] or prev["gap"]) else None
	return out


def customer_history(customer, so) -> dict:
	"""{cutover, label, linked: khách này đã nối với khách của hệ thống cũ, first / last: tháng mua đầu / cuối ở hệ thống cũ
	"T3/2019" | None}."""
	span = so.spans().get(customer)
	return {**so.meta(), "linked": customer in so.customers(), "first": month_label(span[0]) if span else None,
		"last": month_label(span[1]) if span else None}


def _series_12m_customer(customer, today, so=None):
	"""Doanh số 12 tháng của khách. so: xem History.series_12m (thêm ly, old)."""
	rows = frappe.db.sql(
		"""
		SELECT DATE_FORMAT(si.posting_date, '%%Y-%%m') AS ym, SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.customer = %(c)s AND si.posting_date BETWEEN %(s)s AND %(e)s
		GROUP BY ym ORDER BY ym
		""",
		{"c": customer, "s": add_months(get_first_day(today), -23 if so else -11), "e": today},
		as_dict=True,
	)
	found = {r.ym: flt(r.amt) for r in rows}
	if so:
		old = so.months(add_months(get_first_day(today), -23), today, customers=[customer])
		return so.series_12m(found, {m: v["net"] for m, v in old.items()}, today)
	out = []
	for i in range(12):
		d = add_months(get_first_day(today), -(11 - i))
		ym = d.strftime("%Y-%m")
		out.append({"month": ym, "amount": found.get(ym, 0.0)})
	return out


def _rank(avg_monthly, settings):
	if avg_monthly is None:
		return None
	if avg_monthly >= flt(settings.hang_a_vnd):
		return "A"
	if avg_monthly >= flt(settings.hang_b_vnd):
		return "B"
	return "C"


@frappe.whitelist()
def get_customer_detail(customer, hist=None):
	"""Hồ sơ + 12m + nhịp + segment + nợ + SKU mix + 20 HĐ + (MT: outlets) + display.

	hist=1 và có số hệ thống cũ → series_12m[] thêm ly, old; profile.avg_monthly / hang (None khi 12 tháng qua có tháng thiếu
	  số), segment, top_sku_mix gồm số cũ; thêm
	  years: xem yearly_sales; history: customer_history + gap (tháng trong 12 tháng qua không hệ thống nào đủ số)."""
	_guard()
	if not frappe.db.exists("Customer", customer):
		frappe.throw(_("Khách không tồn tại: {0}").format(customer))
	return with_history(hist, lambda so: _customer_detail(customer, so))


def _customer_detail(customer, so) -> dict:
	settings = get_settings()
	today = getdate(nowdate())
	cust = frappe.db.get_value(
		"Customer", customer, ["customer_name", "customer_group", "territory"], as_dict=True
	)
	channel = channel_of_group(cust.customer_group)

	# Thống kê per-customer (1 query).
	st = frappe.db.sql(
		"""
		SELECT COUNT(*) AS orders, MIN(si.posting_date) AS first_o, MAX(si.posting_date) AS last_o,
		       SUM(CASE WHEN si.posting_date > %(w90)s THEN si.net_total ELSE 0 END) AS rev90,
		       SUM(CASE WHEN si.posting_date > %(w180)s AND si.posting_date <= %(w90)s THEN si.net_total ELSE 0 END) AS prev90,
		       SUM(CASE WHEN si.posting_date > %(y1)s THEN si.net_total ELSE 0 END) AS rev12
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes' AND si.customer = %(c)s
		""",
		{"c": customer, "w90": add_days(today, -90), "w180": add_days(today, -180), "y1": add_months(today, -12)},
		as_dict=True,
	)[0]

	orders = st.orders or 0
	avg_monthly = flt(st.rev12) / 12.0
	mix_after = add_months(today, -12)   # SKU mix: sau ngày này
	span, partial = None, False
	if so:
		start12 = twelve_months(today)[0]
		avg_monthly = so.monthly_average(lambda start, end: _net(customer, start, end), today, customers=[customer])
		mix_after = add_days(start12, -1)
		span, partial = so.spans().get(customer), so.unsettled(today)
	segment = life_segment(span, st.first_o, st.last_o, st.rev90, None if partial else st.prev90, today, settings)
	cycle = {"avg_days": None, "last_order": None, "days_since": None, "qua_nhip": False}
	if orders and st.last_o:
		first_o, last_o = getdate(st.first_o), getdate(st.last_o)
		days_since = (today - last_o).days
		avg_cycle = ((last_o - first_o).days / (orders - 1)) if orders > 1 else None
		hs = flt(settings.he_so_qua_nhip) or 1.5
		cycle = {
			"avg_days": round(avg_cycle, 1) if avg_cycle else None,
			"last_order": iso(last_o),
			"days_since": days_since,
			"qua_nhip": bool(avg_cycle and days_since > avg_cycle * hs),
		}

	# Công nợ.
	debt_row = frappe.db.sql(
		"""
		SELECT
		  SUM(si.outstanding_amount) AS total,
		  SUM(CASE WHEN DATEDIFF(%(t)s, COALESCE(si.due_date, si.posting_date)) <= 0 THEN si.outstanding_amount ELSE 0 END) AS cur,
		  SUM(CASE WHEN DATEDIFF(%(t)s, COALESCE(si.due_date, si.posting_date)) BETWEEN 1 AND 30 THEN si.outstanding_amount ELSE 0 END) AS d1_30,
		  SUM(CASE WHEN DATEDIFF(%(t)s, COALESCE(si.due_date, si.posting_date)) BETWEEN 31 AND 60 THEN si.outstanding_amount ELSE 0 END) AS d31_60,
		  SUM(CASE WHEN DATEDIFF(%(t)s, COALESCE(si.due_date, si.posting_date)) BETWEEN 61 AND 90 THEN si.outstanding_amount ELSE 0 END) AS d61_90,
		  SUM(CASE WHEN DATEDIFF(%(t)s, COALESCE(si.due_date, si.posting_date)) > 90 THEN si.outstanding_amount ELSE 0 END) AS d90p
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND si.outstanding_amount > 0 AND si.customer = %(c)s
		""",
		{"t": today, "c": customer},
		as_dict=True,
	)[0]
	debt = {
		"outstanding": flt(debt_row.total),
		"buckets": {
			"current": flt(debt_row.cur), "d1_30": flt(debt_row.d1_30), "d31_60": flt(debt_row.d31_60),
			"d61_90": flt(debt_row.d61_90), "d90p": flt(debt_row.d90p), "total": flt(debt_row.total),
		},
	}

	# SKU mix (12 tháng).
	sku_rows = frappe.db.sql(
		"""
		SELECT sii.item_group AS ig, SUM(sii.net_amount) AS amt
		FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.customer = %(c)s AND si.posting_date > %(y1)s
		GROUP BY sii.item_group ORDER BY amt DESC
		""",
		{"c": customer, "y1": mix_after},
		as_dict=True,
	)
	mix = {r.ig: flt(r.amt) for r in sku_rows}
	if so:
		mix = plus_old(mix, so.rows(start12, today, by="group", customers=[customer]))
		mix = dict(sorted(mix.items(), key=lambda x: (-x[1], x[0])))
	mix = dict(list(mix.items())[:12])
	sku_total = sum(mix.values())
	top_sku_mix = [{"item_group": g, "amount": v, "pct": pct(v, sku_total)} for g, v in mix.items()]

	# 20 HĐ gần nhất.
	invoices = [
		{
			"name": r.name,
			"posting_date": iso(r.posting_date),
			"grand_total": flt(r.grand_total),
			"outstanding": flt(r.outstanding_amount),
			"status": r.status,
		}
		for r in frappe.get_all(
			"Sales Invoice",
			filters={"customer": customer, "docstatus": 1},
			fields=["name", "posting_date", "grand_total", "outstanding_amount", "status"],
			order_by="posting_date desc",
			limit=20,
		)
	]

	result = {
		"profile": {
			"name": customer,
			"customer_name": cust.customer_name,
			"group": cust.customer_group,
			"channel": channel,
			"territory": cust.territory,
			"hang": _rank(avg_monthly, settings),
			"avg_monthly": avg_monthly,
			"orders": orders,
		},
		"series_12m": _series_12m_customer(customer, today, so),
		"cycle": cycle,
		"segment": segment,
		"debt": debt,
		"top_sku_mix": top_sku_mix,
		"invoices": invoices,
	}

	if so:
		result["years"] = yearly_sales(customer, so, today)
		result["history"] = {**customer_history(customer, so), "gap": so.window(start12, today)["gap"]}

	# MT: outlets theo shipping_address_name.
	if channel == "mt":
		result["outlets"] = _customer_outlets(customer, today)

	# Trưng bày (salep) — try/except.
	result["display"] = _display_for(customer)
	return result


def _customer_outlets(customer, today):
	rows = frappe.db.sql(
		"""
		SELECT si.shipping_address_name AS addr, SUM(si.net_total) AS amt, MAX(si.posting_date) AS last_o
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.customer = %(c)s AND si.posting_date > %(y1)s
		GROUP BY si.shipping_address_name ORDER BY amt DESC
		""",
		{"c": customer, "y1": add_months(today, -12)},
		as_dict=True,
	)
	return [
		{"shipping_address_name": r.addr or "(không ghi địa chỉ)", "amount": flt(r.amt), "last_invoice": iso(r.last_o) if r.last_o else None}
		for r in rows
	]


def _display_for(customer):
	try:
		from salep.api.dashboard import npp_summary
	except ImportError:
		return {"available": False}
	try:
		rows = npp_summary(distributor=customer) or []
	except frappe.PermissionError:
		return {"available": True, "authorized_salep": False}
	row = rows[0] if rows else {}
	return {
		"available": True,
		"authorized_salep": True,
		"participations": int(row.get("total_participations") or 0),
		"approved": int(row.get("approved_participations") or 0),
		"distinct_points": int(row.get("distinct_points") or 0),
	}
