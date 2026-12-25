# -*- coding: utf-8 -*-
"""Quản lý kênh — port từ npp.api.manager, CHANNEL-AWARE cho cả 3 kênh.

Mọi method nhận `channel` ('npp'|'mt'|'dulich') và giới hạn theo roster khách
hiện thuộc cây Customer Group của kênh (giống npp: lọc `customer IN names` —
per-customer analytics; KHÁC overview.py dùng snapshot si.customer_group).

Khác npp gốc:
- Guard = pkd (_guard: Sales Dashboard) thay MANAGER_ROLES.
- KHÔNG margin/COGS (blueprint QĐ #3) — mọi cột giá vốn bị loại từ tầng SQL.
- UOM thùng + ngưỡng hạng A/B + segment lấy từ PKD Settings (không hardcode).
- Mục tiêu/khách dùng field `custom_monthly_target` (Custom Field của app npp
  trên Customer) — nếu site chưa cài npp thì trả available=False, không vỡ.
Doanh số loại opening; công nợ GL giữ opening; so kỳ period-aligned.

hist=1 (xem _history): tiền của các tháng trước ERPNext lấy ở hệ thống cũ, theo khách HIỆN thuộc kênh + khách cũ chưa nối mà
nhóm cũ thuộc kênh. Số đơn, thùng, độ phủ, nhịp đặt hàng chỉ có trên hoá đơn ERPNext (history.partial = kỳ đang xem có tháng của
hệ thống cũ nên các số đó chưa đủ kỳ). % so kỳ lấy từ History.compare(): chỉ so các tháng mà hai bên đều đủ số.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import (
	add_days,
	add_months,
	date_diff,
	flt,
	get_first_day,
	get_last_day,
	getdate,
)

from pkd.api._debt_gl import aging, channel_debt, debtors, gl_balances
from pkd.api._history import (
	came_back,
	growth,
	lifetime,
	month_label,
	of_roster,
	old_only,
	pair_meta,
	plus_old,
	span_label,
	with_history,
)
from pkd.api.customer import customer_history, yearly_sales
from pkd.api.report import _fiscal_years, _pick_fy, fy_history, fy_pair, previous_fy, with_old_years
from pkd.api.utils import (
	BOX_UOMS,
	CHANNEL_KEYS,
	CHANNEL_LABELS,
	_guard,
	days_text,
	get_settings,
	groups_of,
	guard_target_write,
	posted,
	posted_money,
	vnd,
)

# Nhãn "đơn vị khách" theo kênh (hiển thị trong view).
CHANNEL_NOUN = {"npp": "NPP", "mt": "Chuỗi", "dulich": "Khách"}

# Trạng thái Hoạt động/Ngủ đông cho bảng overview (nhịp NGÀY — giữ 14 như npp;
# segment vòng đời dùng ngưỡng PKD Settings riêng).
DORMANT_DAYS = 14

# 63 tỉnh/thành — chuẩn hoá cột Tỉnh từ territory/tên KH; dài hơn match trước.
PROVINCES = sorted([
	"An Giang", "Bà Rịa - Vũng Tàu", "Bạc Liêu", "Bắc Giang", "Bắc Kạn", "Bắc Ninh",
	"Bến Tre", "Bình Dương", "Bình Định", "Bình Phước", "Bình Thuận", "Cà Mau",
	"Cao Bằng", "Cần Thơ", "Đà Nẵng", "Đắk Lắk", "Đắk Nông", "Điện Biên", "Đồng Nai",
	"Đồng Tháp", "Gia Lai", "Hà Giang", "Hà Nam", "Hà Nội", "Hà Tĩnh", "Hải Dương",
	"Hải Phòng", "Hậu Giang", "Hoà Bình", "Hòa Bình", "Hưng Yên", "Khánh Hòa",
	"Kiên Giang", "Kon Tum", "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Long An",
	"Nam Định", "Nghệ An", "Ninh Bình", "Ninh Thuận", "Phú Thọ", "Phú Yên", "Quảng Bình",
	"Quảng Nam", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sóc Trăng", "Sơn La",
	"Tây Ninh", "Thái Bình", "Thái Nguyên", "Thanh Hóa", "Thừa Thiên Huế", "Tiền Giang",
	"TP HCM", "Hồ Chí Minh", "Trà Vinh", "Tuyên Quang", "Vĩnh Long", "Vĩnh Phúc", "Yên Bái",
], key=len, reverse=True)

_GENERIC_TERR = {"", "vietnam", "việt nam", "viet nam", "all territories", "rest of the world"}


# ─── Helpers ─────────────────────────────────────────────────────────────────
def _check_channel(channel: str) -> str:
	if channel not in CHANNEL_KEYS:
		frappe.throw(_("Kênh không hợp lệ: {0}").format(channel))
	return channel


def _channel_customers(channel: str) -> list[dict]:
	"""Roster khách hiện thuộc cây group của kênh (name, customer_name, territory)."""
	groups = groups_of(channel)
	if not groups:
		return []
	return frappe.get_all(
		"Customer", filters={"customer_group": ["in", groups], "disabled": 0},
		fields=["name", "customer_name", "territory"], order_by="customer_name asc")


def _names_of(channel: str) -> tuple:
	return tuple(c["name"] for c in _channel_customers(channel))


def closed_debtors(channel: str, names) -> tuple:
	"""Khách của kênh còn số dư công nợ mà không nằm trong `names` (danh sách khách đang dùng) = đã ngừng. Tổng nợ của kênh phải gồm họ."""
	return tuple(sorted(set(debtors(groups_of(channel))) - set(names)))


def _sum_by_customer(query: str, params: tuple) -> dict:
	return {r["k"]: flt(r["v"]) for r in frappe.db.sql(query, params, as_dict=True)}


def _resolve_province(territory: str | None, name: str | None) -> str:
	"""Chuẩn hoá về tỉnh thật: ưu tiên territory (nếu không generic), else dò tên KH."""
	t = (territory or "").strip()
	if t and t.lower() not in _GENERIC_TERR:
		for p in PROVINCES:
			if p.lower() in t.lower():
				return _canon(p)
		return t
	nm = name or ""
	for p in PROVINCES:
		if p.lower() in nm.lower():
			return _canon(p)
	return "Khác"


def _canon(p: str) -> str:
	if p in ("Hồ Chí Minh",):
		return "TP HCM"
	if p == "Hoà Bình":
		return "Hòa Bình"
	return p


def _rank_thresholds():
	s = get_settings()
	return flt(s.hang_a_vnd) or 200_000_000, flt(s.hang_b_vnd) or 100_000_000


def _rank_of(avg_month, rank_a, rank_b) -> str:
	return "A" if avg_month >= rank_a else ("B" if avg_month >= rank_b else "C")


def _segment_of(last, first, days_since, r90, p90, today, settings) -> str:
	"""Segment vòng đời — ngưỡng từ PKD Settings (mặc định trùng npp: 30/90/1.2/0.8)."""
	if last is None:
		return "Chưa mua"
	if days_since > (settings.ngay_mat or 90):
		return "Mất"
	if days_since > (settings.ngay_ngu_dong or 30):
		return "Ngủ đông"
	if first and getdate(first) >= add_days(today, -90):
		return "Mới"
	if r90 > p90 * (settings.nguong_tang_truong or 1.2):
		return "Tăng trưởng"
	if r90 < p90 * (settings.nguong_suy_giam or 0.8):
		return "Suy giảm"
	return "Ổn định"


def _order_dates(names, spans) -> dict:
	"""{khách: {first, last, orders: hoá đơn ERPNext đầu / cuối, số hoá đơn, first_buy: hoá đơn BÁN đầu tiên | None}}, mọi thời gian.
	Khách có số ở hệ thống cũ (spans): hoá đơn đầu kỳ là công nợ chuyển sang, không phải lần mua — lần mua thật nằm ở số cũ. Khách
	khác: hoá đơn đầu kỳ vẫn tính như trước, đó là dấu vết duy nhất cho biết họ đã từng mua."""
	out: dict = {}
	for r in frappe.db.sql(
			"""SELECT customer AS k, IFNULL(is_opening,'No')='Yes' AS opening, MAX(posting_date) AS last, MIN(posting_date) AS first,
			          COUNT(*) AS orders, MIN(CASE WHEN IFNULL(is_return,0)=0 THEN posting_date END) AS first_buy
			   FROM `tabSales Invoice` WHERE docstatus=1 AND customer IN %s GROUP BY k, opening""", (tuple(names),), as_dict=True):
		if r["opening"] and r["k"] in spans:
			continue
		x = out.setdefault(r["k"], {"first": r["first"], "last": r["last"], "orders": 0, "first_buy": None})
		x["first"], x["last"] = min(x["first"], r["first"]), max(x["last"], r["last"])
		x["orders"] += int(r["orders"])
		if not r["opening"]:
			x["first_buy"] = r["first_buy"]
	return out


def _life_segment(span, first, last, r90, p90, partial, today, settings) -> str:
	"""_segment_of với lần mua đầu / cuối tính cả hệ thống cũ (span = History.spans().get(khách)). Không xét tăng / giảm ("Ổn định" như
	_metrics) khi partial (History.unsettled), hay khi khách quen có hoá đơn ERPNext đầu tiên trong 90 ngày qua: chưa có kỳ trước."""
	unsettled = partial or (first and getdate(first) >= add_days(today, -90))
	first, last = lifetime(span, first, last)
	seg = _segment_of(last, first, date_diff(today, last) if last else None, r90, p90, today, settings)
	return "Ổn định" if unsettled and seg in ("Tăng trưởng", "Suy giảm") else seg


def _growth_block(so, value, start, today, months, revenue) -> dict:
	"""Khối growth khi có số cũ: prev / ly = History.compare() với kỳ liền trước / cùng kỳ năm trước (None = chưa so được), ly_full =
	History.last_year(); bốn khoá cũ lấy theo prev / ly."""
	prev = so.compare(value, start, today, add_months(start, -months), add_months(today, -months))
	ly = so.compare(value, start, today, add_months(start, -12), add_months(today, -12))
	return {"prev": prev, "ly": ly, "ly_full": so.last_year(value, start, today, revenue),
		"prev_revenue": prev and prev["prev"], "growth_pct": prev and prev["pct"],
		"ly_revenue": ly and ly["prev"], "yoy_pct": ly and ly["pct"]}


def _monthly_block(so, revenue: dict, qty: dict, old: dict, today) -> list:
	"""12 tháng của biểu đồ xu hướng khi có số cũ (xem History.series_12m); revenue / qty = hoá đơn theo "YYYY-MM", old = số cũ theo
	"YYYY-MM". Tháng của hệ thống cũ: old True, qty None (không có số thùng)."""
	return [{"month": f"{r['month'][5:]}/{r['month'][:4]}", "revenue": r["amount"], "revenue_ly": r["ly"], "old": r["old"],
		"qty": None if r["old"] else qty.get(r["month"], 0.0)} for r in so.series_12m(revenue, old, today)]


def _has_target_field() -> bool:
	"""Field custom_monthly_target (app npp) có trên Customer không?"""
	try:
		return bool(frappe.db.has_column("Customer", "custom_monthly_target"))
	except Exception:
		return False


def _meta(channel: str) -> dict:
	return {"channel": channel, "label": CHANNEL_LABELS[channel], "noun": CHANNEL_NOUN[channel]}


# ─── Overview ────────────────────────────────────────────────────────────────
@frappe.whitelist()
def overview(channel: str, months: int = 3, hist=None) -> dict:
	"""Dashboard điều hành kênh + bảng phân tích từng khách (so-kỳ period-aligned). totals.debt, risk gồm cả khách đã ngừng còn số dư
	(totals.closed_debt {count, debt}), họ không có trong customers.

	hist=1 và có số hệ thống cũ → doanh số, tập trung, DSO, phân khúc, tháng của năm trước tính cả hệ thống cũ; thêm:
	  growth.prev / ly {label, closed, start, end, prev_start, prev_end, cur, prev, pct} | None, growth.ly_full (_growth_block);
	  totals.unlinked {count, revenue}: khách cũ của kênh chưa nối với khách nào — có trong tổng, không có trong customers;
	  totals.back, customers[].is_back: khách cũ mua lại (_history.came_back); customers[].last_old "T4/2026": khách chỉ mua ở hệ
	  thống cũ (last_order None); monthly[].old (qty None);
	  history {cutover, label, partial, gap: tháng của kỳ này không hệ thống nào đủ số}. dso None khi gap."""
	_guard()
	_check_channel(channel)
	months = max(1, min(int(months or 3), 36))
	return with_history(hist, lambda so: _overview(channel, months, so))


def _overview(channel, months, so) -> dict:
	settings = get_settings()
	rank_a, rank_b = _rank_thresholds()
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today  # kỳ hiện tại tính ĐẾN HÔM NAY (partial), không lấy cả tháng

	customers = _channel_customers(channel)
	if not customers:
		return {"meta": _meta(channel), "months": months, "customers": [], "totals": {},
			"growth": {}, "monthly": [], "by_group": [], "by_territory": [],
			"territory_clean": False, "risk": {}, "segments": {}, "concentration": {},
			**({"history": {**so.meta(), "partial": so.touches(start, end), "gap": []}} if so else {})}
	names = tuple(c["name"] for c in customers)

	def ch_rev(s, e) -> float:
		return flt(frappe.db.sql(
			"""SELECT COALESCE(SUM(net_total),0) FROM `tabSales Invoice`
			   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
			     AND IFNULL(is_opening,'No')!='Yes'""", (names, s, e))[0][0] or 0)

	def merged(s, e) -> float:
		return ch_rev(s, e) + sum(v["net"] for v in so.roster_rows(channel, names, s, e).values())

	old = so.roster_rows(channel, names, start, end) if so else {}
	unlinked = [v["net"] for k, v in old.items() if old_only(k)]
	spans = so.spans() if so else {}
	partial = bool(so) and so.touches(start, end)
	gap = so.window(start, end)["gap"] if so else []
	unsettled = bool(so) and so.unsettled(today)
	lost_days = int(settings.ngay_mat or 90)

	# ── Per-customer (kỳ [start, today]) ────────────────────────────────
	rev_rows = frappe.db.sql(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS revenue, COUNT(*) AS orders
		   FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""",
		(names, start, end), as_dict=True)
	rev_map = {r["k"]: flt(r["revenue"]) for r in rev_rows}
	ord_map = {r["k"]: int(r["orders"]) for r in rev_rows}
	qty_map = _sum_by_customer(
		"""SELECT si.customer AS k, COALESCE(SUM(sii.qty),0) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s GROUP BY si.customer""",
		(names, start, end, tuple(BOX_UOMS)))
	# Công nợ GL + tuổi nợ từng khách — nguồn chuẩn duy nhất.
	cd = channel_debt(names, today)
	closed = channel_debt(closed_debtors(channel, names), today)
	dates = _order_dates(names, spans)
	rev90 = _sum_by_customer(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""",
		(names, add_days(today, -90), today))
	prev90 = _sum_by_customer(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""",
		(names, add_days(today, -180), add_days(today, -90)))

	month = today.month
	is_tet = month >= 11 or month <= 2
	if is_tet:
		tet_year = today.year if month >= 11 else today.year - 1
		# tet_map = GIÁ TRỊ HOÁ ĐƠN khách phải trả (grand_total GỒM VAT) — đây là
		# chính sách THANH TOÁN, không phải doanh số → không đổi sang net_total.
		tet_map = _sum_by_customer(
			"""SELECT customer AS k, COALESCE(SUM(grand_total),0) AS v FROM `tabSales Invoice`
			   WHERE docstatus=1 AND customer IN %s AND posting_date >= %s AND IFNULL(is_opening,'No')!='Yes'
			   GROUP BY customer""", (names, f"{tet_year}-11-01"))
		# Tết: cần TT = công nợ GL − 50% tổng HĐ mùa Tết
		req_of = lambda n: max(0.0, cd.get(n, {}).get("balance", 0.0) - tet_map.get(n, 0.0) * 0.5)  # noqa: E731
	else:
		req_of = lambda n: cd.get(n, {}).get("overdue", 0.0)  # noqa: E731

	rows = []
	t_rev = t_qty = t_debt = t_req = 0.0
	n_active = n_dormant = n_new = n_back = 0
	inv_rev = sum(rev_map.values())
	seg_count = {"Mới": 0, "Tăng trưởng": 0, "Ổn định": 0, "Suy giảm": 0, "Ngủ đông": 0, "Mất": 0, "Chưa mua": 0}
	terr: dict = {}
	resolved_ok = 0
	for c in customers:
		name = c["name"]
		inv = rev_map.get(name, 0.0); qty = qty_map.get(name, 0.0)
		rev = inv + (old[name]["net"] if name in old else 0.0)
		span = spans.get(name)
		debt = cd.get(name, {}).get("balance", 0.0); req = req_of(name)
		orders = ord_map.get(name, 0); when = dates.get(name, {}); last = when.get("last"); first = when.get("first")
		days_since = date_diff(today, last) if last else None

		if last is None and not span:
			status = "Chưa mua"
		elif last and days_since <= DORMANT_DAYS:
			status = "Hoạt động"; n_active += 1
		else:
			status = "Ngủ đông"; n_dormant += 1

		segment = _life_segment(span, first, last, rev90.get(name, 0.0), prev90.get(name, 0.0), unsettled, today, settings)
		seg_count[segment] = seg_count.get(segment, 0) + 1

		is_new = bool(first and not span and getdate(first) >= start)
		first_buy = when.get("first_buy")
		is_back = bool(first_buy and getdate(first_buy) >= start) and came_back(span, first_buy, lost_days)
		if is_new:
			n_new += 1
		n_back += is_back

		every = int(when.get("orders") or 0)   # số đơn từ trước tới nay, như first / last; orders chỉ là của kỳ đang xem
		avg_cycle = (date_diff(last, first) / (every - 1)) if (every > 1 and first and last) else None
		hs = flt(settings.he_so_qua_nhip) or 1.5
		overdue_reorder = bool(avg_cycle and days_since is not None and days_since > avg_cycle * hs)

		rank = None if gap else _rank_of(rev / months, rank_a, rank_b)   # kỳ có tháng thiếu số thì bình quân tháng thấp giả
		province = _resolve_province(c.get("territory"), c["customer_name"])
		if province != "Khác":
			resolved_ok += 1
		t_rev += rev; t_qty += qty; t_debt += debt; t_req += req
		tv = terr.setdefault(province, {"territory": province, "revenue": 0.0, "debt": 0.0, "count": 0})
		tv["revenue"] += rev; tv["debt"] += debt; tv["count"] += 1
		rows.append({
			"customer": name, "customer_name": c["customer_name"], "territory": province,
			"revenue": rev, "qty": qty, "debt": debt, "required_payment": req,
			"orders": orders, "aov": (inv / orders) if orders else 0.0,
			"last_order": str(last) if last else None, "days_since": days_since,
			"status": status, "segment": segment, "rank": rank, "is_new": is_new,
			"avg_cycle": round(avg_cycle, 1) if avg_cycle else None, "overdue_reorder": overdue_reorder,
			**({"is_back": is_back, "last_old": month_label(span[1]) if span and not last else None} if so else {})})
	t_rev += sum(unlinked)
	t_debt += sum(v["balance"] for v in closed.values())

	# Pareto / tập trung rủi ro
	sorted_rev = sorted([*(r["revenue"] for r in rows), *unlinked], reverse=True)
	_tot = sum(sorted_rev) or 1
	cum = 0.0; kh_for_80 = 0
	for v in sorted_rev:
		cum += v; kh_for_80 += 1
		if cum >= _tot * 0.8:
			break
	concentration = {
		"top5_pct": sum(sorted_rev[:5]) / _tot * 100,
		"top10_pct": sum(sorted_rev[:10]) / _tot * 100,
		"npp_for_80": kh_for_80,
	}

	# So-kỳ PERIOD-ALIGNED (dời nguyên cửa sổ [start, today])
	if so:
		growth_block = _growth_block(so, merged, start, today, months, t_rev)
	else:
		prev_rev = ch_rev(add_months(start, -months), add_months(today, -months))
		ly_rev = ch_rev(add_months(start, -12), add_months(today, -12))
		growth_block = {
			"prev_revenue": prev_rev,
			"growth_pct": ((t_rev - prev_rev) / prev_rev * 100) if prev_rev else None,
			"ly_revenue": ly_rev,
			"yoy_pct": ((t_rev - ly_rev) / ly_rev * 100) if ly_rev else None,
		}

	mtd = ch_rev(get_first_day(today), today)
	dim = get_last_day(today).day
	run_rate = (mtd / today.day * dim) if today.day else mtd

	# Xu hướng 12 tháng + overlay cùng kỳ năm trước
	m24_start = get_first_day(add_months(today, -23))
	m_rev = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		"""SELECT DATE_FORMAT(posting_date,'%%m/%%Y') AS m, COALESCE(SUM(net_total),0) AS v
		   FROM `tabSales Invoice` WHERE docstatus=1 AND customer IN %s AND posting_date >= %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY m""", (names, m24_start), as_dict=True)}
	m_qty = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		"""SELECT DATE_FORMAT(si.posting_date,'%%m/%%Y') AS m, COALESCE(SUM(sii.qty),0) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date >= %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s GROUP BY m""",
		(names, get_first_day(add_months(today, -11)), tuple(BOX_UOMS)), as_dict=True)}
	monthly = []
	for offset in range(11, -1, -1):
		key = getdate(add_months(today, -offset)).strftime("%m/%Y")
		key_ly = getdate(add_months(today, -offset - 12)).strftime("%m/%Y")
		monthly.append({"month": key, "revenue": m_rev.get(key, 0.0), "qty": m_qty.get(key, 0.0),
			"revenue_ly": m_rev.get(key_ly, 0.0)})
	if so:
		iso_key = lambda d: {f"{k[3:]}-{k[:2]}": v for k, v in d.items()}  # noqa: E731
		monthly = _monthly_block(so, iso_key(m_rev), iso_key(m_qty), so.roster_months(channel, names, m24_start, today), today)

	# Cùng điều kiện với tab Sản phẩm (_products): cùng nhóm hàng, cùng kỳ thì hai tab phải ra một số.
	merge = bool(so) and (partial or so.touches(add_months(start, -months), add_months(today, -months)))
	by_group = _groups_merged(names, start, end, so.roster_rows(channel, names, start, end, by="group")) if merge else [
		{"item_group": r["item_group"], "revenue": flt(r["revenue"]), "qty": flt(r["qty"])}
		for r in frappe.db.sql(
			"""SELECT i.item_group, COALESCE(SUM(sii.net_amount),0) AS revenue, COALESCE(SUM(sii.qty),0) AS qty
			   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
			   JOIN `tabItem` i ON sii.item_code=i.item_code
			   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
			     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
			   GROUP BY i.item_group ORDER BY revenue DESC, i.item_group""", (names, start, end, tuple(BOX_UOMS)), as_dict=True)]

	overdue_total = sum(v["overdue"] for d in (cd, closed) for v in d.values())
	over_90 = sum(v["buckets"]["over_90"] for d in (cd, closed) for v in d.values())
	dso = (t_debt / t_rev * date_diff(end, start)) if t_rev and date_diff(end, start) else 0.0
	if gap:
		dso = None

	return {
		"meta": _meta(channel),
		"months": months,
		"policy": "tet" if is_tet else "normal",
		"customers": rows,
		"segments": seg_count,
		"concentration": concentration,
		"monthly": monthly,
		"by_group": by_group,
		"by_territory": sorted(terr.values(), key=lambda x: (-x["revenue"], x["territory"])),
		"territory_clean": (resolved_ok / len(rows) >= 0.9) if rows else False,
		"totals": {
			"revenue": t_rev, "qty": t_qty, "debt": t_debt, "required_payment": t_req,
			"npp_count": len(rows), "active": n_active, "dormant": n_dormant, "new": n_new,
			"orders": sum(ord_map.values()),
			"aov": (inv_rev / sum(ord_map.values())) if sum(ord_map.values()) else 0.0,
			"run_rate": run_rate, "dso": dso,
			"closed_debt": {"count": len(closed), "debt": sum(v["balance"] for v in closed.values())},
			**({"back": n_back, "unlinked": {"count": len(unlinked), "revenue": sum(unlinked)}} if so else {}),
		},
		"growth": growth_block,
		"risk": {"overdue": overdue_total, "over_90": over_90, "dso": dso},
		**({"history": {**so.meta(), "partial": partial, "gap": gap}} if so else {}),
	}


