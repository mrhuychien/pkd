"""Cùng một con số thì mọi màn của /kd phải ra như nhau, và đúng: công nợ của một khách, của một kênh, của cả phòng, kể cả khách đã
ngừng; số ngày thu tiền (DSO); nợ lẻ không tính là còn nợ; chu kỳ đặt hàng; phân khúc của một khách; khách đổi kênh; mặt hàng đổi tên
vẫn là một dòng; Khám phá cộng đủ mọi hoá đơn; hàng đợi đếm đủ khách; hai dòng bằng nhau luôn cùng một thứ tự.

Chạy: BC_TEST_DB=pkd_test_figures python3 -B tests/test_figures.py [nhóm …]   (cần repo bc, xem kd_seed.py; nhóm: GROUPS cuối tệp)
"""
import csv
import datetime
import io
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_figures")

import kd_seed as K  # noqa: E402
import ls_seed as S  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, near, seed  # noqa: E402

from pkd.api import actions, channel, congno, customer, debt, explore, geo, governance, manager, npp_payment, overview, report, tet, tet_business  # noqa: E402

c = Check()
TODAY = "2026-12-24"
CH = ("npp", "mt", "dulich", "showroom", "khac")
D = datetime.date.fromisoformat
AGES = ("current", "d1_30", "d31_60", "d61_90", "over_90")


def of(w, ch) -> list:
	"""Khách của kênh theo nhóm HIỆN TẠI, xếp theo tên."""
	return sorted(k for k, g in w.customer_group.items() if S.KENH_NHOM.get(g, "khac") == ch)


def addresses():
	"""Bảng Address rỗng: siêu thị mang tên ghi trên hoá đơn."""
	frappe.db.sql_ddl("CREATE TABLE IF NOT EXISTS `tabAddress` (name VARCHAR(140) PRIMARY KEY, address_title VARCHAR(140), city VARCHAR(140))")


def blank(w) -> None:
	"""Bỏ hết hoá đơn ERPNext và sổ cái của thế giới thử."""
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2")
	frappe.db.sql("DELETE FROM `tabGL Entry`")
	frappe.db.commit()
	w.live = []


def disable(*who) -> None:
	frappe.db.sql("UPDATE `tabCustomer` SET disabled = 1 WHERE name IN %s", (who,))
	frappe.db.commit()


def back(n) -> str:
	"""Ngày cách TODAY n ngày về trước."""
	return (D(TODAY) - datetime.timedelta(days=n)).isoformat()


# ═══ Công nợ ═════════════════════════════════════════════════════════════════
def ledger(who, amount) -> None:
	"""Một bút toán sổ cái của khách: dương = khách nợ thêm, âm = khách trả."""
	n = frappe.db.sql("SELECT COUNT(*) FROM `tabGL Entry`")[0][0]
	K.insert("GL Entry", name=f"GL-NO-{n}", posting_date="2026-06-01", account="131 - HGC", party_type="Customer", party=who, debit=max(amount, 0),
		credit=max(-amount, 0), is_cancelled=0)


def owes(who, group, bills=(), paid=0, by_entry=0) -> None:
	"""bills: [(còn nợ, quá hạn bao nhiêu ngày; ≤ 0 = còn trong hạn[, cho nợ bao nhiêu ngày = 15])] mỗi dòng một hoá đơn; paid: khách đã
	trả mà chưa gắn vào hoá đơn; by_entry: nợ ghi bằng bút toán, không có hoá đơn."""
	for i, (left, late, *term) in enumerate(bills):
		due = D(TODAY) - datetime.timedelta(days=late)
		K.insert("Sales Invoice", name=f"SI-NO-{who}-{i}", docstatus=1, posting_date=due - datetime.timedelta(days=(term or [15])[0]), due_date=due, customer=who,
			customer_name=who, customer_group=group, net_total=0, grand_total=left, outstanding_amount=left, is_return=0, is_opening="Yes")
		ledger(who, left)
	for amount in (-paid, by_entry):
		if amount:
			ledger(who, amount)


