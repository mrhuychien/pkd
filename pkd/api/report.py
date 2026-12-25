# -*- coding: utf-8 -*-
"""report.get_business_report — "Kinh doanh chung" theo NĂM TÀI CHÍNH (Grafana port).

Điểm mới so với phần còn lại của app: TÁCH hoá đơn trả về (si.is_return=1,
net_total ÂM) khỏi bán ra → bán ra / trả về / thực bán / tỷ lệ trả. Doanh số TRƯỚC thuế, tới hôm nay.
Doanh số loại opening như thường; so sánh trong 1 cửa sổ năm tài chính (không
so kỳ nên không cần align). Kênh = 4 kênh cấu hình (3 chính + Showroom) + bucket "Khác" (group ngoài mọi cây). Không margin/COGS (QĐ #3).

hist=1 (xem _history): tháng trước khi dùng ERPNext lấy số của hệ thống cũ — chọn được cả năm tài chính cũ, và `compare` là cặp
kỳ thật sự so được (năm đang chạy KHÔNG đem so với cả năm trước).
"""

from __future__ import annotations

import datetime

import frappe
from frappe.utils import add_months, flt, get_first_day, getdate, nowdate

from pkd.api._history import pair_meta, with_history, year_before
from pkd.api._metrics import customer_names
from pkd.api.utils import _guard, channel_map, is_tet_group, tet_item_groups, until_today

# Nhãn + thứ tự kênh cố định cho báo cáo (màu FE map theo key — không đổi thứ tự).
BC_CHANNELS = [("npp", "NPP"), ("mt", "MT"), ("dulich", "Du lịch"), ("showroom", "Showroom"), ("khac", "Khác")]
BC_FILTERS = {None, "", "npp", "mt", "dulich", "showroom", "khac"}


def _fiscal_years() -> list[dict]:
	"""Danh sách Fiscal Year (mới → cũ). Fallback năm dương lịch nếu site chưa cấu hình."""
	try:
		rows = frappe.get_all(
			"Fiscal Year",
			fields=["name", "year_start_date", "year_end_date"],
			order_by="year_start_date desc",
			limit_page_length=30,
		)
	except Exception:
		rows = []
	if rows:
		return rows
	y = getdate(nowdate()).year
	return [{"name": str(y), "year_start_date": getdate(f"{y}-01-01"), "year_end_date": getdate(f"{y}-12-31")}]


def _pick_fy(fys: list[dict], fiscal_year: str | None) -> dict:
	"""Chọn FY theo tên (sai tên → throw, không im lặng trả năm khác);
	không truyền thì FY chứa hôm nay, else FY mới nhất."""
	if fiscal_year:
		for f in fys:
			if f["name"] == fiscal_year:
				return f
		frappe.throw(frappe._("Năm tài chính không tồn tại: {0}").format(fiscal_year))
	today = getdate(nowdate())
	for f in fys:
		if getdate(f["year_start_date"]) <= today <= getdate(f["year_end_date"]):
			return f
	return fys[0]


def previous_fy(fys: list[dict], fy: dict, so=None) -> tuple:
	"""(ngày đầu, ngày cuối, tên) của năm ngay trước fy trong danh sách. Site chưa khai năm đó → dịch nguyên cửa sổ lùi 12 tháng,
	tên None (hoá đơn cũ vẫn có trong DB dù FY chưa được khai). so (báo cáo có số cũ): năm khai không bắt đầu đúng 12 tháng trước
	fy (năm ngắn, đổi tháng đầu năm) cũng dịch như vậy, để tháng 5 được so với tháng 5."""
	idx = next((i for i, f in enumerate(fys) if f["name"] == fy["name"]), None)
	prev = fys[idx + 1] if (idx is not None and idx + 1 < len(fys)) else None
	start = getdate(add_months(getdate(fy["year_start_date"]), -12))
	if prev and (not so or getdate(prev["year_start_date"]) == start):
		return getdate(prev["year_start_date"]), getdate(prev["year_end_date"]), prev["name"]
	return start, getdate(add_months(getdate(fy["year_end_date"]), -12)), None


