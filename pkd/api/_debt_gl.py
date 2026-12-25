# -*- coding: utf-8 -*-
"""Công nợ theo GL (port từ npp.api.outstanding — phần helper thuần).

Số dư GL (debit−credit) là nguồn CHUẨN cho "công nợ hiện tại": khoản thu chưa
đối trừ vẫn được tính, tránh cộng dồn outstanding của HĐ cũ đã được bù (cách cũ
làm overdue phình to). Tuổi nợ = phân bổ số dư GL vào các HĐ MỚI NHẤT.
Công nợ GIỮ opening (nợ thật). Không liên quan margin.
"""

from __future__ import annotations

import frappe
from frappe.utils import add_days, date_diff, flt, getdate


def gl_balances(customers) -> dict:
	"""Số dư công nợ GL theo TỪNG khách. customers: list/tuple mã KH."""
	customers = tuple(customers)
	if not customers:
		return {}
	return {r["k"]: flt(r["v"]) for r in frappe.db.sql(
		"SELECT party AS k, COALESCE(SUM(debit-credit),0) AS v FROM `tabGL Entry` "
		"WHERE is_cancelled=0 AND party_type='Customer' AND party IN %s GROUP BY party",
		(customers,), as_dict=True)}


def debtors(groups=None) -> tuple:
	"""Khách có số dư công nợ khác 0. groups: nhóm khách HIỆN TẠI, None = mọi khách. Gồm cả khách đã ngừng (disabled): nợ vẫn là nợ."""
	if groups is not None and not groups:
		return ()
	return tuple(r[0] for r in frappe.db.sql(
		"SELECT gle.party FROM `tabGL Entry` gle JOIN `tabCustomer` c ON c.name=gle.party "
		"WHERE gle.is_cancelled=0 AND gle.party_type='Customer'" + ("" if groups is None else " AND c.customer_group IN %(groups)s")
		+ " GROUP BY gle.party HAVING ABS(SUM(gle.debit-gle.credit)) > 0.5",
		{"groups": tuple(groups or ())}))


def debt_breakdown(balance, invoices, today=None) -> dict:
	"""Phân bổ số dư GL vào các HĐ MỚI NHẤT (đối trừ HĐ cũ trước), chia tuổi nợ
	phần đã phân bổ. invoices: [{posting_date, due_date, outstanding_amount}].
	Trả {overdue, in_term, oldest_days: quá hạn lâu nhất (0 = còn trong hạn), buckets{current,d1_30,d31_60,d61_90,over_90}}."""
	today = today or getdate()
	balance, oldest = flt(balance), 0
	buckets = {"current": 0.0, "d1_30": 0.0, "d31_60": 0.0, "d61_90": 0.0, "over_90": 0.0}
	if balance > 0:
		remaining = balance
		for inv in sorted(invoices, key=lambda x: getdate(x["posting_date"]), reverse=True):
			if remaining <= 0:
				break
			out = flt(inv.get("outstanding_amount"))
			if out <= 0:
				continue
			alloc = out if out <= remaining else remaining
			remaining -= alloc
			due = getdate(inv["due_date"]) if inv.get("due_date") else add_days(getdate(inv["posting_date"]), 30)
			age = date_diff(today, due)
			oldest = max(oldest, age)
			if age <= 0:
				buckets["current"] += alloc
			elif age <= 30:
				buckets["d1_30"] += alloc
			elif age <= 60:
				buckets["d31_60"] += alloc
			elif age <= 90:
				buckets["d61_90"] += alloc
			else:
				buckets["over_90"] += alloc
	in_term = buckets["current"]
	return {"overdue": max(0.0, balance - in_term), "in_term": in_term, "oldest_days": oldest, "buckets": buckets}


def channel_debt(customers, today=None) -> dict:
	"""{customer: {balance, overdue, in_term, oldest_days, buckets, unmatched}} — công nợ GL + tuổi nợ cho 1 nhóm khách. Nguồn DUY NHẤT
	cho công nợ trên /kd: một khách ra một số ở mọi màn. unmatched: tiền khách đã trả (hay được giảm) mà chưa gắn vào hoá đơn nào —
	cộng "còn nợ" của từng hoá đơn thì lớn hơn balance đúng ngần này."""
	today = today or getdate()
	customers = tuple(customers)
	if not customers:
		return {}
	bal = gl_balances(customers)
	inv_by: dict = {}
	for r in frappe.db.sql(
		"SELECT customer, posting_date, due_date, outstanding_amount FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND outstanding_amount>0 ORDER BY posting_date DESC, name DESC",
		(customers,), as_dict=True):
		inv_by.setdefault(r["customer"], []).append(r)
	out = {}
	for c in customers:
		b, invoices = bal.get(c, 0.0), inv_by.get(c, [])
		out[c] = {"balance": b, **debt_breakdown(b, invoices, today),
			"unmatched": max(0.0, sum(flt(x["outstanding_amount"]) for x in invoices) - b)}
	return out


def aging(debts: dict) -> dict:
	"""Gộp channel_debt() của nhiều khách. total = số dư sổ cái, đã trừ khách trả trước (advance); unknown = phần nợ không ứng với hoá đơn
	nào còn nợ (nợ ghi bằng bút toán). current + d1_30 + d31_60 + d61_90 + d90p + unknown − advance = total."""
	rows = list(debts.values())
	out = {to: sum(v["buckets"][k] for v in rows) for to, k in (("current", "current"), ("d1_30", "d1_30"), ("d31_60", "d31_60"),
		("d61_90", "d61_90"), ("d90p", "over_90"))}
	unknown = sum(max(0.0, v["balance"]) - sum(v["buckets"].values()) for v in rows)
	return {**out, "total": sum(v["balance"] for v in rows), "unknown": unknown if unknown > 0.5 else 0.0,
		"advance": sum(max(0.0, -v["balance"]) for v in rows)}