def debt_(w):
	print("\n── Công nợ: một khách một số, mọi màn ──")
	npp, mt, dl, other = (of(w, ch) for ch in ("npp", "mt", "dulich", "khac"))
	frappe.db.sql("DELETE FROM `tabGL Entry`")
	frappe.db.sql("UPDATE `tabSales Invoice` SET outstanding_amount = 0")
	disable(npp[4], npp[5])
	group, came = w.customer_group, "Siêu thị vừa chuyển kênh"
	K.insert("Customer", name=came, customer_name=came, customer_group=group[mt[0]], disabled=0)
	group[came], w.customer_name[came] = group[mt[0]], came
	owes(npp[0], group[npp[0]], [(10_000_000, -5), (20_000_000, 45)])              # một hoá đơn trong hạn, một quá hạn
	owes(npp[1], group[npp[1]], [(12_000_000, 100), (8_000_000, 10)], paid=15_000_000)   # trả chưa gắn hoá đơn: còn 5 tr, thuộc hoá đơn mới nhất
	owes(npp[2], group[npp[2]], by_entry=7_000_000)                                # nợ bút toán, không biết tuổi
	owes(npp[3], group[npp[3]], paid=9_000_000)                                    # trả trước
	owes(npp[4], group[npp[4]], [(11_000_000, 70)])                                # hai khách đã ngừng vẫn còn nợ
	owes(npp[5], group[npp[5]], [(35_000_000, 120)])
	owes(mt[0], "Nhà phân phối", [(13_000_000, 20)])                               # hoá đơn lập khi còn là NPP, nay thuộc MT
	owes(mt[1], group[mt[1]], [(4_000_000, 95)], by_entry=2_000_000)
	owes(came, "Nhà phân phối", [(20_000_000, 20)])                                # chưa có hoá đơn nào ghi nhóm MT
	owes(dl[0], group[dl[0]], [(3_000_000, 33)])
	owes(dl[1], group[dl[1]], [(50_000_000, 14, 9), (50_000_000, -17, 40)], paid=50_000_000)   # hai hoá đơn cùng ngày 01/12: phần đã trả là của tờ ghi trước
	owes(other[0], group[other[0]], [(6_000_000, -1), (2_000_000, 40)])            # khách ngoài các kênh cũng phải đòi nợ
	# {khách: (số dư, tuổi nợ, không biết tuổi, tiền chưa gắn hoá đơn)} cộng tay
	want = {npp[0]: (30e6, {"current": 10e6, "d31_60": 20e6}, 0, 0), npp[1]: (5e6, {"d1_30": 5e6}, 0, 15e6), npp[2]: (7e6, {}, 7e6, 0),
		npp[3]: (-9e6, {}, 0, 9e6), npp[4]: (11e6, {"d61_90": 11e6}, 0, 0), npp[5]: (35e6, {"over_90": 35e6}, 0, 0),
		mt[0]: (13e6, {"d1_30": 13e6}, 0, 0), mt[1]: (6e6, {"over_90": 4e6}, 2e6, 0), came: (20e6, {"d1_30": 20e6}, 0, 0),
		dl[0]: (3e6, {"d31_60": 3e6}, 0, 0), dl[1]: (50e6, {"current": 50e6}, 0, 50e6), other[0]: (8e6, {"current": 6e6, "d31_60": 2e6}, 0, 0)}
	frappe.db.commit()

	def late(who):
		return max(0, want[who][0]) - want[who][1].get("current", 0)

	def aged(b, who_all) -> bool:
		"""Khối tuổi nợ của nhiều khách: từng ô đúng, cộng các ô + phần không rõ − trả trước = tổng."""
		b = {**b, "over_90": b.get("over_90", b.get("d90p"))}
		return all(near(b[k], sum(want[x][1].get(k, 0) for x in who_all)) for k in AGES)

	with K.on(TODAY):
		bad, tab = [], congno.get_debt_list()
		listed = {r["customer"]: r for r in tab["rows"]}
		for who, (balance, ages, unknown, unmatched) in want.items():
			ch = next(k for k in CH if who in of(w, k))
			d = customer.get_customer_detail(who)["debt"]
			if not (near(d["outstanding"], balance) and aged(d["buckets"], [who]) and near(d.get("unmatched"), unmatched)
					and near(d["buckets"].get("unknown"), unknown) and near(d["buckets"]["total"], balance)):
				bad.append(("trang Khách", who, d))
			if ch in ("npp", "mt", "dulich"):
				f = manager.customer_detail(ch, who)["finance"]
				if not (near(f["debt"], balance) and aged(f["buckets"], [who]) and near(f["overdue"], late(who)) and near(f.get("unmatched"), unmatched)):
					bad.append(("Chi tiết khách", who, {k: f.get(k) for k in ("debt", "buckets", "overdue", "unmatched")}))
				row = next((r for r in manager.overview(ch)["customers"] if r["customer"] == who), None)
				if (row is None) != (who in npp[4:]) or (row and not near(row["debt"], balance)):
					bad.append(("bảng khách của kênh", who, row and row["debt"]))
				row = next((r for r in manager.action_center(ch)["rows"] if r["customer"] == who), None)
				if row and not (near(row["debt"], balance) and near(row["overdue"], late(who))):
					bad.append(("Cần xử lý", who, row))
			one = congno.get_customer_debt(who)
			for name, x, at in (("tab Công nợ, trang một khách", one, one["profile"]), ("tab Công nợ, danh sách", *[listed.get(who, {})] * 2)):
				if not (near(x.get("debt"), balance) and near(x["overdue"], late(who)) and aged(x, [who]) and near(x["unknown"], unknown)
						and (at["channel"], at["closed"]) == (ch, who in npp[4:])):
					bad.append((name, who, x))
			# Khách trả trước: trang này chỉ nói phần đã trừ vào hoá đơn, phần dư ra đã là số trả trước ghi ở đầu trang.
			if not (near(one["unmatched"], unmatched if balance > 0 else 0) and near(congno.get_ledger(who)["closing"], balance)):
				bad.append(("tab Công nợ, tiền chưa gắn hoá đơn, sổ chi tiết", who, one))
		c("trang Khách = Chi tiết khách = bảng khách của kênh = Cần xử lý = tab Công nợ, có tiền chưa gắn hoá đơn, bút toán, trả trước", not bad, bad[:3])
		c("tab Công nợ: đủ mọi khách còn số dư, không thừa ai", set(listed) == set(want), set(listed) ^ set(want))

		chains = {r["customer"]: r["outstanding"] for r in channel.get_mt_dashboard()["chains"]}
		c("bảng chuỗi MT: chuỗi mới chuyển từ NPP sang cũng có nợ, kể cả chuỗi chưa mua lần nào từ khi sang", all(near(chains.get(k), want[k][0])
			for k in (*mt[:2], came)), {k: chains.get(k) for k in (*mt[:2], came)})
		top = [(r["customer"], r["outstanding"], r["oldest_days"]) for r in channel.get_npp_dashboard()["debt"]["top"]]
		c("NPP nợ nhiều nhất: đúng số, lâu nhất bao nhiêu ngày, nợ bút toán thì không biết", top == [
			(npp[5], 35e6, 120), (npp[0], 30e6, 45), (npp[4], 11e6, 70), (npp[2], 7e6, None), (npp[1], 5e6, 10)], top)
		queue = next(q for q in actions.get_action_queues()["queues"] if q["id"] == "no_31_60")["items"]
		c("hàng đợi Nợ 31–60 ngày = ô 31–60 ngày của từng khách, cả khách ngoài các kênh", [(x["customer"], x["value"]) for x in queue] ==
			[(npp[0], 20e6), (dl[0], 3e6), (other[0], 2e6)], queue)
		got = {r["customer"]: (r["phai_thu"], r["closed"]) for r in npp_payment.get_npp_payment()["rows"]}      # đến hạn trước ngày chốt 05/12
		c("Thanh toán NPP: có cả NPP đã ngừng còn nợ đến hạn, có đánh dấu", got == {npp[0]: (20e6, False), npp[1]: (12e6, False), npp[4]: (11e6, True),
			npp[5]: (35e6, True)}, got)

		bad = []
		for ch in ("npp", "mt", "dulich"):
			who_all = [k for k in want if k in of(w, ch)]
			total, overdue = sum(want[k][0] for k in who_all), sum(late(k) for k in who_all)
			unknown, advance = sum(want[k][2] for k in who_all), -sum(min(0, want[k][0]) for k in who_all)
			g, r, o, a = governance.get_governance(ch)["debt"], manager.receivables(ch), manager.overview(ch), debt.get_debt_aging(ch)
			t = next(x["totals"] for x in tab["channels"] if x["key"] == ch)
			got = {"Giám sát": g["balance"], "Công nợ": r["totals"]["debt"], "Tổng quan kênh": o["totals"]["debt"], "tuổi nợ kênh": a["buckets"]["total"],
				"tab Công nợ": t["debt"]}
			if ch == "npp":
				b = channel.get_npp_dashboard()["debt"]["buckets"]
				got["Kênh NPP"] = b["total"]
				if not (aged(b, who_all) and near(b.get("unknown"), unknown) and near(b.get("advance"), advance)):
					bad.append(("ô tuổi nợ Kênh NPP", b))
			if any(not near(v, total) for v in got.values()):
				bad.append((ch, "tổng nợ", total, got))
			got = {"Giám sát": g["overdue"], "Công nợ": r["totals"]["overdue"], "Tổng quan kênh": o["risk"]["overdue"], "tab Công nợ": t["overdue"]}
			if any(not near(v, overdue) for v in got.values()):
				bad.append((ch, "quá hạn", overdue, got))
			if not near(o["risk"]["over_90"], sum(want[k][1].get("over_90", 0) for k in who_all)):
				bad.append((ch, "Tổng quan kênh, quá 90 ngày", o["risk"]))
			if not (aged(r["buckets"], who_all) and near(r["totals"].get("unknown"), unknown) and near(r["totals"].get("advance"), advance)):
				bad.append((ch, "ô tuổi nợ Công nợ", r["buckets"], r["totals"]))
			if not (aged(t, who_all) and near(t["unknown"], unknown) and near(t["advance"], advance)):
				bad.append((ch, "ô tuổi nợ tab Công nợ", t))
			if not near(o["totals"].get("advance"), advance):
				bad.append((ch, "Tổng quan kênh, khách trả trước", o["totals"]))
			for b in (a["buckets"], next(x for x in a["by_channel"] if x["key"] == ch)):
				if not near(sum(b[k] for k in ("current", "d1_30", "d31_60", "d61_90", "d90p")) + b.get("unknown", 0) - b.get("advance", 0), b["total"]):
					bad.append((ch, "cộng các ô không ra tổng", b))
		c("tổng nợ, quá hạn, tuổi nợ của từng kênh: Kênh NPP = Công nợ = Tổng quan kênh = Giám sát = tab Công nợ", not bad, bad[:3])
		o, r = manager.overview("npp"), manager.receivables("npp")
		c("khách đã ngừng còn nợ: tính vào tổng của kênh, nói rõ bao nhiêu", o["totals"].get("closed_debt") == {"count": 2, "debt": 46e6}
			and [x["customer"] for x in r["top"] if x.get("closed")] == [npp[5], npp[4]] and not {*npp[4:]} & {x["customer"] for x in o["customers"]}, o["totals"])
		c("tổng quan kênh: cộng nợ từng khách + khách đã ngừng = tổng", near(sum(x["debt"] for x in o["customers"]) + 46e6, o["totals"]["debt"]))

		a, g = overview.get_overview()["aging_total"], governance.get_governance()["debt"]
		total = sum(v[0] for v in want.values())
		c("cả phòng: Tổng quan = Giám sát = cộng mọi khách, kể cả khách ngoài các kênh", near(a["total"], total) and near(g["balance"], total)
			and aged(a, list(want)) and near(a.get("unknown"), 9e6) and near(a.get("advance"), 9e6), (total, a, g))
		t = tab["totals"]
		c("… = tab Công nợ, xem mọi kênh; cộng tổng các kênh cũng ra số đó", near(t["debt"], total) and near(t["overdue"], g["overdue"]) and aged(t, list(want))
			and near(t["unknown"], 9e6) and near(t["advance"], 9e6)
			and all(near(sum(x["totals"][k] for x in tab["channels"]), v) for k, v in t.items()), tab["channels"])