def _groups_merged(customers, start, end, old_rows) -> list:
	"""[{item_group, revenue, qty None}] của kỳ có tháng hệ thống cũ, lớn → nhỏ. Cộng MỌI đơn vị tính ở cả hai nguồn (hệ thống cũ chỉ
	có tiền và số hộp, không tách thùng) nên không có số thùng."""
	money = plus_old(_sum_by_customer(
		"""SELECT i.item_group AS k, COALESCE(SUM(sii.net_amount),0) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   JOIN `tabItem` i ON sii.item_code=i.item_code
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes'
		   GROUP BY i.item_group""", (tuple(customers), start, end)), old_rows)
	return [{"item_group": g, "revenue": v, "qty": None} for g, v in sorted(money.items(), key=lambda x: (-x[1], x[0]))]


# ─── Sản phẩm ────────────────────────────────────────────────────────────────
def _item_money(customers, start, end) -> dict:
	"""{item_code: doanh số dòng hoá đơn} trong [start, end], MỌI đơn vị tính — vế hoá đơn để ghép với số hệ thống cũ. Dòng không ghi
	mã hàng bị bỏ, như ở các bảng sản phẩm khác."""
	return _sum_by_customer(
		"""SELECT sii.item_code AS k, COALESCE(SUM(sii.net_amount),0) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   JOIN `tabItem` i ON sii.item_code=i.item_code
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes'
		   GROUP BY sii.item_code""", (tuple(customers), start, end))


