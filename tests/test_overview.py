"""Số hệ thống cũ trong Tổng quan, Công nợ, Theo ngày, Giám sát và Kinh doanh Tết (overview.py, debt.py, daily.py, governance.py,
tet_business.py). Kỳ vọng tính từ dòng TRẦN của thế giới thử, không gọi code đang thử.

Chạy: BC_TEST_DB=pkd_test_overview python3 -B tests/test_overview.py [tên nhóm …]   (cần repo bc, xem kd_seed.py)
"""
import datetime
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_overview")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
import ls_fixture as F  # noqa: E402
from kd_seed import S, Check, all_near, err, insert, month_end, months_of, near, seed, years_ago  # noqa: E402

from pkd.api import daily, debt, governance, overview, tet_business  # noqa: E402

D = datetime.date
DAY = datetime.timedelta(days=1)
CH = ("npp", "mt", "dulich", "showroom", "khac")
CUT = "2026-04"
c = Check()


def ym(d) -> str:
	return str(d)[:7]


def pc(a, b, n=1):
	return round(float(a) / float(b) * 100, n) if b else None


def grow(a, b):
	"""% tăng trưởng như payload: nền dưới 1 triệu → None."""
	return round((float(a) - float(b)) / float(b) * 100, 1) if b >= 1_000_000 else None


def part(a, whole):
	"""Đến nay bằng bao nhiêu % cả tháng năm trước: nền dưới 1 triệu → None."""
	return pc(a, whole) if whole >= 1_000_000 else None


def ok_pct(got, want) -> bool:
	return (got is None and want is None) or (got is not None and want is not None and abs(got - want) <= 0.11)