def with_old_years(fys: list[dict], so) -> list[dict]:
	"""fys (mới → cũ) + các năm tài chính site CHƯA khai mà hệ thống cũ có số: lùi từng 12 tháng từ năm liền sau, tên kiểu
	ERPNext ("2025-2026"; năm dương lịch → "2025"). so None → nguyên fys."""
	if not (so and so.first):
		return fys
	names, out = {f["name"] for f in fys}, []
	for i, f in enumerate(fys):
		out.append(f)
		older_end = getdate(fys[i + 1]["year_end_date"]) if i + 1 < len(fys) else None
		start = getdate(f["year_start_date"])
		while True:
			end, start = start - datetime.timedelta(days=1), getdate(add_months(start, -12))
			if end.strftime("%Y-%m") < so.first or (older_end and start <= older_end):
				break
			name = str(end.year) if start.year == end.year else f"{start.year}-{end.year}"
			out.append(frappe._dict(name=f"{name} (cũ)" if name in names else name, year_start_date=start, year_end_date=end))
	return out


def fy_pair(so, start, end, p_start, p_end) -> dict | None:
	"""Cặp kỳ đem so của năm tài chính [start, end] với năm trước nó (so.pair). Năm ĐANG CHẠY: đến hôm nay, hoặc hết tháng đã
	trọn gần nhất. Năm đã xong: cả hai năm, label "cả năm" (năm trước dài hơn thì chỉ các tháng ứng với năm này). None = chưa so
	được."""
	today = getdate(nowdate())
	if today < start:
		return None
	if today < end:
		return so.pair(start, today, p_start)
	pair = so.pair(start, end, p_start)
	return pair if not pair or pair["closed"] or pair["prev_end"] != p_end else {**pair, "label": "cả năm"}


def fy_history(so, start, end, p_start, p_end) -> dict:
	"""Khoá `history` của báo cáo theo năm: mốc + năm đang xem (cur) / năm trước (prev) có tháng của hệ thống cũ không, thiếu số
	tháng nào (gap: "YYYY-MM")."""
	cur, prev = so.window(start, end), so.window(p_start, p_end)
	return {**so.meta(), "cur": cur["used"], "prev": prev["used"], "gap": {"cur": cur["gap"], "prev": prev["gap"]}}


def _month_list(start, end) -> list[dict]:
	"""Bucket tháng phủ TRỌN cửa sổ FY (12 bucket; 13 nếu FY bắt đầu giữa tháng
	— ERPNext cho phép, đừng cap 12 kẻo rớt doanh số đuôi FY khỏi ô tháng)."""
	out = []
	d = get_first_day(getdate(start))
	end = getdate(end)
	while d <= end:
		out.append({"key": d.strftime("%Y-%m"), "label": "T%d/%s" % (d.month, d.strftime("%y"))})
		d = add_months(d, 1)
	return out


def _channel_key(cmap: dict, grp: str) -> str:
	return cmap.get(grp) or "khac"


def _rate(g, ret):
	"""Tỷ lệ trả về % (returns mang dấu âm) — None khi chưa có bán ra."""
	return round(-flt(ret) / flt(g) * 100, 2) if flt(g) else None


