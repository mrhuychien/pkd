# -*- coding: utf-8 -*-
"""debt.get_debt_aging — công nợ & aging (blueprint Mục 8, luật #4).

Công nợ theo sổ cái (_debt_gl), GIỮ opening (nợ thật); kênh = nhóm khách hiện tại.
DSO = dso(), một cách tính cho mọi màn (doanh số loại opening). Không margin.
hist=1 (xem _history): doanh số 12 tháng gồm cả tháng của hệ thống cũ — ERPNext mới chạy vài tháng thì thiếu nó DSO phồng lên.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, flt, getdate, nowdate

from pkd.api._debt_gl import aging, group_debt, owes
from pkd.api._history import with_history
from pkd.api._metrics import customer_names
from pkd.api.utils import CHANNEL_KEYS, CHANNEL_KEYS_EXT, CHANNEL_LABELS, _guard, channel_map, groups_of


def dso(owed, today, so=None, channel=None, customer=None) -> float | None:
	"""Số ngày thu tiền = nợ ÷ doanh số bình quân một ngày của 12 tháng gần nhất, mọi màn dùng chung.

	Doanh số là của ĐÚNG những khách đang được tính nợ, như _debt_gl: channel (khoá kênh hay danh sách khoá) = khách HIỆN thuộc kênh, kể cả
	đã ngừng, hoá đơn ghi nhóm nào cũng tính; customer = một khách; cả hai bỏ trống = cả công ty. so: 12 tháng lịch, gồm số hệ thống cũ.
	None: khách trả trước nhiều hơn nợ, chưa bán gì trong 12 tháng, hay có tháng thiếu số."""
	join, cond, params, old = "", "", {}, {}
	if customer:
		cond, params, old = "AND si.customer = %(who)s", {"who": customer}, {"customers": [customer]}
	elif channel:
		keys = [channel] if isinstance(channel, str) else list(channel)
		join, cond = "JOIN `tabCustomer` c ON c.name = si.customer", "AND c.customer_group IN %(who)s"
		params, old = {"who": tuple(g for k in keys for g in groups_of(k)) or ("__none__",)}, {"channel": keys, "mode": "current"}

	def sold(start, end) -> float:
		return flt(frappe.db.sql(
			f"""
			SELECT SUM(si.net_total) FROM `tabSales Invoice` si {join}
			WHERE si.docstatus = 1 AND IFNULL(si.is_opening, 'No') != 'Yes' AND si.posting_date BETWEEN %(start)s AND %(end)s {cond}
			""",
			{**params, "start": start, "end": end},
		)[0][0])

	revenue, days = so.revenue_12m(sold, today, **old) if so else (sold(add_months(getdate(today), -12), today), 365)
	return round(owed / revenue * days, 1) if owed > -0.5 and revenue and revenue > 0 else None


def top_debtors(debts, limit=20) -> list[dict]:
	"""Khách nợ nhiều nhất trong channel_debt(): [{customer, customer_name, outstanding, oldest_days, route}]. oldest_days: 0 = còn trong
	hạn, None = nợ không ứng với hoá đơn nào nên không biết."""
	rows = sorted(((k, v) for k, v in debts.items() if owes(v["balance"])), key=lambda x: (-x[1]["balance"], x[0]))[:limit]
	names = customer_names([k for k, _ in rows])
	return [
		{
			"customer": k,
			"customer_name": names.get(k) or k,
			"outstanding": v["balance"],
			"oldest_days": v["oldest_days"] or (None if owes(v["overdue"]) else 0),
			"route": f"/khach/{k}",
		}
		for k, v in rows
	]


@frappe.whitelist()
def get_debt_aging(channel=None, hist=None):
	"""Aging buckets + theo kênh + top khách nợ + DSO. channel=None → toàn phòng."""
	_guard()
	return with_history(hist, lambda so: _debt_aging(channel, so))


def _debt_aging(channel, so) -> dict:
	today, cmap = getdate(nowdate()), channel_map()
	every = group_debt(list(cmap), today)
	of = {k: {c: v for c, v in every.items() if cmap.get(v["group"]) == k} for k in CHANNEL_KEYS_EXT}
	debts = of.get(channel, {}) if channel else every
	buckets = aging(debts)
	return {
		"buckets": buckets,
		"by_channel": [{"key": k, "label": CHANNEL_LABELS[k], **b, "dso": dso(b["total"], today, so, channel=k)}
			for k in CHANNEL_KEYS for b in (aging(of[k]),)],
		"top": top_debtors(debts, 20),
		"dso": dso(buckets["total"], today, so, channel=channel or CHANNEL_KEYS_EXT),
		**({"history": so.meta()} if so else {}),
	}