# ═══ Tổng quan ═══════════════════════════════════════════════════════════════
def overview_(w):
	print("\n── Tổng quan ──")
	for day in ("2026-05-20", "2026-05-31", "2026-06-30", "2026-12-24", "2026-12-31", "2027-02-10", "2027-02-28", "2027-06-15"):
		t = D.fromisoformat(day)
		start, ly = t.replace(day=1), years_ago(day)
		with K.on(day):
			d = overview.get_overview(1)
			mtd, year = K.expect(w, start, t, by="channel"), K.expect(w, ly, month_end(ly), by="channel")
			whole = t == month_end(t)
			label = f"T{ly.month}/{ly.year}"
			c(f"{day}: cả tháng này năm trước, từng kênh + tổng", all(x["ly_month"]["label"] == label and
				near(x["ly_month"]["gross"], year.get(x["key"], K.ZERO)["gross"]) for x in d["channels"])
				and near(d["total"]["ly_month"]["gross"], sum(v["gross"] for v in year.values())), d["total"]["ly_month"])
			c(f"{day}: đến nay bằng bao nhiêu %", all(ok_pct(x["ly_month"]["reached_pct"], part(mtd.get(x["key"], K.ZERO)["gross"],
				year.get(x["key"], K.ZERO)["gross"])) for x in d["channels"]) and ok_pct(d["total"]["ly_month"]["reached_pct"],
				pc(sum(v["gross"] for v in mtd.values()), sum(v["gross"] for v in year.values()))))
			# Cùng số ngày năm trước: chỉ khi năm trước đã ở ERPNext, hoặc hôm nay là ngày cuối tháng.
			can = whole or ym(ly) > CUT
			same_days = K.expect(w, ly, month_end(ly) if whole else ly.replace(day=t.day), by="channel")
			c(f"{day}: YoY {'có' if can else 'để trống'}", all(ok_pct(x["yoy_pct"], grow(mtd.get(x["key"], K.ZERO)["gross"],
				same_days.get(x["key"], K.ZERO)["gross"]) if can else None) for x in d["channels"]), d["total"]["yoy_pct"])
			# Cùng số ngày tháng trước.
			ps = (start - DAY).replace(day=1)
			pe = min(ps + (t - start), month_end(ps))
			prev = K.expect(w, ps, pe)
			can = ym(ps) > CUT or pe >= month_end(ps)
			c(f"{day}: so tháng trước {'có' if can else 'để trống'}", ok_pct(d["total"]["growth_pct"], grow(
				sum(v["gross"] for v in mtd.values()), prev["gross"]) if can else None) and
				(near(d["total"]["prev_mtd"], prev["gross"]) if can else d["total"]["prev_mtd"] is None), d["total"])
			a, days = years_ago(day) + datetime.timedelta(days=32), 0
			a = a.replace(day=1)
			days = (t - a).days + 1
			owed = float(frappe.db.sql("SELECT SUM(outstanding_amount) FROM `tabSales Invoice` WHERE docstatus = 1")[0][0])
			c(f"{day}: DSO trên 12 tháng lịch", near(d["aging_total"]["dso"], owed / float(K.expect(w, a, t)["net"]) * days, 0.051),
				(d["aging_total"]["dso"], days))
	with K.on("2026-12-24"):
		base, d = overview.get_overview(), overview.get_overview(1)
		c("không có số cũ thì DSO phồng lên (vì sao phải ghép)", base["aging_total"]["dso"] > d["aging_total"]["dso"] * 1.2,
			(base["aging_total"]["dso"], d["aging_total"]["dso"]))
		c("các khoá khác giữ nguyên", all(base["total"][k] == d["total"][k] for k in ("today", "mtd", "returns_mtd", "net_mtd",
			"run_rate", "target", "invoices", "buyers", "growth_pct")) and base["mix_item_group"] == d["mix_item_group"]
			and d["history"] == {"cutover": CUT, "label": "T4/2026"} and "ly_month" not in base["total"] and "history" not in base)
	# Công nợ: cùng cách tính DSO, theo kênh cấu hình (không gồm Khác); nợ và doanh số đều theo kênh HIỆN TẠI của khách.
	four = CH[:4]
	groups = {k: [g for g, x in S.KENH_NHOM.items() if x == k] for k in four}
	for day in ("2026-12-24", "2027-06-15"):
		with K.on(day):
			t = D.fromisoformat(day)
			a = (years_ago(day) + datetime.timedelta(days=32)).replace(day=1)
			days = (t - a).days + 1
			bad = []
			for ch in (None, "npp", "mt", "dulich"):
				d = debt.get_debt_aging(ch, 1)
				for got, keys in [(d["dso"], [ch] if ch else four)] + [(x["dso"], [x["key"]]) for x in d["by_channel"]]:
					gs = tuple(g for k in keys for g in groups[k])
					owed = float(frappe.db.sql("SELECT IFNULL(SUM(si.outstanding_amount), 0) FROM `tabSales Invoice` si "
						"JOIN `tabCustomer` c ON c.name = si.customer WHERE si.docstatus = 1 AND c.customer_group IN %(g)s", {"g": gs})[0][0])
					old = K.expect(w, a, t, by="channel", mode="current", live=False)
					rev = float(sum(old.get(k, K.ZERO)["net"] for k in keys)) + sum(x["amount"] for x in w.live if a <= x["date"] <= t
						and w.customer_group[x["customer"]] in gs)
					if not near(got, owed / rev * days, 0.051):
						bad.append((ch, keys, got))
			c(f"{day}: DSO công nợ theo kênh", not bad and d["history"]["cutover"] == CUT, bad)