def _window_agg(start, end, cmap: dict, channel: str | None, month_keys: list[str], so=None) -> dict:
	"""Gom 1 cửa sổ FY từ 1 query invoice-level: tổng/tháng (áp filter kênh)
	+ kênh/kênh×tháng (LUÔN đủ 4 kênh — khối so sánh không áp filter). so: cộng thêm số hệ thống cũ của các tháng trọn."""
	rows = frappe.db.sql(
		"""
		SELECT DATE_FORMAT(si.posting_date, '%%Y-%%m') AS ym,
		       si.customer_group AS grp,
		       IF(si.is_return = 1, 1, 0) AS ret,
		       COALESCE(SUM(si.net_total), 0) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		GROUP BY ym, grp, ret
		""",
		{"s": start, "e": until_today(end)},
		as_dict=True,
	)
	gross = returns = 0.0
	m_gross = {k: 0.0 for k in month_keys}
	m_returns = {k: 0.0 for k in month_keys}
	ch_tot = {k: {"gross": 0.0, "returns": 0.0} for k, _ in BC_CHANNELS}
	ch_m_gross = {k: {mk: 0.0 for mk in month_keys} for k, _ in BC_CHANNELS}
	ch_m_returns = {k: {mk: 0.0 for mk in month_keys} for k, _ in BC_CHANNELS}
	cells = [(_channel_key(cmap, r.grp), r.ym, r.ret, flt(r.amt)) for r in rows]
	if so:
		cells += [(key, ym, side == "returns", v[side]) for key, by_month in so.months(start, end, by="channel").items()
			for ym, v in by_month.items() for side in ("gross", "returns")]
	for key, ym, ret, amt in cells:
		ch_tot[key]["returns" if ret else "gross"] += amt
		if ym in m_gross:
			(ch_m_returns if ret else ch_m_gross)[key][ym] += amt
		if (channel is None) or (key == channel):
			if ret:
				returns += amt
			else:
				gross += amt
			if ym in m_gross:
				(m_returns if ret else m_gross)[ym] += amt
	return {"gross": gross, "returns": returns, "m_gross": m_gross, "m_returns": m_returns,
		"ch_tot": ch_tot, "ch_m_gross": ch_m_gross, "ch_m_returns": ch_m_returns}


def _group_filter_sql(channel: str | None, cmap: dict, params: dict) -> str:
	"""Mảnh WHERE lọc kênh (literal cố định; giá trị qua %(...)s). '' = không lọc."""
	if not channel:
		return ""
	mapped = tuple(cmap.keys()) or ("__none__",)
	if channel == "khac":
		# NULL NOT IN (...) → NULL (bị loại) trong khi nhánh Python map NULL → 'khac'
		# → phải cộng cả NULL để 2 nhánh cùng 1 request khớp số nhau.
		params["all_groups"] = mapped
		return " AND (si.customer_group IS NULL OR si.customer_group NOT IN %(all_groups)s)"
	groups = tuple(g for g, k in cmap.items() if k == channel) or ("__none__",)
	params["ch_groups"] = groups
	return " AND si.customer_group IN %(ch_groups)s"


@frappe.whitelist()
def get_business_report(fiscal_year=None, channel=None, hist=None):
	"""Toàn cảnh bán ra / trả về / thực bán theo FY: tổng, theo tháng, theo kênh,
	ngành hàng (Tết vs truyền thống), top khách, top sản phẩm (doanh thu + SL).

	`channel` lọc: tổng/tháng/ngành hàng/top; các khối SO SÁNH KÊNH luôn đủ 4 kênh.

	prev: CẢ năm tài chính trước. Năm đang chạy mà không có số hệ thống cũ → thêm prev.same_days {start, end, totals, channels_net}: năm
	trước tới cùng ngày này, chỉ nên tính % từ đó.

	hist=1 và có số hệ thống cũ → mọi số ở trên gồm cả tháng của hệ thống cũ, thêm:
	  history {cutover, label "T4/2026", cur, prev, gap {cur, prev}} (fy_history);
	  compare = None (chưa so được) | {label "hết T11" | "cùng kỳ" | "cả năm", closed, start, end, prev_start, prev_end,
	    totals {gross, returns, net: [năm nay, năm trước]}, channels_net {kênh: [năm nay, năm trước]}} — % năm nay / năm trước
	    CHỈ lấy từ đây; prev vẫn là CẢ năm trước;
	  dòng ngành hàng / khách / mã hàng: compare [năm nay, năm trước] trên cùng cặp kỳ (None khi compare None);
	  khách, mã chỉ có ở hệ thống cũ: old_only, khách không có route, không tính % (năm nay có thể mua dưới tên khác);
	  ref_customers: khách trong 20 khách đầu của năm trước mà năm nay ngoài top 20 (tối đa 10);
	  qty_unit "hộp" khi năm đang xem có số cũ (số lượng cả hai nguồn quy ra hộp), None = đơn vị trên hoá đơn."""
	_guard()
	if channel not in BC_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	return with_history(hist, lambda so: _business_report(fiscal_year, channel or None, so))