def _item_labels(codes) -> dict:
	"""{item_code: {item_name, item_group}} của các mã đang có trong ERPNext."""
	codes = [c for c in codes if not old_only(c)]
	return {r["name"]: r for r in frappe.get_all("Item", filters={"name": ["in", codes]},
		fields=["name", "item_name", "item_group"])} if codes else {}


def _merge_items(boxes, pair, money, old_rows) -> list:
	"""Bảng mã hàng khi kỳ này hoặc kỳ trước có tháng của hệ thống cũ. boxes = các dòng bán theo THÙNG trên hoá đơn [{item_code,
	item_name, item_group, revenue, qty}], mã đổi tên thì mỗi tên một dòng; pair = cặp kỳ so được (History.pair) | None;
	money(a, b) / old_rows(a, b) = {mã: doanh số hoá đơn mọi đơn vị} / {mã: số cũ} trong [a, b], None = cả kỳ đang xem.
	→ mỗi mã một dòng: revenue cả kỳ, mọi đơn vị tính, gồm số cũ (luôn cùng cách tính với hai số đem so); qty = số thùng trên hoá
	đơn | None; compare [kỳ này, kỳ trước] của cặp kỳ | None, prev_revenue + growth_pct theo compare; chưa nối với mã nào: old_only."""
	rows, cur, prev, labels = {}, {}, {}, {}
	for r in boxes:
		x = rows.setdefault(r["item_code"], {**r, "qty": 0.0})
		x["qty"] += r["qty"]

	def total(a, b):
		old = old_rows(a, b)
		labels.update(old)
		return plus_old(money(a, b), old)

	for code, v in total(None, None).items():
		if code in rows:
			rows[code]["revenue"] = v
		elif v:
			rows[code] = {"item_code": code, "revenue": v, "qty": None}
	if pair:
		cur, prev = total(pair["start"], pair["end"]), total(pair["prev_start"], pair["prev_end"])
	known = _item_labels({c for c in {*rows, *cur, *prev} if c not in rows or "item_name" not in rows[c]})
	out = []
	for code in {*rows, *(c for c in {*cur, *prev} if cur.get(c) or prev.get(c))}:
		r = rows.get(code) or {"item_code": code, "revenue": 0.0, "qty": None}
		if "item_name" not in r:
			old = labels.get(code) or {}
			item = known.get(code) or {"item_name": old.get("item_name") or old.get("item_code") or code, "item_group": None}
			r = {**r, "item_name": item["item_name"], "item_group": item["item_group"]}
		pq = [cur.get(code, 0.0), prev.get(code, 0.0)] if pair else None
		out.append({**r, "compare": pq, "prev_revenue": pq and pq[1], "growth_pct": growth(*pq) if pq and not old_only(code) else None,
			**({"old_only": True} if old_only(code) else {})})
	return sorted(out, key=lambda r: (-r["revenue"], r["item_code"]))


@frappe.whitelist()
def products(channel: str, months: int = 3, hist=None) -> dict:
	"""Phân tích sản phẩm theo kênh: top, movers, độ phủ. KHÔNG margin (QĐ #3).

	hist=1 và có số hệ thống cũ → kỳ này hoặc kỳ trước có tháng của hệ thống cũ thì ghép tiền (mọi đơn vị tính) và so trên
	`compare` {label, closed, start, end, prev_start, prev_end} | None: top[].compare [kỳ này, kỳ trước]; mã chỉ có ở hệ thống cũ:
	old_only. Thùng, độ phủ chỉ tính trên hoá đơn. movers.new = mã mà khách của kênh chưa từng mua trước kỳ này, ở cả hai hệ thống;
	movers.back = mã đã từng bán nhưng kỳ trước không bán, last = tháng bán gần nhất ("T2/2026").
	history {cutover, label, partial, gap}."""
	_guard()
	_check_channel(channel)
	months = max(1, min(int(months or 3), 36))
	return with_history(hist, lambda so: _products(channel, months, so))


def _products(channel, months, so) -> dict:
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today
	prev_start = add_months(start, -months)
	prev_end = add_months(today, -months)
	names = _names_of(channel)
	partial = bool(so) and so.touches(start, end)
	history = {"history": {**so.meta(), "partial": partial, "gap": so.window(start, end)["gap"]}} if so else {}
	if not names:
		return {"meta": _meta(channel), "months": months, "top": [], "groups": [],
			"coverage": [], "movers": {"up_abs": [], "up_pct": [], "down": [], "new": []}, **history}

	cur = frappe.db.sql(
		"""SELECT sii.item_code, sii.item_name, i.item_group,
		          COALESCE(SUM(sii.net_amount),0) AS rev, COALESCE(SUM(sii.qty),0) AS qty
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   JOIN `tabItem` i ON sii.item_code=i.item_code
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
		   GROUP BY sii.item_code, sii.item_name, i.item_group ORDER BY rev DESC, sii.item_code, sii.item_name""",
		(names, start, end, tuple(BOX_UOMS)), as_dict=True)
	prev_rows = frappe.db.sql(
		"""SELECT sii.item_code, sii.item_name, COALESCE(SUM(sii.net_amount),0) AS rev
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
		   GROUP BY sii.item_code, sii.item_name""",
		(names, prev_start, prev_end, tuple(BOX_UOMS)), as_dict=True)
	prev = {r["item_code"]: flt(r["rev"]) for r in prev_rows}
	name_of = {r["item_code"]: r["item_name"] for r in prev_rows}
	top = []
	for r in cur:
		rev = flt(r["rev"]); p = prev.get(r["item_code"], 0.0)
		name_of[r["item_code"]] = r["item_name"]
		top.append({"item_code": r["item_code"], "item_name": r["item_name"], "item_group": r["item_group"],
			"revenue": rev, "qty": flt(r["qty"]),
			"prev_revenue": p, "growth_pct": ((rev - p) / p * 100) if p else None})

	pair = None
	merged = bool(so) and (partial or so.touches(prev_start, prev_end))
	if merged:
		pair = so.pair(start, end, prev_start, prev_end)
		top = _merge_items(top, pair, lambda a, b: _item_money(names, a or start, b or end),
			lambda a, b: so.roster_rows(channel, names, a or start, b or end, by="item"))

	# Movers: gộp SKU rớt về 0 + SKU mới
	cur_rev = {r["item_code"]: flt(r["rev"]) for r in cur}
	movers = []
	for code in set(cur_rev) | set(prev) if not merged else ():
		rev = cur_rev.get(code, 0.0); p = prev.get(code, 0.0)
		movers.append({"item_code": code, "item_name": name_of.get(code, code),
			"revenue": rev, "prev_revenue": p, "delta": rev - p,
			"growth_pct": ((rev - p) / p * 100) if p else None})
	if pair:
		movers = [{"item_code": r["item_code"], "item_name": r["item_name"], "revenue": r["compare"][0],
			"prev_revenue": r["compare"][1], "delta": r["compare"][0] - r["compare"][1], "growth_pct": r["growth_pct"],
			**({"old_only": True} if r.get("old_only") else {})} for r in top]
	up_abs = sorted([m for m in movers if m["delta"] > 0], key=lambda x: (-x["delta"], x["item_code"] or ""))[:10]
	up_pct = sorted([m for m in movers if m["growth_pct"] is not None and m["growth_pct"] > 0],
		key=lambda x: (-x["growth_pct"], x["item_code"] or ""))[:10]
	down = sorted([m for m in movers if m["delta"] < 0], key=lambda x: (x["delta"], x["item_code"] or ""))[:10]
	new_skus = sorted([m for m in movers if m["prev_revenue"] == 0 and m["revenue"] > 0],
		key=lambda x: (-x["revenue"], x["item_code"] or ""))[:10]
	if so:
		top = [r for r in top if r["revenue"] or r["qty"]]   # mã chỉ có ở kỳ trước: đã vào movers.down
		new_skus, back_skus = _new_and_back(so, channel, names, [r for r in top if r["revenue"] > 0], start, prev_start)
		history["compare"] = pair_meta(pair) if pair else None

	total_kh = len(names)
	coverage = sorted([
		{"item_code": r["item_code"], "item_name": r["item_name"], "buyers": int(r["buyers"]),
		 "total_npp": total_kh, "missing": total_kh - int(r["buyers"]), "revenue": flt(r["rev"]),
		 "coverage_pct": (int(r["buyers"]) / total_kh * 100) if total_kh else 0}
		for r in frappe.db.sql(
			"""SELECT sii.item_code, sii.item_name, COUNT(DISTINCT si.customer) AS buyers,
			          COALESCE(SUM(sii.net_amount),0) AS rev
			   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
			   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
			     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
			   GROUP BY sii.item_code, sii.item_name""", (names, start, end, tuple(BOX_UOMS)), as_dict=True)
		if int(r["buyers"]) < total_kh],
		key=lambda x: (x["coverage_pct"], -x["revenue"], x["item_code"] or ""))[:40]

	groups = [
		{"item_group": r["item_group"], "revenue": flt(r["rev"]), "qty": flt(r["qty"]),
		 "buyers": int(r["buyers"]), "total_npp": total_kh,
		 "coverage_pct": (int(r["buyers"]) / total_kh * 100) if total_kh else 0}
		for r in frappe.db.sql(
			"""SELECT i.item_group, COALESCE(SUM(sii.net_amount),0) AS rev, COALESCE(SUM(sii.qty),0) AS qty,
			          COUNT(DISTINCT si.customer) AS buyers
			   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
			   JOIN `tabItem` i ON sii.item_code=i.item_code
			   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
			     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
			   GROUP BY i.item_group ORDER BY rev DESC, i.item_group""", (names, start, end, tuple(BOX_UOMS)), as_dict=True)]
	if merged:
		on_invoice = {g["item_group"]: g for g in groups}
		groups = [{**on_invoice.get(g["item_group"], {"qty": None, "buyers": None, "total_npp": total_kh, "coverage_pct": None}),
			"item_group": g["item_group"], "revenue": g["revenue"]}
			for g in _groups_merged(names, start, end, so.roster_rows(channel, names, start, end, by="group"))]
	return {"meta": _meta(channel), "months": months, "top": top, "groups": groups, "coverage": coverage,
		"movers": {"up_abs": up_abs, "up_pct": up_pct, "down": down, "new": new_skus, **({"back": back_skus} if so else {})},
		**history}


