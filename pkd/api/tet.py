# -*- coding: utf-8 -*-
"""tet.get_tet_dashboard — theo dõi mùa Tết theo mốc D-N (blueprint Mục 10).

So sánh công bằng khi Tết nhảy tháng 1↔2 dương: trục X = DATEDIFF(posting_date,
tet_date) (−N…0), trục Y = doanh số luỹ kế trong cửa sổ. KHÔNG dùng YoY dương lịch
trong view này. Doanh số TRƯỚC VAT, loại opening.

- "Tất cả kênh" = TOÀN BỘ hoá đơn (quy tắc toàn phòng); lọc kênh theo nhóm khách
  ghi trên hoá đơn (NPP/MT/Du lịch/Showroom/Khác) — dùng chung report._group_filter_sql.
- Cửa sổ N: mặc định PKD Settings.tet_cua_so_ngay, chọn lại được trên trang (`window`).
- Minh bạch dữ liệu: mỗi mùa có `coverage` (full/partial/none so với ngày hệ thống bắt
  đầu có hoá đơn) → mùa chưa có dữ liệu không bị vẽ thành đường 0 gây hiểu nhầm; đo
  doanh số HÀNG TẾT đã bán TRƯỚC cửa sổ + gợi ý độ dài cửa sổ phủ được nó.
"""

from __future__ import annotations

import math

import frappe
from frappe.utils import add_days, cint, flt, getdate, nowdate

from pkd.api._metrics import active_customers, customer_names, customers_in_groups
from pkd.api.report import BC_CHANNELS, BC_FILTERS, _fiscal_years, _group_filter_sql
from pkd.api.utils import (
	_guard,
	channel_map,
	get_settings,
	groups_of,
	is_tet_group,
	pct,
	tet_date,
	tet_dates_map,
	tet_item_groups,
)

WINDOW_MIN, WINDOW_MAX = 14, 200
# Nền so sánh dưới mức này coi như chưa có (vài hoá đơn lẻ → tăng trưởng hàng chục nghìn %).
MIN_BASE_VND = 1_000_000


def season_period(td, fys) -> tuple:
	"""(từ ngày, đến ngày, tên FY) của mùa = NĂM TÀI CHÍNH chứa mùng 1 `td`.

	Rộng hơn cửa sổ D-N vì hàng Tết trả về SAU Tết vẫn thuộc mùa đó. FY phải bao được
	mùa bán (≥120 ngày trước Tết); không có FY như vậy → 01/05 năm trước – 30/04."""
	for f in fys:
		s, e = getdate(f["year_start_date"]), getdate(f["year_end_date"])
		if s <= add_days(td, -120) and td <= e:
			return s, e, f["name"]
	return getdate(f"{td.year - 1}-05-01"), getdate(f"{td.year}-04-30"), None


def _season_cumulative(td, n, chf, chparams, item_group) -> dict:
	"""{offset(-n..0): doanh số luỹ kế} trong cửa sổ [td-n, td]. chf/chparams = lọc kênh."""
	params = {"tet": td, "start": add_days(td, -n), **chparams}
	if item_group:
		params["ig"] = item_group
		q = f"""
			SELECT DATEDIFF(si.posting_date, %(tet)s) AS off, SUM(sii.net_amount) AS amt
			FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent
			WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(start)s AND %(tet)s{chf}
			  AND sii.item_group = %(ig)s
			GROUP BY off
		"""
	else:
		q = f"""
			SELECT DATEDIFF(si.posting_date, %(tet)s) AS off, SUM(si.net_total) AS amt
			FROM `tabSales Invoice` si
			WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(start)s AND %(tet)s{chf}
			GROUP BY off
		"""
	daily = {int(r.off): flt(r.amt) for r in frappe.db.sql(q, params, as_dict=True)}
	cum, running = {}, 0.0
	for off in range(-n, 1):
		running += daily.get(off, 0.0)
		cum[off] = running
	return cum


