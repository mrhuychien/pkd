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
- hist=1 (xem _history): mùa trước ERPNext lấy số hệ thống cũ. Số cũ chỉ có theo tháng nên coverage = "month": đường luỹ kế
  chỉ có điểm ở cuối mỗi tháng và ở mùng 1; số tới đúng mốc D-N, số cả mùa là ước theo tỷ lệ ngày — không tính %. Kênh của
  số cũ = kênh HIỆN TẠI của khách, như khối Kinh doanh Tết: hai mùa của một khách nằm cùng một kênh.
"""

from __future__ import annotations

import math

import frappe
from frappe.utils import add_days, cint, flt, get_first_day, get_last_day, getdate, nowdate

from pkd.api._history import is_month_end, old_only, with_history
from pkd.api._metrics import active_customers, customer_names, customers_in_groups, order_stats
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
	until_today,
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
	params = {"tet": td, "start": add_days(td, -n), "end": until_today(td), **chparams}
	if item_group:
		params["ig"] = item_group
		q = f"""
			SELECT DATEDIFF(si.posting_date, %(tet)s) AS off, SUM(sii.net_amount) AS amt
			FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent
			WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(start)s AND %(end)s{chf}
			  AND sii.item_group = %(ig)s
			GROUP BY off
		"""
	else:
		q = f"""
			SELECT DATEDIFF(si.posting_date, %(tet)s) AS off, SUM(si.net_total) AS amt
			FROM `tabSales Invoice` si
			WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(start)s AND %(end)s{chf}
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


def _with_old_season(so, cum, td, n, channel, item_group, extra) -> tuple:
	"""(cum, mốc vẽ được) của mùa có tháng nằm ở hệ thống cũ. Mốc vẽ được = cuối mỗi tháng của hệ thống cũ, mùng 1 Tết và mọi ngày
	sau tháng mốc. cum chỉ còn các mốc đó + offset `extra` (= phần hoá đơn + số cũ từ đầu cửa sổ tới mốc, tháng lẻ ước theo ngày)."""
	start = add_days(td, -n)
	days = {off: add_days(td, off) for off in range(-n, 1)}
	drawn = [off for off, d in days.items() if d.strftime("%Y-%m") >= so.first and (off == 0 or is_month_end(d) or d > so.end)]
	loc = {"channel": channel, "mode": "current"}
	by_month = so.window(start, min(td, so.end), by="period", **loc)["rows"] if not item_group else {}
	is_tet = bool(item_group) and (item_group in tet_item_groups() or is_tet_group(item_group))

	def old(end):
		if item_group:
			w = so.window(start, end, by="group", tet=is_tet, **loc)
			return w["rows"].get(item_group, {}).get("net", 0.0)
		if is_month_end(end):
			return sum(v["net"] for m, v in by_month.items() if m <= end.strftime("%Y-%m"))
		return so.season(start, end, **loc)["net"]

	return {off: cum[off] + old(min(days[off], so.end)) for off in {*drawn, extra} if off in days}, set(drawn)


def _old_sold_before(so, start, end, cur_tet, channel, item_group) -> dict | None:
	"""Phần hệ thống cũ của _sold_before_window([start, end]): các tháng bán LIỀN TRƯỚC cửa sổ, đi lùi tới khi cả tháng bán dưới 1%
	phần đã bán trong cửa sổ — hàng Tết bán lẻ giữa năm không phải đầu mùa. Các tháng đó chọn theo số của MỌI kênh và mọi nhóm cùng
	loại hàng, rồi mới lấy phần của kênh và nhóm đang lọc: mỗi kênh lùi tới một tháng riêng thì một kênh bán trước cửa sổ nhiều hơn
	cả công ty. → {amount, first (date), groups, estimated: có tháng cắt ngang, ước theo ngày} | None; không phần nào của cửa sổ
	nằm ở hệ thống cũ → None."""
	is_tet = not item_group or item_group in tet_item_groups() or is_tet_group(item_group)

	def sold(a, b, channel=None, group=None if is_tet else item_group) -> tuple:
		w = so.window(a, b, by="group", kind="tet" if is_tet else None, channel=channel, mode="current", tet=is_tet)
		rows = {g: v["gross"] for g, v in w["rows"].items() if not group or g == group}
		return sum(rows.values()), {g for g, v in rows.items() if v > 0}, w["q"] == "est"

	floor = sold(add_days(end, 1), cur_tet)[0] * 0.01
	total, first, groups, estimated = 0.0, None, set(), False
	while floor > 0 and end >= start and sold(get_first_day(end), get_last_day(end))[0] >= floor:
		a = max(getdate(start), getdate(get_first_day(end)))
		amount, names, est = sold(a, end, channel, item_group)
		if amount > 0:
			total, first, groups, estimated = total + amount, a, groups | names, estimated or est
		end = add_days(a, -1)
	return {"amount": total, "first": first, "groups": groups, "estimated": estimated} if first else None