def _new_and_back(so, channel, names, rows, start, prev_start) -> tuple:
	"""(mã mới, mã bán lại) trong các mã có bán ở kỳ bắt đầu từ `start`, mỗi loại 10 mã lớn nhất: mới = trước `start` chưa từng bán
	cho khách của kênh, ở cả hai hệ thống; bán lại = lần bán gần nhất trước `start` còn trước cả kỳ trước (vd hàng Tết). Mã cũ chưa nối
	mà trùng tên thì coi là chính mã đó."""
	def same(name) -> str:
		return " ".join(str(name or "").split()).casefold()

	last = {r["k"]: getdate(r["v"]) for r in frappe.db.sql(
		"""SELECT sii.item_code AS k, MAX(si.posting_date) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date < %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND IFNULL(si.is_return,0)=0
		   GROUP BY sii.item_code""", (tuple(names), start), as_dict=True)}
	if so.first:
		old = so.months(f"{so.first}-01", min(so.end, add_days(start, -1)), by="item", channel=channel, mode="current")
		names_of, by_name = so.items(), {}   # {tên: các mã đang dùng mang tên đó}
		for r in rows:
			if not old_only(r["item_code"]):
				by_name.setdefault(same(r["item_name"]), []).append(r["item_code"])
		for code, by_month in old.items():
			sold = [m for m, v in by_month.items() if v["gross"] > 0]
			codes = by_name.get(same((names_of.get(code) or {}).get("item_name")), []) if old_only(code) else [code]
			for code in codes if sold else ():
				d = getdate(get_last_day(f"{max(sold)}-01"))
				last[code] = max(d, last.get(code, d))
	rows = [{k: r[k] for k in ("item_code", "item_name", "revenue")} for r in rows if not old_only(r["item_code"])]
	return ([r for r in rows if r["item_code"] not in last][:10],
		[{**r, "last": month_label(last[r["item_code"]])} for r in rows if last.get(r["item_code"], start) < prev_start][:10])


@frappe.whitelist()
def sku_white_space(channel: str, item_code: str, months: int = 3) -> list[dict]:
	"""Khách kênh có doanh số trong kỳ nhưng CHƯA mua `item_code` → cần thúc đẩy."""
	_guard()
	_check_channel(channel)
	months = max(1, min(int(months or 3), 36))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today
	names = _names_of(channel)
	if not names or not item_code:
		return []
	bought = {r[0] for r in frappe.db.sql(
		"""SELECT DISTINCT si.customer FROM `tabSales Invoice Item` sii
		   JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND sii.item_code=%s AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s""",
		(names, start, end, item_code, tuple(BOX_UOMS)))}
	rev_rows = frappe.db.sql(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""", (names, start, end), as_dict=True)
	info = {c["name"]: c for c in frappe.get_all(
		"Customer", filters={"name": ["in", list(names)]}, fields=["name", "customer_name"])}
	out = [{"customer": r["k"], "customer_name": (info.get(r["k"]) or {}).get("customer_name") or r["k"],
		"revenue": flt(r["v"])} for r in rev_rows if r["k"] not in bought and flt(r["v"]) > 0]
	out.sort(key=lambda x: (-x["revenue"], x["customer_name"], x["customer"]))
	return out


@frappe.whitelist()
def white_space(channel: str, item_group: str, months: int = 3) -> list[dict]:
	"""Khách kênh đang phát sinh doanh số nhưng CHƯA mua nhóm `item_group` → cross-sell."""
	_guard()
	_check_channel(channel)
	months = max(1, min(int(months or 3), 36))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today
	names = _names_of(channel)
	if not names or not item_group:
		return []
	bought = {r[0] for r in frappe.db.sql(
		"""SELECT DISTINCT si.customer FROM `tabSales Invoice Item` sii
		   JOIN `tabSales Invoice` si ON sii.parent=si.name JOIN `tabItem` i ON sii.item_code=i.item_code
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND i.item_group=%s AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s""",
		(names, start, end, item_group, tuple(BOX_UOMS)))}
	rev_rows = frappe.db.sql(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""", (names, start, end), as_dict=True)
	info = {c["name"]: c for c in frappe.get_all(
		"Customer", filters={"name": ["in", list(names)]}, fields=["name", "customer_name", "territory"])}
	out = [{"customer": r["k"], "customer_name": (info.get(r["k"]) or {}).get("customer_name") or r["k"],
		"territory": _resolve_province((info.get(r["k"]) or {}).get("territory"), (info.get(r["k"]) or {}).get("customer_name")),
		"revenue": flt(r["v"])}
		for r in rev_rows if r["k"] not in bought and flt(r["v"]) > 0]
	out.sort(key=lambda x: (-x["revenue"], x["customer_name"], x["customer"]))
	return out


# ─── Mục tiêu theo khách (field custom_monthly_target của app npp) ──────────
@frappe.whitelist()
def targets(channel: str, months: int = 1, hist=None) -> dict:
	"""% hoàn thành mục tiêu/khách. So theo TIẾN ĐỘ (pace), không so target cả kỳ.

	hist=1 và có số hệ thống cũ → doanh số kỳ gồm số cũ; rows[].ly + totals.ly = doanh số CẢ các tháng này năm trước (None khi
	có tháng không hệ thống nào đủ số); history {cutover, label, ly_label "T12/2025" | "T10–T12/2025", unlinked + ly_unlinked
	{count, revenue}: khách cũ của kênh chưa nối, kỳ này / năm trước — không có trong bảng và hai số tổng}."""
	_guard()
	_check_channel(channel)
	if not _has_target_field():
		return {"meta": _meta(channel), "available": False,
			"message": "Mục tiêu từng khách do app NPP quản lý, site này chưa cài app đó. Chỉ tiêu theo kênh vẫn đặt được ở màn Chỉ tiêu."}
	months = max(1, min(int(months or 1), 36))
	return with_history(hist, lambda so: _targets(channel, months, so))


def _targets(channel, months, so) -> dict:
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today
	groups = groups_of(channel)
	customers = frappe.get_all(
		"Customer", filters={"customer_group": ["in", groups], "disabled": 0},
		fields=["name", "customer_name", "territory", "custom_monthly_target"], order_by="customer_name asc") if groups else []
	if not customers:
		return {"meta": _meta(channel), "available": True, "months": months, "rows": [], "totals": {}, "expected_pace_pct": 0}
	names = tuple(c["name"] for c in customers)

	def by_customer(s, e) -> dict:
		return _sum_by_customer(
			"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
			   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
			     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""", (names, s, e))

	rev_map = by_customer(start, end)
	ly_map, extra = {}, {}
	if so:
		ly_start, ly_end = getdate(add_months(start, -12)), getdate(get_last_day(add_months(today, -12)))
		cur, old = (so.roster_rows(channel, names, a, b) for a, b in ((start, end), (ly_start, ly_end)))
		rev_map = plus_old(rev_map, cur)
		ly_map = None if so.window(ly_start, ly_end)["gap"] else plus_old(by_customer(ly_start, ly_end), old)
		loose = [[v["net"] for k, v in rows.items() if old_only(k)] for rows in (cur, old)]
		extra = {"history": {**so.meta(), "ly_label": span_label(ly_start, ly_end),
			**{k: {"count": len(x), "revenue": sum(x)} for k, x in zip(("unlinked", "ly_unlinked"), loose)}}}
	# Gợi ý target: TB doanh số 3 tháng gần nhất × 1.1
	sug_map = _sum_by_customer(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""",
		(names, get_first_day(add_months(today, -2)), today))
	total_days = (months - 1) * 30 + get_last_day(today).day
	elapsed_days = (months - 1) * 30 + today.day
	expected_pace = (elapsed_days / total_days * 100) if total_days else 0
	rows = []
	t_target = t_rev = 0.0
	for c in customers:
		monthly_t = flt(c.get("custom_monthly_target"))
		target = monthly_t * months
		rev = rev_map.get(c["name"], 0.0)
		t_target += target; t_rev += rev
		rows.append({"customer": c["name"], "customer_name": c["customer_name"],
			"territory": _resolve_province(c.get("territory"), c["customer_name"]),
			"monthly_target": monthly_t, "target": target, "revenue": rev,
			"suggested": round(sug_map.get(c["name"], 0.0) / 3 * 1.1, -3),
			"attainment_pct": (rev / target * 100) if target else None,
			**({"ly": None if ly_map is None else ly_map.get(c["name"], 0.0)} if so else {})})
	rows.sort(key=lambda x: (x["attainment_pct"] is None, x["attainment_pct"] or 0))
	return {"meta": _meta(channel), "available": True, "months": months, "rows": rows,
		"expected_pace_pct": expected_pace,
		"totals": {"target": t_target, "revenue": t_rev,
			"attainment_pct": (t_rev / t_target * 100) if t_target else None,
			**({"ly": None if ly_map is None else sum(r["ly"] for r in rows)} if so else {})}, **extra}


@frappe.whitelist()
def set_target(customer: str | None = None, amount=None) -> dict:
	"""Nhập/cập nhật mục tiêu doanh số THÁNG cho 1 khách (0 = bỏ mục tiêu)."""
	_guard()
	guard_target_write()   # cấp Quản lý kênh chỉ xem
	if not _has_target_field():
		frappe.throw(_("Site này chưa cài app NPP nên chưa đặt được mục tiêu cho từng khách."))
	if not customer or not frappe.db.exists("Customer", customer):
		frappe.throw(_("Khách không tồn tại: {0}").format(customer or "—"))
	amount = posted_money(amount, _("Mục tiêu của {0}").format(customer))
	frappe.db.set_value("Customer", customer, "custom_monthly_target", amount)
	return {"customer": customer, "monthly_target": amount}


@frappe.whitelist()
def set_targets_bulk(data=None) -> dict:
	"""Nhập target hàng loạt: data = [{customer, amount}]. Một số tiền không hợp lệ thì không ghi dòng nào. Trả {updated: số khách đã ghi,
	missing: [mã khách không còn trên hệ thống]}."""
	_guard()
	guard_target_write()   # cấp Quản lý kênh chỉ xem
	if not _has_target_field():
		frappe.throw(_("Site này chưa cài app NPP nên chưa đặt được mục tiêu cho từng khách."))
	amounts = {}
	for row in posted(data, list):
		customer = str(row.get("customer") or "").strip()
		if customer:
			amounts[customer] = posted_money(row.get("amount"), _("Mục tiêu của {0}").format(customer))
	known = set(frappe.get_all("Customer", filters={"name": ["in", list(amounts)]}, pluck="name")) if amounts else set()
	missing = [c for c in amounts if c not in known]
	for customer in known & set(amounts):
		frappe.db.set_value("Customer", customer, "custom_monthly_target", amounts[customer])
	return {"updated": len(amounts) - len(missing), "missing": missing}


def _acc(d: dict, k: str, v: float) -> None:
	d[k] = d.get(k, 0.0) + v


# ─── Công nợ ─────────────────────────────────────────────────────────────────
@frappe.whitelist()
def receivables(channel: str) -> dict:
	"""Aging kênh + top khách nợ quá hạn + % dùng hạn mức tín dụng (công nợ GL). Gồm cả khách đã ngừng còn số dư (top[].closed)."""
	_guard()
	_check_channel(channel)
	today = getdate()
	names = _names_of(channel)
	closed = closed_debtors(channel, names)
	names += closed
	if not names:
		return {"meta": _meta(channel), "buckets": {}, "top": [], "credit": [], "totals": {}}

	cd = channel_debt(names, today)
	all_ = aging(cd)
	buckets = {**{k: all_[k] for k in ("current", "d1_30", "d31_60", "d61_90")}, "over_90": all_["d90p"]}
	overdue_by = {c: v["overdue"] for c, v in cd.items() if v["overdue"] > 0}

	info = {c["name"]: c for c in frappe.get_all(
		"Customer", filters={"name": ["in", list(names)]}, fields=["name", "customer_name", "territory"])}
	top = sorted([
		{"customer": k, "customer_name": (info.get(k) or {}).get("customer_name") or k,
		 "territory": _resolve_province((info.get(k) or {}).get("territory"), (info.get(k) or {}).get("customer_name")),
		 "overdue": v, "closed": k in closed} for k, v in overdue_by.items()], key=lambda x: (-x["overdue"], x["customer"]))[:20]

	credit = []
	try:
		lim: dict = {}
		for r in frappe.get_all("Customer Credit Limit",
				filters={"parenttype": "Customer", "parent": ["in", list(names)]},
				fields=["parent", "credit_limit"]):
			_acc(lim, r["parent"], flt(r["credit_limit"]))
		for k, climit in lim.items():
			if climit <= 0:
				continue
			out = max(0.0, cd.get(k, {}).get("balance", 0.0))
			credit.append({"customer": k, "customer_name": (info.get(k) or {}).get("customer_name") or k,
				"credit_limit": climit, "outstanding": out, "usage_pct": out / climit * 100})
		credit.sort(key=lambda x: (-x["usage_pct"], x["customer"]))
	except Exception:
		credit = []
	return {"meta": _meta(channel), "buckets": buckets, "top": top, "credit": credit,
		"totals": {"debt": all_["total"], "overdue": sum(overdue_by.values()), "unknown": all_["unknown"], "advance": all_["advance"],
			"current": buckets["current"], "npp_with_debt": len(overdue_by)}}


