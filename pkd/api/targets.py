# -*- coding: utf-8 -*-
"""targets — chỉ tiêu kênh × tháng, nhập ngay trong SPA (blueprint Mục 8, QĐ #2/#6).

get_targets (ma trận nhập) · save_target (upsert theo combo) · get_target_attainment
(target vs actual, đèn màu). Quyền = _guard() (ai trong phòng cũng nhập được).
Actual loại opening; pace không so cả kỳ (period-aligned theo tháng).
hist=1 (xem _history): thực hiện của tháng trước ERPNext lấy ở hệ thống cũ, thêm số cùng tháng năm trước để đặt chỉ tiêu.
"""

from __future__ import annotations

import frappe
from frappe import _
from frappe.utils import cint, flt, get_datetime, get_last_day, getdate, nowdate

from pkd.api._history import plus_old, with_history
from pkd.api.utils import (
	CHANNEL_KEYS,
	CHANNEL_LABELS,
	_guard,
	guard_target_write,
	channel_map,
	get_settings,
	pct,
	posted,
	posted_money,
	until_today,
)


def _roots():
	s = get_settings()
	return {"npp": s.kenh_npp, "mt": s.kenh_mt, "dulich": s.kenh_dulich}


def _root_to_key(roots):
	return {v: k for k, v in roots.items() if v}


def _stamp(modified) -> str | None:
	"""Dấu giờ sửa cuối, một cách viết cho cả giá trị đọc từ bảng và từ bản ghi vừa lưu."""
	return str(get_datetime(modified)) if modified else None


def _period(nam, thang=None) -> tuple:
	"""(năm, tháng | None = cả năm) từ tham số của lời gọi; không gửi năm thì là năm nay."""
	year, month = cint(nam) if nam else getdate(nowdate()).year, cint(thang) if thang else None
	if not 2000 <= year <= 2100 or (month is not None and not 1 <= month <= 12):
		frappe.throw(_("Năm hoặc tháng không hợp lệ."))
	return year, month


@frappe.whitelist()
def get_targets(nam):
	"""Ma trận nhập: 12 tháng × 3 kênh (ô thiếu = null) + items để sửa trong modal."""
	_guard()
	nam, _month = _period(nam)
	roots = _roots()

	docs = {}
	for t in frappe.get_all(
		"Channel Sales Target",
		filters={"nam": nam},
		fields=["name", "thang", "kenh", "chi_tieu_thang", "ghi_chu", "modified"],
	):
		docs[(int(t.thang), t.kenh)] = t

	# Items của mọi target trong năm — 1 query gom theo parent.
	items_by_parent = {}
	names = [t.name for t in docs.values()]
	if names:
		for it in frappe.get_all(
			"Channel Sales Target Item",
			filters={"parent": ["in", names]},
			fields=["parent", "item_group", "chi_tieu"],
			order_by="idx asc",
		):
			items_by_parent.setdefault(it.parent, []).append(
				{"item_group": it.item_group, "chi_tieu": flt(it.chi_tieu)}
			)

	cells = []
	for thang in range(1, 13):
		for key in CHANNEL_KEYS:
			root = roots.get(key)
			t = docs.get((thang, root))
			cells.append(
				{
					"thang": thang,
					"kenh": key,
					"kenh_group": root,
					"label": CHANNEL_LABELS[key],
					"name": t.name if t else None,
					"chi_tieu_thang": flt(t.chi_tieu_thang) if t else None,
					"ghi_chu": (t.ghi_chu if t else None),
					"modified": _stamp(t.modified) if t else None,
					"items": items_by_parent.get(t.name, []) if t else [],
				}
			)
	return {
		"nam": nam,
		"cells": cells,
		"channels": [{"key": k, "label": CHANNEL_LABELS[k], "group": roots.get(k)} for k in CHANNEL_KEYS],
	}


