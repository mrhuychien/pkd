"""Số hệ thống cũ trong báo cáo theo NĂM TÀI CHÍNH: Kinh doanh chung + bản đồ tỉnh (report.py, geo.py), và Khám phá (explore.py: kỳ
nào có phần ở hệ thống cũ thì nói ra). Kỳ vọng tính từ dòng
TRẦN của thế giới thử (kd_seed.expect), không gọi code đang thử.

Chạy: BC_TEST_DB=pkd_test_reports python3 -B tests/test_reports.py [tên nhóm …]   (cần repo bc, xem kd_seed.py)
"""
import datetime
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_reports")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, all_near, err, month_end, months_of, near, seed  # noqa: E402

from pkd.api import explore, geo, manager, report  # noqa: E402

D = datetime.date
CH = ("npp", "mt", "dulich", "showroom", "khac")
DAYS = ("2026-05-20", "2026-12-24", "2026-12-31", "2027-02-20", "2027-06-15")
c = Check()


def years(day):
	"""Năm tài chính chờ thấy khi hôm nay = day: (tên, đầu, cuối, đầu năm trước, cuối năm trước), mới → cũ."""
	return [(f"{y}-{y + 1}", f"{y}-05-01", f"{y + 1}-04-30", f"{y - 1}-05-01", f"{y}-04-30") for y in range(2026, 2021, -1)]


def want_pair(day, a, b, pa, pb):
	"""Cặp kỳ đúng của năm tài chính [a, b] (viết tay theo luật: đủ số cả hai bên, không cắt ngang tháng số cũ; hoá đơn ERPNext từ
	05/2026, số cũ 01/2023 → 04/2026)."""
	if pa < "2023-01-01":
		return None                                     # năm trước thiếu tháng
	if day >= b:
		return "cả năm", a, b, pa, pb
	t = D.fromisoformat(day)
	if day == str(month_end(t)):
		return "cùng kỳ", a, day, pa, str(month_end(D(t.year - 1, t.month, 1)))
	last = t.replace(day=1) - datetime.timedelta(days=1)   # hết tháng trước
	if str(last) < a:
		return None
	return f"hết T{last.month}", a, str(last), pa, str(month_end(D(last.year - 1, last.month, 1)))


