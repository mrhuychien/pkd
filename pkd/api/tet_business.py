# -*- coding: utf-8 -*-
"""tet_business.get_tet_business — khối "Kinh doanh Tết" của tab Tết (port từ Grafana).

Phạm vi = NĂM TÀI CHÍNH chứa mùng 1 (như Grafana "Chọn năm tài chính"), khác cửa sổ D-N
của tet.get_tet_dashboard: hàng Tết trả về sau Tết vẫn tính vào mùa.

Định nghĩa (đối chiếu số trên dashboard cũ):
- Hàng Tết = nhóm hàng có "tết" trong tên + nhóm con; hàng thường = phần còn lại.
- Bán ra (nhập/đi) = hoá đơn thường; trả = hoá đơn is_return (âm); thực bán = bán ra + trả.
- "Năm nay"/"Năm trước" = thực bán; "Năm trước đi" = bán ra năm trước chưa trừ trả;
  "Năm trước +15%" = mục tiêu.
- Doanh số dòng hàng TRƯỚC VAT (net_amount), loại opening, kênh theo nhóm khách ghi trên
  hoá đơn. Không margin/COGS (QĐ #3).
- hist=1 (xem _history): tháng trước khi dùng ERPNext lấy số của hệ thống cũ, cho cả mùa đang xem lẫn mùa trước; gán cho kênh
  HIỆN TẠI của khách để số hai mùa của một khách nằm cùng một dòng. Khách cũ chưa nối với khách trên ERPNext đứng dòng riêng;
  chỉ tính % đạt khi cả mùa đang xem nằm ở hệ thống cũ (sang ERPNext rồi thì có thể họ đang mua dưới tên khác).
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, cint, flt, get_first_day, getdate, nowdate

from pkd.api._history import old_only, with_history
from pkd.api._metrics import customer_names
from pkd.api.manager import NO_ADDR, _address_titles
from pkd.api.report import BC_CHANNELS, BC_FILTERS, _channel_key, _fiscal_years, _group_filter_sql, _rate
from pkd.api.tet import MIN_BASE_VND, _data_start, _season_coverage, pick_current_year, season_period
from pkd.api.utils import (
	_guard,
	channel_map,
	is_tet_group,
	pct,
	tet_date,
	tet_dates_map,
	tet_item_groups,
	until_today,
)

TARGET_GROWTH_PCT = 15      # cột "Năm trước +15%"
SEASON_CORE_DAYS = 90       # mùa trước coi là đủ dữ liệu khi hệ thống phủ được D-90 → Tết
TOP_N = 10


def _lines(start, end) -> list:
	"""Doanh số dòng hàng của [start, end], tới hôm nay, gộp theo tháng × nhóm khách × khách × nhóm hàng."""
	return frappe.db.sql(
		"""
		SELECT YEAR(si.posting_date) * 100 + MONTH(si.posting_date) AS ym,
		       si.customer_group AS grp, si.customer AS cust, sii.item_group AS ig,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE sii.net_amount END), 0) AS gross,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN sii.net_amount ELSE 0 END), 0) AS ret
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		GROUP BY ym, si.customer_group, si.customer, sii.item_group
		""",
		{"s": start, "e": until_today(end)},
		as_dict=True,
	)


def _old_lines(so, start, end) -> list:
	"""Số hệ thống cũ của các tháng trọn trong [start, end]: [(kênh hiện tại, là hàng Tết, dòng như _lines)]. Hàng thường chỉ
	có theo kênh (cust = None)."""
	who, tet, out = so.customers(), {}, []

	def line(month, cust, gross, returns):
		return frappe._dict(ym=int(month.replace("-", "")), cust=cust, gross=gross, ret=returns)

	for cust, by_month in so.months(start, end, by="customer", kind="tet").items():
		key = who[cust]["channel"] if cust in who else "khac"
		for m, v in by_month.items():
			out.append((key, True, line(m, cust, v["gross"], v["returns"])))
			_add(tet.setdefault((key, m), _acc()), out[-1][2])
	for key, by_month in so.months(start, end, by="channel", mode="current").items():
		for m, v in by_month.items():
			t = tet.get((key, m)) or _acc()
			out.append((key, False, line(m, None, v["gross"] - t["gross"], v["returns"] - t["returns"])))
	return out


def _route(cust) -> str | None:
	"""Đường dẫn trang khách; khách cũ chưa nối (khoá "ls:…") không có trang."""
	return None if old_only(cust) else f"/khach/{cust}"


def _acc() -> dict:
	return {"gross": 0.0, "returns": 0.0}


def _add(acc: dict, r) -> None:
	acc["gross"] += flt(r.gross)
	acc["returns"] += flt(r.ret)


def _closed(acc: dict) -> dict:
	"""Chốt 1 ô: thêm thực bán + tỷ lệ trả."""
	return {**acc, "net": acc["gross"] + acc["returns"],
		"return_rate_pct": _rate(acc["gross"], acc["returns"])}


def _top_customers(by_cust: dict, names: dict) -> dict:
	"""Top 10 khách theo thực bán hàng Tết + phần còn lại; % trên TỔNG (không phải trên top 10)."""
	rows = sorted(((c, a["gross"] + a["returns"]) for c, a in by_cust.items()), key=lambda x: (-x[1], names.get(x[0]) or x[0]))
	rows = [x for x in rows if x[1] > 0]
	total = sum(v for _, v in rows)
	rest = rows[TOP_N:]
	return {
		"total": total,
		"rows": [{"customer": c, "label": names.get(c) or c, "route": _route(c), "net": v,
			"share_pct": pct(v, total)} for c, v in rows[:TOP_N]],
		"rest": {"count": len(rest), "net": sum(v for _, v in rest), "share_pct": pct(sum(v for _, v in rest), total)},
	}


def _products(start, end, igs, chf, chparams, old=None) -> list[dict]:
	"""Mọi mã hàng Tết đã bán: số lượng theo ĐƠN VỊ TỒN KHO (cộng được giữa thùng/hộp). old: số hệ thống cũ theo mã — chỉ có số
	hộp đã trừ trả, nên qty_out, qty_ret, customers của mã đó = None."""
	rows = [] if not igs else frappe.db.sql(
		f"""
		SELECT sii.item_code, MAX(COALESCE(i.item_name, sii.item_name)) AS item_name, sii.stock_uom AS uom,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE sii.net_amount END), 0) AS gross,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN sii.net_amount ELSE 0 END), 0) AS ret,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE sii.stock_qty END), 0) AS qty_out,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN sii.stock_qty ELSE 0 END), 0) AS qty_ret,
		       COUNT(DISTINCT CASE WHEN si.is_return = 1 THEN NULL ELSE si.customer END) AS customers
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		LEFT JOIN `tabItem` i ON i.name = sii.item_code
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND sii.item_group IN %(igs)s{chf}
		GROUP BY sii.item_code, sii.stock_uom
		""",
		{"s": start, "e": until_today(end), "igs": tuple(igs), **chparams},
		as_dict=True,
	)
	out = [{
		"item_code": r.item_code, "item_name": r.item_name or r.item_code, "uom": r.uom or "",
		"gross": flt(r.gross), "returns": flt(r.ret), "net": flt(r.gross) + flt(r.ret),
		"qty_out": flt(r.qty_out), "qty_ret": flt(r.qty_ret), "qty": flt(r.qty_out) + flt(r.qty_ret),
		"customers": cint(r.customers),
	} for r in rows]
	at = {x["item_code"]: x for x in out}
	for code, v in (old or {}).items():
		if code not in at:
			at[code] = {"item_code": v["item_code"], "item_name": v["item_name"], "uom": "Hộp", "gross": 0.0, "returns": 0.0,
				"net": 0.0, "qty": 0.0, **({"old_only": True} if old_only(code) else {})}
			out.append(at[code])
		x = at[code]
		x.update({k: x[k] + v[k] for k in ("gross", "returns", "net", "qty")}, qty_out=None, qty_ret=None, customers=None)
	return sorted(out, key=lambda x: (-x["net"], x["item_name"] or "", x["item_code"] or ""))


def _outlets(start, end, igs, cmap) -> list[dict]:
	"""Hàng Tết theo TỪNG ĐIỂM siêu thị = địa chỉ giao trên hoá đơn kênh MT."""
	if not igs:
		return []
	params: dict = {"s": start, "e": until_today(end), "igs": tuple(igs)}
	chf = _group_filter_sql("mt", cmap, params)
	rows = frappe.db.sql(
		f"""
		SELECT si.customer AS cust, NULLIF(si.shipping_address_name, '') AS addr,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE sii.net_amount END), 0) AS gross,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN sii.net_amount ELSE 0 END), 0) AS ret,
		       COUNT(DISTINCT CASE WHEN si.is_return = 1 THEN NULL ELSE si.name END) AS inv,
		       MAX(CASE WHEN si.is_return = 1 THEN NULL ELSE si.posting_date END) AS last_d
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND sii.item_group IN %(igs)s{chf}
		GROUP BY si.customer, addr
		""",
		params,
		as_dict=True,
	)
	names = customer_names([r.cust for r in rows])
	titles = _address_titles([r.addr for r in rows])
	out = [{
		"customer": r.cust, "customer_name": names.get(r.cust) or r.cust, "route": f"/khach/{r.cust}",
		"outlet": titles.get(r.addr) or r.addr or NO_ADDR,
		"gross": flt(r.gross), "returns": flt(r.ret), "net": flt(r.gross) + flt(r.ret),
		"invoices": cint(r.inv), "last_date": str(r.last_d) if r.last_d else None,
	} for r in rows]
	return sorted(out, key=lambda x: (-x["net"], x["customer_name"], x["outlet"]))


def _customer_table(key, label, cur: dict, prev: dict, names: dict, comparable: bool, inside=False) -> dict:
	"""Bảng "Tình hình nhập hàng Tết": năm trước / +15% / năm trước đi / năm nay / nhập / trả. inside: cả mùa đang xem nằm ở
	hệ thống cũ → khách cũ chưa nối cũng có % đạt."""

	def line(c, p):
		prev_net = p["gross"] + p["returns"]
		target = prev_net * (1 + TARGET_GROWTH_PCT / 100)
		net = c["gross"] + c["returns"]
		return {"prev_net": prev_net, "prev_target": target, "prev_gross": p["gross"],
			"net": net, "gross": c["gross"], "returns": c["returns"],
			"return_rate_pct": _rate(c["gross"], c["returns"]),
			# Mùa trước thiếu dữ liệu / nền quá nhỏ → không tính % (tránh hàng chục nghìn %).
			"attain_pct": pct(net, target) if (comparable and prev_net >= MIN_BASE_VND) else None}

	rows, tc, tp = [], _acc(), _acc()
	for cust in set(cur) | set(prev):
		c, p = cur.get(cust) or _acc(), prev.get(cust) or _acc()
		if not any((c["gross"], c["returns"], p["gross"], p["returns"])):
			continue
		for k in ("gross", "returns"):
			tc[k] += c[k]
			tp[k] += p[k]
		route = _route(cust)
		rows.append({"customer": cust, "customer_name": names.get(cust) or cust,
			"route": route, **line(c, p), **({} if route else {"old_only": True, **({} if inside else {"attain_pct": None})})})
	rows.sort(key=lambda r: (-r["net"], -r["prev_net"], r["customer_name"]))
	return {"key": key, "label": label, "rows": rows, "total": line(tc, tp)}


@frappe.whitelist()
def get_tet_business(tet_year=None, channel=None, hist=None):
	"""Kinh doanh Tết trong năm tài chính chứa mùng 1.

	`channel` lọc: tổng, ô tháng, ngành hàng, top khách/sản phẩm, bảng khách. Các khối SO
	SÁNH KÊNH (donut kênh, cột theo tháng, bảng kết quả kênh) luôn đủ mọi kênh.

	hist=1 và có số hệ thống cũ → mọi số ở trên gồm cả tháng của hệ thống cũ, thêm:
	  history {cutover, label, cur, prev: mùa đang xem / mùa trước có tháng của hệ thống cũ, gap {cur, prev}: tháng thiếu số —
	  mùa nào thiếu cũng không tính % đạt};
	  prev.coverage = "full" khi mùa trước đủ mọi tháng ("partial": thiếu tháng, không tính % đạt);
	  prev.totals {gross, returns, net, return_rate_pct}: hàng Tết CẢ mùa trước của kênh đang lọc, None khi thiếu số;
	  khách chưa nối: old_only, route = None, attain_pct = None trừ khi cả mùa đang xem nằm ở hệ thống cũ;
	  mã hàng có số cũ: qty_out, qty_ret, customers = None, mã chưa nối thêm old_only (item_code = mã của hệ thống cũ);
	  mùa đang xem có tháng của hệ thống cũ → outlets = None (hệ thống cũ không có điểm giao)."""
	_guard()
	if channel not in BC_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	return with_history(hist, lambda so: _tet_business(tet_year, channel or None, so))


def _tet_business(tet_year, channel, so) -> dict:
	today, dates, fys = getdate(nowdate()), tet_dates_map(), _fiscal_years()
	year = cint(tet_year) or pick_current_year(today, dates, fys)
	td = tet_date(year, dates)
	if not td:
		return {"available": False, "message": f"Chưa có mốc Tết cho năm {year}."}
	start, end, fy_name = season_period(td, fys)
	prev_td = tet_date(year - 1, dates)
	prev_cov = _season_coverage(_data_start(), prev_td, SEASON_CORE_DAYS) if prev_td else "none"

	cmap, igs_def = channel_map(), tet_item_groups()

	def is_tet(ig):
		return ig in igs_def or is_tet_group(ig)

	def lines(a, b) -> list:
		"""[(kênh, là hàng Tết, dòng)] của [a, b]: hoá đơn + số hệ thống cũ."""
		return [(_channel_key(cmap, r.grp), is_tet(r.ig), r) for r in _lines(a, b)] + (_old_lines(so, a, b) if so else [])

	labels = dict(BC_CHANNELS)
	ch_split = {k: {"tet": _acc(), "normal": _acc()} for k in labels}
	ch_month = {k: {} for k in labels}                 # {kênh: {ym: acc}} — hàng Tết, đủ mọi kênh
	month, total, normal = {}, _acc(), _acc()          # đã lọc kênh
	cust_tet = {k: {} for k in labels}                 # {kênh: {khách: acc}} — hàng Tết
	igs_seen = set()
	for key, tet, r in lines(start, end):
		_add(ch_split[key]["tet" if tet else "normal"], r)
		if tet:
			if r.ig:
				igs_seen.add(r.ig)
			_add(ch_month[key].setdefault(cint(r.ym), _acc()), r)
			_add(cust_tet[key].setdefault(r.cust, _acc()), r)
		if channel in (None, key):
			_add(total if tet else normal, r)
			if tet:
				_add(month.setdefault(cint(r.ym), _acc()), r)

	cust_prev, history = {k: {} for k in labels}, None
	if so:
		w = so.window(start, end)
		history = {**so.meta(), "cur": w["used"], "prev": False, "gap": {"cur": w["gap"], "prev": []}}
	if prev_td:
		p_start, p_end, p_name = season_period(prev_td, fys)
		total_prev = _acc()
		for key, tet, r in lines(p_start, p_end):
			if tet:
				_add(cust_prev[key].setdefault(r.cust, _acc()), r)
				if channel in (None, key):
					_add(total_prev, r)
		if so:
			w = so.window(p_start, p_end)
			history["prev"], history["gap"]["prev"] = w["used"], w["gap"]
			if w["used"]:
				prev_cov = "full" if w["ok"] else "partial"
		prev = {"tet_year": year - 1, "fiscal_year": p_name, "start": str(p_start), "end": str(p_end), "coverage": prev_cov}
		if so:
			prev["totals"] = _closed(total_prev) if prev_cov == "full" else None
	else:
		prev = {"tet_year": year - 1, "fiscal_year": None, "start": None, "end": None, "coverage": "none"}

	# Trục tháng: từ tháng 11 (hoặc sớm hơn nếu đã bán hàng Tết) đến hết năm tài chính.
	first_ym = min([(td.year - 1) * 100 + 11] + [ym for m in ch_month.values() for ym in m])
	d = max(get_first_day(start), getdate(f"{first_ym // 100}-{first_ym % 100:02d}-01"))
	months = []
	while d <= end:
		months.append((d.year * 100 + d.month, "T%d/%s" % (d.month, d.strftime("%y"))))
		d = getdate(add_months(d, 1))

	shown = [channel] if channel else ["mt", "npp"]    # kênh có bảng khách + top 10 riêng
	custs = {c for k in labels for c in cust_tet[k]} | {c for k in shown for c in cust_prev[k]}
	names = customer_names(custs)
	if so:
		names = {**{c: v["customer_name"] for c, v in so.customers().items() if c in custs}, **names}
	merged: dict = {}
	for k in ([channel] if channel else labels):
		for c, a in cust_tet[k].items():
			m = merged.setdefault(c, _acc())
			m["gross"] += a["gross"]
			m["returns"] += a["returns"]

	chparams: dict = {}
	chf = _group_filter_sql(channel, cmap, chparams)
	t, n = _closed(total), _closed(normal)
	return {
		"available": True,
		"tet_year": year,
		"tet_date": str(td),
		"asof": nowdate(),
		"period": {"fiscal_year": fy_name, "start": str(start), "end": str(end)},
		"prev": prev,
		"channel": channel,
		"target_growth_pct": TARGET_GROWTH_PCT,
		"tet_item_groups": sorted(g for g in igs_seen if g),
		"totals": t,
		"months": [{"key": ym, "label": lb, **_closed(month.get(ym) or _acc())} for ym, lb in months],
		"channels": [{"key": k, "label": lb, "tet": _closed(ch_split[k]["tet"]), "normal": _closed(ch_split[k]["normal"])}
			for k, lb in BC_CHANNELS],
		"channel_months": {
			"labels": [lb for _, lb in months],
			"gross": {k: [(ch_month[k].get(ym) or _acc())["gross"] for ym, _ in months] for k in labels},
			"returns": {k: [(ch_month[k].get(ym) or _acc())["returns"] for ym, _ in months] for k in labels},
		},
		"nganh_hang": [{"label": "Hàng truyền thống", "net": n["net"]}, {"label": "Hàng Tết", "net": t["net"]}],
		"top_customers": _top_customers(merged, names),
		"top_by_channel": [] if channel else [
			{"key": k, "label": labels[k], **_top_customers(cust_tet[k], names)} for k in shown],
		"products": _products(start, end, igs_seen, chf, chparams,
			so.rows(start, end, by="item", kind="tet", channel=channel, mode="current") if so else None),
		"customer_tables": [
			_customer_table(k, labels[k], cust_tet[k], cust_prev[k], names, prev_cov == "full" and not (so and history["gap"]["cur"]),
				inside=bool(so) and end <= so.end)
			for k in shown],
		"outlets": _outlets(start, end, igs_seen, cmap) if channel in (None, "mt") and not (so and history["cur"]) else None,
		**({"history": history} if so else {}),
	}
