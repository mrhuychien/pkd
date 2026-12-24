# -*- coding: utf-8 -*-
"""channel — dashboard 3 kênh NPP / MT / Du lịch (blueprint Mục 8).

Doanh số loại opening, so kỳ period-aligned. MT ưu tiên trailing (sell-in nhiễu PO).
Attribution theo si.customer_group. Không margin. Hygiene flags bật/tắt bảng.
hist=1 (xem _history): các tháng trước khi dùng ERPNext lấy số của hệ thống cũ — đường 12 tháng, mức độ tập trung, phân khúc
khách, chuỗi so cùng kỳ năm trước, khách mới thật hay khách cũ mua lại. Payload thêm `history` + các khoá ghi ở từng hàm.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, add_days, flt, get_first_day, get_last_day, getdate, nowdate

from pkd.api._history import (
	came_back,
	growth,
	is_month_end,
	month_label,
	old_only,
	plus_old,
	span_label,
	twelve_months,
	with_history,
)
from pkd.api._metrics import (
	SEGMENT_RANK,
	active_customers,
	customer_names,
	customers_in_groups,
	order_stats,
	revenue_by_customer,
	segment_map,
	sku_group_count,
)
from pkd.api.debt import _aging_buckets, _top_debtors, channel_dso
from pkd.api.utils import (
	CHANNEL_LABELS,
	_guard,
	get_settings,
	groups_of,
	growth_pct,
	iso,
	pct,
	period_mtd,
)

GENERIC_TERRITORY = {None, "", "All Territories", "Vietnam", "Việt Nam"}


# ─── Helper chung ────────────────────────────────────────────────────────────
def _series_12m(groups, today, channel=None, so=None) -> list[dict]:
	"""Doanh số 12 tháng gần nhất theo tháng (loại opening). so: xem History.series_12m (thêm ly, old)."""
	if not groups:
		return []
	start = get_first_day(add_months(getdate(today), -23 if so else -11))
	rows = frappe.db.sql(
		"""
		SELECT DATE_FORMAT(si.posting_date, '%%Y-%%m') AS ym, SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		GROUP BY ym ORDER BY ym
		""",
		{"s": start, "e": today, "g": tuple(groups)},
		as_dict=True,
	)
	found = {r.ym: flt(r.amt) for r in rows}
	if so:
		old = so.months(start, today, channel=channel)
		return so.series_12m(found, {m: v["net"] for m, v in old.items()}, today)
	out = []
	for i in range(12):
		d = add_months(get_first_day(getdate(today)), -(11 - i))
		ym = d.strftime("%Y-%m")
		out.append({"month": ym, "amount": found.get(ym, 0.0)})
	return out


def _outstanding_by_customer(groups) -> dict:
	if not groups:
		return {}
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust, SUM(si.outstanding_amount) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND si.outstanding_amount > 0
		  AND si.customer_group IN %(g)s
		GROUP BY si.customer
		""",
		{"g": tuple(groups)},
		as_dict=True,
	)
	return {r.cust: flt(r.amt) for r in rows}


def _pareto(rev_by_cust: dict) -> dict:
	vals = sorted((v for v in rev_by_cust.values() if v), reverse=True)
	total = sum(vals)
	if not total:
		return {"top5_pct": None, "top10_pct": None, "npp_for_80": None}
	cum, n80 = 0.0, 0
	for v in vals:
		cum += v
		n80 += 1
		if cum >= total * 0.8:
			break
	return {
		"top5_pct": round(sum(vals[:5]) / total * 100, 1),
		"top10_pct": round(sum(vals[:10]) / total * 100, 1),
		"npp_for_80": n80,
	}


