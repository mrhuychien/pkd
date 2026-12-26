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

MIN_DEBT = 1000   # đồng


def owes(amount) -> bool:
	"""Có đáng gọi là còn nợ / quá hạn không: dưới MIN_DEBT chỉ là tiền lẻ làm tròn, không gọi thu nợ. Tổng tiền vẫn cộng đủ."""
	return flt(amount) >= MIN_DEBT


def gl_balances(customers) -> dict:
	"""Số dư công nợ GL theo TỪNG khách. customers: list/tuple mã KH."""
	customers = tuple(customers)
	if not customers:
		return {}
	return {r["k"]: flt(r["v"]) for r in frappe.db.sql(
		"SELECT party AS k, COALESCE(SUM(debit-credit),0) AS v FROM `tabGL Entry` "
		"WHERE is_cancelled=0 AND party_type='Customer' AND party IN %s GROUP BY party",
		(customers,), as_dict=True)}


def group_balances(groups=None) -> dict:
	"""{khách: (số dư khác 0, nhóm khách)} của khách HIỆN thuộc `groups`, None = mọi khách. Gồm cả khách đã ngừng (disabled): nợ vẫn là
	nợ."""
	if groups is not None and not groups:
		return {}
	return {r[0]: (flt(r[2]), r[1]) for r in frappe.db.sql(
		"SELECT gle.party, c.customer_group, SUM(gle.debit-gle.credit) FROM `tabGL Entry` gle JOIN `tabCustomer` c ON c.name=gle.party "
		"WHERE gle.is_cancelled=0 AND gle.party_type='Customer'" + ("" if groups is None else " AND c.customer_group IN %(groups)s")
		+ " GROUP BY gle.party, c.customer_group HAVING ABS(SUM(gle.debit-gle.credit)) > 0.5",
		{"groups": tuple(groups or ())})}


def allocate(balance, invoices, today=None) -> list[dict]:
	"""Số dư GL nằm ở những hoá đơn nào: phân bổ vào các HĐ MỚI NHẤT (đối trừ HĐ cũ trước). invoices: [{posting_date, due_date,
	outstanding_amount, …}]. Trả các HĐ còn nợ, mới nhất trước, mỗi HĐ thêm owed: phần còn nợ; due: hạn trả, không ghi thì 30 ngày từ ngày
	HĐ (assumed); days: số ngày quá hạn, ≤ 0 = còn trong hạn."""
	today, remaining, out = today or getdate(), flt(balance), []
	for inv in sorted(invoices, key=lambda x: getdate(x["posting_date"]), reverse=True):
		if remaining < 0.5:   # hết, hoặc chỉ còn phần lẻ do trừ số thực
			break
		owed = min(flt(inv.get("outstanding_amount")), remaining)
		if owed <= 0:
			continue
		remaining -= owed
		due = getdate(inv["due_date"]) if inv.get("due_date") else getdate(add_days(getdate(inv["posting_date"]), 30))
		out.append({**inv, "owed": owed, "due": due, "assumed": not inv.get("due_date"), "days": date_diff(today, due)})
	return out


def _bucket(days) -> str:
	return "current" if days <= 0 else "d1_30" if days <= 30 else "d31_60" if days <= 60 else "d61_90" if days <= 90 else "over_90"


def debt_breakdown(balance, invoices, today=None) -> dict:
	"""Chia tuổi nợ phần số dư GL đã phân bổ vào hoá đơn (allocate).
	Trả {overdue, in_term, oldest_days: quá hạn lâu nhất (0 = còn trong hạn), buckets{current,d1_30,d31_60,d61_90,over_90}}."""
	balance, parts = flt(balance), allocate(balance, invoices, today)
	buckets = {"current": 0.0, "d1_30": 0.0, "d31_60": 0.0, "d61_90": 0.0, "over_90": 0.0}
	for inv in parts:
		buckets[_bucket(inv["days"])] += inv["owed"]
	in_term = buckets["current"]
	overdue = balance - in_term
	# Tờ chỉ còn tiền lẻ thì không kể, trừ khi tờ quá hạn nào cũng lẻ mà cộng lại đủ gọi là nợ.
	late = [inv for inv in parts if inv["days"] > 0]
	late = [inv for inv in late if owes(inv["owed"])] or (late if owes(sum(inv["owed"] for inv in late)) else [])
	return {"overdue": overdue if overdue >= 0.5 else 0.0, "in_term": in_term, "oldest_days": max((inv["days"] for inv in late), default=0),
		"buckets": buckets}