# ═══ Chu kỳ đặt hàng ═════════════════════════════════════════════════════════
def cycle_(w):
	print("\n── Chu kỳ đặt hàng ──")
	npp, mt = of(w, "npp"), of(w, "mt")
	buy = lambda who, n, amount=2_000_000, **k: {"day": back(n), "customer": who, "amount": amount, **k}  # noqa: E731
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2 WHERE customer IN %s", (tuple(npp[1:5] + mt[1:2]),))
	w.live = [x for x in w.live if x["customer"] not in npp[1:5] + mt[1:2]]
	bills = [
		*(buy(npp[1], n) for n in (54, 54, 54, 40, 40, 40, 26, 26, 26, 12, 12, 12)),            # 14 ngày một lần, mỗi lần tách ba hoá đơn
		*(buy(npp[2], n) for n in (80, 70, 60, 50)), buy(npp[2], 2, -1_000_000),                   # nghỉ 50 ngày, trả hàng 2 ngày trước
		buy(npp[3], 230, 9_000_000, opening=True), buy(npp[3], 40), buy(npp[3], 30),               # có hoá đơn đầu kỳ
		buy(npp[4], 230, 9_000_000, opening=True),                                                  # chỉ có hoá đơn đầu kỳ: chưa mua lần nào
		*(x for n in (83, 53, 23) for x in (buy(mt[1], n), buy(mt[1], n - 1, -500_000))),           # 30 ngày một lần, lần nào cũng trả lại ít hàng
		buy(npp[0], -7)]                                                                             # hoá đơn ghi ngày tuần sau
	with K.billed(w, *bills), K.on(TODAY):
		days: dict = {}
		for x in w.live:
			if not x["is_return"] and x["date"] <= D(TODAY):
				days.setdefault(x["customer"], set()).add(x["date"])
		want = {k: (max(v) - min(v)).days / (len(v) - 1) for k, v in days.items() if len(v) > 1}
		quiet = {k: (D(TODAY) - max(v)).days for k, v in days.items()}
		late = {k for k, x in want.items() if quiet[k] > x * K.SETTINGS["he_so_qua_nhip"]}
		c("(ca thử: nhịp 14, 10, 10, 30 ngày; đã nghỉ 12, 50, 30, 23 ngày)", [(want.get(k), quiet.get(k), k in late) for k in (*npp[1:5], mt[1])]
			== [(14, 12, False), (10, 50, True), (10, 30, True), (None, None, False), (30, 23, False)] and npp[0] in want, want)

		def right(cyc, since, over, k) -> bool:
			return (cyc is None if k not in want else near(cyc, want[k], 0.051)) and since == quiet.get(k) and over is (k in late)

		bad, n = [], 0
		for ch in ("npp", "mt", "dulich"):
			for k in of(w, ch):
				p, d = manager.customer_detail(ch, k)["profile"], customer.get_customer_detail(k)["cycle"]
				if not right(p["avg_cycle"], p["days_since"], p["overdue_reorder"], k):
					bad.append(("Chi tiết khách", k, p["avg_cycle"], p["days_since"], p["overdue_reorder"], want.get(k)))
				if not right(d["avg_days"], d["days_since"], d["qua_nhip"], k):
					bad.append(("trang Khách", k, d, want.get(k)))
			for months in (1, 3, 12):
				for r in manager.overview(ch, months)["customers"]:
					n += r["customer"] in want
					if not right(r["avg_cycle"], r["days_since"], r["overdue_reorder"], r["customer"]):
						bad.append((r["customer"], f"{months} tháng", r["avg_cycle"], r["days_since"], r["overdue_reorder"], want.get(r["customer"])))
			for r in manager.action_center(ch)["rows"]:
				k = r["customer"]
				if not right(r["avg_cycle"], r["days_since"], k in late, k) or (r["action"] == "Nhắc tái đặt" and k not in late):
					bad.append(("Cần xử lý", r, want.get(k)))
		c("một lần mua = một ngày có hoá đơn bán; phiếu trả, hoá đơn đầu kỳ, ngày chưa tới không tính; xem kỳ 1, 3 hay 12 tháng đều một số", n > 30 and not bad,
			(n, bad[:4]))
		must = {k: quiet[k] for k in npp if k in late}
		got = [{x["customer"]: x["days_since"] for x in channel.get_npp_dashboard()["overdue_reorder"]},
			{x["customer"]: x["value"] for x in next(q for q in actions.get_action_queues()["queues"] if q["id"] == "qua_nhip")["items"]}]
		c("Kênh NPP và hàng đợi quá nhịp: đúng các khách đó", got == [must] * 2 and len(must) >= 2, (got, must))
		got = {r["customer"]: r["days_silent"] for r in channel.get_mt_dashboard()["chains"] if r["customer"] in quiet and r["customer"] in mt}
		c("bảng chuỗi MT: im lặng bao nhiêu ngày tính từ hoá đơn BÁN cuối", got and got == {k: quiet[k] for k in got} and mt[1] in got, got)


# ═══ Khách đã ngừng, số ngày thu tiền ════════════════════════════════════════
def dso_(w):
	print("\n── Khách đã ngừng còn nợ; số ngày thu tiền (DSO) một con số ở mọi màn ──")
	blank(w)
	npp, mt, dl = of(w, "npp"), of(w, "mt"), of(w, "dulich")
	a1, a2, a3, a4, a5, b, m1 = *npp[:5], npp[5], mt[0]
	disable(a2, a3, a5, *dl)
	M = 1_000_000
	frappe.db.sql("DELETE FROM `tabCustomer Credit Limit`")
	for k in (a1, a2):
		K.insert("Customer Credit Limit", name=f"CL-{k}", parent=k, parenttype="Customer", parentfield="credit_limits", company="X", credit_limit=200 * M)
	bills = [{"day": back(n), "customer": k, "amount": v * M} for k, n, v in ((a1, 24, 100), (a2, 14, 80), (a3, 136, 20), (a4, 20, 30), (a5, 200, 5), (b, 10, 60),
		(m1, 5, 40))]
	for who, amount in ((a1, 60), (a2, 80), (a3, 20), (a4, -10), (b, 90), (m1, 10), (dl[0], 25)):
		owes(who, w.customer_group[who], [(amount * M, 70)] if amount > 0 else (), paid=max(0, -amount) * M)
	frappe.db.commit()
	owed, sold = 60 + 80 + 20 - 10, 100 + 80 + 20 + 30 + 5
	other = next(g for g, ch in S.KENH_NHOM.items() if ch == "mt")
	days = lambda debt_, sales: round(debt_ / sales * 365, 1)  # noqa: E731

	def seen(ch) -> dict:
		"""Số ngày thu tiền của kênh ở từng màn."""
		o = {n: manager.overview(ch, n) for n in (1, 3, 12)}
		return {**{f"Tổng quan kênh {n} tháng": d["totals"]["dso"] for n, d in o.items()}, **{f"rủi ro {n} tháng": d["risk"]["dso"] for n, d in o.items()},
			"Giám sát": governance.get_governance(ch)["debt"]["dso"], "tuổi nợ": debt.get_debt_aging(ch)["dso"],
			"tuổi nợ các kênh": next(x for x in debt.get_debt_aging()["by_channel"] if x["key"] == ch)["dso"],
			**({"Kênh NPP": channel.get_npp_dashboard()["debt"]["dso"]} if ch == "npp" else {})}

	with K.billed(w, *bills), K.on(TODAY):
		# b trước nay ở kênh MT (hoá đơn ghi nhóm MT), nay thuộc NPP: nợ và doanh số của họ đều tính cho NPP.
		frappe.db.sql("UPDATE `tabSales Invoice` SET customer_group = %s WHERE customer = %s", (other, b))
		frappe.db.commit()
		want = {"npp": days(owed + 90, sold + 60), "mt": days(10, 40), "dulich": None}
		for ch, x in want.items():
			got = seen(ch)
			c(f"{ch}: mọi màn cùng một số, nợ và doanh số của cùng những khách đó (cả khách đã ngừng, khách mới đổi kênh)", set(got.values()) == {x}, (x, got))
		got = [overview.get_overview()["aging_total"]["dso"], governance.get_governance()["debt"]["dso"], debt.get_debt_aging()["dso"]]
		c("cả phòng: Tổng quan = Giám sát = tuổi nợ", got == [days(owed + 90 + 10 + 25, sold + 60 + 40)] * 3, got)
		got = [manager.customer_detail("npp", k)["finance"]["dso"] for k in (a1, a2, a4)]
		c("từng khách; khách trả trước thì không có số ngày", got == [days(60, 100), days(80, 80), None], got)

		o, r, g, act = manager.overview("npp"), manager.receivables("npp"), governance.get_governance("npp")["debt"], manager.action_center("npp")["rows"]
		c("Tổng quan kênh: có nợ của khách đã ngừng ở cả ba ô", (o["totals"]["debt"], o["risk"]["overdue"], o["totals"]["closed_debt"]) ==
			(240 * M, 250 * M, {"count": 2, "debt": 100 * M}), (o["totals"], o["risk"]))
		c("Giám sát: quá hạn không vượt 100% dù có khách trả trước", (g["overdue"], g["owed"], g["overdue_pct"]) == (250 * M, 250 * M, 100), g)
		c("Giám sát: còn nợ mà ngừng mua: không đếm khách vừa mua 14 ngày trước, dù đã ngừng dùng", (g["no_buy_count"], g["no_buy_amount"]) == (1, 20 * M), g)
		got = {x["customer"]: (x["closed"], x["segment"], x["avg_cycle"], x["action"], x["overdue"]) for x in act}
		c("Cần xử lý: có khách đã ngừng còn nợ quá hạn, chỉ để thu nợ", [got.get(k) for k in (a2, a3)] ==
			[(True, None, None, "Gọi thu nợ", v * M) for v in (80, 20)] and a5 not in got and got[a1][0] is False, got)
		c("bảng hạn mức tín dụng: khách đã ngừng có nhãn", {x["customer"]: x["closed"] for x in r["credit"]} == {a1: False, a2: True}, r["credit"])
		d = manager.customer_detail("npp", a2)
		c("Chi tiết của khách đã ngừng: nói đã ngừng, chỉ nhắc thu nợ", d["profile"]["closed"] is True and [x["title"] for x in d["recommendations"]] ==
			["Thu hồi nợ quá hạn", "Khách đã ngừng"], d["recommendations"])

		o, g = manager.overview("dulich"), governance.get_governance("dulich")["debt"]
		c("kênh chỉ còn khách đã ngừng: ba màn cùng thấy khoản nợ của họ", [o["totals"].get("debt"), manager.receivables("dulich")["totals"]["debt"], g["balance"],
			o["totals"].get("closed_debt")] == [25 * M] * 3 + [{"count": 1, "debt": 25 * M}] and o["customers"] == [], (o["totals"], g))
		c("… mở được chi tiết của họ", K.err(manager.customer_detail, "dulich", dl[0]) is None, K.err(manager.customer_detail, "dulich", dl[0]))
	with K.billed(w, *bills), K.on("2027-03-10"):
		o = manager.overview("npp")
		c("ngoài mùa Tết: cần thanh toán = nợ quá hạn, cả của khách đã ngừng", (o["policy"], o["totals"]["required_payment"], o["risk"]["overdue"]) ==
			("normal", 250 * M, 250 * M), (o["policy"], o["totals"]["required_payment"], o["risk"]))
	with K.billed(w, *bills), K.on(TODAY):
		half = lambda k, v: max(0, v - sum(x["amount"] for x in w.live if x["customer"] == k and str(x["date"]) >= "2026-11-01") / M / 2)  # noqa: E731
		must = sum(half(k, v) for k, v in ((a1, 60), (a2, 80), (a3, 20), (b, 90))) * M
		got = manager.overview("npp")["totals"]["required_payment"]
		c("mùa Tết: cần thanh toán = nợ − nửa hoá đơn mùa Tết, cả của khách đã ngừng", near(got, must) and must == 130 * M, (got, must))
		for who in (dl[0], m1):
			ledger(who, -90 * M)
		frappe.db.commit()
		K.forget()
		got = {**seen("mt"), "chi tiết": manager.customer_detail("mt", m1)["finance"]["dso"]}
		c("kênh có số dư âm (trả trước): không có số ngày thu tiền", set(got.values()) == {None}, got)