# ─── NPP ─────────────────────────────────────────────────────────────────────
@frappe.whitelist()
def get_npp_dashboard(hist=None):
	"""Coverage · 12m · segments + biến động · Pareto · SKU mix · quá nhịp · aging.

	hist=1 và có số hệ thống cũ → series_12m[] thêm ly, old; pareto trên 12 tháng lịch gồm số cũ; history {cutover, label,
	gap: tháng trong 12 tháng qua không hệ thống nào đủ số (→ debt.dso None), unlinked: số NPP cũ có mua trong 12 tháng đó mà
	chưa nối với khách trên ERPNext (có trong doanh số, không có trong phân khúc); partial: coverage và SKU mix, luôn chỉ đếm
	hoá đơn trên ERPNext, xét cả tháng của hệ thống cũ}."""
	_guard()
	return with_history(hist, _npp)


def _npp(so) -> dict:
	settings = get_settings()
	today = getdate(nowdate())
	npp = groups_of("npp")
	period = period_mtd(today)

	roster = customers_in_groups(npp)
	roster_names = [r.name for r in roster]
	total = len(roster_names)
	win = int(settings.cua_so_hoat_dong or 90)
	active = active_customers(npp, add_days(today, -win), today)
	bought_mtd = active_customers(npp, period["start"], today)
	coverage = {
		"active": len(active),
		"bought_mtd": len(bought_mtd),
		"total": total,
		"pct": pct(len(active), total),
	}

	rev_mtd = revenue_by_customer(npp, period["start"], today)
	if so:
		start12 = twelve_months(today)[0]
		old_12m = so.rows(start12, today, by="customer", channel="npp")
		rev_12m_cust = plus_old(revenue_by_customer(npp, start12, today), old_12m)
	else:
		rev_12m_cust = revenue_by_customer(npp, add_months(today, -12), today)

	# Segments (count + amount MTD); "Chưa mua" = roster chưa có đơn.
	seg_now = segment_map(npp, today, so)
	seg_count, seg_amount = {}, {}
	for cust, s in seg_now.items():
		seg_count[s] = seg_count.get(s, 0) + 1
		seg_amount[s] = seg_amount.get(s, 0.0) + rev_mtd.get(cust, 0.0)
	never = [c for c in roster_names if c not in seg_now]
	if never:
		seg_count["Chưa mua"] = len(never)
	seg_order = ["Mới", "Tăng trưởng", "Ổn định", "Suy giảm", "Ngủ đông", "Mất", "Chưa mua"]
	segments = [
		{"segment": s, "count": seg_count.get(s, 0), "amount": seg_amount.get(s, 0.0)}
		for s in seg_order if seg_count.get(s, 0)
	]

	# Biến động segment (hôm nay vs đầu tháng).
	seg_anchor = segment_map(npp, get_first_day(today), so)
	changes = []
	for cust, ns in seg_now.items():
		os_ = seg_anchor.get(cust)
		if os_ and os_ != ns:
			changes.append(
				{"customer": cust, "from": os_, "to": ns, "drop": SEGMENT_RANK[ns] - SEGMENT_RANK[os_]}
			)
	changes.sort(key=lambda x: x["drop"], reverse=True)
	changes = changes[:50]
	cnames = customer_names([c["customer"] for c in changes])
	for c in changes:
		c["customer_name"] = cnames.get(c["customer"]) or c["customer"]

	# SKU mix (khách active 90d).
	min_sku = int(settings.sku_toi_thieu or 3)
	sku_counts = sku_group_count(npp, 90, today)
	sku_ok = sum(1 for n in sku_counts.values() if n >= min_sku)
	thieu = [{"customer": c, "groups_bought": n} for c, n in sku_counts.items() if n < min_sku]
	thieu.sort(key=lambda x: x["groups_bought"])
	thieu = thieu[:50]
	tnames = customer_names([t["customer"] for t in thieu])
	for t in thieu:
		t["customer_name"] = tnames.get(t["customer"]) or t["customer"]
		t["route"] = f"/khach/{t['customer']}"
	sku_mix = {"du_nhom_pct": (round(sku_ok / len(sku_counts) * 100, 1) if sku_counts else None), "thieu": thieu}

	# Quá nhịp tái đặt.
	hs = flt(settings.he_so_qua_nhip) or 1.5
	stats = order_stats(npp, today)
	overdue = []
	for cust, s in stats.items():
		cyc = s["avg_cycle"]
		if cyc and cyc > 0 and s["days_since"] > cyc * hs:
			overdue.append(
				{"customer": cust, "avg_cycle": round(cyc, 1), "days_since": s["days_since"], "route": f"/khach/{cust}"}
			)
	overdue.sort(key=lambda x: x["days_since"], reverse=True)
	overdue = overdue[:50]
	onames = customer_names([o["customer"] for o in overdue])
	for o in overdue:
		o["customer_name"] = onames.get(o["customer"]) or o["customer"]

	debt_buckets = _aging_buckets(npp, today)
	debt = {"buckets": debt_buckets, "dso": channel_dso(debt_buckets["total"], "npp", today, so), "top": _top_debtors(npp, today, 15)}

	out = {
		"coverage": coverage,
		"series_12m": _series_12m(npp, today, "npp", so),
		"segments": segments,
		"segment_changes": changes,
		"pareto": _pareto(rev_12m_cust),
		"sku_mix": sku_mix,
		"overdue_reorder": overdue,
		"debt": debt,
	}
	if so:
		out["history"] = {**so.meta(), "gap": so.window(start12, today)["gap"], "unlinked": sum(1 for k in old_12m if old_only(k)),
			"partial": so.touches(add_days(today, -max(win, 90)), today)}
	return out