# ─── Cảnh báo / Action center ────────────────────────────────────────────────
@frappe.whitelist()
def insights(channel: str) -> dict:
	"""Cảnh báo hành động — 1 dòng/khách (cờ nặng nhất). MTD-aligned."""
	_guard()
	_check_channel(channel)
	today = getdate()
	names = _names_of(channel)
	if not names:
		return {"meta": _meta(channel), "alerts": []}

	last = {r["k"]: r["v"] for r in frappe.db.sql(
		"SELECT customer AS k, MAX(posting_date) AS v FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s GROUP BY customer", (names,), as_dict=True)}
	info = {c["name"]: c for c in frappe.get_all(
		"Customer", filters={"name": ["in", list(names)]}, fields=["name", "customer_name", "territory"])}
	debt_map = gl_balances(names)

	elapsed = today.day
	this_start = get_first_day(today)
	prev_first = get_first_day(add_months(today, -1))
	prev_end = min(getdate(add_days(prev_first, elapsed - 1)), getdate(get_last_day(prev_first)))   # ngày 31/12 → hết 30/11
	this_mtd = _sum_by_customer(
		"SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer",
		(names, this_start, today))
	prev_mtd = _sum_by_customer(
		"SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer",
		(names, prev_first, prev_end))

	alerts = []
	for c in names:
		nm = (info.get(c) or {}).get("customer_name") or c
		terr = _resolve_province((info.get(c) or {}).get("territory"), nm)
		last_d = last.get(c)
		debt = debt_map.get(c, 0.0)
		days = date_diff(today, last_d) if last_d else None

		if debt > 0 and days is not None and days > 30:
			alerts.append({"type": "debt_risk", "level": "danger", "customer": c, "customer_name": nm,
				"territory": terr, "value": debt,
				"message": f"Còn nợ {vnd(debt)} nhưng đã {days} ngày không mua"})
		elif last_d is not None and days is not None and days > DORMANT_DAYS:
			alerts.append({"type": "dormant", "level": "warning", "customer": c, "customer_name": nm,
				"territory": terr, "value": debt,
				"message": f"Ngủ đông — {days} ngày chưa đặt hàng"})
		else:
			pr = prev_mtd.get(c, 0.0)
			tr = this_mtd.get(c, 0.0)
			if pr > 0 and tr < pr * 0.5:
				drop = (1 - tr / pr) * 100
				alerts.append({"type": "declining", "level": "warning", "customer": c, "customer_name": nm,
					"territory": terr, "value": pr - tr,
					"message": f"DS {elapsed} ngày đầu tháng giảm {drop:.0f}% so cùng kỳ tháng trước"})

	order = {"danger": 0, "warning": 1, "info": 2}
	alerts.sort(key=lambda a: (order.get(a["level"], 9), -a["value"]))
	return {"meta": _meta(channel), "alerts": alerts}


@frappe.whitelist()
def action_center(channel: str, hist=None) -> dict:
	"""1 dòng/khách: health score + giá trị rủi ro + hành động gợi ý. Sort theo rủi ro.

	hist=1: phân khúc tính cả lần mua ở hệ thống cũ (khách quen không phải "Mới"). Khách chỉ mua ở hệ thống cũ mà không nợ quá hạn
	thì không vào danh sách này — đã nghỉ từ trước khi dùng ERPNext, xem ở bảng khách của Tổng quan kênh; history {cutover, label,
	stopped: số khách như vậy đang ở phân khúc Ngủ đông / Mất}."""
	_guard()
	_check_channel(channel)
	return with_history(hist, lambda so: _action_center(channel, so))


def _action_center(channel, so) -> dict:
	settings = get_settings()
	today = getdate()
	names = _names_of(channel)
	if not names:
		return {"meta": _meta(channel), "rows": [], **({"history": {**so.meta(), "stopped": 0}} if so else {})}
	cust = {c["name"]: c for c in frappe.get_all(
		"Customer", filters={"name": ["in", list(names)]}, fields=["name", "customer_name", "territory"])}
	spans = so.spans() if so else {}
	fl = _order_dates(names, spans)
	cd = channel_debt(names, today)
	rev90 = _sum_by_customer(
		"SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer",
		(names, add_days(today, -90), today))
	prev90 = _sum_by_customer(
		"SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer",
		(names, add_days(today, -180), add_days(today, -90)))

	hs = flt(settings.he_so_qua_nhip) or 1.5
	unsettled = bool(so) and so.unsettled(today)
	rows, stopped = [], 0
	for c in names:
		info = cust.get(c, {})
		flc = fl.get(c, {})
		last = flc.get("last"); first = flc.get("first"); orders = int(flc.get("orders") or 0)
		days_since = date_diff(today, last) if last else None
		_cd = cd.get(c, {}); d = _cd.get("balance", 0.0); od = _cd.get("overdue", 0.0)
		o90 = _cd.get("buckets", {}).get("over_90", 0.0)
		r90 = rev90.get(c, 0.0); p90 = prev90.get(c, 0.0)

		seg = _life_segment(spans.get(c), first, last, r90, p90, unsettled, today, settings)
		if not last and c in spans and od <= 0:   # chỉ mua ở hệ thống cũ
			stopped += seg in ("Ngủ đông", "Mất")
			continue

		avg_cycle = (date_diff(last, first) / (orders - 1)) if (orders > 1 and first and last) else None
		overdue_reorder = bool(avg_cycle and days_since is not None and days_since > avg_cycle * hs)

		health = 100
		if seg == "Mất":
			health -= 50
		elif seg == "Ngủ đông":
			health -= 30
		elif seg == "Suy giảm":
			health -= 20
		if od > 0:
			health -= 20
		if o90 > 0:
			health -= 15
		if overdue_reorder:
			health -= 10
		health = max(0, min(100, health))

		losing = (r90 / 3.0) if seg in ("Suy giảm", "Ngủ đông", "Mất") else 0.0
		risk_value = od + losing

		if od > 0:
			action = "Gọi thu nợ"
		elif seg in ("Ngủ đông", "Mất"):
			action = "Chào tái đặt / thăm"
		elif seg == "Suy giảm":
			action = "Tìm hiểu & đẩy KM"
		elif overdue_reorder:
			action = "Nhắc tái đặt"
		else:
			action = "Theo dõi"

		# Bỏ qua khách khỏe, không rủi ro
		if risk_value <= 0 and health >= 85 and not overdue_reorder:
			continue

		rows.append({
			"customer": c, "customer_name": info.get("customer_name") or c,
			"territory": _resolve_province(info.get("territory"), info.get("customer_name")),
			"segment": seg, "health": health, "debt": d, "overdue": od, "over90": o90,
			"days_since": days_since, "avg_cycle": round(avg_cycle, 1) if avg_cycle else None,
			"risk_value": risk_value, "action": action,
		})

	rows.sort(key=lambda x: x["risk_value"], reverse=True)
	return {"meta": _meta(channel), "rows": rows, **({"history": {**so.meta(), "stopped": stopped}} if so else {})}


# ─── SKU chậm / chiều sâu danh mục ───────────────────────────────────────────
@frappe.whitelist()
def slow_skus(channel: str, days: int = 60) -> list[dict]:
	"""SKU từng bán (12 tháng) trong kênh nhưng KHÔNG phát sinh đơn trong `days` ngày."""
	_guard()
	_check_channel(channel)
	days = max(7, min(int(days or 60), 365))
	today = getdate()
	names = _names_of(channel)
	if not names:
		return []
	recent = {r[0] for r in frappe.db.sql(
		"SELECT DISTINCT sii.item_code FROM `tabSales Invoice Item` sii "
		"JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date >= %s AND sii.uom IN %s",
		(names, add_days(today, -days), tuple(BOX_UOMS)))}
	rows = frappe.db.sql(
		"""SELECT sii.item_code, sii.item_name, MAX(si.posting_date) AS last_sold, COALESCE(SUM(sii.qty),0) AS qty
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date >= %s AND sii.uom IN %s
		   GROUP BY sii.item_code, sii.item_name ORDER BY last_sold ASC, sii.item_code, sii.item_name""",
		(names, add_days(today, -365), tuple(BOX_UOMS)), as_dict=True)
	return [
		{"item_code": r["item_code"], "item_name": r["item_name"], "last_sold": str(r["last_sold"]),
		 "qty": flt(r["qty"]), "days_since": date_diff(today, r["last_sold"])}
		for r in rows if r["item_code"] not in recent
	]


@frappe.whitelist()
def catalog_depth(channel: str, months: int = 3, thin: int = 5) -> dict:
	"""Số SKU phân biệt mỗi khách mua (chiều sâu danh mục) — cờ 'mỏng danh mục'."""
	_guard()
	_check_channel(channel)
	months = max(1, min(int(months or 3), 36))
	thin = max(1, int(thin or 5))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	customers = _channel_customers(channel)
	if not customers:
		return {"meta": _meta(channel), "months": months, "thin": thin, "rows": []}
	names = tuple(c["name"] for c in customers)
	sku_map = {r["k"]: int(r["v"]) for r in frappe.db.sql(
		"""SELECT si.customer AS k, COUNT(DISTINCT sii.item_code) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s GROUP BY si.customer""",
		(names, start, today, tuple(BOX_UOMS)), as_dict=True)}
	rev_map = _sum_by_customer(
		"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""", (names, start, today))
	rows = []
	for c in customers:
		rev = rev_map.get(c["name"], 0.0)
		if rev <= 0:
			continue
		skus = sku_map.get(c["name"], 0)
		rows.append({"customer": c["name"], "customer_name": c["customer_name"],
			"territory": _resolve_province(c.get("territory"), c["customer_name"]),
			"sku_count": skus, "revenue": rev, "thin": skus < thin})
	rows.sort(key=lambda x: (not x["thin"], -x["revenue"]))
	return {"meta": _meta(channel), "months": months, "thin": thin, "rows": rows}


# ─── Danh sách + chi tiết 1 khách ────────────────────────────────────────────
@frappe.whitelist()
def customer_list(channel: str) -> list[dict]:
	"""Danh sách khách kênh gọn cho ô chọn ở trang phân tích chi tiết."""
	_guard()
	_check_channel(channel)
	rows = _channel_customers(channel)
	return [{"customer": r["name"], "customer_name": r["customer_name"],
		"territory": _resolve_province(r.get("territory"), r["customer_name"])} for r in rows]


@frappe.whitelist()
def customer_detail(channel: str, customer: str, months: int = 12, hist=None) -> dict:
	"""Phân tích sâu 1 khách: kinh doanh, tài chính, sản phẩm, nhóm hàng + khuyến nghị.

	KHÔNG margin/COGS (QĐ #3) — phần 'Biên LN' của bản npp bị loại.

	hist=1 và có số hệ thống cũ → doanh số, hạng, phân khúc, DSO, mã hàng, nhóm hàng tính cả hệ thống cũ; thêm:
	  sales.prev / ly / ly_full (xem _growth_block), sales.monthly[].old (qty None); products[].compare, old_only (_merge_items) trên
	  cặp kỳ products_compare; profile.last_old: khách chỉ mua ở hệ thống cũ; years (customer.yearly_sales);
	  history = customer.customer_history + partial (kỳ này có tháng của hệ thống cũ: số đơn, thùng, TB đơn chưa đủ kỳ), gap."""
	_guard()
	_check_channel(channel)
	return with_history(hist, lambda so: _customer_detail(channel, customer, months, so))