def _sold_before_window(cur_tet, n, prev_tet, chf, chparams, item_group, so=None, channel=None):
	"""Doanh số bán ra (net, không gồm trả về) từ sau Tết trước tới TRƯỚC cửa sổ hiện hành.

	Không lọc nhóm hàng → chỉ tính nhóm HÀNG TẾT (tên chứa "tết"); có lọc → nhóm đã chọn.
	Trả None nếu không có gì — dùng để cảnh báo "cửa sổ đang bỏ sót đầu mùa".
	so: mùa nằm ở hệ thống cũ → cộng thêm _old_sold_before; estimated True khi số đó là ước."""
	start = add_days(prev_tet, 1) if prev_tet else add_days(cur_tet, -365)
	end = add_days(cur_tet, -n - 1)
	if end < start:
		return None
	params = {"s": start, "e": until_today(end), **chparams}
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
	old = _old_sold_before(so, start, end, cur_tet, channel, item_group) if so else None
	amt = sum(flt(r.amt) for r in rows) + (old["amount"] if old else 0.0)
	if amt <= 0:
		return None
	first = min([getdate(r.first_d) for r in rows if r.first_d] + ([old["first"]] if old else []))
	need = (cur_tet - first).days
	return {
		"amount": amt,
		"first_date": str(first),
		"from": str(start),
		"to": str(end),
		"scope": "item_group" if item_group else "tet_groups",
		"groups": sorted({r.ig for r in rows if r.ig} | (old["groups"] if old else set())),
		# Làm tròn lên bội 30 ngày để phủ trọn từ ngày bán Hàng Tết đầu tiên.
		"suggested_window": min(WINDOW_MAX, int(math.ceil(need / 30.0) * 30)),
		**({"estimated": old["estimated"]} if old else {}),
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
def get_tet_dashboard(tet_year=None, channel=None, item_group=None, window=None, hist=None):
	"""Series 4 mùa (luỹ kế theo mốc D-N) + thẻ tiến độ + coverage NPP + bảng MT + minh bạch dữ liệu.

	hist=1 và có số hệ thống cũ → series[].coverage có thêm "month" (points chỉ có cum ở cuối tháng và ở mùng 1, còn lại None);
	cards.cur_estimated / prev_estimated, accum.cur_estimated / prev_estimated: số của mùa đó là ước (≈, không %); dòng accum của
	khách cũ chưa nối: old_only, route None; mt_status None khi mùa nằm trọn ở hệ thống cũ (danh sách chuỗi là của hôm nay);
	coverage_npp.prev_same_offset None khi mùa trước chỉ có số theo tháng mà chưa hết mùa; season_years lùi tới mùa đầu của hệ
	thống cũ; history {cutover, label}."""
	_guard()
	if channel not in BC_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	return with_history(hist, lambda so: _dashboard(tet_year, channel or None, item_group, window, so))


def _dashboard(tet_year, channel, item_group, window, so) -> dict:
	settings = get_settings()
	today = getdate(nowdate())
	settings_n = int(settings.tet_cua_so_ngay or 150)
	n = cint(window) if WINDOW_MIN <= cint(window) <= WINDOW_MAX else settings_n
	item_group = item_group or None

	dates = tet_dates_map()  # ngày Tết: BC Settings (nguồn duy nhất) → dự phòng TET_DATES
	cur_year = cint(tet_year) or pick_current_year(today, dates, _fiscal_years())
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
	estimated = set()   # mùa có tháng của hệ thống cũ
	for y in years:
		td = tet_date(y, dates)
		cum = _season_cumulative(td, n, chf, chparams, item_group)
		cov = _season_coverage(data_start, td, n)
		drawn = None
		old = so.window(add_days(td, -n), td) if so else None
		if old and old["used"]:
			cum, drawn = _with_old_season(so, cum, td, n, channel, item_group, off_today)
			cov = "partial" if old["gap"] else "month"
			estimated.add(y)
		cum_by_year[y], coverage_by_year[y] = cum, cov
		is_cur = y == cur_year
		series.append({
			"year": y,
			"tet_date": str(td),
			"is_current": is_cur,
			"coverage": cov,
			"total": cum[0],
			# Mùa hiện hành: chỉ vẽ tới HÔM NAY (ngày tương lai = None, không kéo ngang tới D0).
			"points": [{"off": off, "cum": (None if (is_cur and off > off_today) or (drawn is not None and off not in drawn)
				else cum[off])} for off in range(-n, 1)],
		})

	cur_cum = cum_by_year.get(cur_year, {}).get(off_today, 0.0) if phase != "before_window" else 0.0
	prev_year = cur_year - 1
	prev_cov = coverage_by_year.get(prev_year, "none")
	has_prev = prev_year in cum_by_year and prev_cov != "none"
	prev_cum_same = cum_by_year[prev_year].get(off_today) if has_prev else None
	prev_full = cum_by_year[prev_year].get(0) if has_prev else None

	if prev_cum_same is not None and prev_cum_same < MIN_BASE_VND:
		prev_cum_same = None
	vs_prev_pct = pct(cur_cum, prev_cum_same) if prev_cum_same and not estimated & {cur_year, prev_year} else None
	# Ước cả mùa (thô): cur_cum / prev_cum_same × prev_full. Mùa trước thiếu số (hist=1) thì tỷ lệ đó sai hẳn.
	est_full = (cur_cum / prev_cum_same * prev_full) if (prev_cum_same and prev_full and not (so and prev_cov == "partial")) else None

	result = {
		"available": True,
		"tet_year": cur_year,
		"tet_date": str(cur_tet),
		"window_days": n,
		"settings_window_days": settings_n,
		"window_start": str(window_start),
		"phase": phase,
		"data_start": f"{so.first}-01" if so and so.first else str(data_start) if data_start else None,
		# Mùa chọn được: 3 năm trước → năm sau (có mốc Tết) — sau Tết vẫn xem lại mùa vừa xong.
		"season_years": sorted(y for y in dates if y <= today.year + 1 and (today.year - 3 <= y or
			(so and so.first and add_days(getdate(dates[y]), -n) >= getdate(f"{so.first}-01")))),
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
			**({"cur_estimated": cur_year in estimated, "prev_estimated": prev_year in estimated} if so else {}),
		},
		"sold_before_window": _sold_before_window(
			cur_tet, n, tet_date(prev_year, dates), chf, chparams, item_group, so, channel),
	}

	# Tích luỹ mọi loại hàng theo khách (mặc định NPP) — so cùng mốc D-N mùa trước.
	result["accum"] = _accum(
		channel or "npp", cmap, cur_tet, tet_date(prev_year, dates), n, off_today, phase, prev_cov, so)

	# Coverage NPP (nếu áp vào NPP hoặc toàn phòng).
	if channel in (None, "npp"):
		result["coverage_npp"] = _coverage(groups_of("npp"), cur_tet, prev_year, n, off_today, dates, so)
	# Bảng chuỗi MT đã/chưa có đơn trong cửa sổ.
	if channel in (None, "mt"):
		result["mt_status"] = None if so and cur_tet <= so.end else _mt_status(groups_of("mt"), cur_tet, n, today, so)

	return {**result, **({"history": so.meta()} if so else {})}