# ═══ Kinh doanh chung ════════════════════════════════════════════════════════
def business(w):
	print("\n── Kinh doanh chung ──")
	for day in DAYS:
		with K.on(day):
			bad = []
			for name, a, b, pa, pb in years(day):
				for ch in (None, "npp", "mt", "khac") if day == "2026-12-24" else (None, "dulich"):
					d = report.get_business_report(name, ch, 1)
					p = want_pair(day, a, b, pa, pb)
					for what in business_errors(w, d, ch, a, b, pa, pb, p):
						bad.append((name, ch, what))
			c(f"hôm nay {day}: mọi năm, mọi khối khớp dòng trần", not bad, bad[:4])
	with K.on("2026-12-24"):
		d = report.get_business_report(None, None, 1)
		c("danh sách năm nối dài về các năm của hệ thống cũ", d["fiscal_years"] == [x[0] for x in years("")]
			and d["fiscal_year"] == "2026-2027" and d["prev"]["fiscal_year"] == "2025-2026", d["fiscal_years"])
		c("mốc, năm nào có số cũ", d["history"] == {"cutover": "2026-04", "label": "T4/2026", "cur": False, "prev": True,
			"gap": {"cur": [], "prev": []}}, d["history"])
		o = report.get_business_report("2022-2023", None, 1)
		c("năm đầu thiếu tháng: ghi rõ tháng nào, không so", o["history"]["gap"]["cur"] == [f"2022-{m:02d}" for m in range(5, 13)]
			and len(o["history"]["gap"]["prev"]) == 12 and o["compare"] is None and o["totals"]["gross"] > 0
			and all(r["compare"] is None for r in o["top_customers"] + o["nganh_hang"] + o["top_products_revenue"]))
		o = report.get_business_report("2023-2024", None, 1)
		c("năm sau năm thiếu tháng: chưa so được, số năm trước vẫn hiện", o["compare"] is None and o["prev"]["totals"]["gross"] > 0
			and o["history"]["gap"]["prev"] == [f"2022-{m:02d}" for m in range(5, 13)])
		c("đơn vị số lượng: hộp khi năm có số cũ", (d["qty_unit"], o["qty_unit"]) == (None, "hộp"))
		c("năm không có thật vẫn bị chặn", err(report.get_business_report, "2019-2020", None, 1) == "ValidationError"
			and err(report.get_business_report, "2025-2026", None) is None and err(report.get_business_report, "2023-2024", None) ==
			"ValidationError" and err(report.get_business_report, None, "abc", 1) == "ValidationError")
	with K.second_tet_group(w, "MH02", "MH12"), K.on("2026-12-24"):
		bad = [(name, x) for name, *y in years("2026-12-24")[:3] for x in business_errors(w, report.get_business_report(name, None, 1), None, *y,
			want_pair("2026-12-24", *y))]
		c("có hai nhóm hàng Tết: số cũ và hoá đơn cùng tính cả hai", not bad, bad[:4])
	with K.old_item_group(w, "MH13", "Quà Tết thử"), K.on("2026-12-24"):
		bad = [(name, x) for name, *y in years("2026-12-24")[:3] for x in business_errors(w, report.get_business_report(name, None, 1), None, *y,
			want_pair("2026-12-24", *y))]
		c("mã cũ chưa nối, nhóm cũ có chữ Tết mà không phải nhóm hàng Tết đã chọn: không tính là hàng Tết", not bad and w.kind["MH13"] == "other", bad[:4])
	# Dòng hoá đơn không ghi mã hàng, chỉ gõ tên: mỗi tên một dòng
	tay = [{"day": d, "customer": "NPP Thử Nghiệm A", "amount": a * 10**9, "item": None, "name": f"Hàng gõ tay thử {n}"}
		for d, n, a in (("2026-06-10", 1, 900), ("2026-07-10", 2, 800), ("2026-12-10", 1, 50))]
	with K.billed(w, *tay), K.on("2026-12-24"):
		d, b = (report.get_business_report(None, None, h) for h in (1, None))
		got = [(r["item_code"], r["item_name"], r["net"], r["compare"]) for r in d["top_products_revenue"][:2]]
		c("dòng không ghi mã hàng: mỗi tên một dòng, không dồn vào một tên", got == [(None, "Hàng gõ tay thử 1", 950e9, [900e9, 0.0]),
			(None, "Hàng gõ tay thử 2", 800e9, [800e9, 0.0])] and [r[:3] for r in got] ==
			[(r["item_code"], r["item_name"], r["net"]) for r in b["top_products_revenue"][:2]], got)
		c("… và cả bảng như khi không có số cũ", [(r["item_code"], r["item_name"]) for r in d["top_products_revenue"]] ==
			[(r["item_code"], r["item_name"]) for r in b["top_products_revenue"]], d["top_products_revenue"])
	n = len(frappe.LOGGED)
	c("không lượt ghép nào hỏng", n == 0, frappe.LOGGED[:1])