def open_invoices(customers) -> dict:
	"""{khách: [hoá đơn mà trên chứng từ còn nợ, mới nhất trước]}. Khách trả rồi mà chưa gắn vào hoá đơn thì hoá đơn đó vẫn ở đây.
	Số trả về tính bằng đồng như sổ cái: hoá đơn ngoại tệ đổi theo tỷ giá ghi trên hoá đơn; outstanding_amount ghi bằng tiền của tài khoản
	phải thu, tài khoản tiền đồng thì đã là đồng."""
	out: dict = {}
	rate = "COALESCE(NULLIF(conversion_rate, 0), 1)"
	for r in frappe.db.sql(
		f"SELECT customer, name, posting_date, due_date, grand_total * {rate} AS grand_total, "
		f"outstanding_amount * IF(party_account_currency=currency, {rate}, 1) AS outstanding_amount FROM `tabSales Invoice` "
		"WHERE docstatus=1 AND customer IN %s AND outstanding_amount>0 ORDER BY posting_date DESC, name DESC",
		(tuple(customers),), as_dict=True):
		out.setdefault(r["customer"], []).append(r)
	return out


def _debts(balances: dict, today=None) -> dict:
	today = today or getdate()
	if not balances:
		return {}
	inv_by = open_invoices(balances)
	out = {}
	for c, b in balances.items():
		invoices = inv_by.get(c, [])
		out[c] = {"balance": b, **debt_breakdown(b, invoices, today),
			"unmatched": max(0.0, sum(flt(x["outstanding_amount"]) for x in invoices) - b)}
	return out


def channel_debt(customers, today=None) -> dict:
	"""{customer: {balance, overdue, in_term, oldest_days, buckets, unmatched}} — công nợ GL + tuổi nợ của đúng các khách này. Nguồn DUY
	NHẤT cho công nợ trên /kd: một khách ra một số ở mọi màn. unmatched: tiền khách đã trả (hay được giảm) mà chưa gắn vào hoá đơn nào —
	cộng "còn nợ" của từng hoá đơn thì lớn hơn balance đúng ngần này."""
	bal = gl_balances(customers)
	return _debts({c: bal.get(c, 0.0) for c in customers}, today)


def group_debt(groups=None, today=None) -> dict:
	"""channel_debt() của mọi khách còn số dư mà HIỆN thuộc `groups` (xem group_balances), thêm "group": nhóm khách. Đọc sổ cái đúng một
	lượt: màn nào cần nợ của nhiều kênh thì gọi một lần rồi lọc theo "group"."""
	found = group_balances(groups)
	return {c: {**v, "group": found[c][1]} for c, v in _debts({c: b for c, (b, _) in found.items()}, today).items()}


def credit_limits(customers) -> dict:
	"""{khách: hạn mức tín dụng} của các khách có đặt hạn mức; đặt ở nhiều công ty thì cộng lại."""
	out: dict = {}
	for r in frappe.get_all("Customer Credit Limit", filters={"parenttype": "Customer", "parent": ["in", list(customers)]},
			fields=["parent", "credit_limit"]):
		out[r["parent"]] = out.get(r["parent"], 0.0) + flt(r["credit_limit"])
	return {c: v for c, v in out.items() if v > 0}


def oldest_days(v) -> int | None:
	"""Quá hạn lâu nhất của một khách trong channel_debt(): 0 = còn trong hạn, None = nợ quá hạn không ứng với hoá đơn nào nên không biết."""
	return v["oldest_days"] or (None if owes(v["overdue"]) else 0)


def aging(debts) -> dict:
	"""Gộp channel_debt() của nhiều khách. total = số dư sổ cái, đã trừ khách trả trước (advance); unknown = phần nợ không ứng với hoá đơn
	nào còn nợ (nợ ghi bằng bút toán). current + d1_30 + d31_60 + d61_90 + d90p + unknown − advance = total."""
	rows = list(debts.values())
	out = {to: sum(v["buckets"][k] for v in rows) for to, k in (("current", "current"), ("d1_30", "d1_30"), ("d31_60", "d31_60"),
		("d61_90", "d61_90"), ("d90p", "over_90"))}
	unknown = sum(max(0.0, v["balance"]) - sum(v["buckets"].values()) for v in rows)
	return {**out, "total": sum(v["balance"] for v in rows), "unknown": unknown if unknown >= 0.5 else 0.0,
		"advance": sum(max(0.0, -v["balance"]) for v in rows)}