def _business_report(fiscal_year, channel, so) -> dict:
	fys = with_old_years(_fiscal_years(), so)
	fy = _pick_fy(fys, fiscal_year)
	start, end = getdate(fy["year_start_date"]), getdate(fy["year_end_date"])
	months = _month_list(start, end)
	month_keys = [m["key"] for m in months]
	cmap = channel_map()

	# ── Cửa sổ FY hiện tại: tổng, tháng, kênh, kênh×tháng ───────────────────
	agg = _window_agg(start, end, cmap, channel, month_keys, so)
	gross, returns = agg["gross"], agg["returns"]
	m_gross, m_returns = agg["m_gross"], agg["m_returns"]
	ch_tot = agg["ch_tot"]
	ch_m_gross, ch_m_returns = agg["ch_m_gross"], agg["ch_m_returns"]

	channels = [
		{
			"key": k, "label": label,
			"gross": ch_tot[k]["gross"], "returns": ch_tot[k]["returns"],
			"net": ch_tot[k]["gross"] + ch_tot[k]["returns"],
			"return_rate_pct": _rate(ch_tot[k]["gross"], ch_tot[k]["returns"]),
		}
		for k, label in BC_CHANNELS
	]

	# ── FY TRƯỚC (cùng bộ lọc kênh) — nguồn YoY / overlay / luỹ kế ─────────
	p_start, p_end, prev_name = previous_fy(fys, fy, so)
	prev_months = _month_list(p_start, p_end)
	agg_p = _window_agg(p_start, p_end, cmap, channel, [m["key"] for m in prev_months], so)
	prev = {
		"fiscal_year": prev_name,
		"period": {"start": str(p_start), "end": str(p_end)},
		"totals": {
			"gross": agg_p["gross"], "returns": agg_p["returns"],
			"net": agg_p["gross"] + agg_p["returns"],
			"return_rate_pct": _rate(agg_p["gross"], agg_p["returns"]),
		},
		"months": [
			{"key": m["key"], "label": m["label"],
			 "gross": agg_p["m_gross"][m["key"]], "returns": agg_p["m_returns"][m["key"]]}
			for m in prev_months
		],
		"channels_net": {
			k: agg_p["ch_tot"][k]["gross"] + agg_p["ch_tot"][k]["returns"] for k, _ in BC_CHANNELS
		},
	}

	today = getdate(nowdate())
	if not so and start <= today < end:
		a, b = getdate(add_months(start, -12)), year_before(today)
		same = _window_agg(a, b, cmap, channel, [])
		prev["same_days"] = {"start": str(a), "end": str(b),
			"totals": {"gross": same["gross"], "returns": same["returns"], "net": same["gross"] + same["returns"],
				"return_rate_pct": _rate(same["gross"], same["returns"])},
			"channels_net": {k: v["gross"] + v["returns"] for k, v in same["ch_tot"].items()}}

	pair = fy_pair(so, start, end, p_start, p_end) if so else None
	windows = [(pair["start"], pair["end"]), (pair["prev_start"], pair["prev_end"])] if pair else []

	# ── Ngành hàng: Hàng Tết vs truyền thống (net, line-level) ──────────────
	# 'tết' so sánh Unicode phía Python (LOWER SQL không tin được với tiếng Việt).
	tet_igs = tet_item_groups()

	def kinds(a, b) -> tuple:
		"""(thực bán hàng truyền thống, hàng Tết) của [a, b]."""
		params: dict = {"s": a, "e": until_today(b)}
		chf = _group_filter_sql(channel, cmap, params)
		ig_rows = frappe.db.sql(
			f"""
			SELECT sii.item_group AS ig, COALESCE(SUM(sii.net_amount), 0) AS amt
			FROM `tabSales Invoice Item` sii
			JOIN `tabSales Invoice` si ON si.name = sii.parent
			WHERE si.docstatus = 1
			  AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(s)s AND %(e)s{chf}
			GROUP BY sii.item_group
			""",
			params,
			as_dict=True,
		)
		cells = [(r.ig in tet_igs or is_tet_group(r.ig), flt(r.amt)) for r in ig_rows]
		if so:
			cells += [(k == "tet", v["net"]) for k, v in so.rows(a, b, by="kind", channel=channel).items()]
		tet = sum(v for is_tet, v in cells if is_tet)
		return sum(v for _, v in cells) - tet, tet

	nganh_hang = [{"label": label, "net": v} for label, v in zip(("Hàng truyền thống", "Hàng Tết"), kinds(start, end))]

	# ── Top khách theo NET (bán − trả) ──────────────────────────────────────
	def customers(a, b, limit="") -> list:
		"""[(khách, thực bán)] của [a, b], nhiều → ít; khách chỉ có ở hệ thống cũ: khoá "ls:…"."""
		params: dict = {"s": a, "e": until_today(b)}
		chf = _group_filter_sql(channel, cmap, params)
		# limit là literal của mã nguồn — không phải input.
		out = {r.cust: flt(r.net) for r in frappe.db.sql(
			f"""
			SELECT si.customer AS cust, COALESCE(SUM(si.net_total), 0) AS net
			FROM `tabSales Invoice` si
			WHERE si.docstatus = 1
			  AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(s)s AND %(e)s{chf}
			GROUP BY si.customer
			ORDER BY net DESC, si.customer
			{limit}
			""",
			params,
			as_dict=True,
		)}
		if not so:
			return list(out.items())
		for k, v in so.rows(a, b, by="customer", channel=channel).items():
			out[k] = out.get(k, 0.0) + v["net"]
			old_names[k] = v["customer_name"]
		return sorted(out.items(), key=lambda x: (-x[1], x[0] or ""))

	old_names: dict = {}   # tên theo số cũ: khách chưa nối chỉ có tên ở đây
	cust_rows = customers(start, end, "" if so else "LIMIT 20")[:20]
	cmp_cust = [dict(customers(a, b)) for a, b in windows]
	names = customer_names([k for k, _ in cust_rows if k])
	total_net = gross + returns
	top_customers = [
		{
			"customer": k,
			"customer_name": names.get(k) or old_names.get(k) or k,
			"net": net,
			"share_pct": round(net / total_net * 100, 1) if total_net else None,
			"route": f"/khach/{k}",
		}
		for k, net in cust_rows
	]

	# ── Top sản phẩm: doanh thu net + số lượng net (đơn vị trên hoá đơn) ────
	def products(a, b, order_col="net", limit="") -> list:
		"""Mỗi mã hàng một dòng, theo tên hiện tại; dòng hoá đơn không ghi mã thì theo tên, mỗi tên một dòng."""
		p: dict = {"s": a, "e": until_today(b)}
		f = _group_filter_sql(channel, cmap, p)
		# order_col, limit là literal của mã nguồn — không phải input.
		return frappe.db.sql(
			f"""
			SELECT sii.item_code, MAX(COALESCE(i.item_name, sii.item_name)) AS item_name,
			       COALESCE(SUM(sii.net_amount), 0) AS net,
			       COALESCE(SUM(sii.qty), 0) AS qty,
			       COALESCE(SUM(sii.stock_qty), 0) AS boxes
			FROM `tabSales Invoice Item` sii
			JOIN `tabSales Invoice` si ON si.name = sii.parent
			LEFT JOIN `tabItem` i ON i.name = sii.item_code
			WHERE si.docstatus = 1
			  AND IFNULL(si.is_opening, 'No') != 'Yes'
			  AND si.posting_date BETWEEN %(s)s AND %(e)s{f}
			GROUP BY sii.item_code, IF(i.name IS NULL, sii.item_name, '')
			ORDER BY {order_col} DESC, sii.item_code, item_name
			{limit}
			""",
			p,
			as_dict=True,
		)

	extra: dict = {}
	if so:
		used = so.window(start, end)["used"]

		def merged(a, b) -> dict:
			"""{khoá: {item_code, item_name, old_only, net, qty}} của [a, b], số cũ cộng vào mã đã nối; qty: xem qty_unit. Khoá = mã
			hàng; dòng hoá đơn không ghi mã thì theo tên, mỗi tên một dòng."""
			out: dict = {}
			for r in products(a, b):
				x = out.setdefault(r.item_code or f"\n{r.item_name or ''}", {"item_code": r.item_code, "item_name": r.item_name,
					"old_only": False, "net": 0.0, "qty": 0.0})
				x["net"] += flt(r.net)
				x["qty"] += flt(r.boxes if used else r.qty)
			for k, v in so.rows(a, b, by="item", channel=channel).items():
				x = out.setdefault(k, {"item_code": v["item_code"], "item_name": v["item_name"], "old_only": not v["linked"], "net": 0.0,
					"qty": 0.0})
				x["net"] += v["net"]
				x["qty"] += v["qty"]
			return out

		def top(rows: dict, field: str, cmp: list) -> list:
			return [{**{f: x[f] for f in ("item_code", "item_name", "old_only", field)},
				"compare": [w.get(k, {}).get("net", 0.0) for w in cmp] or None}
				for k, x in sorted(rows.items(), key=lambda i: (-i[1][field], i[0]))[:10]]

		items, cmp_items = merged(start, end), [merged(a, b) for a, b in windows]
		top_rev, top_qty = top(items, "net", cmp_items), top(items, "qty", cmp_items)
		cmp_kinds = [kinds(a, b) for a, b in windows]
		for i, n in enumerate(nganh_hang):
			n["compare"] = [w[i] for w in cmp_kinds] or None

		def compared(k) -> dict:
			old_only = str(k or "").startswith("ls:")
			return {"route": None if old_only else f"/khach/{k}", "old_only": old_only,
				"compare": [w.get(k, 0.0) for w in cmp_cust] or None}

		for r in top_customers:
			r.update(compared(r["customer"]))
		shown = {k for k, _ in cust_rows}
		ref = [k for k, v in list(cmp_cust[1].items())[:20] if k not in shown and v > 0][:10] if pair else []
		names = customer_names([k for k in ref if k])
		extra = {"history": fy_history(so, start, end, p_start, p_end), "compare": None, "qty_unit": "hộp" if used else None,
			"ref_customers": [{"customer": k, "customer_name": names.get(k) or old_names.get(k) or k, **compared(k)} for k in ref]}
		if pair:
			cur, prv = (_window_agg(a, b, cmap, channel, [], so) for a, b in windows)
			extra["compare"] = {**pair_meta(pair),
				"totals": {"gross": [cur["gross"], prv["gross"]], "returns": [cur["returns"], prv["returns"]],
					"net": [w["gross"] + w["returns"] for w in (cur, prv)]},
				"channels_net": {k: [w["ch_tot"][k]["gross"] + w["ch_tot"][k]["returns"] for w in (cur, prv)] for k, _ in BC_CHANNELS}}
	else:
		top_rev = [{"item_code": r.item_code, "item_name": r.item_name, "net": flt(r.net)} for r in products(start, end, "net", "LIMIT 10")]
		top_qty = [{"item_code": r.item_code, "item_name": r.item_name, "qty": flt(r.qty)} for r in products(start, end, "qty", "LIMIT 10")]

	return {
		"fiscal_years": [f["name"] for f in fys],
		"fiscal_year": fy["name"],
		"period": {"start": str(start), "end": str(end)},
		"asof": nowdate(),
		"channel": channel,
		"totals": {
			"gross": gross,
			"returns": returns,
			"net": gross + returns,
			"return_rate_pct": _rate(gross, returns),
		},
		"prev": prev,
		"months": [
			{"key": m["key"], "label": m["label"], "gross": m_gross[m["key"]], "returns": m_returns[m["key"]]}
			for m in months
		],
		"channels": channels,
		"channel_months": {
			"labels": [m["label"] for m in months],
			"gross": {k: [ch_m_gross[k][mk] for mk in month_keys] for k, _ in BC_CHANNELS},
			"returns": {k: [ch_m_returns[k][mk] for mk in month_keys] for k, _ in BC_CHANNELS},
		},
		"nganh_hang": nganh_hang,
		"top_customers": top_customers,
		"top_products_revenue": top_rev,
		"top_products_qty": top_qty,
		**extra,
	}