# ═══ Theo ngày ═══════════════════════════════════════════════════════════════
def daily_(w):
	print("\n── Theo ngày ──")
	cases = [("2026-05-20", 2026, 5), ("2026-05-31", 2026, 5), ("2026-06-02", 2026, 5), ("2026-12-24", 2026, 12), ("2026-12-24", 2026, 11),
		("2026-12-24", 2026, 6), ("2026-12-24", 2026, 4), ("2026-12-24", 2025, 12), ("2026-12-24", 2024, 2), ("2026-12-24", 2023, 1),
		("2026-12-31", 2026, 12), ("2027-02-10", 2027, 1), ("2027-06-15", 2027, 6), ("2026-12-24", 2022, 12)]
	for day, y, m in cases:
		t, a = D.fromisoformat(day), D(y, m, 1)
		b, prev_a = month_end(a), (a - DAY).replace(day=1)
		prev_b, passed = month_end(prev_a), min((t - a).days + 1, month_end(a).day)
		bad = []
		with K.on(day):
			for ch in (None, "npp", "khac"):
				d, base = daily.get_daily_sales(y, m, ch, 1), daily.get_daily_sales(y, m, ch)
				keep = ("days", "customers", "channel_days", "channel_totals", "period", "channel")
				if any(d[k] != base[k] for k in keep) or d["cum"]["cur"] != base["cum"]["cur"]:
					bad.append((ch, "số từng ngày đổi"))
				# Tháng trước
				old_prev, n = "2023-01" <= ym(prev_a) <= CUT, min(passed, prev_b.day)
				if (d["cum"]["prev"] is None) != old_prev:
					bad.append((ch, "đường luỹ kế tháng trước"))
				T = d["totals"]
				if old_prev or ym(prev_a) < "2023-01":
					full = old_prev and n == prev_b.day
					e = K.expect(w, prev_a, prev_b, channel=ch)
					cur = K.expect(w, a, a + (n - 1) * DAY, channel=ch, hist=False)
					if not (near(T["prev_gross_aligned"], e["gross"]) and near(T["prev_net_aligned"], e["net"]) if full
							else T["prev_gross_aligned"] is None and T["prev_net_aligned"] is None):
						bad.append((ch, "tháng trước", T["prev_gross_aligned"]))
					can = full and ym(a) > CUT     # tháng đang xem ở hệ thống cũ: không có số từng ngày để so
					if not (ok_pct(T["gross_growth_pct"], pc(cur["gross"] - e["gross"], abs(e["gross"])) if can and e["gross"] else None)
							and ok_pct(T["net_growth_pct"], pc(cur["net"] - e["net"], abs(e["net"])) if can and e["net"] else None)):
						bad.append((ch, "tăng trưởng tháng trước", T))
				elif {k: T[k] for k in T} != base["totals"]:
					bad.append((ch, "tổng đổi dù tháng trước ở ERPNext"))
				# Tham chiếu cả tháng
				def side(x):
					e = K.expect(w, x, month_end(x), channel=ch)
					return e if "2023-01" <= ym(x) <= CUT else None
				this, ly, r = side(a), side(years_ago(a)), d["ref"]
				if not (this or ly):
					if r is not None:
						bad.append((ch, "ref thừa"))
					continue
				for got, e, x in ((r["this"], this, a), (r["prev"], ly, years_ago(a))):
					if (got is None) != (e is None) or (got and not (K.same(got, e) and got["label"] == f"T{x.month}/{x.year}"
							and got["mixed"] is False)):
						bad.append((ch, "ref", got))
				cur = (this or K.so_far(w, a, b, channel=ch, hist=False))["gross"]
				done, g = passed == b.day, ly["gross"] if ly else None
				if not near(sum(x["gross"] for x in d["days"]), K.so_far(w, a, b, channel=ch, hist=False)["gross"]):
					bad.append((ch, "số từng ngày", d["days"][-2:]))
				if not (ok_pct(r["growth_pct"], grow(cur, g) if ly and done else None)
						and ok_pct(r["reached_pct"], part(cur, g) if ly and not done else None)) or r["gap"]:
					bad.append((ch, "so cả tháng năm trước", r))
		c(f"hôm nay {day}, xem tháng {m}/{y}", not bad, bad[:3])
	# Hở giữa hai hệ thống: mốc lùi về tháng 2/2026 → 3, 4/2026 không hệ thống nào có số.
	frappe.db.set_single_value("BC Settings", "ls_cutover", "2026-02")
	with K.on("2026-12-24"):
		d = daily.get_daily_sales(2026, 4, None, 1)
		c("tháng thiếu số: không so", d["ref"]["gap"] is True and d["ref"]["this"] is None and d["ref"]["prev"]["gross"] > 0
			and d["ref"]["growth_pct"] is None and d["ref"]["reached_pct"] is None and d["totals"]["prev_gross_aligned"] is None, d["ref"])
		x = daily.get_daily_sales(2026, 3, None, 1)["totals"]   # tháng trước (T2) đủ số cả tháng, chính tháng 3 thì không
		c("… tháng thiếu số đứng sau tháng đủ số: không ra −100%", x["prev_gross_aligned"] > 0 and x["gross_growth_pct"] is None
			and x["net_growth_pct"] is None, x)
		o = overview.get_overview(1)
		c("… 12 tháng thiếu số: không tính DSO", o["aging_total"]["dso"] is None and debt.get_debt_aging(None, 1)["dso"] is None
			and governance.get_governance(None, 1)["debt"]["dso"] is None)
		g = governance.get_governance(None, 1)
		c("… Giám sát ghi rõ tháng thiếu", g["history"]["gap"] == ["2026-03", "2026-04"], g["history"])
		b = tet_business.get_tet_business(2027, None, 1)
		c("… mùa Tết trước thiếu tháng: không tính % đạt", b["prev"]["coverage"] == "partial" and b["prev"]["totals"] is None
			and b["history"]["gap"]["prev"] == ["2026-03", "2026-04"] and all(r["attain_pct"] is None for t in b["customer_tables"]
			for r in t["rows"] + [t["total"]]))
	frappe.db.set_single_value("BC Settings", "ls_cutover", CUT)
	K.forget()


