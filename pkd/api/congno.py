# -*- coding: utf-8 -*-
"""Tab Công nợ (#/congno): mọi khách còn số dư trên sổ cái, nhóm theo kênh hiện tại của khách; công nợ và sổ chi tiết của từng khách.

Số nợ và tuổi nợ lấy từ _debt_gl như mọi màn khác của /kd: mỗi khách chỉ có một con số. Không giá vốn, không margin.
"""

from __future__ import annotations

import re
from datetime import date

import frappe
from frappe import _
from frappe.utils import cstr, flt, getdate, nowdate

from pkd.api._debt_gl import allocate, channel_debt, credit_limits, group_debt, oldest_days, open_invoices, owes
from pkd.api.manager import _resolve_province
from pkd.api.utils import CHANNEL_KEYS, CHANNEL_KEYS_EXT, CHANNEL_LABELS, _guard, channel_map, channel_of_group

BUCKETS = ("current", "d1_30", "d31_60", "d61_90", "over_90")
MAX_ROWS = 1000   # số chứng từ mới nhất liệt kê trong một kỳ của sổ


def _money(v) -> float:
	return flt(v, 2) + 0.0   # + 0.0: không trả về -0.0


def _figures(v, limit) -> dict:
	"""Các con số của một khách. v: một giá trị của channel_debt(); limit: hạn mức tín dụng, None = chưa đặt."""
	debt = v["balance"]
	unknown = max(0.0, debt) - sum(v["buckets"].values())
	return {
		"debt": _money(debt), "overdue": _money(v["overdue"]), **{k: _money(v["buckets"][k]) for k in BUCKETS},
		"unknown": _money(unknown) if unknown >= 0.5 else 0.0, "oldest_days": oldest_days(v),
		"credit_limit": limit, "usage_pct": max(0.0, debt) / limit * 100 if limit else None,
		"over_limit": bool(limit) and debt - limit > 0.5,
	}


def _totals(rows) -> dict:
	out = {k: _money(sum(r[k] for r in rows)) for k in ("debt", "overdue", *BUCKETS, "unknown")}
	return {**out, "advance": _money(sum(max(0.0, -r["debt"]) for r in rows)), "owing": sum(owes(r["debt"]) for r in rows),
		"late": sum(owes(r["overdue"]) for r in rows), "over_limit": sum(r["over_limit"] for r in rows)}


@frappe.whitelist()
def get_debt_list():
	"""Mọi khách còn số dư, gồm cả khách đã ngừng và khách trả trước.

	{as_of, totals, channels: [{key, label, totals}], rows: [...]}
	channels: NPP, MT, Du lịch luôn có; Showroom, Khác chỉ khi có khách.
	totals: {debt: tổng số dư, đã trừ khách trả trước; overdue, current, d1_30, d31_60, d61_90, over_90, unknown; advance: khách trả trước;
	  owing, late: số khách còn nợ, số khách quá hạn (khoản lẻ dưới 1.000đ không đếm); over_limit: số khách vượt hạn mức}
	  overdue = d1_30 + d31_60 + d61_90 + over_90 + unknown; debt = current + overdue − advance (sổ có số lẻ thì lệch dưới 1đ mỗi khách).
	rows: {customer, customer_name, channel, province ("Khác" = không rõ), closed: đã ngừng, debt (âm = trả trước), overdue, năm ô tuổi nợ,
	  unknown: nợ không ứng với hoá đơn nào, oldest_days: quá hạn lâu nhất (0 = còn trong hạn, None = không rõ), credit_limit (None = chưa đặt),
	  usage_pct (chưa làm tròn), over_limit, small: số dư chỉ là tiền lẻ}, nợ nhiều trước."""
	_guard()
	today, cmap = getdate(nowdate()), channel_map()
	debts = group_debt(None, today)
	limits = credit_limits(debts)
	info = {c["name"]: c for c in frappe.get_all("Customer", filters={"name": ["in", list(debts)]},
		fields=["name", "customer_name", "territory", "disabled"])}
	rows = []
	for c, v in debts.items():
		who = info.get(c) or {}
		rows.append({
			"customer": c, "customer_name": who.get("customer_name") or c, "channel": cmap.get(v["group"], "khac"),
			"province": _resolve_province(who.get("territory"), who.get("customer_name")), "closed": bool(who.get("disabled")),
			**_figures(v, limits.get(c)), "small": not owes(abs(v["balance"])),
		})
	rows.sort(key=lambda r: (-r["debt"], r["customer"]))
	of = {k: [r for r in rows if r["channel"] == k] for k in (*CHANNEL_KEYS_EXT, "khac")}
	return {
		"as_of": str(today), "totals": _totals(rows), "rows": rows,
		"channels": [{"key": k, "label": CHANNEL_LABELS[k], "totals": _totals(v)} for k, v in of.items() if v or k in CHANNEL_KEYS],
	}


