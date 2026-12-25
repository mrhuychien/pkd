# -*- coding: utf-8 -*-
"""overview.get_overview — Tổng quan toàn phòng (blueprint Mục 8).

Doanh số: docstatus=1 + loại is_opening. Công nợ (aging): sổ cái (_debt_gl), giữ opening.
So kỳ period-aligned. Attribution theo si.customer_group. Không margin/COGS.
hist=1 (xem _history): tham chiếu CẢ tháng này năm trước (số hệ thống cũ chỉ có theo tháng) và DSO trên đủ 12 tháng.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, flt, get_first_day, get_last_day, getdate

from pkd.api._debt_gl import aging, group_debt
from pkd.api._history import growth, month_label, reached, with_history, year_before
from pkd.api.debt import dso
from pkd.api.utils import (
	BOX_UOMS,
	CHANNEL_KEYS,
	CHANNEL_KEYS_EXT,
	CHANNEL_LABELS,
	_guard,
	channel_map,
	get_settings,
	growth_pct,
	iso,
	pace_pct,
	pct,
	period_mtd,
	run_rate,
	shift_period,
	tet_banner_info,
)


# ─── Helper truy vấn ─────────────────────────────────────────────────────────
def _rev_split_by_group(start, end) -> tuple[dict, dict]:
	"""({group: BÁN RA}, {group: TRẢ VỀ âm}) — net_total TRƯỚC thuế, tách is_return,
	quét TOÀN BỘ Sales Invoice (loại opening). Cùng gốc số với ô tháng Kinh doanh chung."""
	rows = frappe.db.sql(
		"""
		SELECT si.customer_group AS grp,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN 0 ELSE si.net_total END), 0) AS gross,
		       COALESCE(SUM(CASE WHEN si.is_return = 1 THEN si.net_total ELSE 0 END), 0) AS ret
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(start)s AND %(end)s
		GROUP BY si.customer_group
		""",
		{"start": start, "end": end},
		as_dict=True,
	)
	return {r.grp: flt(r.gross) for r in rows}, {r.grp: flt(r.ret) for r in rows}


def _rev_by_group(start, end) -> dict:
	"""{customer_group: THỰC BÁN net (bán ra + trả về)} — giữ cho code dùng net."""
	gross, ret = _rev_split_by_group(start, end)
	return {k: gross.get(k, 0.0) + ret.get(k, 0.0) for k in set(gross) | set(ret)}


def _boxes_by_group(start, end) -> dict:
	"""{customer_group: sản lượng thùng} — sii.qty WHERE uom IN BOX_UOMS (luật #4)."""
	rows = frappe.db.sql(
		"""
		SELECT si.customer_group AS grp, SUM(sii.qty) AS boxes
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(start)s AND %(end)s
		  AND sii.uom IN %(uoms)s
		GROUP BY si.customer_group
		""",
		{"start": start, "end": end, "uoms": tuple(BOX_UOMS)},
		as_dict=True,
	)
	return {r.grp: flt(r.boxes) for r in rows}


def _to_channels(by_group: dict, cmap: dict) -> dict:
	"""Gộp {group: value} → {channel_key: value} qua channel_map.

	Đủ mọi kênh cấu hình (kể cả Showroom) + bucket "khac" cho group ngoài
	các cây (và hoá đơn không có customer_group)."""
	out = {k: 0.0 for k in (*CHANNEL_KEYS_EXT, "khac")}
	for grp, val in by_group.items():
		out[cmap.get(grp) or "khac"] += flt(val)
	return out


def _targets_by_channel(nam: int, thang: int) -> dict:
	"""{channel_key: chỉ tiêu tháng} từ Channel Sales Target (kenh lưu root group)."""
	settings = get_settings()
	root_to_key = {
		settings.kenh_npp: "npp",
		settings.kenh_mt: "mt",
		settings.kenh_dulich: "dulich",
		settings.get("kenh_showroom"): "showroom",
	}
	root_to_key.pop(None, None)
	out = {k: 0.0 for k in CHANNEL_KEYS_EXT}
	for t in frappe.get_all(
		"Channel Sales Target",
		filters={"nam": nam, "thang": str(thang)},
		fields=["kenh", "chi_tieu_thang"],
	):
		key = root_to_key.get(t.kenh)
		if key:
			out[key] += flt(t.chi_tieu_thang)
	return out


def _mix_item_group(start, end, limit: int = 10) -> tuple:
	"""(top nhóm hàng theo thực bán + "Khác", nhóm chưa gồm {count, amount} | None) trong kỳ — TOÀN BỘ Sales Invoice (không lọc theo cây
	kênh, kẻo rớt hoá đơn ngoài cây). Biểu đồ tròn vẽ số âm thành lát dương, nên nhóm trả nhiều hơn bán không có mặt; phần còn lại mà
	âm thì trả riêng, không gọi là "Khác"."""
	rows = frappe.db.sql(
		"""
		SELECT sii.item_group AS item_group, SUM(sii.net_amount) AS amount
		FROM `tabSales Invoice Item` sii
		JOIN `tabSales Invoice` si ON si.name = sii.parent
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(start)s AND %(end)s
		GROUP BY sii.item_group
		ORDER BY amount DESC, sii.item_group
		""",
		{"start": start, "end": end},
		as_dict=True,
	)
	total = sum(flt(r.amount) for r in rows)
	top = [r for r in rows if flt(r.amount) > 0][:limit]
	out = [
		{"item_group": r.item_group, "amount": flt(r.amount), "pct": pct(r.amount, total)}
		for r in top
	]
	rest = total - sum(flt(r.amount) for r in top)
	if len(rows) == len(top):
		return out, None
	if rest > 0:
		return [*out, {"item_group": "Khác", "amount": flt(rest), "pct": pct(rest, total)}], None
	return out, {"count": len(rows) - len(top), "amount": flt(rest)}


def _invoices_buyers(start, end) -> dict:
	"""Số hoá đơn bán + số khách mua trong kỳ — TOÀN BỘ Sales Invoice (loại opening). Trả hàng không phải mua."""
	row = frappe.db.sql(
		"""
		SELECT COUNT(*) AS invoices, COUNT(DISTINCT si.customer) AS buyers
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND IFNULL(si.is_return, 0) = 0
		  AND si.posting_date BETWEEN %(start)s AND %(end)s
		""",
		{"start": start, "end": end},
		as_dict=True,
	)[0]
	return {"invoices": row.invoices or 0, "buyers": row.buyers or 0}


def _gross_by_channel(start, end, cmap, so=None) -> dict | None:
	"""{kênh: bán ra} của [start, end]. so: cộng số hệ thống cũ; None khi cửa sổ cắt ngang một tháng của hệ thống cũ (chỉ có
	số cả tháng) hay có tháng thiếu số → không đem so được."""
	out = _to_channels(_rev_split_by_group(start, end)[0], cmap)
	if so:
		w = so.window(start, end, by="channel")
		if not w["ok"]:
			return None
		for k, v in w["rows"].items():
			out[k] += v["gross"]
	return out


# ─── API ─────────────────────────────────────────────────────────────────────
@frappe.whitelist()
def get_overview(hist=None):
	"""Tổng quan: period, total, channels[], mix nhóm hàng (mix_rest: xem _mix_item_group), aging, action_counts.

	Doanh số đầu màn là BÁN RA; attainment_pct = THỰC BÁN ÷ chỉ tiêu. total: target, target_net (thực bán đem chia), target_channels
	(tên các kênh có chỉ tiêu) chỉ tính các kênh có đặt chỉ tiêu tháng này.

	hist=1 và có số hệ thống cũ → thêm history và ly_month ở total + từng kênh: CẢ tháng này của năm trước {label "T12/2025",
	gross, reached_pct: bán ra đến nay bằng bao nhiêu % của nó} | None khi thiếu số. growth_pct / yoy_pct (cùng số ngày) = None
	khi kỳ đem so nằm trong tháng của hệ thống cũ, trừ ngày cuối tháng: so được cả tháng."""
	_guard()
	return with_history(hist, _overview)


def _overview(so) -> dict:
	period = period_mtd()
	prev = shift_period(period, 1)
	yoy = shift_period(period, 12)
	cmap = channel_map()

	# Doanh số theo group cho 4 mốc + thùng. Headline = BÁN RA (gross, chưa trừ
	# trả về) — CÙNG GỐC với ô "bán ra theo tháng" của Kinh doanh chung để 2 số
	# khớp nhau; trả về/thực bán trả kèm để hiển thị phụ.
	g_mtd, r_mtd = _rev_split_by_group(period["start"], period["end"])
	ch_mtd = _to_channels(g_mtd, cmap)
	ch_ret = _to_channels(r_mtd, cmap)
	ch_prev = _gross_by_channel(prev["start"], prev["end"], cmap, so)
	ch_yoy = _gross_by_channel(yoy["start"], year_before(period["end"]) if so else yoy["end"], cmap, so)
	ly_start = getdate(get_first_day(yoy["start"]))
	ch_ly = _gross_by_channel(ly_start, getdate(get_last_day(ly_start)), cmap, so) if so else None
	ch_today = _to_channels(_rev_split_by_group(period["end"], period["end"])[0], cmap)
	ch_boxes = _to_channels(_boxes_by_group(period["start"], period["end"]), cmap)

	# Như màn Chỉ tiêu và Giám sát. Không lấy hàng bán của kênh chưa có chỉ tiêu để bù cho kênh khác.
	targets = _targets_by_channel(period["end"].year, period["end"].month)
	aimed = [k for k in CHANNEL_KEYS_EXT if targets.get(k)]
	target_net = sum(ch_mtd[k] + ch_ret[k] for k in aimed)

	def versus(cur, pick) -> dict:
		"""So bán ra tháng này với kỳ trước; pick(theo kênh) = số của dòng đang tính."""
		p, y = pick(ch_prev), pick(ch_yoy)
		if not so:
			return {"growth_pct": growth_pct(cur, p), "yoy_pct": growth_pct(cur, y)}
		ly = pick(ch_ly)
		return {"growth_pct": growth(cur, p), "yoy_pct": growth(cur, y),
			"ly_month": None if ly is None else {"label": month_label(ly_start), "gross": ly, "reached_pct": reached(cur, ly)}}

	channels = []
	# 3 kênh chính + Showroom + Khác — kênh phụ chỉ so sánh chung, không view riêng.
	for k in (*CHANNEL_KEYS_EXT, "khac"):
		tgt = targets.get(k) or 0  # khac/showroom chưa đặt chỉ tiêu → 0
		channels.append(
			{
				"key": k,
				"label": CHANNEL_LABELS[k],
				"mtd": ch_mtd[k],                          # bán ra (cùng gốc toàn phòng)
				"returns_mtd": ch_ret[k],
				"net_mtd": ch_mtd[k] + ch_ret[k],
				**versus(ch_mtd[k], lambda by_ch, k=k: by_ch and by_ch[k]),
				"run_rate": run_rate(ch_mtd[k], period),
				"target": tgt,
				"attainment_pct": pct(ch_mtd[k] + ch_ret[k], tgt),
				"boxes_mtd": ch_boxes[k],
			}
		)

	total_mtd = sum(ch_mtd.values())
	total_prev = sum(ch_prev.values()) if ch_prev else None
	total_today = sum(ch_today.values())
	total_target = sum(targets[k] for k in aimed)
	ib = _invoices_buyers(period["start"], period["end"])

	total_returns = sum(ch_ret.values())
	total = {
		"today": total_today,
		"mtd": total_mtd,                       # BÁN RA — khớp ô tháng Kinh doanh chung
		"returns_mtd": total_returns,           # trả về (âm)
		"net_mtd": total_mtd + total_returns,   # thực bán
		"prev_mtd": total_prev,
		**versus(total_mtd, lambda by_ch: by_ch and sum(by_ch.values())),
		"run_rate": run_rate(total_mtd, period),
		"target": total_target,
		"attainment_pct": pct(target_net, total_target),
		"target_net": target_net,
		"target_channels": [CHANNEL_LABELS[k] for k in aimed],
		"invoices": ib["invoices"],
		"buyers": ib["buyers"],
	}

	# Hàng đợi hành động — P0 chỉ count (đầy đủ items ở P1).
	from pkd.api.actions import queue_counts

	debts = group_debt(None, period["end"])   # mọi khách, đọc sổ cái một lần
	action_counts = queue_counts(so=so, debts=debts)
	owed = aging(debts)
	mix, mix_rest = _mix_item_group(period["start"], period["end"])

	return {
		"period": {
			"start": iso(period["start"]),
			"end": iso(period["end"]),
			"days_passed": period["days_passed"],
			"days_total": period["days_total"],
			"pace_pct": pace_pct(period),
		},
		"total": total,
		"channels": channels,
		"mix_item_group": mix,
		"mix_rest": mix_rest,
		"aging_total": {**owed, "dso": dso(owed["total"], period["end"], so)},
		"action_counts": action_counts,
		"tet": tet_banner_info(period["end"], int(get_settings().tet_cua_so_ngay or 150)),
		**({"history": so.meta()} if so else {}),
	}