# ═══ Giám sát ════════════════════════════════════════════════════════════════
def want_governance(w, day, ch) -> dict:
	"""Bộ chỉ số Giám sát tính lại từ dòng trần."""
	t = D.fromisoformat(day)
	w90, w180 = t - 90 * DAY, t - 180 * DAY
	axis = []
	d = t.replace(day=1)
	for _ in range(12):
		axis.insert(0, ym(d))
		d = (d - DAY).replace(day=1)
	roster = {k for k, g in w.customer_group.items() if ch is None or S.KENH_NHOM.get(g) == ch}
	month: dict = {}         # tháng → {khách: [bán ra, trả về]} của số cũ
	spans: dict = {}         # khách của roster → [tháng đầu, tháng cuối có bán trong số cũ]
	sold: dict = {}
	for r in w.rows:
		if not w.first <= r["month"] <= w.cutover:
			continue
		k = w.keys["customers"][r["customer"]]
		if k in roster or (k.startswith("ls:") and ch in (None, w.channel[r["customer"]])):
			x = month.setdefault(r["month"], {}).setdefault(k, [0, 0])
			x[0] += r["sales"]
			x[1] -= r["returns"]
		if k in roster and r["sales"] > 0:
			sold.setdefault(k, set()).add(r["month"])
	for k, ms in sold.items():
		spans[k] = (D.fromisoformat(min(ms) + "-01"), month_end(max(ms) + "-01"))
	inv = [x for x in w.live if x["date"] <= t and x["customer"] in roster]
	first, last = {}, {}         # hoá đơn BÁN đầu, cuối: trả hàng không phải mua
	for x in inv:
		k = x["customer"]
		if not x["is_return"]:
			first[k], last[k] = min(first.get(k, x["date"]), x["date"]), max(last.get(k, x["date"]), x["date"])
	back = {k for k, d in first.items() if d > w90 and k in spans and (d - spans[k][1]).days > 90}   # nghỉ quá 90 ngày rồi mua lại
	for k, (a, b) in spans.items():
		first[k], last[k] = min(first.get(k, a), a), max(last.get(k, b), b)
	flow, rev12 = [], {}
	for m in axis:
		old, now = month.get(m, {}), [x for x in inv if ym(x["date"]) == m]
		for k, (g, r) in old.items():
			rev12[k] = rev12.get(k, 0) + g + r
		for x in now:
			rev12[x["customer"]] = rev12.get(x["customer"], 0) + x["amount"]
		flow.append({"key": m, "gross": sum(g for g, _ in old.values()) + sum(x["amount"] for x in now if not x["is_return"]),
			"returns": sum(r for _, r in old.values()) + sum(x["amount"] for x in now if x["is_return"]),
			"buyers": len({k for k, v in old.items() if v[0] > 0} | {x["customer"] for x in now if not x["is_return"]}),
			"invoices": None if old else len({x["invoice"] for x in now if not x["is_return"]}), "old": bool(old),
			"new": sum(1 for k, d in first.items() if ym(d) == m),
			"lost": sum(1 for k, d in last.items() if ym(d) == m and (t - d).days > 90)})
	c90, p90 = {}, {}
	buy90, was90 = ({x["customer"] for x in inv if not x["is_return"] and a < x["date"] <= b} for a, b in ((w90, t), (w180, w90)))
	for x in inv:
		if x["date"] > w90:
			c90[x["customer"]] = c90.get(x["customer"], 0) + x["amount"]
		elif x["date"] > w180:
			p90[x["customer"]] = p90.get(x["customer"], 0) + x["amount"]
	partial = w180 + DAY <= month_end(CUT + "-01")
	pos = sorted((v for v in rev12.values() if v > 0), reverse=True)
	n80, s = 0, 0
	for v in pos:
		s, n80 = s + v, n80 + 1
		if s >= sum(pos) * 0.8:
			break
	return {"flow": flow, "health": {"active_90": len(buy90), "new_90": sum(1 for d in first.values() if d > w90),
			"lost_90": sum(1 for d in last.values() if t - 180 * DAY < d <= w90),
			"back_90": len(back), "rev90": sum(c90.values()),
			"prev90": None if partial else sum(p90.values()),
			"retention_pct": None if partial else pc(len(was90 & buy90), len(was90))},
		"new": {k for k, d in first.items() if d > w90}, "back": back,
		"cc": {"top5_pct": pc(sum(pos[:5]), sum(pos)), "top10_pct": pc(sum(pos[:10]), sum(pos)), "n_for_80": n80, "buyers_12m": len(pos)},
		"rev12": sum(rev12.values()), "days": (t - D.fromisoformat(axis[0] + "-01")).days + 1, "roster": roster, "partial": partial,
		"unlinked": len({k for m in axis for k in month.get(m, {}) if k.startswith("ls:")}), "c90": c90, "p90": p90}