# ═══ Nợ lẻ ═══════════════════════════════════════════════════════════════════
def small_(w):
	print("\n── Nợ lẻ dưới 1.000 đồng ──")
	blank(w)
	npp, group = of(w, "npp"), w.customer_group
	dust, penny, just, real = npp[:4]
	# Ba hoá đơn 333.333,1 đồng còn trong hạn + một hoá đơn cũ đã trả mà chưa gắn: rải số dư vào ba hoá đơn mới xong còn thừa phần lẻ của số thực.
	owes(dust, group[dust], [(333_333.1, -5), (333_333.1, -6), (333_333.1, -7), (50_000_000, 226)], paid=50_000_000)
	owes(penny, group[penny], [(999, 45)])
	owes(just, group[just], [(1_000, 45)])
	owes(real, group[real], [(100_000_000, -3), (30_000_000, 226)], paid=29_999_680)   # trong hạn 100 tr, lẻ 320 đồng ở hoá đơn cũ
	frappe.db.commit()
	bills = [{"day": back(n), "customer": k, "amount": 9_000_000} for k in npp[:4] for n in (5, 12, 19)]
	with K.billed(w, *bills), K.on(TODAY):
		top = {x["customer"]: (round(x["outstanding"]), x["oldest_days"]) for x in channel.get_npp_dashboard()["debt"]["top"]}
		c("NPP nợ nhiều nhất: phần lẻ không biến nợ trong hạn thành quá hạn 226 ngày; nợ 999 đồng không có mặt", top ==
			{real: (100_000_320, 0), dust: (999_999, 0), just: (1_000, 45)}, top)
		r, g = manager.receivables("npp"), governance.get_governance("npp")["debt"]
		c("Công nợ: chỉ khách nợ quá hạn từ 1.000 đồng; tổng vẫn cộng đủ", [x["customer"] for x in r["top"]] == [just] and r["totals"]["npp_with_debt"] == 1
			and near(r["totals"]["debt"], 101_002_318.3, 0.01) and near(r["totals"]["overdue"], 999 + 1000 + 320, 0.5) and near(g["balance"], 101_002_318.3, 0.01),
			(r["top"], r["totals"], g))
		tab = congno.get_debt_list()
		c("tab Công nợ: cũng vậy; khoản dưới 1.000 đồng có đánh dấu, không đếm là khách nợ", near(tab["totals"]["debt"], 101_002_318.3, 0.01)
			and near(tab["totals"]["overdue"], 999 + 1000 + 320, 0.5) and (tab["totals"]["owing"], tab["totals"]["late"]) == (3, 1)
			and [x["customer"] for x in tab["rows"] if x["small"]] == [penny], tab)
		act = {x["customer"]: (x["action"], x["health"]) for x in manager.action_center("npp")["rows"]}
		c("Cần xử lý: không gọi thu nợ vì mấy đồng lẻ, không trừ điểm", [act.get(k, ("", 100)) for k in (dust, penny, real)] == [("", 100)] * 3
			and act.get(just, "?")[0] == "Gọi thu nợ", act)
		got = [[x["title"] for x in manager.customer_detail("npp", k)["recommendations"] if "nợ" in x["title"]] for k in (dust, penny, just, real)]
		c("Chi tiết khách: cũng vậy", got == [[], [], ["Thu hồi nợ quá hạn"], []], got)
		queue = [x["customer"] for x in next(q for q in actions.get_action_queues()["queues"] if q["id"] == "no_31_60")["items"]]
		c("hàng đợi nợ 31–60 ngày: từ 1.000 đồng", queue == [just], queue)


# ═══ Hàng đợi việc cần làm ═══════════════════════════════════════════════════
def queue_(w):
	print("\n── Hàng đợi: đếm đủ khách, đọc sổ cái một lượt ──")
	blank(w)
	group = "Nhà phân phối"
	who = [f"Khách đông {i:02d}" for i in range(60)]
	for k in who:
		K.insert("Customer", name=k, customer_name=k, customer_group=group, disabled=0)
		w.customer_group[k], w.customer_name[k] = group, k
		owes(k, group, [(5_000_000, 45)])
	frappe.db.commit()
	with K.on(TODAY):
		q = next(q for q in actions.get_action_queues()["queues"] if q["id"] == "no_31_60")
		c("60 khách nợ 31–60 ngày: ghi đủ 60, đưa về 50 dòng đầu", (q["count"], len(q["items"])) == (60, 50), (q["count"], len(q["items"])))
		c("… Tổng quan ghi cùng số", overview.get_overview()["action_counts"]["no_31_60"] == 60)
		tab = congno.get_debt_list()
		c("… tab Công nợ liệt kê đủ 60, theo thứ tự mã khi nợ bằng nhau", [r["customer"] for r in tab["rows"]] == who and tab["totals"]["late"] == 60, tab["totals"])
	sql, asked = frappe.db.sql, []
	frappe.db.sql = lambda q, *a, **k: (asked.append(q), sql(q, *a, **k))[1]
	try:
		for name, call in (("Tổng quan", overview.get_overview), ("hàng đợi", actions.get_action_queues), ("Kênh NPP", channel.get_npp_dashboard),
				("Giám sát", governance.get_governance), ("Tổng quan kênh", lambda: manager.overview("npp")), ("Công nợ", lambda: manager.receivables("npp")),
				("tab Công nợ", congno.get_debt_list), ("tab Công nợ, trang một khách", lambda: congno.get_customer_debt(who[0]))):
			with K.on(TODAY):
				asked.clear()
				call()
			n = sum("GL Entry" in x for x in asked)
			c(f"{name}: đọc sổ cái một lần", n == 1, n)
	finally:
		frappe.db.sql = sql