# ─── MT ──────────────────────────────────────────────────────────────────────
def _mt_addr_pct(groups, start, end) -> float:
	"""% hoá đơn MT có shipping_address_name (hygiene)."""
	if not groups:
		return 0.0
	row = frappe.db.sql(
		"""
		SELECT COUNT(*) AS total,
		       SUM(CASE WHEN si.shipping_address_name IS NOT NULL AND si.shipping_address_name != ''
		                THEN 1 ELSE 0 END) AS with_addr
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		""",
		{"s": start, "e": end, "g": tuple(groups)},
		as_dict=True,
	)[0]
	if not row.total:
		return 0.0
	return round((row.with_addr or 0) / row.total * 100, 1)


def _net_of(customers, start, end, so) -> dict:
	"""{khách: thực bán} của chính các khách này trong các tháng trọn [start, end]: hoá đơn ở mọi nhóm khách + số hệ thống cũ."""
	if not customers:
		return {}
	rows = frappe.db.sql(
		"""
		SELECT si.customer AS cust, SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s AND si.customer IN %(c)s
		GROUP BY si.customer
		""",
		{"s": start, "e": end, "c": tuple(customers)},
		as_dict=True,
	)
	return plus_old({r.cust: flt(r.amt) for r in rows}, so.window(start, end, by="customer", customers=customers)["rows"])


def _mt_year_ago(today, n, so) -> dict | None:
	"""YoY của chuỗi khi "n tháng tính đến ngày này năm trước" chạm số hệ thống cũ (chỉ có theo tháng): so n tháng TRỌN gần nhất với
	cùng các tháng đó năm trước → {label "T9–T11/2026", prev_label, start, end, prev_start, prev_end, ok: hai kỳ đủ số}.
	None: năm trước đã nằm trọn trên ERPNext, so cùng số ngày như thường."""
	if not so.touches(add_months(today, -12 - n), add_months(today, -12)):
		return None
	end = today if is_month_end(today) else getdate(add_days(get_first_day(today), -1))
	start = getdate(get_first_day(add_months(end, 1 - n)))
	prev_start, prev_end = getdate(add_months(start, -12)), getdate(get_last_day(add_months(end, -12)))
	return {"label": span_label(start, end), "prev_label": span_label(prev_start, prev_end), "start": start, "end": end,
		"prev_start": prev_start, "prev_end": prev_end, "ok": so.window(start, end)["ok"] and so.window(prev_start, prev_end)["ok"]}