def business_errors(w, d, ch, a, b, pa, pb, p):
	"""Những khối của báo cáo KHÔNG khớp dòng trần."""
	out = []

	def chk(name, ok, detail=""):
		if not ok:
			out.append(f"{name} {str(detail)[:160]}")

	def money(x, a, b, ch=ch, **kw):
		return K.same(x, K.so_far(w, a, b, channel=ch, **kw))

	chk("tổng", money(d["totals"], a, b), d["totals"])
	chk("tổng năm trước", money(d["prev"]["totals"], pa, pb), d["prev"]["totals"])
	for who, rows, x, y in (("", d["months"], a, b), (" năm trước", d["prev"]["months"], pa, pb)):
		ms = list(months_of(x, y))
		chk("tháng" + who, [r["key"] for r in rows] == [m.strftime("%Y-%m") for m, _ in ms] and all(
			K.same(r, K.so_far(w, str(m), str(e), channel=ch), ("gross", "returns")) for r, (m, e) in zip(rows, ms)))
	by = K.so_far(w, a, b, by="channel")
	chk("từng kênh", [x["key"] for x in d["channels"]] == list(CH) and all(K.same(x, by.get(x["key"], K.ZERO))
		for x in d["channels"]))
	byp = K.so_far(w, pa, pb, by="channel")
	chk("từng kênh năm trước", all(near(v, byp.get(k, K.ZERO)["net"]) for k, v in d["prev"]["channels_net"].items()))
	for i, (m, e) in enumerate(months_of(a, b)):
		x = K.so_far(w, str(m), str(e), by="channel")
		if not all(near(d["channel_months"][s][k][i], x.get(k, K.ZERO)[s], 2) for k in CH for s in ("gross", "returns")):
			chk("kênh × tháng", False, m)
	kinds = K.so_far(w, a, b, by="kind", channel=ch)
	tet = kinds.get("tet", {}).get("net", 0)
	chk("ngành hàng", all_near([n["net"] for n in d["nganh_hang"]], [sum(v["net"] for v in kinds.values()) - tet, tet]),
		d["nganh_hang"])
	cust = K.so_far(w, a, b, by="customer", channel=ch)
	top = sorted(cust, key=lambda k: -cust[k]["net"])[:20]
	chk("20 khách đầu", all_near([r["net"] for r in d["top_customers"]], [cust[k]["net"] for k in top])
		and all(near(r["net"], cust[r["customer"]]["net"]) for r in d["top_customers"]))
	chk("khách của hệ thống cũ: không đường dẫn, có tên", all(r["old_only"] is (r["customer"].startswith("ls:")) and
		r["route"] == (None if r["old_only"] else f"/khach/{r['customer']}") and not r["customer_name"].startswith("ls:")
		for r in d["top_customers"] + d["ref_customers"]))
	item = K.so_far(w, a, b, by="item", channel=ch)
	for key, field in (("top_products_revenue", "net"), ("top_products_qty", "qty")):
		best = sorted((v[field] for v in item.values()), reverse=True)[:10]
		chk(key, all_near([r[field] for r in d[key]], best), (d[key][:2], best[:2]))
	# Cặp kỳ
	if p is None:
		chk("chưa so được", d["compare"] is None and d["ref_customers"] == [] and all(r["compare"] is None for r in
			d["top_customers"] + d["nganh_hang"] + d["top_products_revenue"] + d["top_products_qty"]), d["compare"])
		return out
	x = d["compare"] or {}
	chk("cặp kỳ", (x.get("label"), x.get("start"), x.get("end"), x.get("prev_start"), x.get("prev_end")) == p, (x, p))
	if out:
		return out
	cur, prv = (p[1], p[2]), (p[3], p[4])
	e = [K.so_far(w, *t, channel=ch) for t in (cur, prv)]
	chk("tổng của cặp", all(all_near(x["totals"][s], [v[s] for v in e]) for s in ("gross", "returns", "net")), x["totals"])
	e = [K.so_far(w, *t, by="channel") for t in (cur, prv)]
	chk("kênh của cặp", all(all_near(v, [t.get(k, K.ZERO)["net"] for t in e]) for k, v in x["channels_net"].items()))
	e = [K.so_far(w, *t, by="kind", channel=ch) for t in (cur, prv)]
	tt = [(sum(v["net"] for v in t.values()) - t.get("tet", {}).get("net", 0), t.get("tet", {}).get("net", 0)) for t in e]
	chk("ngành hàng của cặp", all(all_near(n["compare"], [t[i] for t in tt]) for i, n in enumerate(d["nganh_hang"])), d["nganh_hang"])
	e = [K.so_far(w, *t, by="customer", channel=ch) for t in (cur, prv)]
	chk("khách của cặp", all(all_near(r["compare"], [t.get(r["customer"], {}).get("net", 0) for t in e])
		for r in d["top_customers"] + d["ref_customers"]))
	big = sorted((k for k in e[1] if e[1][k]["net"] > 0), key=lambda k: -e[1][k]["net"])[:20]
	chk("khách lớn năm trước nay ngoài top 20", [r["customer"] for r in d["ref_customers"]] ==
		[k for k in big if k not in {r["customer"] for r in d["top_customers"]}][:10], d["ref_customers"][:2])
	e = [K.so_far(w, *t, by="item", channel=ch) for t in (cur, prv)]
	chk("mã hàng của cặp", all(all_near(r["compare"], [_item(t, r) for t in e]) for r in d["top_products_revenue"] + d["top_products_qty"]))
	return out


def _item(rows, r):
	"""Dòng trần của một mã trong payload: mã đang dùng theo Item, mã cũ chưa nối theo mã của hệ thống cũ."""
	k = r["item_code"]
	if r["old_only"]:
		k = W.keys["items"][k]
	return rows.get(k, {}).get("net", 0)


