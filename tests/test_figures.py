"""Cùng một con số thì mọi màn của /kd phải ra như nhau, và đúng: công nợ của một khách, của một kênh, của cả phòng; chu kỳ đặt hàng;
phân khúc của một khách; mặt hàng đổi tên vẫn là một dòng; Khám phá cộng đủ mọi hoá đơn; hai dòng bằng nhau luôn cùng một thứ tự.

Chạy: BC_TEST_DB=pkd_test_figures python3 -B tests/test_figures.py [debt cycle segment rename explore order]   (cần repo bc, xem
kd_seed.py)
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

from pkd.api import actions, channel, customer, debt, explore, governance, manager, overview, report, tet_business  # noqa: E402

c = Check()
TODAY = "2026-12-24"
CH = ("npp", "mt", "dulich", "showroom", "khac")
D = datetime.date.fromisoformat
AGES = ("current", "d1_30", "d31_60", "d61_90", "over_90")


def of(w, ch) -> list:
	"""Khách của kênh theo nhóm HIỆN TẠI, xếp theo tên."""
	return sorted(k for k, g in w.customer_group.items() if S.KENH_NHOM.get(g, "khac") == ch)


# ═══ Công nợ ═════════════════════════════════════════════════════════════════
def ledger(who, amount) -> None:
	"""Một bút toán sổ cái của khách: dương = khách nợ thêm, âm = khách trả."""
	n = frappe.db.sql("SELECT COUNT(*) FROM `tabGL Entry`")[0][0]
	K.insert("GL Entry", name=f"GL-NO-{n}", posting_date="2026-06-01", account="131 - HGC", party_type="Customer", party=who, debit=max(amount, 0),
		credit=max(-amount, 0), is_cancelled=0)


def owes(who, group, bills=(), paid=0, by_entry=0) -> None:
	"""bills: [(còn nợ, quá hạn bao nhiêu ngày; ≤ 0 = còn trong hạn)] mỗi dòng một hoá đơn; paid: khách đã trả mà chưa gắn vào hoá đơn;
	by_entry: nợ ghi bằng bút toán, không có hoá đơn."""
	for i, (left, late) in enumerate(bills):
		due = D(TODAY) - datetime.timedelta(days=late)
		K.insert("Sales Invoice", name=f"SI-NO-{who}-{i}", docstatus=1, posting_date=due - datetime.timedelta(days=15), due_date=due, customer=who,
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
	frappe.db.sql("UPDATE `tabCustomer` SET disabled = 1 WHERE name = %s", (npp[4],))
	group = w.customer_group
	owes(npp[0], group[npp[0]], [(10_000_000, -5), (20_000_000, 45)])              # một hoá đơn trong hạn, một quá hạn
	owes(npp[1], group[npp[1]], [(12_000_000, 100), (8_000_000, 10)], paid=15_000_000)   # trả chưa gắn hoá đơn: còn 5 tr, thuộc hoá đơn mới nhất
	owes(npp[2], group[npp[2]], by_entry=7_000_000)                                # nợ bút toán, không biết tuổi
	owes(npp[3], group[npp[3]], paid=9_000_000)                                    # trả trước
	owes(npp[4], group[npp[4]], [(11_000_000, 70)])                                # khách đã ngừng vẫn còn nợ
	owes(mt[0], "Nhà phân phối", [(13_000_000, 20)])                               # hoá đơn lập khi còn là NPP, nay thuộc MT
	owes(mt[1], group[mt[1]], [(4_000_000, 95)], by_entry=2_000_000)
	owes(dl[0], group[dl[0]], [(3_000_000, 33)])
	owes(other[0], group[other[0]], [(6_000_000, -1)])
	# {khách: (số dư, tuổi nợ, không biết tuổi, tiền chưa gắn hoá đơn)} cộng tay
	want = {npp[0]: (30e6, {"current": 10e6, "d31_60": 20e6}, 0, 0), npp[1]: (5e6, {"d1_30": 5e6}, 0, 15e6), npp[2]: (7e6, {}, 7e6, 0),
		npp[3]: (-9e6, {}, 0, 9e6), npp[4]: (11e6, {"d61_90": 11e6}, 0, 0), mt[0]: (13e6, {"d1_30": 13e6}, 0, 0),
		mt[1]: (6e6, {"over_90": 4e6}, 2e6, 0), dl[0]: (3e6, {"d31_60": 3e6}, 0, 0), other[0]: (6e6, {"current": 6e6}, 0, 0)}
	frappe.db.commit()

	def late(who):
		return max(0, want[who][0]) - want[who][1].get("current", 0)

	def aged(b, who_all) -> bool:
		"""Khối tuổi nợ của nhiều khách: từng ô đúng, cộng các ô + phần không rõ − trả trước = tổng."""
		b = {**b, "over_90": b.get("over_90", b.get("d90p"))}
		return all(near(b[k], sum(want[x][1].get(k, 0) for x in who_all)) for k in AGES)

	with K.on(TODAY):
		bad = []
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
				if (row is None) != (who == npp[4]) or (row and not near(row["debt"], balance)):
					bad.append(("bảng khách của kênh", who, row and row["debt"]))
				row = next((r for r in manager.action_center(ch)["rows"] if r["customer"] == who), None)
				if row and not (near(row["debt"], balance) and near(row["overdue"], late(who))):
					bad.append(("Cần xử lý", who, row))
		c("trang Khách = Chi tiết khách = bảng khách của kênh = Cần xử lý, có tiền chưa gắn hoá đơn, bút toán, trả trước", not bad, bad[:3])

		chains = {r["customer"]: r["outstanding"] for r in channel.get_mt_dashboard()["chains"]}
		c("bảng chuỗi MT: chuỗi mới chuyển từ NPP sang cũng có nợ", all(near(chains.get(k), want[k][0]) for k in mt[:2]), {k: chains.get(k) for k in mt[:2]})
		top = [(r["customer"], r["outstanding"], r["oldest_days"]) for r in channel.get_npp_dashboard()["debt"]["top"]]
		c("NPP nợ nhiều nhất: đúng số, lâu nhất bao nhiêu ngày, nợ bút toán thì không biết", top == [
			(npp[0], 30e6, 45), (npp[4], 11e6, 70), (npp[2], 7e6, None), (npp[1], 5e6, 10)], top)
		queue = next(q for q in actions.get_action_queues()["queues"] if q["id"] == "no_31_60")["items"]
		c("hàng đợi Nợ 31–60 ngày = ô 31–60 ngày của từng khách", [(x["customer"], x["value"]) for x in queue] == [(npp[0], 20e6), (dl[0], 3e6)], queue)

		bad = []
		for ch in ("npp", "mt", "dulich"):
			who_all = [k for k in want if k in of(w, ch)]
			total, overdue = sum(want[k][0] for k in who_all), sum(late(k) for k in who_all)
			unknown, advance = sum(want[k][2] for k in who_all), -sum(min(0, want[k][0]) for k in who_all)
			g, r, o, a = governance.get_governance(ch)["debt"], manager.receivables(ch), manager.overview(ch), debt.get_debt_aging(ch)
			got = {"Giám sát": g["balance"], "Công nợ": r["totals"]["debt"], "Tổng quan kênh": o["totals"]["debt"], "tuổi nợ kênh": a["buckets"]["total"]}
			if ch == "npp":
				b = channel.get_npp_dashboard()["debt"]["buckets"]
				got["Kênh NPP"] = b["total"]
				if not (aged(b, who_all) and near(b.get("unknown"), unknown) and near(b.get("advance"), advance)):
					bad.append(("ô tuổi nợ Kênh NPP", b))
			if any(not near(v, total) for v in got.values()):
				bad.append((ch, "tổng nợ", total, got))
			got = {"Giám sát": g["overdue"], "Công nợ": r["totals"]["overdue"], "Tổng quan kênh": o["risk"]["overdue"]}
			if any(not near(v, overdue) for v in got.values()):
				bad.append((ch, "quá hạn", overdue, got))
			if not (aged(r["buckets"], who_all) and near(r["totals"].get("unknown"), unknown) and near(r["totals"].get("advance"), advance)):
				bad.append((ch, "ô tuổi nợ Công nợ", r["buckets"], r["totals"]))
			for b in (a["buckets"], next(x for x in a["by_channel"] if x["key"] == ch)):
				if not near(sum(b[k] for k in ("current", "d1_30", "d31_60", "d61_90", "d90p")) + b.get("unknown", 0) - b.get("advance", 0), b["total"]):
					bad.append((ch, "cộng các ô không ra tổng", b))
		c("tổng nợ, quá hạn, tuổi nợ của từng kênh: Kênh NPP = Công nợ = Tổng quan kênh = Giám sát", not bad, bad[:3])
		o, r = manager.overview("npp"), manager.receivables("npp")
		c("khách đã ngừng còn nợ: tính vào tổng của kênh, nói rõ bao nhiêu", o["totals"].get("closed_debt") == {"count": 1, "debt": 11e6}
			and [x["customer"] for x in r["top"] if x.get("closed")] == [npp[4]] and npp[4] not in {x["customer"] for x in o["customers"]}, o["totals"])
		c("tổng quan kênh: cộng nợ từng khách + khách đã ngừng = tổng", near(sum(x["debt"] for x in o["customers"]) + 11e6, o["totals"]["debt"]))

		a, g = overview.get_overview()["aging_total"], governance.get_governance()["debt"]
		total = sum(v[0] for v in want.values())
		c("cả phòng: Tổng quan = Giám sát = cộng mọi khách, kể cả khách ngoài các kênh", near(a["total"], total) and near(g["balance"], total)
			and aged(a, list(want)) and near(a.get("unknown"), 9e6) and near(a.get("advance"), 9e6), (total, a, g))


# ═══ Chu kỳ đặt hàng ═════════════════════════════════════════════════════════
def cycle_(w):
	print("\n── Chu kỳ đặt hàng ──")
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2 WHERE posting_date > %s", (TODAY,))
	frappe.db.commit()
	days: dict = {}
	for name, who, day in frappe.db.sql("SELECT name, customer, posting_date FROM `tabSales Invoice` WHERE docstatus = 1"):
		days.setdefault(who, []).append(day)
	want = {k: (max(v) - min(v)).days / (len(v) - 1) for k, v in days.items() if len(v) > 1 and max(v) > min(v)}
	bad, late, n = [], set(), 0
	with K.on(TODAY):
		for ch in ("npp", "mt", "dulich"):
			detail = {k: manager.customer_detail(ch, k)["profile"]["avg_cycle"] for k in of(w, ch)}
			for months in (1, 3, 12):
				for r in manager.overview(ch, months)["customers"]:
					k, cyc = r["customer"], want.get(r["customer"])
					n += cyc is not None
					over = bool(cyc and (D(TODAY) - max(days[k])).days > cyc * K.SETTINGS["he_so_qua_nhip"])
					late |= {k} if over else set()
					if not (r["avg_cycle"] is None and cyc is None or cyc is not None and near(r["avg_cycle"], cyc, 0.051)) or r["overdue_reorder"] is not over:
						bad.append((k, f"{months} tháng", r["avg_cycle"], cyc, r["overdue_reorder"], over))
					if not (detail[k] is None and cyc is None or near(detail[k], cyc, 0.051)):
						bad.append((k, "Chi tiết khách", detail[k], cyc))
	c("chu kỳ = (đơn cuối − đơn đầu) ÷ (số đơn − 1) từ trước tới nay, xem kỳ 1, 3 hay 12 tháng đều một số; cờ quá nhịp theo đó", n > 30 and not bad, (n, bad[:4]))
	c("… có gặp khách quá nhịp", bool(late), late)


# ═══ Phân khúc khách ═════════════════════════════════════════════════════════
def segment_(w):
	print("\n── Phân khúc khách: một khách một phân khúc, mọi màn ──")
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2")
	frappe.db.commit()
	w.live = []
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
	day = lambda n: (D(TODAY) - datetime.timedelta(days=n)).isoformat()  # noqa: E731
	bills = [{"day": day(n), "customer": k, "amount": v * 1_000_000} for k, (bought, _) in zip(who, cases) for n, v in bought]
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
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2")
	frappe.db.commit()
	w.live = []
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
	pa, pb = "2026-09-08", "2026-10-31"      # đúng 54 ngày liền trước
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
	with K.billed(w, bare), K.on(TODAY):
		bad = []
		for dim in (*keys, "territory"):
			d = explore.get_revenue_breakdown(dim, a, b, compare="prev")
			now, was = ((naive(x, y, keys[dim]) if dim in keys else None) for x, y in ((a, b), (pa, pb)))
			total = sum(naive(a, b, lambda r: 1).values())
			if not near(sum(r["value"] for r in d["rows"]), total):
				bad.append((dim, "cộng các dòng khác tổng", sum(r["value"] for r in d["rows"]), total))
			if now is not None and ({r["key"] for r in d["rows"]} != set(now) or any(not near(r["value"], now[r["key"]])
					or not near(r["prev_value"], was.get(r["key"], 0)) for r in d["rows"])):
				bad.append((dim, d["rows"][:3], {k: now[k] for k in list(now)[:3]}))
		c("mỗi chiều: từng dòng khớp hoá đơn, cộng lại đúng bằng tổng (kể cả hoá đơn ngoài các kênh, không ghi khu vực, không ghi mã)", not bad, bad[:3])
		rows = {r["key"]: r["label"] for r in explore.get_revenue_breakdown("channel", a, b)["rows"]}
		c("theo Kênh có đủ Showroom và Khác", rows == {"npp": "NPP", "mt": "MT", "dulich": "Du lịch", "showroom": "Showroom", "khac": "Khác"}, rows)
		blank = [explore.get_revenue_breakdown(d, a, b)["rows"] for d in ("territory", "item")]
		c("dòng không ghi khu vực, không ghi mã gọi là (trống), mỗi bảng một dòng", [[r["label"] for r in x if not r["key"]] for x in blank]
			== [["(trống)"]] * 2, blank)
		full = {r["key"]: r["prev_value"] for r in explore.get_revenue_breakdown("customer", a, b, compare="prev")["rows"]}
		few = explore.get_revenue_breakdown("customer", a, b, compare="prev", limit=5)["rows"]
		c("chỉ lấy 5 dòng: cột kỳ so sánh vẫn đủ số", len(few) == 5 and all(r["prev_value"] == full[r["key"]] for r in few), few)
		bad = []
		for dim, measure, compare, head in (("channel", "amount", "", ["Mã", "Kênh", "Doanh số chưa VAT (đồng)"]),
				("item", "boxes", "prev", ["Mã", "Mặt hàng", "Số thùng", "Kỳ so sánh", "Tăng trưởng (%)"])):
			ask = {"measure": measure, "compare": compare}
			got = list(csv.reader(io.StringIO(explore.get_revenue_breakdown(dim, a, b, fmt="csv", **ask)["csv"])))
			rows = explore.get_revenue_breakdown(dim, a, b, **ask)["rows"]
			want = [[r["key"], r["label"], f"{r['value']:.0f}", *([f"{r['prev_value']:.0f}", "" if r["growth_pct"] is None else str(r["growth_pct"])]
				if compare else [])] for r in rows]
			if got != [head, *want]:
				bad.append((dim, got[:3], want[:2]))
		c("file CSV: tên cột tiếng Việt, đủ dòng như trên màn (cả dòng Khác), số tròn không kèm .0", not bad, bad)


# ═══ Thứ tự khi bằng nhau ════════════════════════════════════════════════════
def order_(w):
	print("\n── Hai dòng bằng nhau ──")
	day, who = "2026-12-20", of(w, "npp")[0]
	codes = sorted(w.item_name)[:12]
	assert len(codes) == 12
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2")
	frappe.db.commit()
	w.live = []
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
	npp, mt, tet = of(w, "npp"), of(w, "mt"), sorted(i for i, g in w.item_group.items() if g and "Tết" in g)
	names = lambda rows, k="customer_name": [r[k] for r in rows]  # noqa: E731
	with K.billed(w, *[{"day": day, "customer": k, "amount": 5_000_000, "item": tet[0]} for k in [*npp, *mt][::-1]]), K.on(TODAY):
		got = names(channel.get_mt_dashboard()["chains"])
		c(f"Kênh MT: {len(mt)} chuỗi bằng nhau theo tên", len(mt) > 3 and got == sorted(w.customer_name[k] for k in mt), got)
		got = names(governance.get_governance()["movers"]["up"], "customer")
		c("Giám sát: 10 khách tăng bằng nhau theo mã khách", got == sorted([*npp, *mt])[:10], got)
		tables = {t["key"]: names(t["rows"]) for t in tet_business.get_tet_business()["customer_tables"]}
		c("Tết: khách bằng nhau theo tên", tables == {k: sorted(w.customer_name[x] for x in v) for k, v in (("npp", npp), ("mt", mt))}, tables)
		got = names(manager.sku_white_space("npp", "MH-KHONG-CO", 1))
		c("Khách chưa mua mã hàng: bằng nhau theo tên", got == sorted(w.customer_name[k] for k in npp), got)
	with K.billed(w, *[{"day": day, "customer": who, "amount": 5_000_000, "item": i, "uom": "Thùng"} for i in codes[::-1]]), K.on(TODAY):
		moved = manager.products("npp", 1)["movers"]
		got = [names(moved[k], "item_code") for k in ("up_abs", "new")]
		c("Sản phẩm kênh: 12 mã tăng bằng nhau thì 10 mã đầu theo thứ tự mã", got == [codes[:10]] * 2, got)


GROUPS = {"debt": debt_, "cycle": cycle_, "segment": segment_, "rename": rename_, "explore": explore_, "order": order_}


def main():
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name](K.world())   # nhóm nào cũng sửa dữ liệu: dựng lại cho từng nhóm
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