def _old_buyers(so, start, end, channel) -> set:
	"""Khách của kênh có mua ở hệ thống cũ trong các tháng của [start, end] (rỗng khi so None)."""
	if not so:
		return set()
	return {k for k, v in so.window(start, end, by="customer", channel=channel, mode="current")["rows"].items() if v["gross"] > 0}


def _accum(channel, cmap, cur_tet, prev_tet, n, off_today, phase, prev_cov, so=None) -> dict:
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

	labels = {}
	if so:
		loc = {"by": "customer", "channel": channel, "mode": "current"}
		old = {"cur": so.season(cs, ce, **loc), "prev": so.season(ps, pe, **loc) if prev_tet else {"used": False, "rows": {}}}
		out.update(cur_estimated=old["cur"]["used"], prev_estimated=old["prev"]["used"])
		merged = {r.cust: r for r in rows}
		for side, w in old.items():
			for c, v in w["rows"].items():
				r = merged.setdefault(c, frappe._dict(cust=c, cur=0.0, prev=0.0))
				r[side] = flt(r[side]) + v["net"]
				labels[c] = v["customer_name"]
		rows = list(merged.values())
	names = customer_names([r.cust for r in rows if not old_only(r.cust)])
	for r in rows:
		cur, prev = flt(r.cur), flt(r.prev) if prev_tet else 0.0
		out["rows"].append({"customer": r.cust, "customer_name": names.get(r.cust) or labels.get(r.cust) or r.cust,
			"route": f"/khach/{r.cust}", "cur": cur, "prev": prev, "growth_pct": growth(cur, prev)})
		if old_only(r.cust):
			out["rows"][-1].update(route=None, old_only=True)
	out["rows"].sort(key=lambda x: (-x["cur"], -x["prev"], x["customer_name"]))
	tc, tp = sum(x["cur"] for x in out["rows"]), sum(x["prev"] for x in out["rows"])
	out["total"] = {"cur": tc, "prev": tp, "growth_pct": growth(tc, tp)}
	out["prev_from"], out["prev_to"] = (str(ps), str(pe)) if prev_tet else (None, None)
	return out


