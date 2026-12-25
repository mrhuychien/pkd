# -*- coding: utf-8 -*-
"""governance.get_governance — bộ chỉ số GIÁM SÁT & sức khoẻ kinh doanh.

Bổ sung tầng "quản trị" mà overview/manager chưa có: biến động TẬP KHÁCH
(mới / rời bỏ / giữ chân theo tháng), top tăng — giảm 90 ngày aligned, mức độ
tập trung Pareto toàn cục, tín hiệu công nợ (DSO, quá hạn, "nợ mà không mua"),
tỷ lệ trả về theo tháng (đánh dấu tháng đột biến), và nhịp đạt mục tiêu MTD
theo kênh. Attribution: ROSTER (customer IN khách hiện thuộc kênh) — tự nhiên
cho tập khách; khác snapshot của Kinh doanh chung (ghi chú ở UI, là thiết kế).
Doanh số loại opening; công nợ GIỮ opening; không margin/COGS (QĐ #3). Mua đầu / mua cuối / còn mua chỉ tính hoá đơn BÁN: trả
hàng không phải mua.
hist=1 (xem _history): tháng trước khi dùng ERPNext lấy số của hệ thống cũ, và ngày mua đầu / cuối của khách tính cả những lần
mua ở đó — không thì khách quen nào cũng thành "khách mới" kể từ ngày bắt đầu dùng ERPNext.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_days, add_months, flt, get_first_day, getdate

from pkd.api._debt_gl import group_debt, owes
from pkd.api._history import came_back, lifetime, of_roster, with_history
from pkd.api._metrics import order_stats
from pkd.api.debt import dso
from pkd.api.utils import (
	CHANNEL_KEYS, CHANNEL_LABELS, _guard, channel_map, get_settings,
	groups_of, iso, pace_pct, pct, period_mtd,
)


def _growth(cur, prev):
	"""% tăng trưởng chia |prev| — prev ÂM (kỳ trước trả nhiều hơn mua) vẫn ra
	đúng DẤU (growth_pct chuẩn chia prev có dấu sẽ đảo ngược dấu). None nếu prev=0."""
	p = flt(prev)
	if not p:
		return None
	return round((flt(cur) - p) / abs(p) * 100, 1)

GOV_FILTERS = {None, "", "npp", "mt", "dulich"}
GOV_LABELS = {**CHANNEL_LABELS, None: "Toàn công ty"}


def _roster(channel: str | None) -> list[dict]:
	"""Tập khách theo ROSTER: kênh → khách hiện thuộc cây group kênh; None → mọi khách."""
	if channel:
		from pkd.api.manager import _channel_customers
		return _channel_customers(channel)
	return frappe.get_all("Customer", fields=["name", "customer_name"])


def _month_axis(today) -> list[dict]:
	"""12 bucket tháng lùi từ tháng hiện tại (nhãn khớp report.py: T7/25)."""
	out = []
	for offset in range(11, -1, -1):
		d = get_first_day(add_months(today, -offset))
		out.append({"key": d.strftime("%Y-%m"), "label": "T%d/%s" % (d.month, d.strftime("%y"))})
	return out


def _old_purchases(so, channel, names, start, today) -> tuple:
	"""(số cũ từng tháng của từng khách kể từ `start`: {khách: {"YYYY-MM": bốn số}}, {khách: (ngày mua đầu, cuối)}).

	Một kênh: khách của roster + khách cũ CHƯA nối với khách trên ERPNext mà nhóm cũ thuộc kênh (khoá "ls:…"). Khách chưa nối có
	mặt trong doanh số, số khách mua, mức độ tập trung; KHÔNG tính mới / rời bỏ (không biết nay họ mua dưới tên nào)."""
	months, spans = so.months(start, today, by="customer", channel=channel, mode="current"), so.spans()
	if channel:
		months, spans = of_roster(months, names), of_roster(spans, names)
	return months, spans


@frappe.whitelist()
def get_governance(channel=None, hist=None):
	"""Gói giám sát: flow tập khách 12T, sức khoẻ 90N, movers, Pareto, nợ, trả về, nhịp kênh.

	hist=1 và có số hệ thống cũ → thêm:
	  history {cutover, label, gap: tháng không hệ thống nào đủ số, unlinked: số khách cũ chưa nối có mua trong 12 tháng,
	    partial_90: 90 ngày liền trước còn chạm tháng của hệ thống cũ → retention_pct, prev90, growth90_pct = None, movers rỗng};
	  flow[].old: tháng có số của hệ thống cũ — invoices = None (không có số hoá đơn);
	  health.back_90: khách cũ mua lại trong 90 ngày qua — nghỉ quá ngưỡng "Mất" kể từ lần mua cuối ở hệ thống cũ (không phải khách
	    mới);
	  movers[].is_back: như trên."""
	_guard()
	if channel not in GOV_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	return with_history(hist, lambda so: _governance(channel or None, so))


def _governance(channel, so) -> dict:
	settings = get_settings()
	lost_days = int(settings.ngay_mat or 90)
	dormant_days = int(settings.ngay_ngu_dong or 30)
	today = getdate()
	w90 = add_days(today, -90)
	w180 = add_days(today, -180)
	months = _month_axis(today)
	m12_start = getdate(months[0]["key"] + "-01")
	month_keys = [m["key"] for m in months]

	roster = _roster(channel)
	names = tuple(c["name"] for c in roster)
	name_of = {c["name"]: c.get("customer_name") or c["name"] for c in roster}
	if channel and not names:
		names = ("__none__",)
	cond = " AND si.customer IN %(names)s" if channel else ""
	params = {"names": names, "today": today, "w90": w90, "w180": w180, "m12": m12_start}

	# ── 1 query per-customer: first/last + 2 cửa sổ 90N aligned + 12 tháng ──
	cust_rows = frappe.db.sql(
		f"""
		SELECT si.customer AS cust,
		       MIN(CASE WHEN IFNULL(si.is_return, 0) = 0 THEN si.posting_date END) AS first_order,
		       MAX(CASE WHEN IFNULL(si.is_return, 0) = 0 THEN si.posting_date END) AS last_order,
		       SUM(CASE WHEN si.posting_date > %(w90)s THEN si.net_total ELSE 0 END) AS cur90,
		       SUM(CASE WHEN si.posting_date > %(w90)s AND IFNULL(si.is_return, 0) = 0 THEN 1 ELSE 0 END) AS n_cur90,
		       SUM(CASE WHEN si.posting_date > %(w180)s AND si.posting_date <= %(w90)s
		                THEN si.net_total ELSE 0 END) AS prev90,
		       SUM(CASE WHEN si.posting_date > %(w180)s AND si.posting_date <= %(w90)s AND IFNULL(si.is_return, 0) = 0
		                THEN 1 ELSE 0 END) AS n_prev90,
		       SUM(CASE WHEN si.posting_date >= %(m12)s THEN si.net_total ELSE 0 END) AS rev12
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date <= %(today)s{cond}
		GROUP BY si.customer
		""",
		params,
		as_dict=True,
	)

	# ── Hệ thống cũ: tháng cũ của từng khách, ngày mua đầu / cuối thật ───────
	rev12 = {r.cust: flt(r.rev12) for r in cust_rows}
	old_months: dict = {}                    # {"YYYY-MM": {gross, returns, buyers: tập khách}}
	back: set = set()                        # khách cũ mua lại (_history.came_back) trong 90 ngày qua
	partial_90 = False
	if so:
		by_customer, spans = _old_purchases(so, channel, names, m12_start, today)
		for k, by_month in by_customer.items():
			for ym, v in by_month.items():
				o = old_months.setdefault(ym, {"gross": 0.0, "returns": 0.0, "buyers": set()})
				o["gross"] += v["gross"]
				o["returns"] += v["returns"]
				if v["gross"] > 0:
					o["buyers"].add(k)
				rev12[k] = rev12.get(k, 0.0) + v["net"]
		if old_months:
			for r in frappe.db.sql(
				f"""
				SELECT DISTINCT DATE_FORMAT(si.posting_date, '%%Y-%%m') AS ym, si.customer AS cust
				FROM `tabSales Invoice` si
				WHERE si.docstatus = 1
				  AND IFNULL(si.is_opening, 'No') != 'Yes'
				  AND IFNULL(si.is_return, 0) = 0
				  AND si.posting_date BETWEEN %(m12)s AND %(old_end)s{cond}
				""",
				{**params, "old_end": so.end},
				as_dict=True,
			):
				if r.ym in old_months:
					old_months[r.ym]["buyers"].add(r.cust)
		seen = {r.cust: r for r in cust_rows}
		for k, (first, last) in spans.items():
			r = seen.get(k)
			if r is None:
				cust_rows.append(frappe._dict(cust=k, first_order=first, last_order=last, cur90=0, n_cur90=0, prev90=0, n_prev90=0))
				continue
			if r.first_order and getdate(r.first_order) > w90 and came_back((first, last), r.first_order, lost_days):
				back.add(k)
			r.first_order, r.last_order = lifetime((first, last), r.first_order, r.last_order)
		partial_90 = so.touches(add_days(w180, 1), today)

	# ── Flow theo tháng: buyers/hoá đơn/bán-trả (1 query) + mới/rời (Python) ──
	m_rows = frappe.db.sql(
		f"""
		SELECT DATE_FORMAT(si.posting_date, '%%Y-%%m') AS ym,
		       COUNT(DISTINCT CASE WHEN IFNULL(si.is_return, 0) = 0 THEN si.customer END) AS buyers,
		       SUM(IFNULL(si.is_return, 0) = 0) AS invoices,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN si.net_total ELSE 0 END), 0) AS returns,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE si.net_total END), 0) AS gross
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(m12)s AND %(today)s{cond}
		GROUP BY ym
		""",
		params,
		as_dict=True,
	)
	m_map = {r.ym: r for r in m_rows}
	new_by_m = {k: 0 for k in month_keys}
	lost_by_m = {k: 0 for k in month_keys}
	bought = [r for r in cust_rows if r.first_order]   # khách mới chỉ trả hàng thì chưa mua lần nào: không mới, không rời
	for r in bought:
		fk = getdate(r.first_order).strftime("%Y-%m")
		if fk in new_by_m:
			new_by_m[fk] += 1
		# "Rời bỏ" chốt tại tháng mua CUỐI khi đã im lặng > ngay_mat →
		# các tháng gần đây chưa thể "rời" (right-censored) — UI ghi chú.
		last = getdate(r.last_order)
		if (today - last).days > lost_days:
			lk = last.strftime("%Y-%m")
			if lk in lost_by_m:
				lost_by_m[lk] += 1
	flow = []
	for m in months:
		r, old = m_map.get(m["key"]), old_months.get(m["key"])
		g = flt(r.gross) if r else 0.0
		ret = flt(r.returns) if r else 0.0
		if old:
			g, ret = g + old["gross"], ret + old["returns"]
		flow.append({
			"month": m["label"], "key": m["key"],
			"buyers": int(r.buyers) if r else 0,
			"invoices": int(r.invoices) if r else 0,
			"new": new_by_m[m["key"]], "lost": lost_by_m[m["key"]],
			"gross": g, "returns": ret,
			"return_rate_pct": round(-ret / g * 100, 2) if g else None,
			**({"old": bool(old)} if so else {}),
			**({"buyers": len(old["buyers"]), "invoices": None} if old else {}),
		})
	rates = [f["return_rate_pct"] for f in flow if f["return_rate_pct"] is not None]
	avg_rate = (sum(rates) / len(rates)) if rates else None
	for f in flow:
		# Đột biến trả về: vượt 1.5× trung bình 12T và tối thiểu 2 điểm %.
		f["return_spike"] = bool(
			avg_rate is not None and f["return_rate_pct"] is not None
			and f["return_rate_pct"] > avg_rate * 1.5 and f["return_rate_pct"] >= 2
		)

	# ── Sức khoẻ tập khách 90 ngày (aligned by construction) ────────────────
	active_90 = sum(1 for r in cust_rows if r.n_cur90)
	prev_buyers = [r for r in cust_rows if r.n_prev90]
	retained = sum(1 for r in prev_buyers if r.n_cur90)
	new_90 = sum(1 for r in bought if getdate(r.first_order) > w90)
	# "Rời bỏ trong 90N" = TRỞ THÀNH mất (im lặng > ngay_mat) trong 90 ngày qua —
	# cùng ngưỡng cấu hình với flow tháng, không hardcode 90/180.
	lost_cut = add_days(today, -lost_days)
	lost_window = add_days(today, -(90 + lost_days))
	lost_90 = sum(
		1 for r in bought
		if lost_window < getdate(r.last_order) <= lost_cut
	)
	rev90_total = sum(flt(r.cur90) for r in cust_rows)
	prev90_total = sum(flt(r.prev90) for r in cust_rows)
	health = {
		"active_90": active_90,
		"new_90": new_90,
		"lost_90": lost_90,
		"net_90": new_90 - lost_90,
		"retention_pct": pct(retained, len(prev_buyers)),
		"rev90": rev90_total,
		"prev90": prev90_total,
		"growth90_pct": _growth(rev90_total, prev90_total),
		"rev_per_active": (rev90_total / active_90) if active_90 else None,
		**({"back_90": len(back)} if so else {}),
		**({"retention_pct": None, "prev90": None, "growth90_pct": None} if partial_90 else {}),
	}

	# ── Movers: top giảm / top tăng (90N vs 90N trước, cùng độ dài cửa sổ) ──
	def mover(r):
		delta = flt(r.cur90) - flt(r.prev90)
		return {
			"customer": r.cust, "customer_name": name_of.get(r.cust) or r.cust,
			"prev90": flt(r.prev90), "cur90": flt(r.cur90), "delta": delta,
			"pct": _growth(r.cur90, r.prev90),
			"is_new": bool(r.first_order and getdate(r.first_order) > w90),
			**({"is_back": r.cust in back} if so else {}),
			"route": f"/khach/{r.cust}",
		}
	movers_all = [] if partial_90 else [mover(r) for r in cust_rows]
	down = sorted((m for m in movers_all if m["prev90"] > 0 and m["delta"] < 0),
		key=lambda m: (m["delta"], m["customer"]))[:10]
	up = sorted((m for m in movers_all if m["delta"] > 0),
		key=lambda m: (-m["delta"], m["customer"]))[:10]

	# ── Tập trung Pareto (12 tháng) ─────────────────────────────────────────
	rev12_sorted = sorted((v for v in rev12.values() if v > 0), reverse=True)
	tot12 = sum(rev12_sorted)
	cum = 0.0
	n80 = 0
	for v in rev12_sorted:
		cum += v
		n80 += 1
		if cum >= tot12 * 0.8:
			break
	concentration = {
		"top5_pct": pct(sum(rev12_sorted[:5]), tot12),
		"top10_pct": pct(sum(rev12_sorted[:10]), tot12),
		"n_for_80": n80 if tot12 else 0,
		"buyers_12m": len(rev12_sorted),
	}

	# ── Tín hiệu công nợ (GL — nguồn chuẩn duy nhất; GIỮ opening): mọi khách hiện thuộc kênh còn số dư, kể cả khách đã ngừng
	# (disabled) và khách chưa từng có hoá đơn thường.
	cd = group_debt(groups_of(channel) if channel else None, today)
	balance = sum(v["balance"] for v in cd.values())
	owed = sum(max(0.0, v["balance"]) for v in cd.values())
	overdue = sum(v["overdue"] for v in cd.values())
	over_90 = sum(v["buckets"]["over_90"] for v in cd.values())
	orders, spans = order_stats(cd, today), so.spans() if so else {}

	def quiet(c) -> bool:
		when = orders.get(c, {})
		last = lifetime(spans.get(c), when.get("first"), when.get("last"))[1]
		return last is None or (today - last).days > dormant_days

	no_buy = [(c, v["balance"]) for c, v in cd.items() if owes(v["balance"]) and quiet(c)]
	gap = so.window(m12_start, today)["gap"] if so else []
	debt = {
		"balance": balance,
		"owed": owed,           # cộng các khách còn nợ, chưa trừ khách trả trước: mẫu số của overdue_pct
		"overdue": overdue,
		"overdue_pct": pct(overdue, owed),
		"over_90": over_90,
		"dso": dso(balance, today, so, channel=channel),
		"no_buy_count": len(no_buy),
		"no_buy_amount": sum(a for _, a in no_buy),
	}

	# ── Nhịp đạt chỉ tiêu MTD theo kênh (dưới nhịp = cảnh báo sớm): thực bán ÷ chỉ tiêu, như Tổng quan và màn Chỉ tiêu.
	from pkd.api.overview import _rev_by_group, _targets_by_channel, _to_channels

	period = period_mtd(today)
	pace = pace_pct(period)
	cmap = channel_map()
	ch_mtd = _to_channels(_rev_by_group(period["start"], period["end"]), cmap)
	targets = _targets_by_channel(period["end"].year, period["end"].month)
	keys = [channel] if channel else list(CHANNEL_KEYS)
	pace_channels = []
	for k in keys:
		tgt = targets.get(k) or 0
		att = pct(ch_mtd.get(k, 0.0), tgt)
		pace_channels.append({
			"key": k, "label": CHANNEL_LABELS[k],
			"mtd": ch_mtd.get(k, 0.0), "target": tgt, "attainment_pct": att,
			"below": bool(tgt and att is not None and pace is not None and att < pace - 5),
		})

	return {
		"meta": {
			"channel": channel,
			"label": GOV_LABELS.get(channel) or channel,
			"asof": iso(today),
			"lost_days": lost_days,
			"dormant_days": dormant_days,
			"attribution": "roster",
		},
		"flow": flow,
		"health": health,
		"movers": {"down": down, "up": up},
		"concentration": concentration,
		"debt": debt,
		"pace": {"pace_pct": pace, "channels": pace_channels},
		**({"history": {**so.meta(), "gap": gap, "partial_90": partial_90,
			"unlinked": sum(k.startswith("ls:") for k in by_customer)}} if so else {}),
	}