def fiscal_years(w):
	print("\n── năm tài chính ──")
	def with_fys(fys):
		frappe.db.sql("DELETE FROM `tabFiscal Year`")
		for n, a, b in fys:
			K.insert("Fiscal Year", name=n, year=n, year_start_date=a, year_end_date=b)
		K.forget()

	with K.on("2026-12-24"):
		with_fys([("2026-2027", "2026-05-01", "2027-04-30"), ("2024-2025", "2024-05-01", "2025-04-30")])
		d = report.get_business_report(None, None, 1)
		c("năm khai thiếu ở giữa được điền", d["fiscal_years"] == [x[0] for x in years("")] and d["prev"]["fiscal_year"] == "2025-2026",
			d["fiscal_years"])
		c("không xin số cũ: danh sách như site khai", report.get_business_report()["fiscal_years"] == ["2026-2027", "2024-2025"])
		with_fys([("NTC 26", "2026-05-01", "2027-04-30"), ("2024-2025", "2025-05-01", "2026-04-30")])
		d = report.get_business_report(None, None, 1)
		c("tên trùng năm đã khai thì ghi (cũ)", d["fiscal_years"] == ["NTC 26", "2024-2025", "2024-2025 (cũ)", "2023-2024", "2022-2023"]
			and report.get_business_report("2024-2025 (cũ)", None, 1)["period"]["start"] == "2024-05-01", d["fiscal_years"])
		with_fys([])
		d = report.get_business_report("2025", None, 1)
		c("site chưa khai năm nào: năm dương lịch", d["fiscal_years"] == ["2026", "2025", "2024", "2023"]
			and d["period"] == {"start": "2025-01-01", "end": "2025-12-31"} and d["compare"]["label"] == "cả năm"
			and not business_errors(w, d, None, "2025-01-01", "2025-12-31", "2024-01-01", "2024-12-31",
				("cả năm", "2025-01-01", "2025-12-31", "2024-01-01", "2024-12-31")), d["fiscal_years"])
		d = report.get_business_report("2026", None, 1)
		c("năm có tháng của cả hai hệ thống: cộng nối", not business_errors(w, d, None, "2026-01-01", "2026-12-31", "2025-01-01",
			"2025-12-31", ("hết T11", "2026-01-01", "2026-11-30", "2025-01-01", "2025-11-30")) and d["qty_unit"] == "hộp",
			business_errors(w, d, None, "2026-01-01", "2026-12-31", "2025-01-01", "2025-12-31",
			("hết T11", "2026-01-01", "2026-11-30", "2025-01-01", "2025-11-30")))
		g = geo.get_province_sales("2026", None, 1)
		c("… bản đồ tỉnh cũng vậy", not province_errors(w, g, None, "2026-01-01", "2026-12-31",
			("hết T11", "2026-01-01", "2026-11-30", "2025-01-01", "2025-11-30")))
		# Đổi tháng đầu năm tài chính: năm 2026 chỉ có bốn tháng, từ tháng 5 là năm mới
		with_fys([("2024", "2024-01-01", "2024-12-31"), ("2025", "2025-01-01", "2025-12-31"), ("2026 (4 tháng)", "2026-01-01", "2026-04-30"),
			("2026-2027", "2026-05-01", "2027-04-30")])
		bad = []
		for name, *y, prev, p in (
				("2026-2027", "2026-05-01", "2027-04-30", "2025-05-01", "2026-04-30", None, ("hết T11", "2026-05-01", "2026-11-30", "2025-05-01", "2025-11-30")),
				("2026 (4 tháng)", "2026-01-01", "2026-04-30", "2025-01-01", "2025-12-31", "2025",
					("cùng kỳ", "2026-01-01", "2026-04-30", "2025-01-01", "2025-04-30"))):
			d = report.get_business_report(name, None, 1)
			bad += [(name, x) for x in business_errors(w, d, None, *y, p) + province_errors(w, geo.get_province_sales(name, None, 1), None, *y[:2], p)]
			m = manager.sales_matrix("npp", name, 1)["compare"]
			if d["prev"]["fiscal_year"] != prev or d["prev"]["period"] != {"start": y[2], "end": y[3]} or m != {k: d["compare"][k] for k in m}:
				bad.append((name, d["prev"]["fiscal_year"], d["prev"]["period"], m))
		c("năm trước là năm ngắn: so với đúng các tháng đó năm trước, không so với năm ngắn", not bad, bad[:4])
		c("… không xin số cũ: năm trước như site khai", report.get_business_report("2026-2027")["prev"]["fiscal_year"] == "2026 (4 tháng)")
		with_fys([*K.FYS, ("2027-2028", "2027-05-01", "2028-04-30"), ("Năm 2026", "2026-01-01", "2026-12-31")])
		d = report.get_business_report("2027-2028", None, 1)
		c("năm chưa tới: chưa có gì để so", d["compare"] is None and d["totals"]["gross"] == 0 and d["prev"]["totals"]["gross"] > 0
			and geo.get_province_sales("2027-2028", None, 1)["compare"] is None, d["compare"])
		# Một dòng hoá đơn ghi bằng thùng: 2 thùng = 24 hộp.
		def qty(fy):
			return {r["item_code"]: r["qty"] for r in report.get_business_report(fy, None, 1)["top_products_qty"]}
		before = qty("Năm 2026"), qty("2026-2027")
		code = next(k for k in before[1] if k in before[0])
		K.insert("Sales Invoice", name="SI-THUNG", docstatus=1, posting_date="2026-06-01", customer="NPP Thử Nghiệm A", customer_group="NPP",
			is_return=0, is_opening="No", net_total=1, company="HGC")
		K.insert("Sales Invoice Item", name="SII-THUNG", parent="SI-THUNG", parenttype="Sales Invoice", docstatus=1, item_code=code,
			item_name=w.item_name[code], item_group=w.item_group[code], qty=2, stock_qty=24, uom="Thùng", net_amount=1)
		K.forget()
		after = qty("Năm 2026"), qty("2026-2027")
		c("số lượng: năm có số cũ quy ra hộp, năm toàn ERPNext theo đơn vị trên hoá đơn", after[0][code] - before[0][code] == 24
			and after[1][code] - before[1][code] == 2, (code, before[0][code], after[0][code]))
		frappe.db.sql("DELETE FROM `tabSales Invoice` WHERE name = 'SI-THUNG'")
		frappe.db.sql("DELETE FROM `tabSales Invoice Item` WHERE name = 'SII-THUNG'")
		with_fys(K.FYS)