@frappe.whitelist()
def save_target(data=None):
	"""Upsert 1 ô chỉ tiêu theo combo (nam,thang,kenh). Validate ở controller (Mục 2.1).

	modified (tuỳ chọn) = dấu giờ của ô lúc người nhập mở ra (get_targets, null = ô còn trống): khác với dấu đang có thì từ chối, để
	trang mở từ sáng không ghi đè số người khác vừa nhập. Không gửi thì không kiểm (tab mở từ bản trước)."""
	_guard()
	guard_target_write()   # cấp Quản lý kênh chỉ xem
	data = posted(data, dict)
	nam, month = _period(data.get("nam") or -1, data.get("thang") or -1)
	thang, kenh = str(month), data.get("kenh")
	total = posted_money(data.get("chi_tieu_thang"), _("Chỉ tiêu tháng"))
	items = [(it["item_group"], it.get("chi_tieu")) for it in (posted(data["items"], list) if data.get("items") else []) if it.get("item_group")]
	if not all(isinstance(group, str) for group, _amount in items):
		frappe.throw(_("Nhóm hàng không hợp lệ."))
	items = [(group, posted_money(amount, group)) for group, amount in items]
	roots = _roots()
	# kenh nhận key ('npp'/...) hoặc group name → chuẩn hoá về group name (target.kenh lưu root).
	if kenh in CHANNEL_KEYS:
		kenh = roots.get(kenh)
	if not kenh or not isinstance(kenh, str):
		frappe.throw(_("Kênh không hợp lệ, hoặc kênh này chưa chọn nhóm khách ở trang PKD Settings."))

	# Hai người lưu cùng một ô thì người sau chờ người trước ghi xong. Khoá dòng nhóm khách vì ô có thể chưa có bản ghi để khoá.
	frappe.db.get_value("Customer Group", kenh, "name", for_update=True)
	was = frappe.db.get_value("Channel Sales Target", {"nam": nam, "thang": thang, "kenh": kenh}, ["name", "modified"], as_dict=True, for_update=True)
	if "modified" in data and (data["modified"] or None) != (_stamp(was.modified) if was else None):
		frappe.throw(_("Chỉ tiêu này vừa được người khác sửa. Đóng hộp nhập, xem số mới rồi nhập lại."))
	doc = frappe.get_doc("Channel Sales Target", was.name, for_update=True) if was else frappe.new_doc("Channel Sales Target")
	if not was:
		doc.nam = nam
		doc.thang = thang
		doc.kenh = kenh
	doc.chi_tieu_thang = total
	if "ghi_chu" in data:   # màn Chỉ tiêu không có ô này: giữ ghi chú đã nhập trên Desk
		doc.ghi_chu = data["ghi_chu"]
	doc.set("items", [])
	for item_group, amount in items:
		doc.append("items", {"item_group": item_group, "chi_tieu": amount})
	doc.save()  # controller validate (a)(b)(c)(d); user có role Sales Dashboard write/create

	return {
		"name": doc.name,
		"nam": doc.nam,
		"thang": int(doc.thang),
		"kenh": doc.kenh,
		"chi_tieu_thang": flt(doc.chi_tieu_thang),
		"modified": _stamp(doc.modified),
		"items": [{"item_group": r.item_group, "chi_tieu": flt(r.chi_tieu)} for r in doc.items],
	}


def _month_pace(nam, thang, today):
	"""Nhịp kỳ vọng của (nam,thang) so với hôm nay (%)."""
	if nam < today.year or (nam == today.year and thang < today.month):
		return 100.0
	if nam > today.year or (nam == today.year and thang > today.month):
		return 0.0
	days_total = get_last_day(getdate(f"{nam}-{thang:02d}-01")).day
	return round(today.day / days_total * 100, 1)


def _actual_by_month_channel(nam, groups, cmap, so=None):
	"""{(thang, channel_key): doanh số} cho cả năm nam, tới hôm nay (loại opening). so: cộng số hệ thống cũ."""
	out = {}
	if so:
		out = {(int(m[5:7]), key): v["net"] for key, by_month in so.months(f"{nam}-01-01", f"{nam}-12-31", by="channel").items()
			for m, v in by_month.items()}
	if not groups:
		return out
	rows = frappe.db.sql(
		"""
		SELECT MONTH(si.posting_date) AS m, si.customer_group AS grp, SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(groups)s
		GROUP BY m, grp
		""",
		{"s": f"{nam}-01-01", "e": until_today(f"{nam}-12-31"), "groups": tuple(groups)},
		as_dict=True,
	)
	for r in rows:
		key = cmap.get(r.grp)
		if key:
			out[(int(r.m), key)] = out.get((int(r.m), key), 0.0) + flt(r.amt)
	return out


def _actual_by_item_group(nam, thang, groups, so=None, key=None):
	"""{item_group: doanh số dòng} cho (nam,thang), tới hôm nay, trong groups (loại opening). so: cộng số hệ thống cũ của kênh `key`."""
	first = getdate(f"{nam}-{thang:02d}-01")
	if so:
		return plus_old(_actual_by_item_group(nam, thang, groups), so.rows(first, get_last_day(first), by="group", channel=key))
	if not groups:
		return {}
	rows = frappe.db.sql(
		"""
		SELECT sii.item_group AS ig, SUM(sii.net_amount) AS amt
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(s)s AND %(e)s
		  AND si.customer_group IN %(groups)s
		GROUP BY sii.item_group
		""",
		{"s": first, "e": until_today(get_last_day(first)), "groups": tuple(groups)},
		as_dict=True,
	)
	return {r.ig: flt(r.amt) for r in rows}