# ═══ Khách đổi kênh ══════════════════════════════════════════════════════════
def moved_(w):
	print("\n── Khách đổi kênh; khách không ghi nhóm hàng ──")
	blank(w)
	npp, mt = of(w, "npp"), of(w, "mt")
	x, y, z = npp[1], mt[1], mt[2]
	to_mt, to_npp = w.customer_group[mt[0]], w.customer_group[npp[0]]
	weekly = [{"day": back(n), "customer": k, "amount": 3_000_000} for k in (x, y) for n in range(131, 240, 7)]     # lúc còn ở kênh cũ
	after = [{"day": back(n), "customer": k, "amount": 3_000_000} for k in (x, y) for n in range(2, 131, 7)]      # từ khi sang kênh mới
	was, now = {k: w.customer_group[k] for k in (x, y)}, {x: to_mt, y: to_npp}
	with K.regroup(w, x, to_mt), K.regroup(w, y, to_npp), K.billed(w, *weekly, *after), K.on(TODAY):
		for k in (x, y):
			frappe.db.sql("UPDATE `tabSales Invoice` SET customer_group = %s WHERE customer = %s AND docstatus = 1 AND posting_date <= %s", (was[k], k, back(131)))
		frappe.db.commit()
		assert w.customer_group[x] == now[x]
		queues = {q["id"]: [i["customer"] for i in q["items"]] for q in actions.get_action_queues()["queues"]}
		c("khách sang kênh khác vẫn mua hằng tuần: kênh cũ không báo quá nhịp, im lặng", not {x, y} & {k for v in ("qua_nhip", "mt_im_lang", "rot_segment") for k in queues[v]},
			queues)
		d = channel.get_npp_dashboard()
		c("… Kênh NPP: khách mới sang là khách của kênh, khách đã đi thì không", x not in {r["customer"] for r in d["overdue_reorder"]}
			and d["coverage"]["active"] == 1 and {r["segment"]: r["count"] for r in d["segments"]} == {"Ổn định": 1, "Chưa mua": len(npp) - 1}, (d["coverage"], d["segments"]))
		got = tet._mt_status([g for g, ch in S.KENH_NHOM.items() if ch == "mt"], D("2027-02-06"), 150, D(TODAY))
		c("Tết, chuỗi đã có đơn trong cửa sổ: tính cả chuỗi mới sang kênh MT", x in {r["customer"] for r in got["ordered"]} and y not in
			{r["customer"] for r in got["ordered"] + got["pending"]}, got)
	with K.regroup(w, x, to_mt), K.billed(w, *weekly[:3]), K.on("2026-08-10"):
		frappe.db.sql("UPDATE `tabSales Invoice` SET customer_group = %s WHERE customer = %s AND docstatus = 1", (was[x], x))
		frappe.db.commit()
		got = tet._mt_status([g for g, ch in S.KENH_NHOM.items() if ch == "mt"], D("2026-12-30"), 300, D("2026-08-10"))
		c("… hoá đơn của họ còn ghi nhóm cũ cũng tính", x in {r["customer"] for r in got["ordered"]}, got["ordered"])

	# Siêu thị: ba hoá đơn một ngày và phiếu trả không làm nhịp ngắn lại.
	addresses()
	bills = [{"day": back(n), "customer": z, "amount": v * 1_000_000} for n, v in ((70, 4), (70, 4), (70, 4), (40, 5), (10, 6), (3, -1))]
	with K.billed(w, *bills), K.on(TODAY):
		frappe.db.sql("UPDATE `tabSales Invoice` SET shipping_address_name = 'Siêu thị thử – Kho' WHERE customer = %s AND docstatus = 1", (z,))
		frappe.db.commit()
		row = manager.mt_chain_outlets(z)["outlets"][0]
		c("Siêu thị của chuỗi: nhịp đặt và số ngày im lặng tính theo ngày có hoá đơn bán", (row["avg_cycle"], row["days_since"], row["last_invoice"]) == (30, 10, back(10)), row)

	# Hai dòng 0 đồng, một dòng không ghi nhóm hàng: xếp hạng nhóm hàng không được lỗi (lỗi thì trang Khách lặng lẽ bỏ hết số hệ thống cũ).
	old = next(k for k in npp if k in w.keys["customers"].values() and customer.get_customer_detail(k, 1).get("history"))
	with K.billed(w, {"day": back(5), "customer": old, "amount": 0, "item": None, "name": "Phí ghi tay"}, {"day": back(5), "customer": old, "amount": 0, "item": "MH05"}), K.on(TODAY):
		frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_group = 'Nhóm chưa bán' WHERE name = 'SII-THEM-1'")
		frappe.db.commit()
		d = customer.get_customer_detail(old, 1)
		c("trang Khách, dòng hàng 0 đồng không ghi nhóm: vẫn còn số hệ thống cũ", bool(d.get("history")), list(d))


# ═══ Phân khúc khách ═════════════════════════════════════════════════════════
def segment_(w):
	print("\n── Phân khúc khách: một khách một phân khúc, mọi màn ──")
	blank(w)
	cases = (   # [(cách nay bao nhiêu ngày, mua bao nhiêu triệu)] → phân khúc
		([(180, 100), (90, 10), (14, 10)], "Ổn định"),              # ngày thứ 90 chỉ thuộc kỳ trước, ngày thứ 180 không thuộc kỳ nào
		([(200, 10), (90, 10), (89, 3), (5, 5)], "Ổn định"),
		([(200, 10), (14, 5)], "Tăng trưởng"),                      # 90 ngày trước không mua, nay mua lại
		([(100, 10), (14, 13)], "Tăng trưởng"),
		([(100, 10), (14, 7)], "Suy giảm"),
		([(90, 10), (14, 13)], "Mới"),
		([(100, 10), (44, 10)], "Ngủ đông"),
		([(100, 10)], "Mất"),
		([], "Chưa mua"),
		([(100, 10), (14, 10), (-20, 50)], "Ổn định"))              # hoá đơn ghi ngày chưa tới: chưa tính vào doanh số
	npp, mt = of(w, "npp"), of(w, "mt")
	who = [*npp, *mt][:len(cases)]
	want = {k: seg for k, (_, seg) in zip(who, cases)}
	bills = [{"day": back(n), "customer": k, "amount": v * 1_000_000} for k, (bought, _) in zip(who, cases) for n, v in bought]
	with K.billed(w, *bills), K.on(TODAY):
		got = {"Khách": {k: customer.get_customer_detail(k)["segment"] for k in who}}
		for name, ch, own in (("npp", "npp", npp), ("mt", "mt", mt)):
			own = [k for k in own if k in want]
			for months in (1, 3, 12):
				seen = {r["customer"]: r["segment"] for r in manager.overview(ch, months)["customers"]}
				got[f"Tổng quan kênh {name}, {months} tháng"] = {**want, **{k: seen[k] for k in own}}
			got[f"Hồ sơ khách {name}"] = {**want, **{k: manager.customer_detail(ch, k)["profile"]["segment"] for k in own}}
			got[f"Cần xử lý {name}"] = {**want, **{r["customer"]: r["segment"] for r in manager.action_center(ch)["rows"] if r["customer"] in want}}
		for name, seen in got.items():
			c(f"{name}: đúng phân khúc", seen == want, {k: (v, want[k]) for k, v in seen.items() if v != want[k]})
		counts = {r["segment"]: r["count"] for r in channel.get_npp_dashboard()["segments"]}
		c("Kênh NPP: số khách mỗi phân khúc", counts == {s: [want[k] for k in npp].count(s) for s in {want[k] for k in npp}}, counts)