def _data_start():
	"""Ngày hệ thống bắt đầu có dữ liệu ĐỀU (loại opening) — None nếu chưa có hoá đơn.

	Không lấy MIN(posting_date): vài hoá đơn lẻ nhập trước khi vận hành sẽ làm mùa trước
	bị coi là "đủ dữ liệu". Lấy tháng đầu tiên có số HĐ ≥ 10% tháng đông thứ ba."""
	rows = frappe.db.sql(
		"""
		SELECT YEAR(posting_date) AS y, MONTH(posting_date) AS m, MIN(posting_date) AS d, COUNT(*) AS n
		FROM `tabSales Invoice`
		WHERE docstatus = 1 AND IFNULL(is_opening, 'No') != 'Yes'
		GROUP BY y, m ORDER BY y, m
		""",
		as_dict=True,
	)
	if not rows:
		return None
	ref = sorted((r.n for r in rows), reverse=True)[:3][-1]
	return next(getdate(r.d) for r in rows if r.n >= ref * 0.1)


def _season_coverage(data_start, td, n) -> str:
	"""full = hệ thống có dữ liệu cho trọn cửa sổ; partial = bắt đầu giữa cửa sổ; none = chưa có."""
	if not data_start or data_start > td:
		return "none"
	if data_start > add_days(td, -n):
		return "partial"
	return "full"


def _sold_before_window(cur_tet, n, prev_tet, chf, chparams, item_group):
	"""Doanh số bán ra (net, không gồm trả về) từ sau Tết trước tới TRƯỚC cửa sổ hiện hành.

	Không lọc nhóm hàng → chỉ tính nhóm HÀNG TẾT (tên chứa "tết"); có lọc → nhóm đã chọn.
	Trả None nếu không có gì — dùng để cảnh báo "cửa sổ đang bỏ sót đầu mùa"."""
	start = add_days(prev_tet, 1) if prev_tet else add_days(cur_tet, -365)
	end = add_days(cur_tet, -n - 1)
	if end < start:
		return None
	params = {"s": start, "e": end, **chparams}
	rows = frappe.db.sql(
		f"""
		SELECT sii.item_group AS ig, MIN(si.posting_date) AS first_d, COALESCE(SUM(sii.net_amount), 0) AS amt
		FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes' AND IFNULL(si.is_return, 0) = 0
		  AND si.posting_date BETWEEN %(s)s AND %(e)s{chf}
		GROUP BY sii.item_group
		""",
		params,
		as_dict=True,
	)
	igs = tet_item_groups()
	rows = [r for r in rows if (r.ig == item_group if item_group else (r.ig in igs or is_tet_group(r.ig)))]
	amt = sum(flt(r.amt) for r in rows)
	if amt <= 0:
		return None
	first = min(getdate(r.first_d) for r in rows if r.first_d)
	need = (cur_tet - first).days
	return {
		"amount": amt,
		"first_date": str(first),
		"from": str(start),
		"to": str(end),
		"scope": "item_group" if item_group else "tet_groups",
		"groups": sorted(r.ig for r in rows if r.ig),
		# Làm tròn lên bội 30 ngày để phủ trọn từ ngày bán Hàng Tết đầu tiên.
		"suggested_window": min(WINDOW_MAX, int(math.ceil(need / 30.0) * 30)),
	}


def pick_current_year(today, dates, fys) -> int:
	"""Mùa mặc định = Tết của năm tài chính đang chạy → sau mùng 1 vẫn ở mùa vừa xong để theo
	dõi hàng trả về, sang năm tài chính mới tự chuyển mùa. Ngoài bảng ngày → mùa sắp tới."""
	for y in sorted(dates):
		s, e, _name = season_period(getdate(dates[y]), fys)
		if s <= today <= e:
			return y
	upcoming = sorted(getdate(d) for d in dates.values() if getdate(d) >= today)
	return upcoming[0].year if upcoming else max(dates)