@frappe.whitelist()
def get_target_attainment(nam=None, thang=None, hist=None):
	"""Ma trận target vs actual + đèn. thang=None → 12×3 (grid); có thang → thêm by_item_group.

	hist=1 và có số hệ thống cũ → actual gồm số cũ; mỗi ô (và mỗi dòng by_item_group) thêm ly = doanh số CẢ tháng đó năm trước,
	None khi tháng đó chưa xong hoặc không hệ thống nào đủ số; history {cutover, label, gap: tháng của năm đang xem không đủ số}."""
	_guard()
	return with_history(hist, lambda so: _attainment(nam, thang, so))


def _attainment(nam, thang, so) -> dict:
	today = getdate(nowdate())
	nam, thang = _period(nam, thang)
	roots = _roots()
	r2k = _root_to_key(roots)
	cmap = channel_map()
	all_groups = list(cmap.keys())

	# Targets theo (thang, channel_key).
	tgt = {}
	tfilters = {"nam": nam}
	if thang:
		tfilters["thang"] = str(thang)
	for t in frappe.get_all(
		"Channel Sales Target", filters=tfilters, fields=["thang", "kenh", "chi_tieu_thang", "name"]
	):
		key = r2k.get(t.kenh)
		if key:
			tgt[(int(t.thang), key)] = {"target": flt(t.chi_tieu_thang), "name": t.name}

	actual = _actual_by_month_channel(nam, all_groups, cmap, so)
	ly, ly_gap = {}, []
	if so:
		ly = _actual_by_month_channel(nam - 1, all_groups, cmap, so)
		ly_gap = so.window(f"{nam - 1}-01-01", f"{nam - 1}-12-31")["gap"]

	def has_ly(m) -> bool:
		return bool(so) and f"{nam - 1}-{m:02d}" not in ly_gap and getdate(get_last_day(f"{nam - 1}-{m:02d}-01")) < today

	months = [thang] if thang else list(range(1, 13))
	matrix = []
	for m in months:
		pace = _month_pace(nam, m, today)
		for key in CHANNEL_KEYS:
			target = tgt.get((m, key), {}).get("target")
			act = actual.get((m, key), 0.0)
			row = {
				"thang": m,
				"kenh": key,
				"label": CHANNEL_LABELS[key],
				"target": target,
				"actual": act,
				"attainment_pct": pct(act, target),
				"pace_pct": pace,
				"delta": (act - target) if target is not None else None,
			}
			if so:
				row["ly"] = ly.get((m, key), 0.0) if has_ly(m) else None
			if thang:  # chi tiết theo nhóm hàng cho 1 tháng
				row["by_item_group"] = _item_group_detail(nam, m, key, roots, tgt.get((m, key), {}).get("name"), so, has_ly(m))
			matrix.append(row)

	return {"nam": nam, "thang": thang, "matrix": matrix,
		**({"history": {**so.meta(), "gap": so.window(f"{nam}-01-01", f"{nam}-12-31")["gap"]}} if so else {})}


def _item_group_detail(nam, thang, key, roots, target_name, so=None, has_ly=False):
	"""[{item_group, target, actual, pct}] cho 1 ô (kênh × tháng); so: thêm ly (None khi not has_ly)."""
	from pkd.api.utils import groups_of

	target_items = {}
	if target_name:
		for it in frappe.get_all(
			"Channel Sales Target Item",
			filters={"parent": target_name},
			fields=["item_group", "chi_tieu"],
		):
			target_items[it.item_group] = flt(it.chi_tieu)
	actual_items = _actual_by_item_group(nam, thang, groups_of(key), so, key)
	ly_items = _actual_by_item_group(nam - 1, thang, groups_of(key), so, key) if has_ly else {}
	all_igs = set(target_items) | set(actual_items) | set(ly_items)
	out = []
	for ig in sorted(all_igs, key=lambda g: g or ""):   # dòng hoá đơn không có mã hàng: nhóm trống
		tg = target_items.get(ig)
		ac = actual_items.get(ig, 0.0)
		out.append({"item_group": ig, "target": tg, "actual": ac, "pct": pct(ac, tg),
			**({"ly": ly_items.get(ig, 0.0) if has_ly else None} if so else {})})
	return out