# ═══ Mặt hàng đổi tên ════════════════════════════════════════════════════════
def rename_(w):
	print("\n── Mặt hàng đổi tên giữa chừng ──")
	blank(w)
	x, y, z = of(w, "npp")[1:4]
	total = len(of(w, "npp"))
	sold = lambda day, who, amount, item, name=None: {"day": day, "customer": who, "amount": amount * 1_000_000, "item": item, "uom": "Thùng",  # noqa: E731
		**({"name": name} if name else {})}
	before = {"MH05": "Zz tên trước khi đổi", "MH06": "Aa tên trước khi đổi", "MH01": "Zz hàng Tết tên trước"}   # tên ghi trên hoá đơn cũ
	bills = [sold("2026-08-10", x, 30, "MH05", before["MH05"]), sold("2026-08-20", y, 10, "MH05"),   # kỳ trước 40
		sold("2026-10-05", x, 45, "MH05", before["MH05"]), sold("2026-11-05", y, 5, "MH05"), sold("2026-12-05", z, 10, "MH05"),   # kỳ này 60
		sold("2026-03-10", x, 7, "MH06", before["MH06"]), sold("2026-05-10", y, 8, "MH06"),   # lâu không bán
		sold("2026-12-01", x, 3, None, "Dòng ghi tay một"), sold("2026-12-02", x, 2, None, "Dòng ghi tay hai")]
	name = w.item_name
	with K.billed(w, *bills), K.on(TODAY):
		d = manager.products("npp", 3)
		row = lambda r, *k: tuple(r[i] / 1e6 if i in ("revenue", "prev_revenue", "delta", "channel_revenue", "net") else r[i] for i in k)  # noqa: E731
		got = [row(r, "item_code", "item_name", "revenue", "prev_revenue", "growth_pct", "qty") for r in d["top"]]
		c("Sản phẩm kênh: một dòng, tên hiện tại, đủ tiền hai kỳ", got == [("MH05", name["MH05"], 60, 40, 50, 3)], got)
		got = {k: [row(r, "item_code", "item_name", "revenue", "prev_revenue", "delta") for r in v] for k, v in d["movers"].items() if v}
		one = [("MH05", name["MH05"], 60, 40, 20)]
		c("… tăng giảm: một dòng, không báo mã mới", got == {"up_abs": one, "up_pct": one}, got)
		got = [row(r, "item_code", "item_name", "buyers", "missing", "revenue") for r in d["coverage"]]
		c("… độ phủ: đếm đủ khách mua dưới cả hai tên", got == [("MH05", name["MH05"], 3, total - 3, 60)], got)
		got = [row(r, "item_code", "item_name", "last_sold", "qty") for r in manager.slow_skus("npp")]
		c("Mã bán chậm: một dòng, lần bán gần nhất", got == [("MH06", name["MH06"], "2026-05-10", 2)], got)
		d = manager.customer_detail("npp", x, 3)
		got = [row(r, "item_code", "item_name", "revenue", "prev_revenue", "growth_pct") for r in d["products"]]
		c("Hồ sơ khách: một dòng, đủ tiền hai kỳ", got == [("MH05", name["MH05"], 45, 30, 50)], got)
		got = [row(r, "item_code", "item_name", "channel_revenue", "buyers") for r in d["products_not_bought"]]
		c("… mã chưa nhập: một dòng", got == [("MH06", name["MH06"], 15, 2)], got)
		got = [row(r, "item_code", "item_name", "net") for r in report.get_business_report()["top_products_revenue"]]
		c("Kinh doanh chung: mỗi mã một dòng, dòng không ghi mã thì mỗi tên một dòng", got == [("MH05", name["MH05"], 100), ("MH06", name["MH06"], 8),
			(None, "Dòng ghi tay một", 3), (None, "Dòng ghi tay hai", 2)], got)
		got = [row(r, "item_code", "item_name", "qty") for r in manager.products("npp", 12, 1)["top"] if r["item_code"] == "MH05"]
		c("Sản phẩm kênh, kỳ có số hệ thống cũ: vẫn một dòng, đủ số thùng", got == [("MH05", name["MH05"], 5)], got)
	with K.billed(w, sold("2026-12-01", x, 4, "MH01", before["MH01"]), sold("2026-12-02", y, 6, "MH01")), K.on(TODAY):
		got = [row(r, "item_code", "item_name", "net") for r in tet_business.get_tet_business()["products"]]
		c("Tết: một dòng, tên hiện tại", got == [("MH01", name["MH01"], 10)], got)