# ═══ Bản đồ tỉnh ═════════════════════════════════════════════════════════════
def province_errors(w, d, ch, a, b, p):
	out = []
	e = K.so_far(w, a, b, by="province", channel=ch)
	got = {r["province"]: r for r in d["provinces"]}
	unknown = {k for k in e if not geo.CANON.get(geo._norm(k))}
	want = {k: v for k, v in e.items() if k not in unknown}
	if not all(K.same(got.get(k, {}), v) for k, v in want.items()):
		out.append("tỉnh")
	if not near(d["total_net"], sum(v["net"] for v in e.values())):
		out.append(f"tổng {d['total_net']}")
	x = d["compare"]
	if p is None:
		return out + ([] if x is None and all(r["compare"] is None for r in d["provinces"]) else ["chưa so được"])
	if not x or (x["label"], x["start"], x["end"], x["prev_start"], x["prev_end"]) != p:
		return [*out, f"cặp kỳ {x}"]
	q = [K.so_far(w, *t, by="province", channel=ch) for t in ((p[1], p[2]), (p[3], p[4]))]
	if not all(all_near(r["compare"], [t.get(k, {}).get("net", 0) for t in q]) for k, r in got.items()):
		out.append("tỉnh của cặp")
	if {k for t in q for k in t if geo.CANON.get(geo._norm(k))} - set(got):
		out.append("thiếu tỉnh năm trước có bán")
	return out


def provinces(w):
	print("\n── bản đồ tỉnh ──")
	from bc.api import _provinces
	c("34 tỉnh của bc đều nhận diện được", len(set(_provinces.OLD_TO_NEW.values())) == 34 and all(geo.CANON.get(geo._norm(x)) == x
		for x in set(_provinces.OLD_TO_NEW.values())))
	for day in DAYS:
		with K.on(day):
			bad = []
			for name, a, b, pa, pb in years(day):
				for ch in (None, "npp", "khac"):
					d = geo.get_province_sales(name, ch, 1)
					bad += [(name, ch, x) for x in province_errors(w, d, ch, a, b, want_pair(day, a, b, pa, pb))]
			c(f"hôm nay {day}: mọi năm, kênh khớp dòng trần", not bad, bad[:4])
	with K.on("2026-12-24"):
		d, o = geo.get_province_sales(None, None, 1), geo.get_province_sales("2025-2026", None, 1)
		c("số khách, số hoá đơn: có ở năm toàn ERPNext, để trống ở năm có số cũ", all(r["buyers"] >= 0 and r["invoices"] >= 0
			for r in d["provinces"]) and any(r["buyers"] for r in d["provinces"]) and all(r["buyers"] is None and r["invoices"] is None
			for r in o["provinces"] + [{**u, "buyers": None} for u in o["unmatched"]]))
	c("không lượt ghép nào hỏng", not frappe.LOGGED, frappe.LOGGED[:1])