def _mt_gone(mt, yoy, today, so) -> dict:
	"""Chuỗi có mua trong các tháng của năm trước (yoy) mà từ đầu các tháng đó năm nay chưa mua lại — gồm cả chuỗi chỉ có ở hệ
	thống cũ, không có mặt trong bảng chuỗi. {count, total, unlinked: {count, total}: chuỗi cũ chưa nối với khách trên ERPNext, đếm
	riêng vì có thể đang mua dưới tên khác, rows: tối đa 20 [{customer, customer_name, route (None: chưa nối), old_only, amount: thực
	bán các tháng đó năm trước, last: tháng mua cuối "T10/2025"}]}"""
	months = so.months(yoy["prev_start"], today, by="customer", channel="mt", mode="current")
	amounts = plus_old(revenue_by_customer(mt, yoy["prev_start"], yoy["prev_end"]),
		so.window(yoy["prev_start"], yoy["prev_end"], by="customer", channel="mt", mode="current")["rows"])
	bought = [k for k, v in amounts.items() if v > 0]
	last_invoice = dict(frappe.db.sql("""SELECT customer, MAX(posting_date) FROM `tabSales Invoice` WHERE docstatus = 1
		AND IFNULL(is_opening, 'No') != 'Yes' AND IFNULL(is_return, 0) = 0 AND posting_date <= %(t)s AND customer IN %(c)s
		GROUP BY customer""",
		{"t": today, "c": tuple(bought)})) if bought else {}
	labels, rows = so.customers(), []
	names = customer_names([k for k in bought if not old_only(k)])
	for k in bought:
		last = max([m for m, v in months.get(k, {}).items() if v["gross"] > 0 or v["net"] > 0] + [str(last_invoice.get(k) or "")[:7]])
		if last < str(yoy["start"])[:7]:
			rows.append({"customer": k, "customer_name": names.get(k) or (labels.get(k) or {}).get("customer_name") or k,
				"route": None if old_only(k) else f"/khach/{k}", "old_only": old_only(k), "amount": amounts[k],
				"last": month_label(last)})
	rows.sort(key=lambda x: (-x["amount"], x["customer_name"]))
	linked, loose = ([r["amount"] for r in rows if r["old_only"] is x] for x in (False, True))
	return {"count": len(linked), "total": sum(linked), "unlinked": {"count": len(loose), "total": sum(loose)}, "rows": rows[:20]}


@frappe.whitelist()
def get_mt_dashboard(chain=None, hist=None):
	"""Hygiene địa chỉ · bảng chuỗi (ưu tiên trailing) · outlets khi chọn chuỗi.

	hist=1 và có số hệ thống cũ → history {cutover, label} +
	  yoy: None (năm trước đã ở ERPNext, chains[].yoy_pct so cùng số ngày như thường) | {label, prev_label, start, end, prev_start,
	    prev_end, ok} — khi đó chains[].yoy_pct so các tháng trọn này, chains[].yoy = [năm nay, năm trước] | None khi thiếu số;
	  gone (khi yoy.ok): xem _mt_gone;  chains[].growth_pct = None khi kỳ trước còn chạm tháng của hệ thống cũ."""
	_guard()
	return with_history(hist, lambda so: _mt(chain, so))