# ═══ Khám phá ════════════════════════════════════════════════════════════════
def explore_(w):
	print("\n── Khám phá ──")
	a, b = "2026-11-01", "2026-12-24"
	pa, pb = "2026-09-01", "2026-10-24"      # lùi đúng hai tháng: tháng cuối của hai kỳ cùng trôi qua 24 ngày
	frappe.db.sql("UPDATE `tabSales Invoice` SET territory = NULL WHERE customer = %s", (of(w, "npp")[0],))
	frappe.db.sql("UPDATE `tabSales Invoice` SET territory = '' WHERE customer = %s", (of(w, "npp")[1],))
	bare = {"day": "2026-12-01", "customer": of(w, "npp")[2], "amount": 5_000_000, "item": None, "name": "Dòng ghi tay"}

	def naive(x, y, key) -> dict:
		out: dict = {}
		for r in w.live:
			if D(x) <= r["date"] <= D(y):
				k = key(r)
				out[k] = out.get(k, 0) + r["amount"]
		return out

	keys = {"channel": lambda r: S.KENH_NHOM.get(r["customer_group"], "khac"), "customer": lambda r: r["customer"],
		"item": lambda r: r["item_code"] or "", "item_group": lambda r: r["item_group"] or "", "month": lambda r: str(r["date"])[:7]}
	moved = {**keys, "month": lambda r: f"{r['date'].year}-{r['date'].month + 2}"}   # tháng của kỳ này mà ngày đó đem so
	gone = {"day": "2026-10-20", "customer": next(k for k in of(w, "dulich") if any(x["customer"] == k and str(x["date"]) > pb for x in w.live)), "amount": 4_000_000}
	K.quit_live(w, gone["customer"], pb)
	with K.billed(w, bare, gone), K.on(TODAY):
		bad = []
		for dim in (*keys, "territory"):
			d = explore.get_revenue_breakdown(dim, a, b, compare="prev")
			now, was = ((naive(x, y, by[dim]) if dim in keys else None) for x, y, by in ((a, b, keys), (pa, pb, moved)))
			total, before = (sum(naive(x, y, lambda r: 1).values()) for x, y in ((a, b), (pa, pb)))
			got = [sum(r[k] for r in d["rows"]) for k in ("value", "prev_value")]
			if not (K.all_near(got, (total, before)) and K.all_near([d["meta"]["total"], d["meta"]["prev_total"]], (total, before))):
				bad.append((dim, "cộng các dòng khác tổng", got, d["meta"], total, before))
			if now is not None and ({r["key"] for r in d["rows"]} != {*now, *was} or d["meta"]["count"] != len({*now, *was})
					or any(not near(r["value"], now.get(r["key"], 0)) or not near(r["prev_value"], was.get(r["key"], 0)) for r in d["rows"])):
				bad.append((dim, d["rows"][:3], {k: (now.get(k), was.get(k)) for k in [*now, *was][:3]}))
		c("mỗi chiều: từng dòng khớp hoá đơn, hai kỳ cộng lại đều đúng bằng tổng (kể cả hoá đơn ngoài các kênh, không ghi khu vực, không ghi mã)", not bad,
			bad[:3])
		row = next(r for r in explore.get_revenue_breakdown("customer", a, b, compare="prev")["rows"] if r["key"] == gone["customer"])
		c("khách chỉ mua kỳ trước vẫn có dòng: 0, giảm hết", row["value"] == 0 and row["prev_value"] >= 4_000_000 and row["growth_pct"] == -100, row)
		rows = {r["key"]: r["label"] for r in explore.get_revenue_breakdown("channel", a, b)["rows"]}
		c("theo Kênh có đủ Showroom và Khác", rows == {"npp": "NPP", "mt": "MT", "dulich": "Du lịch", "showroom": "Showroom", "khac": "Khác"}, rows)
		blank = [explore.get_revenue_breakdown(d, a, b)["rows"] for d in ("territory", "item")]
		rows = {r["key"]: r["label"] for r in explore.get_revenue_breakdown("month", a, b)["rows"]}
		c("theo Tháng: nhãn viết như mọi màn khác", rows == {"2026-11": "T11/2026", "2026-12": "T12/2026"}, rows)
		c("dòng không ghi khu vực, không ghi mã gọi là (trống), mỗi bảng một dòng", [[r["label"] for r in x if not r["key"]] for x in blank]
			== [["(trống)"]] * 2, blank)
		full = {r["key"]: r["prev_value"] for r in explore.get_revenue_breakdown("customer", a, b, compare="prev")["rows"]}
		few = explore.get_revenue_breakdown("customer", a, b, compare="prev", limit=5)
		c("chỉ lấy 5 dòng: cột kỳ so sánh vẫn đủ số, nói đủ có bao nhiêu dòng và tổng", len(few["rows"]) == 5 and few["meta"]["count"] == len(full) > 5
			and all(r["prev_value"] == full[r["key"]] for r in few["rows"]) and near(few["meta"]["total"], sum(naive(a, b, lambda r: 1).values()))
			and near(few["meta"]["prev_total"], sum(full.values())), few)
		got = list(csv.reader(io.StringIO(explore.get_revenue_breakdown("customer", a, b, compare="prev", limit=5, fmt="csv")["csv"])))
		c("… tệp CSV thì đủ mọi dòng", [r[0] for r in got[1:]] == list(full), len(got))
		bad = []
		before = " – ".join(f"{d[8:]}/{d[5:7]}/{d[:4]}" for d in explore.get_revenue_breakdown("channel", a, b, compare="prev")["meta"]["compare_period"].values())
		for dim, measure, compare, head in (("channel", "amount", "", ["Kênh", "Doanh số chưa VAT (đồng)"]), ("month", "amount", "prev", ["Tháng", "Doanh số chưa VAT (đồng)", f"Kỳ so sánh {before}", "Tăng trưởng (%)"]),
				("customer", "amount", "", ["Mã", "Khách hàng", "Doanh số chưa VAT (đồng)"]), ("item", "boxes", "prev", ["Mã", "Mặt hàng", "Số thùng", f"Kỳ so sánh {before}", "Tăng trưởng (%)"])):
			ask = {"measure": measure, "compare": compare}
			got = list(csv.reader(io.StringIO(explore.get_revenue_breakdown(dim, a, b, fmt="csv", **ask)["csv"])))
			rows = explore.get_revenue_breakdown(dim, a, b, **ask)["rows"]
			want = [[*([r["key"]] if head[0] == "Mã" else []), r["label"], f"{r['value']:.0f}", *([f"{r['prev_value']:.0f}", "" if r["growth_pct"] is None else f"{r['growth_pct']:g}".replace(".", ",")]
				if compare else [])] for r in rows]
			if got != [head, *want]:
				bad.append((dim, got[:3], want[:2]))
		c("file CSV: tên cột tiếng Việt, cột Mã chỉ khi có mã, kỳ so sánh là những ngày nào; đủ dòng như trên màn; số tròn không kèm .0, số lẻ sau dấu phẩy", not bad, bad)
		bad = []
		for x, y, compare, *want in (
				("2026-12-01", "2026-12-24", "prev", "2026-11-01", "2026-11-24"),      # Tháng này: mới 24 ngày thì so với 24 ngày đầu tháng trước
				("2026-11-01", "2026-11-30", "prev", "2026-10-01", "2026-10-31"),      # cả tháng so với cả tháng
				("2026-10-01", "2026-12-24", "prev", "2026-07-01", "2026-09-24"),      # Quý này
				("2026-12-10", "2026-12-24", "prev", "2026-11-25", "2026-12-09"),      # không từ ngày 1: ngần ấy ngày liền trước
				("2026-12-24", "2026-12-24", "prev", "2026-12-23", "2026-12-23"),
				("2026-05-01", "2026-12-24", "yoy", "2025-05-01", "2025-12-24"),
				("2027-02-01", "2027-02-28", "prev", "2027-01-01", "2027-01-31"),
				("2028-02-01", "2028-02-29", "yoy", "2027-02-01", "2027-02-28")):
			got = explore.get_revenue_breakdown("channel", x, y, compare=compare)["meta"]
			if (got["period"], got["compare_period"]) != ({"from": x, "to": y}, {"from": want[0], "to": want[1]}):
				bad.append((x, y, compare, want, got["compare_period"]))
		c("kỳ so sánh là những ngày nào, trả kèm để màn ghi ra", not bad, bad)
		c("ngày bắt đầu sau ngày kết thúc: báo lỗi, không trả bảng 0 đồng", K.err(explore.get_revenue_breakdown, "channel", b, a) == "ValidationError")
	who = of(w, "npp")[2]
	with K.billed(w, *[{"day": d, "customer": who, "amount": v * 1_000_000} for d, v in (("2026-11-05", 20), ("2026-11-28", 700), ("2026-12-05", 30))]), K.on(TODAY):
		got = [explore.get_revenue_breakdown("customer", x, y, compare="prev")["rows"] for x, y in (("2026-12-01", TODAY), ("2026-11-01", "2026-11-30"))]
		got, whole = (next(r for r in rows if r["key"] == who) for rows in got)
		each = [naive(x, y, lambda r: r["customer"])[who] for x, y in (("2026-12-01", TODAY), ("2026-11-01", "2026-11-24"), ("2026-11-01", "2026-11-30"))]
		c("Tháng này so kỳ trước: không cộng hoá đơn tháng trước ghi sau ngày 24", K.all_near([got["value"], got["prev_value"], whole["value"]], each)
			and each[2] - each[1] >= 700e6, (got, whole, each))
	day = next(d for d in map(back, range(1, 60)) if not any(x["customer"] == who and str(x["date"]) == d for x in w.live))
	with K.billed(w, {"day": day, "customer": who, "amount": 1_000_000.4, "uom": "Thùng"}), K.on(TODAY):
		frappe.db.sql("UPDATE `tabSales Invoice Item` SET qty = 2.5 WHERE name = 'SII-THEM-0'")
		frappe.db.commit()
		got = [[r[2] for r in csv.reader(io.StringIO(explore.get_revenue_breakdown("customer", day, day, measure=m, fmt="csv")["csv"])) if r[0] == who] for m in ("amount", "boxes")]
		c("file CSV: tiền tròn tới đồng, nửa thùng ghi dấu phẩy để Excel cộng được", got == [["1000000"], ["2,5"]], got)
	with K.billed(w, {"day": "2025-11-20", "customer": who, "amount": 7_000_000}, {"day": "2025-12-20", "customer": who, "amount": 9_000_000},
			{"day": "2025-12-28", "customer": who, "amount": 90_000_000}), K.on(TODAY):
		got = {r["key"]: r["prev_value"] for r in explore.get_revenue_breakdown("month", a, b, compare="yoy")["rows"]}
		c("theo Tháng, so cùng kỳ: tháng 11, 12 năm trước nằm cùng dòng với tháng 11, 12 năm nay", got == {"2026-11": 7e6, "2026-12": 9e6}, got)


