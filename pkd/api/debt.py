# -*- coding: utf-8 -*-
"""debt.get_debt_aging — công nợ & aging (blueprint Mục 8, luật #4).

Công nợ theo sổ cái (_debt_gl), GIỮ opening (nợ thật); kênh = nhóm khách hiện tại.
DSO = nợ / doanh số 12 tháng × 365 (doanh số loại opening). Không margin.
hist=1 (xem _history): doanh số 12 tháng gồm cả tháng của hệ thống cũ — ERPNext mới chạy vài tháng thì thiếu nó DSO phồng lên.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_months, flt, getdate, nowdate

from pkd.api._debt_gl import aging, channel_debt, debtors
from pkd.api._history import with_history
from pkd.api._metrics import customer_names
from pkd.api.utils import CHANNEL_KEYS, CHANNEL_KEYS_EXT, CHANNEL_LABELS, _guard, channel_map, groups_of


def _rev_12m(groups, today, start=None) -> float:
	"""Doanh số 12 tháng gần nhất (loại opening) — cho DSO. start: mốc đầu khác "hôm nay − 12 tháng"."""
	if not groups:
		return 0.0
	row = frappe.db.sql(
		"""
		SELECT SUM(si.net_total) AS amt
		FROM `tabSales Invoice` si
		WHERE si.docstatus = 1
		  AND IFNULL(si.is_opening, 'No') != 'Yes'
		  AND si.posting_date BETWEEN %(start)s AND %(today)s
		  AND si.customer_group IN %(groups)s
		""",
		{"start": start or add_months(getdate(today), -12), "today": today, "groups": tuple(groups)},
		as_dict=True,
	)[0]
	return flt(row.amt)


def _dso(total_debt, rev12, days=365):
	return round(total_debt / rev12 * days, 1) if rev12 else None


def channel_dso(total_debt, channel, today, so=None):
	"""DSO của một kênh (None = mọi kênh cấu hình). so: 12 tháng lịch, gồm số hệ thống cũ."""
	groups = groups_of(channel) if channel else list(channel_map())
	if not so:
		return _dso(total_debt, _rev_12m(groups, today))
	return _dso(total_debt, *so.revenue_12m(lambda start, end: _rev_12m(groups, end, start), today,
		channel=channel or list(CHANNEL_KEYS_EXT)))


def top_debtors(debts, limit=20) -> list[dict]:
	"""Khách nợ nhiều nhất trong channel_debt(): [{customer, customer_name, outstanding, oldest_days, route}]. oldest_days: 0 = còn trong
	hạn, None = nợ không ứng với hoá đơn nào nên không biết."""
	rows = sorted(((k, v) for k, v in debts.items() if v["balance"] > 0.5), key=lambda x: (-x[1]["balance"], x[0]))[:limit]
	names = customer_names([k for k, _ in rows])
	return [
		{
			"customer": k,
			"customer_name": names.get(k) or k,
			"outstanding": v["balance"],
			"oldest_days": v["oldest_days"] or (None if v["overdue"] > 0.5 else 0),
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
	today = getdate(nowdate())
	cmap = channel_map()
	all_groups = list(cmap.keys())
	debts = channel_debt(debtors(groups_of(channel) if channel else all_groups), today)
	buckets = aging(debts)
	dso = channel_dso(buckets["total"], channel, today, so)

	by_channel = []
	for k in CHANNEL_KEYS:
		b = aging(channel_debt(debtors(groups_of(k)), today))
		by_channel.append(
			{"key": k, "label": CHANNEL_LABELS[k], **b, "dso": channel_dso(b["total"], k, today, so)}
		)

	return {
		"buckets": buckets,
		"by_channel": by_channel,
		"top": top_debtors(debts, 20),
		"dso": dso,
		**({"history": so.meta()} if so else {}),
	}