def governance_(w):
	print("\n── Giám sát ──")
	frappe.db.sql("DELETE FROM `tabGL Entry`")
	for i, k in enumerate(sorted(w.customer_group)):
		insert("GL Entry", name=f"GL-THU-{i}", is_cancelled=0, party_type="Customer", party=k, debit=9_000_000 + 1_000_000 * i,
			credit=0, posting_date="2026-06-01", account="131 - HGC")
	frappe.db.commit()
	for day in ("2026-05-20", "2026-08-15", "2026-10-26", "2026-10-28", "2026-12-24", "2027-02-20", "2027-06-15"):
		with K.on(day):
			for ch in (None, "npp", "mt", "dulich"):
				d, e, bad = governance.get_governance(ch, 1), want_governance(w, day, ch), []
				for got, want in zip(d["flow"], e["flow"]):
					for k, v in want.items():
						if (got[k] != v) if k in ("key", "buyers", "invoices", "old", "new", "lost") else not near(got[k], v):
							bad.append((want["key"], k, got[k], v))
				for k, v in e["health"].items():
					if not (ok_pct(d["health"][k], v) if k == "retention_pct" else d["health"][k] is None if v is None
							else near(d["health"][k], v)):
						bad.append((k, d["health"][k], v))
				if any(not ok_pct(d["concentration"][k], v) for k, v in e["cc"].items()):
					bad.append(("tập trung", d["concentration"], e["cc"]))
				balance = sum(9_000_000 + 1_000_000 * i for i, k in enumerate(sorted(w.customer_group)) if k in e["roster"])
				if not near(d["debt"]["dso"], balance / e["rev12"] * e["days"], 0.051):
					bad.append(("dso", d["debt"]["dso"], balance / e["rev12"] * e["days"]))
				if d["history"] != {"cutover": CUT, "label": "T4/2026", "gap": [], "partial_90": e["partial"], "unlinked": e["unlinked"]}:
					bad.append(("history", d["history"], e["unlinked"]))
				moves = d["movers"]["up"] + d["movers"]["down"]
				if e["partial"]:
					if moves:
						bad.append("movers phải rỗng")
				elif any(m["is_new"] is not (m["customer"] in e["new"]) or m["is_back"] is not (m["customer"] in e["back"])
						or not near(m["cur90"], e["c90"].get(m["customer"], 0)) or not near(m["prev90"], e["p90"].get(m["customer"], 0))
						for m in moves) or not moves:
					bad.append("movers")
				c(f"{day} {ch or 'toàn công ty'}: tháng, 90 ngày, tập trung, DSO khớp dòng trần", not bad, bad[:4])
	for name, after in (("KH-THU-0602", "2025-06"), ("Khách thử 001", "2026-02")):   # nghỉ lâu rồi mua lại / nghỉ 2 tháng
		K.quit_old(w, name, after)
	for day in ("2026-05-20", "2026-06-10"):
		with K.on(day):
			d, e = governance.get_governance(None, 1), want_governance(w, day, None)
			c(f"{day}: khách cũ mua lại đếm riêng, không phải khách mới", d["health"]["back_90"] == e["health"]["back_90"] == 1
				and d["health"]["new_90"] == e["health"]["new_90"], (d["health"], e["health"]["back_90"]))
	K.quit_live(w, "KH-THU-0602", "2026-04-30")
	back = {"day": "2026-12-10", "customer": "KH-THU-0602", "amount": -3_000_000}
	for bills, n in ([back], 0), ([back, {**back, "day": "2026-12-20", "amount": 9_000_000}], 1):
		with K.billed(w, *bills), K.on("2026-12-24"):
			d, e = governance.get_governance(None, 1)["health"], want_governance(w, "2026-12-24", None)["health"]
			c(f"khách cũ trên ERPNext {'trả hàng rồi mua: là mua lại' if n else 'chỉ trả hàng: chưa phải mua lại'}", d["back_90"] == e["back_90"] == n
				and d["new_90"] == e["new_90"], (d, e))
	who = "Showroom thử 02"
	assert who not in w.keys["customers"].values()
	K.quit_live(w, who, "2026-04-30")                       # chưa mua ở đâu bao giờ
	alone = {"day": "2026-12-10", "customer": who, "amount": -3_000_000}
	for bills, n in ([alone], 0), ([alone, {**alone, "day": "2026-12-20", "amount": 9_000_000}], 1):
		with K.on("2026-12-24"):
			was = governance.get_governance(None, 1)["health"]
		with K.billed(w, *bills), K.on("2026-12-24"):
			d, e = governance.get_governance(None, 1)["health"], want_governance(w, "2026-12-24", None)["health"]
			c(f"khách chưa mua ở đâu {'trả hàng rồi mua: là khách mới' if n else 'chỉ có phiếu trả hàng: không phải khách mới, không phải khách đang mua'}",
				all(d[k] == e[k] == was[k] + n for k in ("new_90", "active_90")), (was, d, e))
	with K.on("2026-12-24"):
		b, d = governance.get_governance(), governance.get_governance(None, 1)
		may = {x["key"]: x["new"] for x in b["flow"]}["2026-05"], {x["key"]: x["new"] for x in d["flow"]}["2026-05"]
		c("khách quen không còn thành khách mới ở tháng đầu ERPNext", may[0] > may[1], may)


