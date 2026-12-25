# -*- coding: utf-8 -*-
"""actions.get_action_queues — 5 hàng đợi hành động "hôm nay làm gì" (Mục 8).

qua_nhip (NPP quá nhịp tái đặt) · no_31_60 (nợ mới vào 31–60, mọi kênh) ·
rot_segment (NPP rớt phân khúc) · mt_im_lang (chuỗi MT im lặng) ·
thieu_sku (NPP thiếu SKU mix). Mỗi item có route để tap → drill-down khách.
Hàng đợi của một kênh = khách HIỆN thuộc kênh và đang dùng, mua dưới nhóm khách nào cũng tính: khách đã chuyển sang kênh khác,
đã ngừng dùng thì không bị kênh cũ báo quá nhịp. Doanh số loại opening; công nợ giữ opening. Không margin.
hist=1 (xem _history): phân khúc tính cả lần mua ở hệ thống cũ — khách quen không bị coi là "Mới".
"""

from __future__ import annotations

import frappe
from frappe.utils import add_days, get_first_day, getdate, nowdate

from pkd.api._debt_gl import group_debt, owes
from pkd.api._history import with_history
from pkd.api._metrics import (
	SEGMENT_RANK,
	customer_names,
	customers_in_groups,
	order_stats,
	segment_map,
	sku_group_count,
)
from pkd.api.utils import _guard, days_text, get_settings, groups_of

# Metadata hiển thị mỗi queue.
QUEUE_META = {
	"qua_nhip": {"label": "Quá nhịp tái đặt (NPP)", "channel": "npp"},
	"no_31_60": {"label": "Nợ mới vào 31–60 ngày", "channel": "all"},
	"rot_segment": {"label": "Rớt phân khúc (NPP)", "channel": "npp"},
	"mt_im_lang": {"label": "Chuỗi MT im lặng", "channel": "mt"},
	"thieu_sku": {"label": "Mua ít nhóm hàng trong 90 ngày (NPP)", "channel": "npp"},
}

QUEUE_ORDER = ["qua_nhip", "no_31_60", "rot_segment", "mt_im_lang", "thieu_sku"]


def _route(customer: str) -> str:
	return f"/khach/{customer}"


def _q_qua_nhip(stats) -> list[dict]:
	"""NPP nghỉ lâu hơn nhịp đặt hàng × hệ số quá nhịp (cần ≥2 lần mua để có nhịp)."""
	items = [
		{"customer": cust, "metric": f"nhịp {days_text(s['avg_cycle'])}", "value": int(s["days_since"]), "route": _route(cust)}
		for cust, s in stats.items() if s["late"]
	]
	items.sort(key=lambda x: (-x["value"], x["customer"]))
	return items


def _q_no_31_60(debts) -> list[dict]:
	"""Mọi kênh: khách có nợ trong bucket 31–60 ngày (sổ cái, giữ opening, kể cả khách đã ngừng), sort tiền."""
	items = [
		{"customer": c, "metric": "₫ nợ 31–60 ngày", "value": v["buckets"]["d31_60"], "route": _route(c)}
		for c, v in debts.items()
		if owes(v["buckets"]["d31_60"])
	]
	items.sort(key=lambda x: (-x["value"], x["customer"]))
	return items


def _q_rot_segment(npp, stats, today, so=None) -> list[dict]:
	"""NPP: segment hôm nay xấu hơn segment đầu tháng (anchor)."""
	seg_now = segment_map(npp, today, so, stats)
	seg_anchor = segment_map(npp, get_first_day(today), so)
	items = []
	for cust, now_seg in seg_now.items():
		from_seg = seg_anchor.get(cust)
		if not from_seg:
			continue
		drop = SEGMENT_RANK.get(now_seg, 0) - SEGMENT_RANK.get(from_seg, 0)
		if drop > 0:
			items.append(
				{
					"customer": cust,
					"metric": f"{from_seg} → {now_seg}",
					"value": drop,
					"route": _route(cust),
				}
			)
	items.sort(key=lambda x: (-x["value"], x["customer"]))
	return items