@frappe.whitelist()
def get_tet_dashboard(tet_year=None, channel=None, item_group=None, window=None):
	"""Series 4 mùa (luỹ kế theo mốc D-N) + thẻ tiến độ + coverage NPP + bảng MT + minh bạch dữ liệu."""
	_guard()
	if channel not in BC_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	channel = channel or None
	settings = get_settings()
	today = getdate(nowdate())
	settings_n = int(settings.tet_cua_so_ngay or 150)
	n = cint(window) if WINDOW_MIN <= cint(window) <= WINDOW_MAX else settings_n
	item_group = item_group or None

	dates = tet_dates_map()  # ngày Tết: BC Settings (nguồn duy nhất) → dự phòng TET_DATES
	cur_year = int(tet_year) if tet_year else pick_current_year(today, dates, _fiscal_years())
	cur_tet = tet_date(cur_year, dates)
	if not cur_tet:
		return {"available": False, "message": f"Chưa có mốc Tết cho năm {cur_year}."}

	cmap = channel_map()
	chparams: dict = {}
	chf = _group_filter_sql(channel, cmap, chparams)   # '' = toàn bộ hoá đơn
	data_start = _data_start()

	# Mốc hôm nay trong cửa sổ (cap 0 nếu đã qua Tết).
	off_today = min(0, (today - cur_tet).days)
	days_to_tet = (cur_tet - today).days
	window_start = add_days(cur_tet, -n)
	phase = "before_window" if today < window_start else ("after_tet" if today > cur_tet else "in_window")

	# 4 mùa: 3 mùa gần nhất + hiện hành.
	years = [y for y in (cur_year - 3, cur_year - 2, cur_year - 1, cur_year) if y in dates]
	series, cum_by_year, coverage_by_year = [], {}, {}
	for y in years:
		td = tet_date(y, dates)
		cum = _season_cumulative(td, n, chf, chparams, item_group)
		cov = _season_coverage(data_start, td, n)
		cum_by_year[y], coverage_by_year[y] = cum, cov
		is_cur = y == cur_year
		series.append({
			"year": y,
			"tet_date": str(td),
			"is_current": is_cur,
			"coverage": cov,
			"total": cum[0],
			# Mùa hiện hành: chỉ vẽ tới HÔM NAY (ngày tương lai = None, không kéo ngang tới D0).
			"points": [{"off": off, "cum": (None if (is_cur and off > off_today) else cum[off])}
				for off in range(-n, 1)],
		})

	cur_cum = cum_by_year.get(cur_year, {}).get(off_today, 0.0) if phase != "before_window" else 0.0
	prev_year = cur_year - 1
	prev_cov = coverage_by_year.get(prev_year, "none")
	has_prev = prev_year in cum_by_year and prev_cov != "none"
	prev_cum_same = cum_by_year[prev_year].get(off_today) if has_prev else None
	prev_full = cum_by_year[prev_year].get(0) if has_prev else None

	if prev_cum_same is not None and prev_cum_same < MIN_BASE_VND:
		prev_cum_same = None
	vs_prev_pct = pct(cur_cum, prev_cum_same) if prev_cum_same else None
	# Ước cả mùa (thô): cur_cum / prev_cum_same × prev_full.
	est_full = (cur_cum / prev_cum_same * prev_full) if (prev_cum_same and prev_full) else None

	result = {
		"available": True,
		"tet_year": cur_year,
		"tet_date": str(cur_tet),
		"window_days": n,
		"settings_window_days": settings_n,
		"window_start": str(window_start),
		"phase": phase,
		"data_start": str(data_start) if data_start else None,
		# Mùa chọn được: 3 năm trước → năm sau (có mốc Tết) — sau Tết vẫn xem lại mùa vừa xong.
		"season_years": sorted(y for y in dates if today.year - 3 <= y <= today.year + 1),
		"channel": channel,
		"item_group": item_group,
		"series": series,
		"cards": {
			"days_to_tet": days_to_tet,
			"off_today": off_today,
			"cum_current": cur_cum,
			"cum_prev_same_offset": prev_cum_same,
			"vs_prev_pct": vs_prev_pct,
			"est_full_season": est_full,
			"prev_full_season": prev_full,
			"prev_year": prev_year,
			"prev_coverage": prev_cov,
		},
		"sold_before_window": _sold_before_window(
			cur_tet, n, tet_date(prev_year, dates), chf, chparams, item_group),
	}

	# Tích luỹ mọi loại hàng theo khách (mặc định NPP) — so cùng mốc D-N mùa trước.
	result["accum"] = _accum(
		channel or "npp", cmap, cur_tet, tet_date(prev_year, dates), n, off_today, phase, prev_cov)

	# Coverage NPP (nếu áp vào NPP hoặc toàn phòng).
	if channel in (None, "npp"):
		result["coverage_npp"] = _coverage(groups_of("npp"), cur_tet, prev_year, n, off_today, dates)
	# Bảng chuỗi MT đã/chưa có đơn trong cửa sổ.
	if channel in (None, "mt"):
		result["mt_status"] = _mt_status(groups_of("mt"), cur_tet, n, today)

	return result