# ═══ Thứ tự khi bằng nhau ════════════════════════════════════════════════════
def order_(w):
	print("\n── Hai dòng bằng nhau ──")
	day, who = "2026-12-20", of(w, "npp")[0]
	codes = sorted(w.item_name)[:12]
	assert len(codes) == 12
	blank(w)
	for turn, bills in enumerate(([codes[::-1]], [codes[::2], codes[1::2]])):
		same = [{"day": day, "customer": who, "amount": 5_000_000, "item": i} for part in bills for i in part]
		with K.billed(w, *same), K.on(TODAY):
			d = report.get_business_report()
			got = [[r["item_code"] for r in d[k]] for k in ("top_products_revenue", "top_products_qty")]
			c(f"Kinh doanh chung, cách ghi {turn + 1}: 12 mã bằng nhau thì 10 mã đầu theo thứ tự mã", got == [codes[:10]] * 2, got)
			got = [r["key"] for r in explore.get_revenue_breakdown("item", day, day)["rows"]]
			c(f"Khám phá, cách ghi {turn + 1}: theo thứ tự mã", got == codes, got)
	people = sorted(w.customer_group)[:14]
	with K.billed(w, *[{"day": day, "customer": k, "amount": 5_000_000} for k in people[::-1]]), K.on(TODAY):
		got = [r["customer"] for r in report.get_business_report()["top_customers"]]
		c("Kinh doanh chung: khách bằng nhau theo thứ tự mã khách", got == people, got)

	# Các bảng dưới gom khách / mã hàng bằng set: mỗi tiến trình Python băm chuỗi một kiểu, nên hai lần tải do hai tiến trình trả lời.
	npp, mt, gift = of(w, "npp"), of(w, "mt"), min(i for i, g in w.item_group.items() if g and "Tết" in g)
	names = lambda rows, k="customer_name": [r[k] for r in rows]  # noqa: E731
	with K.billed(w, *[{"day": day, "customer": k, "amount": 5_000_000, "item": gift} for k in [*npp, *mt][::-1]]), K.on(TODAY):
		got = names(channel.get_mt_dashboard()["chains"])
		c(f"Kênh MT: {len(mt)} chuỗi bằng nhau theo tên", len(mt) > 3 and got == sorted(w.customer_name[k] for k in mt), got)
		got = names(governance.get_governance()["movers"]["up"], "customer")
		c("Giám sát: 10 khách tăng bằng nhau theo mã khách", got == sorted([*npp, *mt])[:10], got)
		tables = {t["key"]: names(t["rows"]) for t in tet_business.get_tet_business()["customer_tables"]}
		c("Tết: khách bằng nhau theo tên", tables == {k: sorted(w.customer_name[x] for x in v) for k, v in (("npp", npp), ("mt", mt))}, tables)
		got = names(manager.sku_white_space("npp", "MH-KHONG-CO", 1))
		c("Khách chưa mua mã hàng: bằng nhau theo tên", got == sorted(w.customer_name[k] for k in npp), got)
	then, M = "2026-11-10", 1_000_000
	for name, keys, bills in (("mới bán", ("up_abs", "new"), {day: 5}), ("giảm", ("down",), {then: 5}), ("tăng, cả tiền lẫn phần trăm,", ("up_abs", "up_pct"), {day: 6, then: 4})):
		with K.billed(w, *[{"day": d, "customer": who, "amount": v * M, "item": i, "uom": "Thùng"} for i in codes[::-1] for d, v in bills.items()]), K.on(TODAY):
			d = manager.products("npp", 1)
			got = [names(d["movers"][k], "item_code") for k in keys] + [names(d["coverage"], "item_code")[:10]] * (day in bills)
			c(f"Sản phẩm kênh: 12 mã {name} bằng nhau thì 10 mã đầu theo thứ tự mã", got == [codes[:10]] * (len(keys) + (day in bills)), got)
	fresh = [f"MA-THU-{i:02d}" for i in range(12)]      # chưa có ở hệ thống cũ, kỳ 12 tháng gộp cả số cũ
	for i in fresh:
		K.insert("Item", name=i, item_code=i, item_name=i, item_group="Sản phẩm khác")
		w.item_name[i], w.item_group[i] = i, "Sản phẩm khác"
	gifts = dict(zip(("MA-TET-3", "MA-TET-1", "MA-TET-2"), ("Zen thử", "an thử", "Đại lý thử")))      # mã: tên hàng Tết
	for i, name in gifts.items():
		K.insert("Item", name=i, item_code=i, item_name=name, item_group="Hàng Tết")
		w.item_name[i], w.item_group[i] = name, "Hàng Tết"
	with K.billed(w, *[{"day": day, "customer": who, "amount": 5 * M, "item": i} for i in fresh[::-1]]), K.on(TODAY):
		got = [x["item_code"] for x in manager.products("npp", 12, 1)["top"] if x["item_code"] in fresh]
		c("Sản phẩm kênh, kỳ có số hệ thống cũ: 12 mã bằng nhau theo thứ tự mã", got == fresh, got)

	# MariaDB xếp "an, Đại lý, Zen", Python xếp "Zen, an, Đại lý": bảng nào cũng phải theo một thứ tự do mã chọn, không theo thứ tự câu SQL trả về.
	three, places = lambda ch: [f"{x} {ch}" for x in ("Zen thử", "an thử", "Đại lý thử")], ("An Giang", "Hà Nội", "Đồng Nai")  # noqa: E731
	kinds = {"npp": range(35, 180, 10), "mt": [35], "dulich": [35, 45, 55]}      # đã mua cách đây bao nhiêu ngày
	for ch in kinds:
		group = w.customer_group[of(w, ch)[0]]
		for k, place in list(zip(three(ch), places))[::-1]:
			K.insert("Customer", name=k, customer_name=k, customer_group=group, disabled=0, territory=place)
			K.insert("Customer Credit Limit", name=f"CL-{k}", parent=k, parenttype="Customer", parentfield="credit_limits", company="X", credit_limit=9_000_000)
			w.customer_group[k], w.customer_name[k] = group, k
	for k in three("npp")[::-1]:
		owes(k, w.customer_group[k], [(5_000_000, 45)])
	with K.billed(w, *[{"day": back(n), "customer": k, "amount": 5_000_000, "item": i} for ch, days in kinds.items()
			for k, i in list(zip(three(ch), gifts))[::-1] for n in days]), K.on(TODAY):
		for k, place, odd in zip(three("dulich"), places, ("Zx", "ab", "Đx")):       # odd: tỉnh gõ sai, không nhận ra
			frappe.db.sql("UPDATE `tabSales Invoice` SET `custom_tỉnh` = %s WHERE customer = %s", (place, k))
			frappe.db.sql("UPDATE `tabSales Invoice` SET `custom_tỉnh` = %s WHERE customer = %s", (odd, k.replace("dulich", "mt")))
		frappe.db.commit()
		n, o, r, m = channel.get_npp_dashboard(), manager.overview("npp", 12), manager.receivables("npp"), governance.get_governance()["movers"]
		g, t = geo.get_province_sales(), tet_business.get_tet_business()
		got = {**{x["id"]: names(x["items"], "customer") for x in actions.get_action_queues()["queues"]}, "nhịp": names(n["overdue_reorder"], "customer"),
			"đổi phân khúc": names(n["segment_changes"], "customer"), "ít nhóm hàng": names(n["sku_mix"]["thieu"], "customer"),
			"nợ nhiều nhất": names(n["debt"]["top"], "customer"), "Công nợ": names(r["top"], "customer"), "hạn mức": names(r["credit"], "customer"),
			"tab Công nợ": names(congno.get_debt_list()["rows"], "customer"),
			"Cần xử lý": names(manager.action_center("npp")["rows"], "customer"), "khách quen im ắng": names(channel.get_tourism_dashboard()["quiet_regulars"], "customer"),
			"chưa mua mã": names(manager.sku_white_space("npp", "MH-KHONG-CO", 12), "customer"),
			"giảm": names(m["down"], "customer"), "tăng": names(m["up"], "customer"), "khu vực": names([x for x in o["by_territory"] if x["revenue"]], "territory"),
			"tỉnh": [x["province"] for x in g["provinces"]], "không rõ tỉnh": [x["raw"] for x in g["unmatched"] if x["raw"] != "(bỏ trống)"],
			"Tết, khách": names({x["key"]: x["rows"] for x in t["top_by_channel"]}["npp"], "label"), "Tết, mã hàng": names(t["products"], "item_name"), "Tết, siêu thị": names(t["outlets"]),
			"Tết, tích luỹ": names(tet.get_tet_dashboard(None, "mt", None, 90)["accum"]["rows"])}
		want = {**dict.fromkeys(("qua_nhip", "no_31_60", "rot_segment", "thieu_sku", "nhịp", "đổi phân khúc", "ít nhóm hàng", "nợ nhiều nhất", "Công nợ",
			"tab Công nợ", "hạn mức", "Cần xử lý", "chưa mua mã", "giảm", "Tết, khách"), three("npp")),
			**dict.fromkeys(("mt_im_lang", "Tết, siêu thị", "Tết, tích luỹ"), three("mt")), "Tết, mã hàng": [*gifts.values()], "khách quen im ắng": three("dulich"), "tăng": three("dulich") + three("mt"),
			"khu vực": [*places], "tỉnh": [*places], "không rõ tỉnh": ["Zx", "ab", "Đx"]}
		c(f"{len(want)} bảng khác: ba khách, ba tỉnh bằng nhau cũng theo một thứ tự", got == want, {k: (got.get(k), want[k]) for k in want if got.get(k) != want[k]})
	addresses()
	with K.billed(w, *[{"day": day, "customer": mt[0], "amount": 5 * M} for _ in places]), K.on(TODAY):
		for i, place in enumerate(places):
			frappe.db.sql("UPDATE `tabSales Invoice` SET shipping_address_name = %s WHERE name = %s", (place, f"SI-THEM-{i}"))
		frappe.db.commit()
		got = names(manager.mt_chain_outlets(mt[0])["outlets"], "outlet")
		c("Chuỗi MT: ba siêu thị bằng nhau theo một thứ tự", got == [*places], got)


GROUPS = {"debt": debt_, "dso": dso_, "small": small_, "cycle": cycle_, "segment": segment_, "moved": moved_, "rename": rename_, "explore": explore_,
	"queue": queue_, "order": order_}


def main():
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name](K.world())   # nhóm nào cũng sửa dữ liệu: dựng lại cho từng nhóm
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