# ═══ Kinh doanh Tết ══════════════════════════════════════════════════════════
def season(year):
	return f"{year - 1}-05-01", f"{year}-04-30"


def tet_business_(w, days=("2026-12-24", "2027-02-20"), seasons=(2027, 2026, 2025, 2024), note=""):
	print(f"\n── Kinh doanh Tết{note} ──")
	kw, seen = {"kind": "tet", "mode": "current"}, set()
	for day in days:
		for year in seasons:
			a, b = season(year)
			pa, pb = season(year - 1)
			with K.on(day):
				for ch in (None, "npp", "mt", "khac") if year in (2027, 2026) else (None, "mt"):
					d, bad = tet_business.get_tet_business(year, ch, 1), []

					def chk(name, ok, detail=""):
						if not ok:
							bad.append(f"{name} {str(detail)[:150]}")

					live, plive = year == 2027, False
					full = year - 1 >= 2024
					e, p = K.so_far(w, a, b, channel=ch, **kw), K.so_far(w, pa, pb, channel=ch, **kw)
					chk("tổng", K.same(d["totals"], e), (d["totals"], e))
					chk("mùa trước", (K.same(d["prev"]["totals"], p) if full else d["prev"]["totals"] is None)
						and d["prev"]["coverage"] == ("full" if full else "partial"), d["prev"])
					inside = b <= f"{CUT}-31"                 # cả năm đang xem ở hệ thống cũ: khách cũ chưa nối cũng có % đạt
					chk("mốc", d["history"] == {"cutover": CUT, "label": "T4/2026", "cur": not live, "prev": True, "gap": {"cur": [],
						"prev": [] if full else [f"2022-{m:02d}" for m in range(5, 13)]}}, d["history"])
					chk("kỳ", (d["period"]["start"], d["period"]["end"], d["prev"]["start"], d["prev"]["end"]) == (a, b, pa, pb))
					every, tet = K.so_far(w, a, b, by="channel", mode="current"), K.so_far(w, a, b, by="channel", **kw)
					for x in d["channels"]:
						g, t = every.get(x["key"], K.ZERO), tet.get(x["key"], K.ZERO)
						chk(f"kênh {x['key']}", K.same(x["tet"], t) and K.same(x["normal"], {k: g[k] - t[k] for k in K.ZERO}), x)
					first = min([D(year - 1, 11, 1)] + [m for m, z in months_of(a, b) if any(v["gross"] or v["returns"] for v in
						K.so_far(w, m, z, by="channel", **kw).values())])
					axis = [(m, z) for m, z in months_of(a, b) if m >= first]
					chk("trục tháng", [x["key"] for x in d["months"]] == [m.year * 100 + m.month for m, _ in axis], d["months"][:1])
					chk("ô tháng", all(K.same(x, K.so_far(w, m, z, channel=ch, **kw)) for x, (m, z) in zip(d["months"], axis)))
					for i, (m, z) in enumerate(axis):
						v = K.so_far(w, m, z, by="channel", **kw)
						chk("kênh × tháng", all(near(d["channel_months"][s][k][i], v.get(k, K.ZERO)[s]) for k in CH for s in ("gross", "returns")), m)
					allgoods = K.so_far(w, a, b, channel=ch, mode="current")
					chk("ngành hàng", all_near([x["net"] for x in d["nganh_hang"]], [allgoods["net"] - e["net"], e["net"]]))
					for t in d["customer_tables"]:
						cu, pr = (K.so_far(w, *s, by="customer", channel=t["key"], **kw) for s in ((a, b), (pa, pb)))
						rows = {r["customer"]: r for r in t["rows"]}
						live_keys = {k for x in (cu, pr) for k, v in x.items() if v["gross"] or v["returns"]}
						chk(f"bảng {t['key']}: đủ khách", set(rows) == live_keys, set(rows) ^ live_keys)
						for k, r in rows.items():
							x, y = cu.get(k, K.ZERO), pr.get(k, K.ZERO)
							old = k.startswith("ls:")
							target = float(y["net"]) * 1.15
							chk(f"bảng {t['key']}", K.same(r, x) and near(r["prev_net"], y["net"]) and near(r["prev_gross"], y["gross"])
								and near(r["prev_target"], target) and r.get("old_only", False) is old
								and r["route"] == (None if old else f"/khach/{k}") and not r["customer_name"].startswith("ls:")
								and ok_pct(r["attain_pct"], pc(x["net"], target) if full and (inside or not old) and y["net"] >= 1_000_000 else None), (k, r))
							seen.add((old, r["attain_pct"] is not None))
						tc, tp = ({s: sum(v[s] for v in x.values()) for s in K.ZERO} for x in (cu, pr))
						chk(f"bảng {t['key']}: tổng", K.same(t["total"], tc) and near(t["total"]["prev_net"], tp["net"]) and ok_pct(
							t["total"]["attain_pct"], pc(tc["net"], float(tp["net"]) * 1.15) if full and tp["net"] >= 1_000_000 else None), t["total"])
					cu = K.so_far(w, a, b, by="customer", channel=ch, **kw)
					best = sorted((v["net"] for v in cu.values() if v["net"] > 0), reverse=True)
					top = d["top_customers"]
					chk("10 khách đầu", all_near([r["net"] for r in top["rows"]], best[:10]) and near(top["total"], sum(best))
						and near(top["rest"]["net"], sum(best[10:])) and all(near(r["net"], cu[r["customer"]]["net"]) and
						r["route"] == (None if r["customer"].startswith("ls:") else f"/khach/{r['customer']}")
						and not r["label"].startswith("ls:") for r in top["rows"]), top["rows"][:2])
					it = K.so_far(w, a, b, by="item", channel=ch, **kw)
					got = {(r["item_code"], r["item_name"]): r for r in d["products"]}
					want = {}
					for k, v in it.items():
						code = next(o for o, x in w.keys["items"].items() if x == k) if k.startswith("ls:") else k
						want[k] = (code, v)
					chk("mã hàng: đủ", len(d["products"]) == len(want), (len(d["products"]), len(want)))
					chk("mã hàng", all(any(x["item_code"] == code and K.same(x, v) and near(x["qty"], v["qty"], 0.01) for x in d["products"])
						for code, v in want.values()), sorted(got)[:3])
					chk("số bán / trả / khách theo mã", all((x["qty_out"] is None and x["customers"] is None) if not live else
						(x["qty_out"] is not None and x["customers"] is not None) for x in d["products"]))
					chk("nhãn mã của hệ thống cũ", sorted(x["item_code"] for x in d["products"] if x.get("old_only"))
						== sorted(code for k, (code, _) in want.items() if k.startswith("ls:")))
					chk("điểm siêu thị", (d["outlets"] is None) == (not live or ch in ("npp", "khac")))
					c(f"hôm nay {day}, Tết {year} {ch or 'mọi kênh'}: khớp dòng trần", not bad, bad[:3])
	if note:
		return
	c("có gặp khách cũ chưa nối được tính và không được tính % đạt", {(True, True), (True, False)} <= seen, seen)
	with K.second_tet_group(w, "MH02", "MH12"):
		tet_business_(w, ("2026-12-24",), (2027, 2026), ", hai nhóm hàng Tết")
	with K.on("2026-12-24"):
		b, d = tet_business.get_tet_business(2027), tet_business.get_tet_business(2027, None, 1)
		c("cột năm trước trống khi không có số cũ, có số khi ghép", all(r["prev_net"] == 0 for t in b["customer_tables"] for r in t["rows"])
			and sum(r["prev_net"] for t in d["customer_tables"] for r in t["rows"]) > 0 and any(r["attain_pct"] is not None
			for t in d["customer_tables"] for r in t["rows"]) and "totals" not in b["prev"] and "history" not in b)
	frappe.db.set_single_value("BC Settings", "ls_cutover", "2026-02")   # tháng 3, 4/2026 không hệ thống nào có số
	with K.on("2026-12-24"):
		d = tet_business.get_tet_business(2026, None, 1)
		c("mùa đang xem thiếu tháng: không tính % đạt mục tiêu", d["history"]["gap"]["cur"] == ["2026-03", "2026-04"] and d["prev"]["coverage"]
			== "full" and all(r["attain_pct"] is None for t in d["customer_tables"] for r in (*t["rows"], t["total"])), d["history"])
	frappe.db.set_single_value("BC Settings", "ls_cutover", CUT)