def _customer(customer) -> dict:
	"""Khách mang mã này. Từ đây dùng mã trong dữ liệu (name): chữ hoa thường, dấu cách cuối của mã gửi lên không phân biệt."""
	who = frappe.db.get_value("Customer", {"name": cstr(customer)},
		["name", "customer_name", "customer_group", "territory", "disabled"], as_dict=True)
	if not who:
		frappe.throw(_("Không tìm thấy khách này."))
	return who


@frappe.whitelist()
def get_customer_debt(customer):
	"""Công nợ của một khách: nợ gồm những hoá đơn nào, quá hạn bao lâu.

	{as_of, profile: {customer, customer_name, channel, channel_label, province, closed}, các số như một dòng của get_debt_list,
	 bills: [{name, posting_date, due_date, assumed: hoá đơn không ghi hạn, tạm tính 30 ngày; total, outstanding: còn nợ ghi trên hoá đơn,
	   owed: phần thật sự còn nợ, days: số ngày quá hạn (≤ 0 = còn trong hạn)}], mới nhất trước,
	 unmatched: khách đã trả (tiền hay hàng) mà chưa gắn vào hoá đơn nào, như ở Hồ sơ khách; trừ vào các hoá đơn cũ nhất, còn dư là trả trước,
	 settled: {count, amount}: hoá đơn nhờ vậy coi như đã trả xong nên không có trong bills}"""
	_guard()
	who, today = _customer(customer), getdate(nowdate())
	c = who["name"]
	v = channel_debt([c], today)[c]
	invoices = open_invoices([c]).get(c, [])
	bills = allocate(v["balance"], invoices, today)
	live = {b["name"] for b in bills}
	paid = [flt(x["outstanding_amount"]) for x in invoices if x["name"] not in live and flt(x["outstanding_amount"]) >= 0.5]
	channel = channel_of_group(who["customer_group"]) or "khac"
	return {
		"as_of": str(today),
		"profile": {"customer": c, "customer_name": who["customer_name"] or c, "channel": channel, "channel_label": CHANNEL_LABELS[channel],
			"province": _resolve_province(who["territory"], who["customer_name"]), "closed": bool(who["disabled"])},
		**_figures(v, credit_limits([c]).get(c)),
		"bills": [{"name": b["name"], "posting_date": str(b["posting_date"]), "due_date": str(b["due"]), "assumed": b["assumed"],
			"total": _money(b["grand_total"]), "outstanding": _money(b["outstanding_amount"]), "owed": _money(b["owed"]), "days": b["days"]}
			for b in bills if b["owed"] >= 0.5],
		"unmatched": _money(v["unmatched"]), "settled": {"count": len(paid), "amount": _money(sum(paid))},
	}


def _day(value):
	"""Ngày từ ô ngày của trình duyệt (YYYY-MM-DD); trống = không giới hạn."""
	if not value:
		return None
	try:
		if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", cstr(value)):   # getdate() đoán cả "1", "5/2026" thành một ngày nào đó
			raise ValueError
		return date.fromisoformat(value)
	except ValueError:
		frappe.throw(_("Ngày không hợp lệ."))