def _q_mt_im_lang(settings, stats) -> list[dict]:
	"""MT: chuỗi từng mua nhưng im lặng ≥ mt_ngay_im_lang ngày."""
	threshold = int(settings.mt_ngay_im_lang or 30)
	items = [
		{
			"customer": cust,
			"metric": "ngày im lặng",
			"value": int(s["days_since"]),
			"route": _route(cust),
		}
		for cust, s in stats.items()
		if s["days_since"] >= threshold
	]
	items.sort(key=lambda x: (-x["value"], x["customer"]))
	return items


def _q_thieu_sku(npp, settings, today) -> list[dict]:
	"""NPP đang hoạt động (90d) nhưng số nhóm hàng < sku_toi_thieu."""
	min_sku = int(settings.sku_toi_thieu or 3)
	items = [
		{
			"customer": cust,
			"metric": f"{n}/{min_sku} nhóm",
			"value": n,
			"route": _route(cust),
		}
		for cust, n in sku_group_count(npp, 90, today).items()
		if n < min_sku
	]
	items.sort(key=lambda x: (x["value"], x["customer"]))  # ít nhóm nhất lên đầu
	return items


def _compute_queues(channel: str | None, limit: int, so=None, debts=None) -> list[dict]:
	"""Tính 5 queue: count = đủ số khách, items = `limit` khách đầu. channel=None → tất cả; else lọc theo kênh (+ 'all').
	debts: group_debt() của ít nhất ba kênh, đã có sẵn."""
	settings = get_settings()
	today = getdate(nowdate())
	all_groups = groups_of("npp") + groups_of("mt") + groups_of("dulich")
	debts = group_debt(all_groups, today) if debts is None else {c: v for c, v in debts.items() if v["group"] in all_groups}
	npp, mt = ([c.name for c in customers_in_groups(groups_of(k))] for k in ("npp", "mt"))
	stats = order_stats(npp, today)

	raw = {
		"qua_nhip": _q_qua_nhip(stats),
		"no_31_60": _q_no_31_60(debts),
		"rot_segment": _q_rot_segment(npp, stats, today, so),
		"mt_im_lang": _q_mt_im_lang(settings, order_stats(mt, today)),
		"thieu_sku": _q_thieu_sku(npp, settings, today),
	}
	counts = {qid: len(items) for qid, items in raw.items()}
	raw = {qid: items[:limit] for qid, items in raw.items()}

	# Enrich customer_name 1 query IN cho toàn bộ item.
	all_custs = [it["customer"] for items in raw.values() for it in items]
	names = customer_names(all_custs)

	queues = []
	for qid in QUEUE_ORDER:
		meta = QUEUE_META[qid]
		if channel and meta["channel"] not in (channel, "all"):
			continue
		items = raw[qid]
		for it in items:
			it["customer_name"] = names.get(it["customer"]) or it["customer"]
		queues.append(
			{
				"id": qid,
				"label": meta["label"],
				"channel": meta["channel"],
				"count": counts[qid],
				"items": items,
				# 90 ngày qua còn tháng của hệ thống cũ, mà nhóm hàng của từng khách chỉ đếm trên hoá đơn
				**({"erp_only": so.meta()["label"]} if so and qid == "thieu_sku" and so.touches(add_days(today, -90), today) else {}),
			}
		)
	return queues


def queue_counts(channel: str | None = None, so=None, debts=None) -> dict:
	"""{queue_id: count} — dùng cho badge Tổng quan (overview.action_counts)."""
	return {q["id"]: q["count"] for q in _compute_queues(channel, limit=0, so=so, debts=debts)}


@frappe.whitelist()
def get_action_queues(channel=None, hist=None):
	"""5 hàng đợi hành động, mỗi queue tối đa 50 item (count = đủ số khách); item có route để drill-down. hist=1: erp_only = nhãn mốc
	("T4/2026") khi hàng đợi chỉ tính được hoá đơn trên ERPNext, sau mốc đó."""
	_guard()
	return with_history(hist, lambda so: {"queues": _compute_queues(channel, limit=50, so=so)})