def _mt(chain, so) -> dict:
	settings = get_settings()
	today = getdate(nowdate())
	mt = groups_of("mt")
	n = int(settings.mt_trailing_thang or 3)
	period = period_mtd(today)

	# Hygiene (theo trailing N tháng).
	trail_start = add_months(today, -n)
	addr_pct = _mt_addr_pct(mt, trail_start, today)
	addr_ok = addr_pct >= flt(settings.mt_addr_nguong_pct or 80)

	mtd_map = revenue_by_customer(mt, period["start"], today)
	trail_map = revenue_by_customer(mt, trail_start, today)
	prev_map = revenue_by_customer(mt, add_months(today, -2 * n), add_months(today, -n))
	yoy_map = revenue_by_customer(mt, add_months(today, -12 - n), add_months(today, -12))
	stats = order_stats(mt, today)
	out_map = _outstanding_by_customer(mt)
	silence = int(settings.mt_ngay_im_lang or 30)

	custs = set(mtd_map) | set(trail_map) | set(stats) | set(out_map)
	names = customer_names(list(custs))
	yoy = _mt_year_ago(today, n, so) if so else None
	if yoy and yoy["ok"]:
		yoy_cur, yoy_prev = (_net_of(custs, yoy[a], yoy[b], so) for a, b in (("start", "end"), ("prev_start", "prev_end")))
	split = bool(so) and so.touches(add_months(today, -2 * n), today)
	chains = []
	for c in custs:
		s = stats.get(c, {})
		chains.append(
			{
				"customer": c,
				"customer_name": names.get(c) or c,
				"mtd": flt(mtd_map.get(c, 0.0)),
				"trailing_3m": flt(trail_map.get(c, 0.0)),
				"prev_3m_aligned": flt(prev_map.get(c, 0.0)),
				"growth_pct": growth_pct(trail_map.get(c, 0.0), prev_map.get(c, 0.0)),
				"yoy_pct": growth_pct(trail_map.get(c, 0.0), yoy_map.get(c, 0.0)),
				"last_invoice": iso(s.get("last_order")) if s.get("last_order") else None,
				"days_silent": s.get("days_since"),
				"outstanding": flt(out_map.get(c, 0.0)),
				"route": f"/khach/{c}",
			}
		)
		if split:
			chains[-1]["growth_pct"] = None
		if yoy:
			two = [yoy_cur.get(c, 0.0), yoy_prev.get(c, 0.0)] if yoy["ok"] else None
			chains[-1].update(yoy=two, yoy_pct=growth(*two) if two else None)
	chains.sort(key=lambda x: x["trailing_3m"], reverse=True)

	result = {
		"hygiene": {"addr_pct": addr_pct, "addr_ok": addr_ok},
		"chains": chains,
		"trailing_months": n,
		"silence_days": silence,
		"meta": {"note": "Sell-in, nhiễu theo PO — ưu tiên trailing 3 tháng"},
	}
	if so:
		result["history"] = so.meta()
		result["yoy"] = {k: iso(v) if k in ("start", "end", "prev_start", "prev_end") else v for k, v in yoy.items()} if yoy else None
		if yoy and yoy["ok"]:
			result["gone"] = _mt_gone(mt, yoy, today, so)

	if chain:
		result["outlets"] = _mt_outlets(mt, chain, today, n, period)
	return result


def _mt_outlets(mt, chain, today, n, period) -> list[dict]:
	"""Chi tiết siêu thị theo shipping_address_name của 1 chuỗi."""
	rows = frappe.db.sql(
		"""
		SELECT si.shipping_address_name AS addr,
		       SUM(CASE WHEN si.posting_date BETWEEN %(ms)s AND %(today)s THEN si.net_total ELSE 0 END) AS mtd,
		       SUM(CASE WHEN si.posting_date BETWEEN %(ts)s AND %(today)s THEN si.net_total ELSE 0 END) AS trail,
		       MAX(si.posting_date) AS last_invoice
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.customer = %(chain)s
		  AND si.customer_group IN %(g)s
		  AND si.posting_date >= %(ts)s
		GROUP BY si.shipping_address_name
		ORDER BY trail DESC
		""",
		{"ms": period["start"], "ts": add_months(today, -n), "today": today, "chain": chain, "g": tuple(mt)},
		as_dict=True,
	)
	return [
		{
			"shipping_address_name": r.addr or "(không ghi địa chỉ)",
			"mtd": flt(r.mtd),
			"trailing_3m": flt(r.trail),
			"last_invoice": iso(r.last_invoice) if r.last_invoice else None,
		}
		for r in rows
	]


# ─── Du lịch ─────────────────────────────────────────────────────────────────
@frappe.whitelist()
def get_tourism_dashboard(hist=None):
	"""By territory (+clean flag) · khách mới · tỷ lệ đơn 2 · khách quen im ắng · 12m.

	hist=1 và có số hệ thống cũ → series_12m[] thêm ly, old; new_customers + second_order_rate chỉ tính khách CHƯA từng mua ở hệ
	thống cũ; returning_customers {count, list}: khách cũ MUA LẠI trong tháng này (_history.came_back); history {cutover, label,
	territory_partial: bảng theo tỉnh / khu vực (chỉ hoá đơn ERPNext) còn thiếu các tháng của hệ thống cũ}."""
	_guard()
	return with_history(hist, _tourism)