def _customer_detail(channel, customer, months, so) -> dict:
	settings = get_settings()
	rank_a, rank_b = _rank_thresholds()
	if not customer or not frappe.db.exists("Customer", customer):
		frappe.throw(_("Khách không tồn tại"))
	groups = set(groups_of(channel))
	cinfo = frappe.db.get_value(
		"Customer", customer, ["customer_name", "territory", "customer_group", "creation"], as_dict=True) or {}
	if cinfo.get("customer_group") not in groups:
		frappe.throw(_("Khách hàng này không thuộc kênh {0}").format(CHANNEL_LABELS[channel]))
	monthly_target = 0.0
	if _has_target_field():
		monthly_target = flt(frappe.db.get_value("Customer", customer, "custom_monthly_target"))

	months = max(1, min(int(months or 12), 36))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	end = today
	prev_start = add_months(start, -months)
	prev_end = add_months(today, -months)
	ly_start = add_months(start, -12)
	ly_end = add_months(today, -12)

	def rev_between(s, e) -> float:
		return flt(frappe.db.sql(
			"SELECT COALESCE(SUM(net_total),0) FROM `tabSales Invoice` "
			"WHERE docstatus=1 AND customer=%s AND posting_date BETWEEN %s AND %s "
			"AND IFNULL(is_opening,'No')!='Yes'", (customer, s, e))[0][0] or 0)

	def old_rows(s, e, by="customer") -> dict:
		return so.rows(s, e, by=by, customers=[customer])

	def merged(s, e) -> float:
		return rev_between(s, e) + sum(v["net"] for v in old_rows(s, e).values())

	span = so.spans().get(customer) if so else None
	partial = bool(so) and so.touches(start, end)

	# ── Kinh doanh ──────────────────────────────────────────────────────
	revenue = inv_revenue = rev_between(start, end)
	rev_12 = rev_between(get_first_day(add_months(today, -11)), today)
	avg_monthly = rev_12 / 12.0
	if so:
		revenue = merged(start, end)
		growth_block = _growth_block(so, merged, start, today, months, revenue)
		avg_monthly = so.monthly_average(rev_between, today, customers=[customer])
	else:
		prev_rev = rev_between(prev_start, prev_end)
		ly_rev = rev_between(ly_start, ly_end)
		growth_block = {"prev_revenue": prev_rev, "growth_pct": ((revenue - prev_rev) / prev_rev * 100) if prev_rev else None,
			"ly_revenue": ly_rev, "yoy_pct": ((revenue - ly_rev) / ly_rev * 100) if ly_rev else None}
	rank = None if avg_monthly is None else _rank_of(avg_monthly, rank_a, rank_b)

	inv = frappe.db.sql(
		"SELECT COUNT(*) AS n FROM `tabSales Invoice` WHERE docstatus=1 AND customer=%s "
		"AND posting_date BETWEEN %s AND %s AND IFNULL(is_opening,'No')!='Yes'",
		(customer, start, end), as_dict=True)[0]
	orders = int(inv["n"] or 0)
	aov = (inv_revenue / orders) if orders else 0.0
	qg = frappe.db.sql(
		"SELECT COALESCE(SUM(sii.qty),0) AS qty, COUNT(DISTINCT sii.item_code) AS skus, "
		"COUNT(DISTINCT i.item_group) AS grps "
		"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"JOIN `tabItem` i ON sii.item_code=i.item_code "
		"WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s",
		(customer, start, end, tuple(BOX_UOMS)), as_dict=True)[0]
	qty = flt(qg["qty"]); skus = int(qg["skus"] or 0); groups_bought_n = int(qg["grps"] or 0)

	# ── Vòng đời / nhịp đặt (all-time) ──────────────────────────────────
	fl = _order_dates([customer], {customer} if span else ()).get(customer, {})
	last = fl.get("last"); first = fl.get("first"); n_all = fl.get("orders", 0)
	days_since = date_diff(today, last) if last else None
	avg_cycle = (date_diff(last, first) / (n_all - 1)) if (n_all > 1 and first and last) else None
	next_expected = str(add_days(last, int(round(avg_cycle)))) if (avg_cycle and last) else None
	hs = flt(settings.he_so_qua_nhip) or 1.5
	overdue_reorder = bool(avg_cycle and days_since is not None and days_since > avg_cycle * hs)

	r90 = rev_between(add_days(today, -90), today)
	p90 = rev_between(add_days(today, -180), add_days(today, -90))
	seg = _life_segment(span, first, last, r90, p90, bool(so) and so.unsettled(today), today, settings)

	# ── Xu hướng 12 tháng + overlay năm trước ───────────────────────────
	trend_start = get_first_day(add_months(today, -11))
	rev_by_m = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		"SELECT DATE_FORMAT(posting_date,'%%Y-%%m') AS m, COALESCE(SUM(net_total),0) AS v "
		"FROM `tabSales Invoice` WHERE docstatus=1 AND customer=%s AND posting_date>=%s "
		"AND IFNULL(is_opening,'No')!='Yes' GROUP BY m", (customer, trend_start), as_dict=True)}
	qty_by_m = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		"SELECT DATE_FORMAT(si.posting_date,'%%Y-%%m') AS m, COALESCE(SUM(sii.qty),0) AS v "
		"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date>=%s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s GROUP BY m",
		(customer, trend_start, tuple(BOX_UOMS)), as_dict=True)}
	ly_by_m = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		"SELECT DATE_FORMAT(posting_date,'%%Y-%%m') AS m, COALESCE(SUM(net_total),0) AS v "
		"FROM `tabSales Invoice` WHERE docstatus=1 AND customer=%s AND posting_date>=%s AND posting_date<%s "
		"AND IFNULL(is_opening,'No')!='Yes' GROUP BY m",
		(customer, add_months(trend_start, -12), trend_start), as_dict=True)}
	monthly = []
	for i in range(12):
		d = getdate(add_months(trend_start, i))
		k = d.strftime("%Y-%m")
		lk = getdate(add_months(d, -12)).strftime("%Y-%m")
		monthly.append({"month": d.strftime("%m/%Y"), "revenue": rev_by_m.get(k, 0.0),
			"qty": qty_by_m.get(k, 0.0), "revenue_ly": ly_by_m.get(lk, 0.0)})
	if so:
		old = so.months(add_months(trend_start, -12), today, customers=[customer])
		monthly = _monthly_block(so, {**ly_by_m, **rev_by_m}, qty_by_m, {m: v["net"] for m, v in old.items()}, today)

	# ── Tài chính (GL) ──────────────────────────────────────────────────
	owed = channel_debt([customer], today)[customer]
	debt, buckets, overdue = owed["balance"], owed["buckets"], owed["overdue"]
	_open_inv = frappe.db.sql(
		"SELECT name, posting_date, due_date, grand_total, outstanding_amount "
		"FROM `tabSales Invoice` WHERE docstatus=1 AND customer=%s AND outstanding_amount>0 "
		"ORDER BY COALESCE(due_date,posting_date) ASC", (customer,), as_dict=True)
	dso = (debt / rev_12 * 365) if rev_12 else None
	if so:
		rev_cal, days_cal = so.revenue_12m(rev_between, today, customers=[customer])
		dso = (debt / rev_cal * days_cal) if rev_cal else None

	credit_limit = 0.0
	try:
		for r in frappe.get_all("Customer Credit Limit",
				filters={"parenttype": "Customer", "parent": customer},
				fields=["credit_limit"]):
			credit_limit += flt(r["credit_limit"])
	except Exception:
		credit_limit = 0.0
	credit_usage_pct = (debt / credit_limit * 100) if credit_limit else None

	# ── Mục tiêu ────────────────────────────────────────────────────────
	target = monthly_target * months
	attainment_pct = (revenue / target * 100) if target else None
	total_days = (months - 1) * 30 + get_last_day(today).day
	elapsed_days = (months - 1) * 30 + today.day
	pace = (elapsed_days / total_days * 100) if total_days else 0

	# ── Sản phẩm (không margin) ─────────────────────────────────────────
	cur_sku = frappe.db.sql(
		"SELECT sii.item_code, sii.item_name, i.item_group, COALESCE(SUM(sii.net_amount),0) AS rev, "
		"COALESCE(SUM(sii.qty),0) AS qty "
		"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"JOIN `tabItem` i ON sii.item_code=i.item_code "
		"WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s "
		"GROUP BY sii.item_code, sii.item_name, i.item_group ORDER BY rev DESC, sii.item_code, sii.item_name",
		(customer, start, end, tuple(BOX_UOMS)), as_dict=True)
	prev_sku = {r["item_code"]: flt(r["rev"]) for r in frappe.db.sql(
		"SELECT sii.item_code, COALESCE(SUM(sii.net_amount),0) AS rev "
		"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s GROUP BY sii.item_code",
		(customer, prev_start, prev_end, tuple(BOX_UOMS)), as_dict=True)}
	total_rev_sku = sum(flt(r["rev"]) for r in cur_sku) or 0.0
	products_rows = []
	for r in cur_sku:
		rev = flt(r["rev"]); p = prev_sku.get(r["item_code"], 0.0)
		products_rows.append({
			"item_code": r["item_code"], "item_name": r["item_name"], "item_group": r["item_group"],
			"revenue": rev, "qty": flt(r["qty"]),
			"pct_of_total": (rev / total_rev_sku * 100) if total_rev_sku else 0,
			"prev_revenue": p, "delta": rev - p,
			"growth_pct": ((rev - p) / p * 100) if p else None})
	bought_skus = {r["item_code"] for r in cur_sku}
	pair, with_old = None, bool(so) and (partial or so.touches(prev_start, prev_end))
	if with_old:
		pair = so.pair(start, end, prev_start, prev_end)
		products_rows = [r for r in _merge_items(products_rows, pair, lambda a, b: _item_money([customer], a or start, b or end),
			lambda a, b: old_rows(a or start, b or end, by="item")) if r["revenue"] or r["qty"]]
		total_rev_sku = sum(r["revenue"] for r in products_rows)
		for r in products_rows:
			r["delta"] = r["compare"][0] - r["compare"][1] if pair else None
			r["pct_of_total"] = (r["revenue"] / total_rev_sku * 100) if total_rev_sku else 0
		bought_skus |= {r["item_code"] for r in products_rows}
		skus = len(products_rows)

	# ── Nhóm hàng ───────────────────────────────────────────────────────
	cur_grp = frappe.db.sql(
		"SELECT i.item_group, COALESCE(SUM(sii.net_amount),0) AS rev, COALESCE(SUM(sii.qty),0) AS qty "
		"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
		"JOIN `tabItem` i ON sii.item_code=i.item_code "
		"WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s "
		"GROUP BY i.item_group ORDER BY rev DESC, i.item_group", (customer, start, end, tuple(BOX_UOMS)), as_dict=True)
	bought_groups = {r["item_group"] for r in cur_grp}
	total_grp_rev = sum(flt(r["rev"]) for r in cur_grp) or 0.0
	by_group = [{"item_group": r["item_group"], "revenue": flt(r["rev"]), "qty": flt(r["qty"]),
		"pct": (flt(r["rev"]) / total_grp_rev * 100) if total_grp_rev else 0} for r in cur_grp]
	if with_old:
		by_group = _groups_merged([customer], start, end, old_rows(start, end, by="group"))
		total_grp_rev = sum(r["revenue"] for r in by_group)
		by_group = [{**r, "pct": (r["revenue"] / total_grp_rev * 100) if total_grp_rev else 0} for r in by_group]
		bought_groups |= {r["item_group"] for r in by_group if r["revenue"] > 0}
	names = _names_of(channel)
	chan_groups = [r[0] for r in frappe.db.sql(
		"SELECT i.item_group FROM `tabSales Invoice Item` sii "
		"JOIN `tabSales Invoice` si ON sii.parent=si.name JOIN `tabItem` i ON sii.item_code=i.item_code "
		"WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date>=%s "
		"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s "
		"GROUP BY i.item_group ORDER BY COALESCE(SUM(sii.net_amount),0) DESC, i.item_group",
		(names, add_days(today, -365), tuple(BOX_UOMS)))]
	chan_old = bool(so) and so.touches(add_days(today, -365), today)
	if chan_old:
		# Các nhóm kênh đang bán cũng tính cả hệ thống cũ, trừ nhóm cũ không còn mã hàng nào trên ERPNext.
		sold = so.roster_rows(channel, names, add_days(today, -365), today, by="group")
		gone = {g for g, v in sold.items() if not v["linked"]} - set(chan_groups)
		chan_groups = [r["item_group"] for r in _groups_merged(names, add_days(today, -365), today, sold)
			if r["revenue"] > 0 and r["item_group"] not in gone]
		if not with_old:   # cùng cách đếm với chan_groups: mọi đơn vị tính
			bought_groups |= {r["item_group"] for r in _groups_merged([customer], start, end, {}) if r["revenue"] > 0}
	if with_old or chan_old:
		bought_groups &= set(chan_groups)   # nhóm kênh không còn bán: không tính vào độ phủ
		groups_bought_n = len(bought_groups)
	total_groups = len(chan_groups)
	coverage_pct = (len(bought_groups) / total_groups * 100) if total_groups else 0
	not_bought = [g for g in chan_groups if g not in bought_groups]

	# ── SKU chưa nhập: mã kênh đang bán mà khách này CHƯA nhập (cơ hội) ──
	total_kh = len(names)
	products_not_bought = [
		{"item_code": r["item_code"], "item_name": r["item_name"], "channel_revenue": flt(r["rev"]),
		 "buyers": int(r["buyers"]), "total_npp": total_kh}
		for r in frappe.db.sql(
			"SELECT sii.item_code, sii.item_name, COALESCE(SUM(sii.net_amount),0) AS rev, "
			"COUNT(DISTINCT si.customer) AS buyers "
			"FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name "
			"WHERE si.docstatus=1 AND si.customer IN %s AND si.posting_date>=%s "
			"AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s "
			"GROUP BY sii.item_code, sii.item_name ORDER BY rev DESC, sii.item_code, sii.item_name",
			(names, add_days(today, -365), tuple(BOX_UOMS)), as_dict=True)
		if r["item_code"] not in bought_skus][:25]

	# ── Lịch thanh toán + các khoản đã thu ──────────────────────────────
	open_invoices = [
		{"invoice": r["name"], "posting_date": str(getdate(r["posting_date"])),
		 "due_date": str(getdate(r["due_date"])) if r.get("due_date") else None,
		 "grand_total": flt(r["grand_total"]), "outstanding": flt(r["outstanding_amount"]),
		 "days_overdue": max(0, date_diff(today, getdate(r["due_date"]) if r.get("due_date") else add_days(getdate(r["posting_date"]), 30)))}
		for r in _open_inv]
	payments = []
	try:
		payments = [
			{"name": r["name"], "posting_date": str(r["posting_date"]), "amount": flt(r["paid_amount"])}
			for r in frappe.get_all(
				"Payment Entry",
				filters={"party_type": "Customer", "party": customer, "docstatus": 1, "payment_type": "Receive"},
				fields=["name", "posting_date", "paid_amount"], order_by="posting_date desc", limit=15)]
	except Exception:
		payments = []

	# ── Khuyến nghị thị trường (bỏ mục margin) ──────────────────────────
	recs = []
	if overdue > 0:
		det = f"Nợ quá hạn {vnd(overdue)}"
		if buckets["over_90"] > 0:
			det += f", trong đó quá 90 ngày {vnd(buckets['over_90'])}"
		recs.append({"icon": "🔴", "level": "danger", "title": "Thu hồi nợ quá hạn", "detail": det})
	if credit_usage_pct is not None and credit_usage_pct >= 80:
		recs.append({"icon": "⚠️", "level": "warning", "title": "Sắp chạm hạn mức tín dụng",
			"detail": f"Đã dùng {credit_usage_pct:.0f}% hạn mức ({vnd(debt)} / {vnd(credit_limit)})"})
	if seg in ("Ngủ đông", "Mất"):
		recs.append({"icon": "📞", "level": "warning", "title": "Chào tái đặt / thăm khách",
			"detail": f"{seg} — đã {days_since} ngày không phát sinh đơn" if last else
				f"{seg} — mua gần nhất {month_label(span[1])}, ở hệ thống cũ"})
	elif overdue_reorder:
		recs.append({"icon": "⏰", "level": "primary", "title": "Nhắc tái đặt",
			"detail": f"Quá nhịp: {days_since} ngày (chu kỳ TB {days_text(avg_cycle)})"})
	elif seg == "Suy giảm":
		recs.append({"icon": "📉", "level": "warning", "title": "Tìm hiểu nguyên nhân & đẩy KM",
			"detail": "Doanh số 90 ngày giảm so với kỳ trước"})
	if target and attainment_pct is not None and attainment_pct < pace * 0.8:
		recs.append({"icon": "🎯", "level": "warning", "title": "Chậm so với mục tiêu",
			"detail": f"Mới đạt {attainment_pct:.0f}% (nhịp kỳ vọng ~{pace:.0f}%)"})
	if not_bought:
		recs.append({"icon": "🧩", "level": "primary", "title": "Chào thêm nhóm hàng chưa nhập",
			"detail": "Chưa nhập: " + ", ".join(not_bought[:5])})
	drop_skus = [p for p in products_rows if p["growth_pct"] is not None and p["growth_pct"] <= -40][:5]
	if drop_skus:
		recs.append({"icon": "🛒", "level": "muted", "title": "SKU đang rớt mạnh",
			"detail": ", ".join(p["item_name"] for p in drop_skus)})
	if not recs:
		recs.append({"icon": "✅", "level": "success", "title": "Khách khỏe mạnh",
			"detail": "Không có cảnh báo nổi bật — duy trì chăm sóc định kỳ."})

	return {
		"meta": _meta(channel),
		"months": months,
		"profile": {
			"customer": customer, "customer_name": cinfo.get("customer_name") or customer,
			"territory": _resolve_province(cinfo.get("territory"), cinfo.get("customer_name")),
			"since": str(getdate(cinfo.get("creation"))) if cinfo.get("creation") else None,
			"segment": seg, "rank": rank, "avg_monthly": avg_monthly,
			"first_order": str(first) if first else None, "last_order": str(last) if last else None,
			"days_since": days_since, "orders_all": n_all,
			"avg_cycle": round(avg_cycle, 1) if avg_cycle else None,
			"next_expected": next_expected, "overdue_reorder": overdue_reorder,
			**({"last_old": month_label(span[1]) if span and not last else None} if so else {}),
		},
		"sales": {
			"revenue": revenue, **growth_block,
			"qty": qty, "orders": orders, "aov": aov, "skus": skus, "groups_bought": groups_bought_n,
			"monthly": monthly,
		},
		"finance": {
			"debt": debt, "overdue": overdue, "buckets": buckets, "dso": dso, "unmatched": owed["unmatched"],
			"credit_limit": credit_limit, "credit_usage_pct": credit_usage_pct,
			"open_invoices": open_invoices, "payments": payments,
		},
		"target": {"monthly_target": monthly_target, "target": target,
			"attainment_pct": attainment_pct, "expected_pace_pct": pace,
			"available": _has_target_field()},
		"products": products_rows[:40],
		"products_not_bought": products_not_bought,
		"item_groups": {"by_group": by_group, "coverage_pct": coverage_pct,
			"bought": len(bought_groups), "total_groups": total_groups,
			"not_bought": not_bought[:12]},
		"recommendations": recs,
		**({"years": yearly_sales(customer, so, today), "products_compare": pair_meta(pair) if pair else None,
			"history": {**customer_history(customer, so), "partial": partial, "gap": so.window(start, end)["gap"]}} if so else {}),
	}