def explore_(w):
	"""Khám phá: chỉ đọc hoá đơn trên ERPNext, kỳ nào có phần ở hệ thống cũ thì nói ra và không đem so."""
	print("\n── Khám phá ──")
	call = explore.get_revenue_breakdown
	with K.on("2026-12-24"):
		def rows(a, b, compare, h=1, **kw) -> tuple:
			d = call(kw.pop("dimension", "customer"), a, b, compare=compare, hist=h, **kw)
			return d["rows"], d["meta"].get("history")

		mark = {"cutover": "2026-04", "label": "T4/2026"}
		seen, bad = set(), []
		for a, b, compare, cur, prev in (
				("2026-11-01", "2026-12-24", "", False, False), ("2026-11-01", "2026-12-24", "prev", False, False),
				("2026-11-01", "2026-12-24", "yoy", False, True), ("2026-07-01", "2026-12-24", "prev", False, True),
				("2026-05-01", "2026-05-31", "prev", False, True), ("2026-06-01", "2026-06-30", "prev", False, False),
				("2026-04-15", "2026-12-24", "", True, False), ("2026-04-30", "2026-05-20", "prev", True, True),
				("2026-01-01", "2026-03-31", "yoy", True, True), ("2022-06-01", "2022-08-31", "", True, False)):   # trước cả tháng đầu của số cũ
			got, h = rows(a, b, compare)
			was, none = rows(a, b, compare, None)
			live = {}
			for x in w.live:
				if a <= str(x["date"]) <= b:
					live[x["customer"]] = live.get(x["customer"], 0) + x["amount"]
			broken = bool(compare) and (cur or prev)
			ok = h == {**mark, "partial": cur, "prev_partial": prev} and none is None and {r["key"]: r["value"] for r in got} == {r["key"]: r["value"] for r in was} \
				and all(near(r["value"], live[r["key"]]) for r in got) and len(got) == len(live)
			ok = ok and all((r["prev_value"], r["growth_pct"]) == (None, None) for r in got) if broken else ok and got == was
			seen.add((cur, prev, broken))
			if not ok:
				bad.append((a, b, compare, h, got[:2]))
		c("số của kỳ này là hoá đơn ERPNext; kỳ có phần ở hệ thống cũ: có cờ, cột kỳ trước để trống chứ không phải 0", not bad and len(seen) == 4, (bad, seen))
		bad = [k for k in ("channel", "customer", "item_group", "item", "month") if rows("2026-11-01", "2026-12-24", "prev", dimension=k, item_group="")
			!= rows("2026-11-01", "2026-12-24", "prev", dimension=k, item_group=None) or not rows("2026-11-01", "2026-12-24", "prev", dimension=k, item_group="")[0]]
		c("nhóm hàng để trống (ô “Tất cả” gửi lên chuỗi rỗng) = mọi nhóm hàng", not bad, bad)
		frappe.db.set_single_value("BC Settings", "ls_cutover", "2026-02")   # tháng 3, 4/2026: hệ thống cũ đã ngừng, ERPNext chưa bán đều
		K.forget()
		flags = [(h["partial"], h["prev_partial"]) for h in (rows(*x)[1] for x in (("2026-04-10", "2026-05-20", ""), ("2026-05-01", "2026-05-31", "prev"),
			("2026-07-01", "2026-07-31", "prev")))]
		c("tháng hở giữa hai hệ thống cũng là chưa đủ số", flags == [(True, False), (False, True), (False, False)], flags)
		frappe.db.set_single_value("BC Settings", "ls_cutover", "2026-04")
		K.forget()
		one = {r["key"]: r["value"] for r in rows("2026-11-01", "2026-12-24", "", dimension="item_group")[0]}
		g = max(one, key=one.get)
		c("chọn một nhóm hàng vẫn chỉ ra nhóm đó", near(sum(r["value"] for r in rows("2026-11-01", "2026-12-24", "", item_group=g)[0]), one[g]) and len(one) > 1, one)
		def groups():
			return [r["name"] for r in explore.get_item_groups()]
		leaves = groups()
		c("ô chọn nhóm hàng: đủ mọi nhóm lá, theo thứ tự tên; không có nhóm gốc, chọn vào thì số nào cũng 0", leaves == sorted(
			x[0] for x in frappe.db.sql("SELECT name FROM `tabItem Group`") if x[0] != "All Item Groups") and len(leaves) > 2, leaves)
		one_item = frappe.db.sql("SELECT name, item_group FROM `tabItem` ORDER BY name LIMIT 1")[0]
		frappe.db.sql("UPDATE `tabItem` SET item_group = 'All Item Groups' WHERE name = %s", one_item[:1])
		by_item = groups()
		frappe.db.sql("UPDATE `tabItem` SET item_group = %s WHERE name = %s", (one_item[1], one_item[0]))
		line = frappe.db.sql("SELECT name, item_group FROM `tabSales Invoice Item` ORDER BY name LIMIT 1")[0]
		frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_group = 'All Item Groups' WHERE name = %s", line[:1])
		by_line = groups()
		frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_group = %s WHERE name = %s", (line[1], line[0]))
		c("nhóm cha có mặt hàng, hay có dòng hoá đơn cũ, gắn thẳng vào thì vẫn chọn được", by_item == by_line == sorted([*leaves, "All Item Groups"])
			and groups() == leaves, (by_item, by_line))
		head = [call("customer", *x, compare=y, fmt="csv", hist=1)["csv"].splitlines()[0].replace('"', "") for *x, y in (("2026-11-01", "2026-12-24", "yoy"),
			("2026-11-01", "2026-12-24", "prev"), ("2026-04-15", "2026-12-24", ""))]
		c("tệp CSV: tiêu đề cột nói kỳ so sánh là những ngày nào, cột nào chưa đủ số", head == [f"Mã,Khách hàng,Doanh số chưa VAT (đồng){x}" for x in (
			",Kỳ so sánh 01/11/2025 – 24/12/2025 (chưa đủ số trên ERPNext),Tăng trưởng (%)", ",Kỳ so sánh 01/09/2026 – 24/10/2026,Tăng trưởng (%)",
			", chỉ hoá đơn trên ERPNext")], head)
		csv = call("customer", "2026-11-01", "2026-12-24", compare="yoy", fmt="csv", hist=1)["csv"].splitlines()
		full = call("customer", "2026-11-01", "2026-12-24", compare="prev", fmt="csv", hist=1)["csv"].splitlines()
		c("tệp CSV: kỳ trước chưa đủ số thì để trống ô", len(csv) == len(full) > 2 and all(x.endswith(",,") for x in csv[1:]) and not any(
			x.endswith(",,") for x in full[1:]), (csv[:3], full[:3]))


