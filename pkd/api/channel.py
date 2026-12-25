# -*- coding: utf-8 -*-
"""channel — dashboard 3 kênh NPP / MT / Du lịch (blueprint Mục 8).

Doanh số loại opening, so kỳ period-aligned. MT ưu tiên trailing (sell-in nhiễu PO).
Tiền theo si.customer_group ghi trên hoá đơn; khách nào còn mua, phân khúc, nhịp đặt, nhóm hàng, công nợ theo khách HIỆN thuộc
kênh. Không margin. Hygiene flags bật/tắt bảng.
hist=1 (xem _history): các tháng trước khi dùng ERPNext lấy số của hệ thống cũ — đường 12 tháng, mức độ tập trung, phân khúc
khách, chuỗi so cùng kỳ năm trước, khách mới thật hay khách cũ mua lại. Payload thêm `history` + các khoá ghi ở từng hàm.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, add_days, flt, get_first_day, get_last_day, getdate, nowdate

from pkd.api._debt_gl import aging, gl_balances, group_balances, group_debt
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
	customer_names,
	customers_in_groups,
	order_stats,
	revenue_by_customer,
	segment_map,
	sku_group_count,
)
from pkd.api.debt import dso, top_debtors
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
	stats = order_stats(roster_names, today)
	active = sum(s["days_since"] <= win for s in stats.values())
	coverage = {
		"active": active,
		"bought_mtd": sum(s["last"] >= period["start"] for s in stats.values()),
		"total": total,
		"pct": pct(active, total),
		"days": win,
	}

	rev_mtd = revenue_by_customer(npp, period["start"], today)
	if so:
		start12 = twelve_months(today)[0]
		old_12m = so.rows(start12, today, by="customer", channel="npp")
		rev_12m_cust = plus_old(revenue_by_customer(npp, start12, today), old_12m)
	else:
		rev_12m_cust = revenue_by_customer(npp, add_months(today, -12), today)

	# Segments (count + amount MTD); "Chưa mua" = roster chưa có đơn.
	seg_now = segment_map(roster_names, today, so, stats)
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
	seg_anchor = segment_map(roster_names, get_first_day(today), so)
	changes = []
	for cust, ns in seg_now.items():
		os_ = seg_anchor.get(cust)
		if os_ and os_ != ns:
			changes.append(
				{"customer": cust, "from": os_, "to": ns, "drop": SEGMENT_RANK[ns] - SEGMENT_RANK[os_]}
			)
	changes.sort(key=lambda x: (-x["drop"], x["customer"]))
	cnames = customer_names([c["customer"] for c in changes])
	for c in changes:
		c["customer_name"] = cnames.get(c["customer"]) or c["customer"]

	# SKU mix (khách active 90d).
	min_sku = int(settings.sku_toi_thieu or 3)
	sku_counts = sku_group_count(roster_names, 90, today)
	sku_ok = sum(1 for n in sku_counts.values() if n >= min_sku)
	thieu = [{"customer": c, "groups_bought": n} for c, n in sku_counts.items() if n < min_sku]
	thieu.sort(key=lambda x: (x["groups_bought"], x["customer"]))
	tnames = customer_names([t["customer"] for t in thieu])
	for t in thieu:
		t["customer_name"] = tnames.get(t["customer"]) or t["customer"]
		t["route"] = f"/khach/{t['customer']}"
	sku_mix = {"du_nhom_pct": (round(sku_ok / len(sku_counts) * 100, 1) if sku_counts else None), "thieu": thieu,
		"short": len(thieu), "buyers": len(sku_counts), "min_groups": min_sku, "days": 90}

	# Quá nhịp tái đặt.
	overdue = [{"customer": c, "avg_cycle": round(s["avg_cycle"], 1), "days_since": s["days_since"], "route": f"/khach/{c}"}
		for c, s in stats.items() if s["late"]]
	overdue.sort(key=lambda x: (-x["days_since"], x["customer"]))
	onames = customer_names([o["customer"] for o in overdue])
	for o in overdue:
		o["customer_name"] = onames.get(o["customer"]) or o["customer"]

	debts = group_debt(npp, today)
	debt_buckets = aging(debts)
	debt = {"buckets": debt_buckets, "dso": dso(debt_buckets["total"], today, so, channel="npp"), "top": top_debtors(debts, 15)}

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
def _mt_addr_pct(groups, start, end) -> float | None:
	"""% hoá đơn MT có shipping_address_name (hygiene); None = kỳ này kênh chưa có hoá đơn nào."""
	if not groups:
		return None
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
	return pct(row.with_addr, row.total)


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


def _trailing(today, n, back=0) -> tuple:
	"""(ngày đầu, ngày cuối) của n tháng kết thúc `back` tháng trước hôm nay. Không lấy ngày đầu cùng số ngày với hôm nay (24/09 khi
	xem ngày 24/12): ngày đó là ngày cuối của kỳ liền trước, lấy cả hai thì một hoá đơn nằm trong hai kỳ đem so."""
	return getdate(add_days(add_months(today, -back - n), 1)), getdate(add_months(today, -back))


def _mt_year_ago(today, n, so) -> dict | None:
	"""YoY của chuỗi khi "n tháng tính đến ngày này năm trước" chạm số hệ thống cũ (chỉ có theo tháng): so n tháng TRỌN gần nhất với
	cùng các tháng đó năm trước → {label "T9–T11/2026", prev_label, start, end, prev_start, prev_end, ok: hai kỳ đủ số}.
	None: năm trước đã nằm trọn trên ERPNext, so cùng số ngày như thường."""
	if not so.touches(*_trailing(today, n, 12)):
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
	trail, before = _trailing(today, n), _trailing(today, n, n)
	addr_pct = _mt_addr_pct(mt, *trail)
	addr_ok = addr_pct is None or addr_pct >= flt(settings.mt_addr_nguong_pct or 80)

	mtd_map = revenue_by_customer(mt, period["start"], today)
	trail_map = revenue_by_customer(mt, *trail)
	prev_map = revenue_by_customer(mt, *before)
	yoy_map = revenue_by_customer(mt, *_trailing(today, n, 12))
	silence = int(settings.mt_ngay_im_lang or 30)

	# Trong bảng: chuỗi đang dùng đã từng mua, chuỗi còn nợ (kể cả đã ngừng), chuỗi có hoá đơn ghi kênh MT trong kỳ (kể cả nay đã sang kênh khác).
	roster = {r.name for r in customers_in_groups(mt)}
	balances = {c: v for c, (v, _) in group_balances(mt).items()}
	custs = set(mtd_map) | set(trail_map) | {c for c, v in balances.items() if v > 0}
	stats = order_stats(custs | roster, today)
	custs |= roster & set(stats)
	balances.update(gl_balances(custs - roster - set(balances)))
	names = customer_names(list(custs))
	yoy = _mt_year_ago(today, n, so) if so else None
	if yoy and yoy["ok"]:
		yoy_cur, yoy_prev = (_net_of(custs, yoy[a], yoy[b], so) for a, b in (("start", "end"), ("prev_start", "prev_end")))
	split = bool(so) and so.touches(before[0], today)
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
				"last_invoice": iso(s["last"]) if s else None,
				"days_silent": s.get("days_since"),
				"outstanding": balances.get(c, 0.0),
				"route": f"/khach/{c}",
			}
		)
		if split:
			chains[-1]["growth_pct"] = None
		if yoy:
			two = [yoy_cur.get(c, 0.0), yoy_prev.get(c, 0.0)] if yoy["ok"] else None
			chains[-1].update(yoy=two, yoy_pct=growth(*two) if two else None)
	chains.sort(key=lambda x: (-x["trailing_3m"], x["customer_name"], x["customer"]))

	result = {
		"hygiene": {"addr_pct": addr_pct, "addr_ok": addr_ok},
		"chains": chains,
		"trailing_months": n,
		"silence_days": silence,
		"meta": {"note": f"số bán vào chuỗi, lên xuống theo từng đơn đặt nên hãy nhìn số {n} tháng"},   # trang mở từ bản trước còn đọc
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
		       SUM(CASE WHEN si.posting_date >= %(ms)s THEN si.net_total ELSE 0 END) AS mtd,
		       SUM(si.net_total) AS trail,
		       MAX(CASE WHEN IFNULL(si.is_return, 0) = 0 THEN si.posting_date END) AS last_invoice
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.customer = %(chain)s
		  AND si.customer_group IN %(g)s
		  AND si.posting_date BETWEEN %(ts)s AND %(today)s
		GROUP BY si.shipping_address_name
		ORDER BY trail DESC, si.shipping_address_name
		""",
		{"ms": period["start"], "ts": _trailing(today, n)[0], "today": today, "chain": chain, "g": tuple(mt)},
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

	stats = order_stats([r.name for r in customers_in_groups(dl)], today)
	known = so.spans() if so else {}  # khách từng mua ở hệ thống cũ

	# Khách mới: đơn ĐẦU rơi vào kỳ MTD.
	first_mtd = [c for c, s in stats.items() if s["first"] >= period["start"]]
	lost = int(settings.ngay_mat or 90)
	back = [c for c in first_mtd if came_back(known.get(c), stats[c]["first"], lost)]
	nnames = customer_names(first_mtd)

	def listed(custs):
		return {
			"count": len(custs),
			"list": sorted(({"customer": c, "customer_name": nnames.get(c) or c, "route": f"/khach/{c}"} for c in custs),
				key=lambda x: (x["customer_name"], x["customer"])),
		}

	new_customers = listed([c for c in first_mtd if c not in known])

	# Tỷ lệ đơn thứ 2: trong số khách có đơn đầu ≤180 ngày, bao nhiêu % đã có ≥2 đơn.
	recent_first = [s for c, s in stats.items() if (today - s["first"]).days <= 180 and c not in known]
	second_order_rate = round(sum(s["times"] >= 2 for s in recent_first) / len(recent_first) * 100, 1) if recent_first else None

	# Khách quen im ắng: ≥3 đơn & quá nhịp.
	quiet = [{"customer": c, "avg_cycle": round(s["avg_cycle"], 1), "days_since": s["days_since"], "route": f"/khach/{c}"}
		for c, s in stats.items() if s["times"] >= 3 and s["late"]]
	quiet.sort(key=lambda x: (-x["days_since"], x["customer"]))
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
		SELECT si.territory AS terr, SUM(si.net_total) AS amt, SUM(IFNULL(si.is_return, 0) = 0) AS cnt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(g)s
		GROUP BY si.territory ORDER BY amt DESC, si.territory
		""",
		{"s": add_months(today, -12), "e": today, "g": tuple(dl)},
		as_dict=True,
	)
	total_cnt = sum(int(r.cnt) for r in rows)
	clean_cnt = sum(int(r.cnt) for r in rows if r.terr not in GENERIC_TERRITORY)
	territory_clean = bool(total_cnt) and (clean_cnt / total_cnt) >= 0.9
	by_territory = [
		{"territory": r.terr or "(chưa rõ)", "amount": flt(r.amt), "invoices": int(r.cnt)}
		for r in rows
	]
	return by_territory, territory_clean