# ─── Bảng doanh số tháng (năm tài chính) ─────────────────────────────────────
@frappe.whitelist()
def sales_matrix(channel: str, fiscal_year=None, hist=None) -> dict:
	"""Bảng tổng-sắp doanh số khách kênh: tổng từ đầu NĂM TÀI CHÍNH + từng tháng.

	hist=1 và có số hệ thống cũ → chọn được năm (`fiscal_year` trong fiscal_years, mới → cũ, lùi tới năm đầu của hệ thống cũ), tháng
	của hệ thống cũ được ghép; thêm compare {label, closed, start, end, prev_start, prev_end} | None, rows[] / totals.compare [năm
	nay, năm trước] + growth_pct trên cặp kỳ đó; khách cũ chưa nối: old_only (không mở được trang khách, không tính %);
	history = report.fy_history."""
	_guard()
	_check_channel(channel)
	return with_history(hist, lambda so: _sales_matrix(channel, fiscal_year, so))


def _sales_matrix(channel, fiscal_year, so) -> dict:
	today = getdate()
	extra, pair = {}, None
	if so:
		fys = [f for f in with_old_years(_fiscal_years(), so) if getdate(f["year_start_date"]) <= today]
		fy = _pick_fy(fys, fiscal_year)
		fy_label, fy_start, fy_end = fy["name"], getdate(fy["year_start_date"]), getdate(fy["year_end_date"])
		p_start, p_end, _p_name = previous_fy(fys, fy, so)
		pair = fy_pair(so, fy_start, fy_end, p_start, p_end)
		extra = {"fiscal_years": [f["name"] for f in fys], "compare": pair_meta(pair) if pair else None,
			"history": fy_history(so, fy_start, fy_end, p_start, p_end)}
	else:
		try:
			from erpnext.accounts.utils import get_fiscal_year
			fy = get_fiscal_year(today, as_dict=False)
			fy_label, fy_start, fy_end = fy[0], getdate(fy[1]), getdate(fy[2])
		except Exception:
			fy_label = str(today.year)
			fy_start, fy_end = getdate(f"{today.year}-01-01"), getdate(f"{today.year}-12-31")

	customers = _channel_customers(channel)
	if not customers:
		return {"meta": _meta(channel), "fiscal_year": fy_label, "fy_start": str(fy_start),
			"months": [], "rows": [], "totals": {}, **extra}
	names = tuple(c["name"] for c in customers)

	end = min(fy_end, get_last_day(today))  # tới hết tháng hiện tại
	months = []
	d = get_first_day(fy_start)
	while getdate(d) <= end:
		dk = getdate(d)
		months.append({"key": dk.strftime("%Y-%m"), "label": "T%d/%s" % (dk.month, dk.strftime("%y"))})
		d = add_months(d, 1)
	month_keys = [m["key"] for m in months]

	by: dict = {}
	for r in frappe.db.sql(
		"""SELECT customer AS c, DATE_FORMAT(posting_date,'%%Y-%%m') AS m, COALESCE(SUM(net_total),0) AS v
		   FROM `tabSales Invoice`
		   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
		     AND IFNULL(is_opening,'No')!='Yes'
		   GROUP BY customer, m""", (names, fy_start, end), as_dict=True):
		by.setdefault(r["c"], {})[r["m"]] = flt(r["v"])

	compared = {}   # {khách: [năm nay, năm trước]} trên cặp kỳ
	if so:
		old = so.months(fy_start, end, by="customer", channel=channel, mode="current")
		for c, by_month in of_roster(old, names).items():
			for m, v in by_month.items():
				_acc(by.setdefault(c, {}), m, v["net"])
		if pair:
			for i, side in enumerate(("", "prev_")):
				a, b = pair[f"{side}start"], pair[f"{side}end"]
				inv = _sum_by_customer(
					"""SELECT customer AS k, COALESCE(SUM(net_total),0) AS v FROM `tabSales Invoice`
					   WHERE docstatus=1 AND customer IN %s AND posting_date BETWEEN %s AND %s
					     AND IFNULL(is_opening,'No')!='Yes' GROUP BY customer""", (names, a, b))
				for c, v in plus_old(inv, so.roster_rows(channel, names, a, b)).items():
					compared.setdefault(c, [0.0, 0.0])[i] = v
		labels = so.customers()
		# Khách cũ chưa nối: năm nay thường bằng 0 cả → xếp theo số năm trước (tập hợp không có thứ tự).
		lost = sorted((c for c in {*by, *compared} if old_only(c)), key=lambda c: (-compared.get(c, (0, 0))[1], c))
		customers = [*customers, *({"name": c, "customer_name": labels[c]["customer_name"], "old_only": True} for c in lost)]

	col_totals = {k: 0.0 for k in month_keys}
	rows = []
	for c in customers:
		mm = by.get(c["name"], {})
		monthly = {k: flt(mm.get(k, 0.0)) for k in month_keys}
		for k in month_keys:
			col_totals[k] += monthly[k]
		row = {"customer": c["name"], "customer_name": c["customer_name"],
			"monthly": monthly, "total": sum(monthly.values())}
		if so:
			pq = compared.get(c["name"], [0.0, 0.0]) if pair else None
			row.update(compare=pq, growth_pct=growth(*pq) if pq and not c.get("old_only") else None)
			row.update({"old_only": True} if c.get("old_only") else {})
		rows.append(row)
	rows.sort(key=lambda x: x["total"], reverse=True)
	totals = {"monthly": col_totals, "grand_total": sum(col_totals.values())}
	if so:
		pq = [sum(r["compare"][i] for r in rows) for i in (0, 1)] if pair else None
		totals.update(compare=pq, growth_pct=growth(*pq) if pq else None)
	return {"meta": _meta(channel), "fiscal_year": fy_label, "fy_start": str(fy_start),
		"months": months, "rows": rows, "totals": totals, **extra}