def off_is_off():
	print("\n── tắt số cũ, quyền ──")
	reads = [(overview.get_overview, {}), (debt.get_debt_aging, {}), (debt.get_debt_aging, {"channel": "mt"}),
		(daily.get_daily_sales, {}), (daily.get_daily_sales, {"nam": 2026, "thang": 5}), (governance.get_governance, {}),
		(governance.get_governance, {"channel": "npp"}), (tet_business.get_tet_business, {}), (tet_business.get_tet_business, {"tet_year": 2026})]
	with K.on("2026-12-24"):
		base = [fn(**kw) for fn, kw in reads]
		c("có số cũ thì khác", all("history" in fn(**kw, hist=1) for fn, kw in reads))
	K.switch(False)
	with K.on("2026-12-24"):
		c("công tắc tắt: hist = 1 ra đúng payload không có số cũ", all(fn(**kw, hist=1) == b for (fn, kw), b in zip(reads, base)))
	K.switch(True)
	K.login("khach@example.com", [])
	c("không vai nào: bị chặn", all(err(fn, **kw, hist=1) == "PermissionError" for fn, kw in reads))
	K.login(K.USER)
	c("kênh lạ: bị chặn", all(err(fn, channel="abc", hist=1) == "ValidationError" for fn in (daily.get_daily_sales,
		governance.get_governance, tet_business.get_tet_business)))
	c("không lượt ghép nào hỏng", not frappe.LOGGED, frappe.LOGGED[:1])


GROUPS = {"overview": overview_, "daily": daily_, "governance": governance_, "tet_business": tet_business_, "off": lambda w: off_is_off()}


def main():
	# Thêm một khách cũ chỉ TRẢ hàng trong tháng 10/2025.
	w = K.world(them=[F.dong("2025-10", "NPP Thử Nghiệm E", "MH04", 0, returns=5_000_000, qty=-16)])
	# Kênh Khác tháng 12/2025 chỉ bán 400 nghìn: nền quá nhỏ để nói tháng này đã bằng bao nhiêu %.
	few = [r for r in w.rows if r["month"] == "2025-12" and w.old_channel[r["customer"]] == "khac"]
	K.drop_old(w, lambda r: r in few[1:])
	few[0].update(sales=400_000, returns=0)
	frappe.db.sql("UPDATE `tabBC Sales History` SET sales = 400000, returns = 0 WHERE customer = %s AND item = %s AND period BETWEEN '2025-12-01' "
		"AND '2025-12-31'", (w.docnames["customers"][few[0]["customer"]], w.docnames["items"][few[0]["item"]]))
	frappe.db.commit()
	K.owe()
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name](w)
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