def _coverage(npp_groups, cur_tet, prev_year, n, off_today, dates=None, so=None):
	"""# NPP đã lên đơn mùa này (đến mốc) vs cùng mốc mùa trước. Mùa trước nằm ở hệ thống cũ mà mùa này chưa xong → None: số cũ chỉ
	có theo tháng, không biết tới đúng mốc đó đã có ai."""
	cur_end = add_days(cur_tet, off_today)
	cur = active_customers(npp_groups, add_days(cur_tet, -n), cur_end) | _old_buyers(so, add_days(cur_tet, -n), cur_end, "npp")
	prev = set()
	prev_tet = tet_date(prev_year, dates)
	if prev_tet:
		start, end = add_days(prev_tet, -n), add_days(prev_tet, off_today)
		if so and off_today < 0 and so.touches(start, end):
			return {"current": len(cur), "prev_same_offset": None}
		prev = active_customers(npp_groups, start, end) | _old_buyers(so, start, end, "npp")
	return {"current": len(cur), "prev_same_offset": len(prev)}


def _mt_status(mt_groups, cur_tet, n, today, so=None):
	"""Chuỗi MT đã/chưa có đơn trong cửa sổ Tết hiện hành (khách HIỆN thuộc kênh, hoá đơn ghi nhóm nào cũng tính)."""
	names = {r.name: r.customer_name for r in customers_in_groups(mt_groups)}
	start, end = add_days(cur_tet, -n), min(today, cur_tet)
	ordered = {c for c, s in order_stats(names, end).items() if s["last"] >= start} | _old_buyers(so, start, end, "mt")
	done = [{"customer": c, "customer_name": names.get(c, c), "route": f"/khach/{c}"} for c in names if c in ordered]
	pending = [{"customer": c, "customer_name": names.get(c, c), "route": f"/khach/{c}"} for c in names if c not in ordered]
	return {"ordered_count": len(done), "pending_count": len(pending), "ordered": done, "pending": pending[:50]}