# ─── MT: phân tích chi tiết siêu thị thuộc chuỗi (shipping_address_name) ────
NO_ADDR = "(không ghi địa chỉ)"


def _mt_chain_guard(customer: str):
	"""Validate customer tồn tại và thuộc kênh MT; trả (customer_name)."""
	groups = set(groups_of("mt"))
	cinfo = frappe.db.get_value(
		"Customer", customer, ["customer_name", "customer_group"], as_dict=True)
	if not cinfo:
		frappe.throw(_("Khách không tồn tại: {0}").format(customer))
	if cinfo.customer_group not in groups:
		frappe.throw(_("Khách hàng này không thuộc kênh MT"))
	return cinfo.customer_name


def _address_titles(addr_names: list[str]) -> dict:
	"""{address_docname: 'address_title · city'} — nhãn thân thiện cho siêu thị."""
	addr_names = [a for a in set(addr_names) if a]
	if not addr_names:
		return {}
	out = {}
	for r in frappe.get_all(
		"Address", filters={"name": ["in", addr_names]},
		fields=["name", "address_title", "city"]):
		title = r.address_title or r.name
		out[r.name] = f"{title} · {r.city}" if r.city else title
	return out


@frappe.whitelist()
def mt_chain_outlets(customer: str, months: int = 12) -> dict:
	"""Phân tích TOÀN BỘ siêu thị của 1 chuỗi MT theo shipping_address_name.

	Mỗi siêu thị: doanh số kỳ + % đóng góp, so kỳ trước/YoY period-aligned,
	thùng, đơn/AOV, nhịp đặt trong kỳ, im lặng, số nhóm hàng + ma trận tháng.
	HĐ thiếu địa chỉ gom vào bucket riêng (hygiene). Doanh số loại opening."""
	_guard()
	settings = get_settings()
	chain_name = _mt_chain_guard(customer)
	months = max(1, min(int(months or 12), 36))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))
	prev_start = add_months(start, -months)
	prev_end = add_months(today, -months)
	ly_start = add_months(start, -12)
	ly_end = add_months(today, -12)

	# Kỳ hiện tại — invoice level per outlet ('' = thiếu địa chỉ).
	cur = frappe.db.sql(
		"""SELECT IFNULL(si.shipping_address_name,'') AS outlet,
		          COALESCE(SUM(si.net_total),0) AS revenue, COUNT(*) AS orders,
		          MAX(si.posting_date) AS last_inv, MIN(si.posting_date) AS first_inv
		   FROM `tabSales Invoice` si
		   WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes'
		   GROUP BY outlet""",
		(customer, start, today), as_dict=True)

	def _rev_by_outlet(s, e) -> dict:
		return {r["k"]: flt(r["v"]) for r in frappe.db.sql(
			"""SELECT IFNULL(si.shipping_address_name,'') AS k, COALESCE(SUM(si.net_total),0) AS v
			   FROM `tabSales Invoice` si
			   WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
			     AND IFNULL(si.is_opening,'No')!='Yes'
			   GROUP BY k""", (customer, s, e), as_dict=True)}

	prev_map = _rev_by_outlet(prev_start, prev_end)
	ly_map = _rev_by_outlet(ly_start, ly_end)

	boxes_map = {r["k"]: flt(r["v"]) for r in frappe.db.sql(
		"""SELECT IFNULL(si.shipping_address_name,'') AS k, COALESCE(SUM(sii.qty),0) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
		   GROUP BY k""", (customer, start, today, tuple(BOX_UOMS)), as_dict=True)}

	groups_map = {r["k"]: int(r["v"]) for r in frappe.db.sql(
		"""SELECT IFNULL(si.shipping_address_name,'') AS k, COUNT(DISTINCT sii.item_group) AS v
		   FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		   WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s
		   GROUP BY k""", (customer, start, today, tuple(BOX_UOMS)), as_dict=True)}

	# Ma trận tháng per outlet (trong cửa sổ kỳ).
	monthly_by: dict = {}
	for r in frappe.db.sql(
		"""SELECT IFNULL(si.shipping_address_name,'') AS o, DATE_FORMAT(si.posting_date,'%%Y-%%m') AS m,
		          COALESCE(SUM(si.net_total),0) AS v
		   FROM `tabSales Invoice` si
		   WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
		     AND IFNULL(si.is_opening,'No')!='Yes'
		   GROUP BY o, m""", (customer, start, today), as_dict=True):
		monthly_by.setdefault(r["o"], {})[r["m"]] = flt(r["v"])

	month_list = []
	d = get_first_day(start)
	while getdate(d) <= today:
		dk = getdate(d)
		month_list.append({"key": dk.strftime("%Y-%m"), "label": "T%d/%s" % (dk.month, dk.strftime("%y"))})
		d = add_months(d, 1)
	month_keys = [m["key"] for m in month_list]

	titles = _address_titles([r["outlet"] for r in cur if r["outlet"]])
	silence = int(settings.mt_ngay_im_lang or 30)
	total_rev = sum(flt(r["revenue"]) for r in cur)

	outlets = []
	col_totals = {k: 0.0 for k in month_keys}
	no_addr = None
	for r in cur:
		o = r["outlet"]
		rev = flt(r["revenue"])
		orders = int(r["orders"] or 0)
		last_inv = getdate(r["last_inv"]) if r["last_inv"] else None
		first_inv = getdate(r["first_inv"]) if r["first_inv"] else None
		days_since = date_diff(today, last_inv) if last_inv else None
		# Nhịp đặt trong kỳ (orders>1); tham khảo — cửa sổ là kỳ đã chọn.
		avg_cycle = (date_diff(last_inv, first_inv) / (orders - 1)) if (orders > 1 and first_inv and last_inv) else None
		prev = prev_map.get(o, 0.0)
		ly = ly_map.get(o, 0.0)
		mm = {k: flt(monthly_by.get(o, {}).get(k, 0.0)) for k in month_keys}
		for k in month_keys:
			col_totals[k] += mm[k]
		row = {
			"outlet": o or NO_ADDR,
			"is_no_addr": not o,
			"title": (titles.get(o) or o) if o else NO_ADDR,
			"revenue": rev,
			"share_pct": (rev / total_rev * 100) if total_rev else None,
			"prev_revenue": prev,
			"growth_pct": ((rev - prev) / prev * 100) if prev else None,
			"ly_revenue": ly,
			"yoy_pct": ((rev - ly) / ly * 100) if ly else None,
			"boxes": flt(boxes_map.get(o, 0.0)),
			"orders": orders,
			"aov": (rev / orders) if orders else 0.0,
			"groups_bought": groups_map.get(o, 0),
			"last_invoice": str(last_inv) if last_inv else None,
			"days_since": days_since,
			"avg_cycle": round(avg_cycle, 1) if avg_cycle else None,
			"silent": bool(o and days_since is not None and days_since >= silence),
			"monthly": mm,
		}
		if not o:
			no_addr = row
		else:
			outlets.append(row)
	outlets.sort(key=lambda x: (-x["revenue"], x["outlet"]))

	no_addr_rev = flt(no_addr["revenue"]) if no_addr else 0.0
	hygiene = {
		"no_addr_revenue": no_addr_rev,
		"no_addr_orders": int(no_addr["orders"]) if no_addr else 0,
		"addr_pct": ((total_rev - no_addr_rev) / total_rev * 100) if total_rev else None,
	}

	return {
		"meta": {"channel": "mt", "label": CHANNEL_LABELS["mt"], "noun": "Siêu thị"},
		"chain": {"customer": customer, "customer_name": chain_name},
		"months": months,
		"month_list": month_list,
		"outlets": outlets,
		"no_addr": no_addr,
		"hygiene": hygiene,
		"totals": {
			"revenue": total_rev,
			"boxes": sum(flt(v) for v in boxes_map.values()),
			"orders": sum(int(r["orders"] or 0) for r in cur),
			"outlet_count": len(outlets),
			"silent_count": sum(1 for x in outlets if x["silent"]),
			"monthly": col_totals,
		},
	}


@frappe.whitelist()
def mt_outlet_detail(customer: str, outlet: str, months: int = 12) -> dict:
	"""Drill 1 siêu thị của chuỗi: cơ cấu nhóm hàng, xu hướng 12 tháng, HĐ gần nhất.

	outlet = shipping_address_name; truyền NO_ADDR để soi bucket thiếu địa chỉ."""
	_guard()
	_mt_chain_guard(customer)
	months = max(1, min(int(months or 12), 36))
	today = getdate()
	start = get_first_day(add_months(today, -(months - 1)))

	# Điều kiện outlet: docname thật hoặc bucket thiếu địa chỉ.
	if outlet == NO_ADDR:
		addr_cond = "(si.shipping_address_name IS NULL OR si.shipping_address_name='')"
		addr_params: tuple = ()
		title = NO_ADDR
	else:
		addr_cond = "si.shipping_address_name=%s"
		addr_params = (outlet,)
		title = _address_titles([outlet]).get(outlet) or outlet

	# Cơ cấu nhóm hàng trong kỳ (không margin).
	by_group = frappe.db.sql(
		f"""SELECT i.item_group, COALESCE(SUM(sii.net_amount),0) AS revenue, COALESCE(SUM(sii.qty),0) AS qty
		    FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		    JOIN `tabItem` i ON sii.item_code=i.item_code
		    WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date BETWEEN %s AND %s
		      AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s AND {addr_cond}
		    GROUP BY i.item_group ORDER BY revenue DESC, i.item_group""",
		(customer, start, today, tuple(BOX_UOMS)) + addr_params, as_dict=True)
	total_grp = sum(flt(r["revenue"]) for r in by_group) or 0.0
	by_group_out = [
		{"item_group": r["item_group"], "revenue": flt(r["revenue"]), "qty": flt(r["qty"]),
		 "pct": (flt(r["revenue"]) / total_grp * 100) if total_grp else 0}
		for r in by_group]

	# Xu hướng 12 tháng gần nhất (độc lập kỳ chọn) — doanh số + thùng.
	trend_start = get_first_day(add_months(today, -11))
	rev_m = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		f"""SELECT DATE_FORMAT(si.posting_date,'%%Y-%%m') AS m, COALESCE(SUM(si.net_total),0) AS v
		    FROM `tabSales Invoice` si
		    WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date>=%s
		      AND IFNULL(si.is_opening,'No')!='Yes' AND {addr_cond} GROUP BY m""",
		(customer, trend_start) + addr_params, as_dict=True)}
	qty_m = {r["m"]: flt(r["v"]) for r in frappe.db.sql(
		f"""SELECT DATE_FORMAT(si.posting_date,'%%Y-%%m') AS m, COALESCE(SUM(sii.qty),0) AS v
		    FROM `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON sii.parent=si.name
		    WHERE si.docstatus=1 AND si.customer=%s AND si.posting_date>=%s
		      AND IFNULL(si.is_opening,'No')!='Yes' AND sii.uom IN %s AND {addr_cond} GROUP BY m""",
		(customer, trend_start, tuple(BOX_UOMS)) + addr_params, as_dict=True)}
	monthly = []
	for i in range(12):
		dm = getdate(add_months(trend_start, i))
		k = dm.strftime("%Y-%m")
		monthly.append({"month": dm.strftime("%m/%Y"), "revenue": rev_m.get(k, 0.0), "qty": qty_m.get(k, 0.0)})

	# HĐ gần nhất của siêu thị.
	invoices = [
		{"invoice": r["name"], "posting_date": str(getdate(r["posting_date"])),
		 "grand_total": flt(r["grand_total"]), "outstanding": flt(r["outstanding_amount"]),
		 "status": r["status"]}
		for r in frappe.db.sql(
			f"""SELECT si.name, si.posting_date, si.grand_total, si.outstanding_amount, si.status
			    FROM `tabSales Invoice` si
			    WHERE si.docstatus=1 AND si.customer=%s AND IFNULL(si.is_opening,'No')!='Yes'
			      AND {addr_cond}
			    ORDER BY si.posting_date DESC, si.name DESC LIMIT 15""",
			(customer,) + addr_params, as_dict=True)]

	return {
		"outlet": outlet,
		"title": title,
		"months": months,
		"by_group": by_group_out,
		"monthly": monthly,
		"invoices": invoices,
	}