def off_is_off():
	print("\n── tắt số cũ ──")
	reads = [(report.get_business_report, {}), (geo.get_province_sales, {}), (report.get_business_report, {"fiscal_year": "2025-2026", "channel": "npp"}),
		(explore.get_revenue_breakdown, {"dimension": "customer", "date_from": "2026-11-01", "date_to": "2026-12-24", "compare": "yoy"})]
	with K.on("2026-12-24"):
		base = [fn(**kw) for fn, kw in reads]
		c("có số cũ thì khác", all("history" in {**fn(**kw, hist=1), **fn(**kw, hist=1).get("meta", {})} and fn(**kw, hist=1) != b for (fn, kw), b in zip(reads, base)))
	K.switch(False)
	with K.on("2026-12-24"):
		c("công tắc tắt: hist = 1 ra đúng payload không có số cũ", all(fn(**kw, hist=1) == b for (fn, kw), b in zip(reads, base)))
	K.switch(True)
	K.login("khach@example.com", [])
	c("không vai nào: bị chặn", all(err(fn, **kw, hist=1) == "PermissionError" for fn, kw in reads) and err(explore.get_item_groups) == "PermissionError")
	K.login(K.USER)


GROUPS = {"business": lambda: business(W), "years": lambda: fiscal_years(W), "provinces": lambda: provinces(W), "explore": lambda: explore_(W), "off": off_is_off}
W = None


def main():
	global W
	W = K.world()
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name]()
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