def _accum(channel, cmap, cur_tet, prev_tet, n, off_today, phase, prev_cov) -> dict:
	"""Tích luỹ doanh số thực (MỌI loại hàng) từng khách trong cửa sổ, tới mốc D hôm nay."""
	cs, ce = add_days(cur_tet, -n), add_days(cur_tet, off_today)
	out = {"channel": channel, "label": dict(BC_CHANNELS)[channel], "from": str(cs), "to": str(ce),
		"prev_from": None, "prev_to": None, "prev_coverage": prev_cov, "rows": [],
		"total": {"cur": 0.0, "prev": 0.0, "growth_pct": None}}
	if phase == "before_window":
		return out
	ps, pe = (add_days(prev_tet, -n), add_days(prev_tet, off_today)) if prev_tet else (None, None)
	params: dict = {"cs": cs, "ce": ce, "ps": ps or cs, "pe": pe or cs}
	chf = _group_filter_sql(channel, cmap, params)
	rows = frappe.db.sql(
		f"""
		SELECT si.customer AS cust,
		       COALESCE(SUM(CASE WHEN si.posting_date BETWEEN %(cs)s AND %(ce)s THEN si.net_total ELSE 0 END), 0) AS cur,
		       COALESCE(SUM(CASE WHEN si.posting_date BETWEEN %(ps)s AND %(pe)s THEN si.net_total ELSE 0 END), 0) AS prev
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND (si.posting_date BETWEEN %(cs)s AND %(ce)s OR si.posting_date BETWEEN %(ps)s AND %(pe)s){chf}
		GROUP BY si.customer
		""",
		params,
		as_dict=True,
	)

	def growth(cur, prev):
		if not prev_tet or prev_cov != "full" or prev < MIN_BASE_VND:
			return None
		return round((cur - prev) / prev * 100, 1)

	names = customer_names([r.cust for r in rows])
	for r in rows:
		cur, prev = flt(r.cur), flt(r.prev) if prev_tet else 0.0
		out["rows"].append({"customer": r.cust, "customer_name": names.get(r.cust) or r.cust,
			"route": f"/khach/{r.cust}", "cur": cur, "prev": prev, "growth_pct": growth(cur, prev)})
	out["rows"].sort(key=lambda x: x["cur"], reverse=True)
	tc, tp = sum(x["cur"] for x in out["rows"]), sum(x["prev"] for x in out["rows"])
	out["total"] = {"cur": tc, "prev": tp, "growth_pct": growth(tc, tp)}
	out["prev_from"], out["prev_to"] = (str(ps), str(pe)) if prev_tet else (None, None)
	return out


def _coverage(npp_groups, cur_tet, prev_year, n, off_today, dates=None):
	"""# NPP đã lên đơn mùa này (đến mốc) vs cùng mốc mùa trước."""
	cur_end = add_days(cur_tet, off_today)
	cur = active_customers(npp_groups, add_days(cur_tet, -n), cur_end)
	prev = set()
	prev_tet = tet_date(prev_year, dates)
	if prev_tet:
		prev = active_customers(npp_groups, add_days(prev_tet, -n), add_days(prev_tet, off_today))
	return {"current": len(cur), "prev_same_offset": len(prev)}


def _mt_status(mt_groups, cur_tet, n, today):
	"""Chuỗi MT đã/chưa có đơn trong cửa sổ Tết hiện hành."""
	roster = customers_in_groups(mt_groups)
	end = min(today, cur_tet)
	ordered = active_customers(mt_groups, add_days(cur_tet, -n), end)
	names = {r.name: r.customer_name for r in roster}
	done = [{"customer": c, "customer_name": names.get(c, c), "route": f"/khach/{c}"} for c in names if c in ordered]
	pending = [{"customer": c, "customer_name": names.get(c, c), "route": f"/khach/{c}"} for c in names if c not in ordered]
	return {"ordered_count": len(done), "pending_count": len(pending), "ordered": done, "pending": pending[:50]}