def _tourism(so) -> dict:
	settings = get_settings()
	today = getdate(nowdate())
	dl = groups_of("dulich")
	period = period_mtd(today)

	# By territory (trailing 12 tháng).
	by_territory, territory_clean = _tourism_territory(dl, today)

	stats = order_stats(dl, today)  # first_order/last_order/orders/avg_cycle/days_since
	known = so.spans() if so else {}  # khách từng mua ở hệ thống cũ

	# Khách mới: đơn ĐẦU rơi vào kỳ MTD.
	first_mtd = []
	for c, s in stats.items():
		if s["first_order"] and period["start"] <= s["first_order"] <= today:
			first_mtd.append(c)
	lost = int(settings.ngay_mat or 90)
	back = [c for c, s in stats.items() if s["first_buy"] and s["first_buy"] >= period["start"] and came_back(known.get(c), s["first_buy"], lost)]
	nnames = customer_names({*first_mtd, *back})

	def listed(custs):
		return {
			"count": len(custs),
			"list": [{"customer": c, "customer_name": nnames.get(c) or c, "route": f"/khach/{c}"} for c in custs],
		}

	new_customers = listed([c for c in first_mtd if c not in known])

	# Tỷ lệ đơn thứ 2: trong số khách có đơn đầu ≤180 ngày, bao nhiêu % đã có ≥2 đơn.
	recent_first = [s for c, s in stats.items() if s["first_order"] and (today - s["first_order"]).days <= 180 and c not in known]
	if recent_first:
		second = sum(1 for s in recent_first if s["orders"] >= 2)
		second_order_rate = round(second / len(recent_first) * 100, 1)
	else:
		second_order_rate = None

	# Khách quen im ắng: ≥3 đơn & quá nhịp.
	hs = flt(settings.he_so_qua_nhip) or 1.5
	quiet = []
	for c, s in stats.items():
		cyc = s["avg_cycle"]
		if s["orders"] >= 3 and cyc and cyc > 0 and s["days_since"] > cyc * hs:
			quiet.append({"customer": c, "avg_cycle": round(cyc, 1), "days_since": s["days_since"], "route": f"/khach/{c}"})
	quiet.sort(key=lambda x: x["days_since"], reverse=True)
	quiet = quiet[:50]
	qnames = customer_names([q["customer"] for q in quiet])
	for q in quiet:
		q["customer_name"] = qnames.get(q["customer"]) or q["customer"]

	out = {
		"by_territory": by_territory,
		"territory_clean": territory_clean,
		"new_customers": new_customers,
		"second_order_rate": second_order_rate,
		"quiet_regulars": quiet,
		"series_12m": _series_12m(dl, today, "dulich", so),
	}
	if so:
		out["returning_customers"] = listed(back)
		out["history"] = {**so.meta(), "territory_partial": so.touches(add_months(today, -12), today)}
	return out


def _tourism_territory(dl, today):
	"""Doanh số theo territory 12 tháng + cờ territory_clean (≥90% có tỉnh không generic)."""
	if not dl:
		return [], False
	rows = frappe.db.sql(
		"""
		SELECT si.territory AS terr, SUM(si.net_total) AS amt, COUNT(*) AS cnt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		GROUP BY si.territory ORDER BY amt DESC
		""",
		{"s": add_months(today, -12), "e": today, "g": tuple(dl)},
		as_dict=True,
	)
	total_cnt = sum(r.cnt for r in rows)
	clean_cnt = sum(r.cnt for r in rows if r.terr not in GENERIC_TERRITORY)
	territory_clean = bool(total_cnt) and (clean_cnt / total_cnt) >= 0.9
	by_territory = [
		{"territory": r.terr or "(chưa rõ)", "amount": flt(r.amt), "invoices": r.cnt}
		for r in rows
	]
	return by_territory, territory_clean