@frappe.whitelist()
def get_ledger(customer, from_date=None, to_date=None):
	"""Sổ chi tiết công nợ của một khách trong kỳ, mỗi chứng từ một dòng, mới nhất trước. Trống from_date = từ đầu, trống to_date = đến hết.

	{customer, from_date, to_date, opening: dư đầu kỳ, debit: tăng, credit: giảm, closing = opening + debit − credit,
	 rows: [{date, kind: opening | invoice | return | payment | refund | entry, voucher, debit, credit, balance: còn nợ sau chứng từ đó}],
	 more: None | {count, balance}: chỉ liệt kê MAX_ROWS chứng từ mới nhất, còn count chứng từ cũ hơn, số dư trước dòng cũ nhất đang hiện}

	Hoá đơn ghi đủ hai bên (hoá đơn có tiền trả ngay vừa tăng vừa giảm). Chứng từ khác chỉ lấy phần chênh: phiếu thu, bút toán chuyển tiền
	giữa các hoá đơn của chính khách này ghi cả hai bên mà nợ không đổi thì không phải khách mua thêm hay trả thêm, chênh bằng 0 thì bỏ qua."""
	_guard()
	c, start, end = _customer(customer)["name"], _day(from_date), _day(to_date)
	if start and end and start > end:
		frappe.throw(_("Từ ngày phải trước đến ngày."))
	mine, params = "is_cancelled=0 AND party_type='Customer' AND party=%(c)s", {"c": c, "start": start, "end": end}
	opening = flt(frappe.db.sql(f"SELECT SUM(debit-credit) FROM `tabGL Entry` WHERE {mine} AND posting_date<%(start)s", params)[0][0]) if start else 0.0
	found = []
	for r in frappe.db.sql(
		f"""SELECT voucher_type, voucher_no, posting_date, SUM(debit) AS debit, SUM(credit) AS credit, MAX(IFNULL(is_opening, 'No')) AS opening
		    FROM `tabGL Entry` WHERE {mine}{" AND posting_date>=%(start)s" if start else ""}{" AND posting_date<=%(end)s" if end else ""}
		    GROUP BY voucher_type, voucher_no, posting_date ORDER BY posting_date DESC, MAX(creation) DESC, voucher_no DESC""", params, as_dict=True):
		debit, credit = flt(r["debit"]), flt(r["credit"])
		if r["voucher_type"] != "Sales Invoice":
			debit, credit = max(0.0, debit - credit), max(0.0, credit - debit)
		if round(debit, 2) or round(credit, 2):
			found.append({**r, "debit": debit, "credit": credit})
	debit, credit = sum(r["debit"] for r in found), sum(r["credit"] for r in found)
	closing = balance = opening + debit - credit
	listed, rows = found[:MAX_ROWS], []
	returns = set(frappe.get_all("Sales Invoice", pluck="name", filters={"is_return": 1,
		"name": ["in", [r["voucher_no"] for r in listed if r["voucher_type"] == "Sales Invoice"]]}))
	for r in listed:
		rows.append({"date": str(r["posting_date"]), "kind": _kind(r, returns), "voucher": r["voucher_no"],
			"debit": _money(r["debit"]), "credit": _money(r["credit"]), "balance": _money(balance)})
		balance -= r["debit"] - r["credit"]
	return {"customer": c, "from_date": start and str(start), "to_date": end and str(end),
		"opening": _money(opening), "debit": _money(debit), "credit": _money(credit), "closing": _money(closing),
		"rows": rows, "more": {"count": len(found) - len(rows), "balance": _money(balance)} if len(found) > len(rows) else None}


def _kind(r, returns) -> str:
	if r["opening"] == "Yes":
		return "opening"
	if r["voucher_type"] == "Sales Invoice":
		return "return" if r["voucher_no"] in returns else "invoice"
	if r["voucher_type"] == "Payment Entry":
		return "payment" if r["credit"] > r["debit"] else "refund"
	return "entry"
