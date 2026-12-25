"""Doanh số: một luật cho mọi màn của /kd. % đạt chỉ tiêu = thực bán của các kênh có chỉ tiêu; hai kỳ đem so có cùng số ngày; hạng khách và
giá trị rủi ro lấy doanh số bình quân 12 tháng, chọn kỳ nào cũng vậy; gợi ý mục tiêu chỉ lấy tháng đã trọn; bán theo hộp cũng là bán; trả
hàng không phải một đơn, không phải đã mua; hoá đơn ghi ngày chưa tới thì chưa tính; tham số hỏng thì báo lỗi, không vỡ 500.

Chạy: BC_TEST_DB=pkd_test_sales python3 -B tests/test_sales.py [nhóm …]   (cần repo bc, xem kd_seed.py; nhóm: GROUPS cuối tệp)
"""
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_sales")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, near, seed  # noqa: E402
from test_figures import TODAY, back, blank, of, owes  # noqa: E402

from pkd.api import channel, customer, daily, geo, governance, manager, npp_payment, overview, report, targets, tet, tet_business  # noqa: E402

c = Check()
TR = 1_000_000
TET, OLD_STYLE = "Hàng Tết", "Hàng truyền thống"


def bill(day, who, amount, item="MH05", uom="Hộp", **kw) -> dict:
	"""Một hoá đơn một dòng, amount tính bằng triệu; âm = trả hàng."""
	return {"day": day, "customer": who, "amount": amount * TR, "item": item, "uom": uom, **kw}


def row(rows, who, key="customer") -> dict:
	return next(r for r in rows if r[key] == who)


def goal(kenh, amount) -> None:
	K.insert("Channel Sales Target", name=f"CT-2026-12-{kenh}", nam=2026, thang="12", kenh=K.SETTINGS[f"kenh_{kenh}"], chi_tieu_thang=amount * TR)
	frappe.db.commit()


# ═══ Đạt chỉ tiêu ════════════════════════════════════════════════════════════
def target_(w):
	print("\n── Đạt chỉ tiêu: thực bán của các kênh có chỉ tiêu ──")
	blank(w)
	x, m = of(w, "npp")[0], of(w, "mt")[0]
	frappe.db.sql("DELETE FROM `tabChannel Sales Target`")
	frappe.db.set_value("Customer", x, "custom_monthly_target", 100 * TR)
	goal("npp", 100)
	with K.billed(w, bill("2026-12-05", x, 60), bill("2026-12-10", x, -10), bill("2026-12-06", m, 500)), K.on(TODAY):
		d = overview.get_overview()
		t = d["total"]
		got = [t[k] for k in ("mtd", "net_mtd", "target", "target_net", "attainment_pct", "target_channels")]
		c("Tổng quan: hàng bán của MT, kênh chưa có chỉ tiêu, không bù cho NPP", got == [560 * TR, 550 * TR, 100 * TR, 50 * TR, 50, ["NPP"]], got)
		got = {"Tổng quan, dòng NPP": row(d["channels"], "npp", "key")["attainment_pct"],
			"Giám sát": row(governance.get_governance()["pace"]["channels"], "npp", "key")["attainment_pct"],
			"Chỉ tiêu": row(targets.get_target_attainment(2026, 12)["matrix"], "npp", "kenh")["attainment_pct"],
			"Mục tiêu khách": row(manager.targets("npp")["rows"], x)["attainment_pct"]}
		c("bán ra 60, trả về 10, chỉ tiêu 100: màn nào cũng 50%", set(got.values()) == {50}, got)
		got = [r["key"] for r in d["channels"] if r["attainment_pct"] is not None]
		c("kênh chưa có chỉ tiêu: không có %", got == ["npp"], got)
		goal("mt", 1000)
		got = [overview.get_overview()["total"][k] for k in ("target_net", "attainment_pct", "target_channels")]
		c("đặt thêm chỉ tiêu MT 1.000: 550 ÷ 1.100", got == [550 * TR, 50, ["NPP", "MT"]], got)


# ═══ So với năm trước ════════════════════════════════════════════════════════
def compare_(w):
	print("\n── So với năm trước: cùng số ngày ──")
	blank(w)
	x, m = of(w, "npp")[0], of(w, "mt")[0]
	bills = [bill("2025-06-10", x, 100), bill("2025-07-01", x, -5), bill("2025-12-24", m, 20), bill("2025-12-25", x, 300), bill("2026-04-30", x, 40),
		bill("2026-06-10", x, 150)]
	with K.billed(w, *bills), K.on(TODAY):
		prev = report.get_business_report()["prev"]
		same = prev["same_days"]
		got = [same["start"], same["end"], *(same["totals"][k] / TR for k in ("gross", "returns", "net")), *(same["channels_net"][k] / TR for k in ("npp", "mt"))]
		c("Kinh doanh chung: năm đang chạy có thêm số năm trước tới cùng ngày này", got == ["2025-05-01", "2025-12-24", 120, -5, 115, 95, 20], got)
		c("… số cả năm trước vẫn còn", near(prev["totals"]["gross"], 460 * TR), prev["totals"])
		got = report.get_business_report(channel="mt")["prev"]["same_days"]["totals"]["net"]
		c("… lọc kênh thì lấy đúng kênh đó", near(got, 20 * TR), got)
		c("… xem năm đã hết: so cả năm, không có phần cùng số ngày", "same_days" not in report.get_business_report("2025-2026")["prev"])


# ═══ Hạng khách ══════════════════════════════════════════════════════════════
def rank_(w):
	print("\n── Hạng khách: bình quân 12 tháng, không theo kỳ đang xem ──")
	blank(w)
	big, mid, once = of(w, "npp")[:3]
	bills = [bill(f"2026-{m:02d}-01", who, v) for m in range(1, 13) for who, v in ((big, 215), (mid, 95))] + [bill("2026-12-01", once, 600)]
	want = {big: "A", mid: "B", once: "C"}      # một đơn 600 tr trong cả năm: 54 tr một tháng, dù kỳ đang xem chỉ có tháng này
	with K.billed(w, *bills), K.on("2026-12-01"):
		average = {big: 12 * 215 * TR / 335 * 365 / 12, mid: 12 * 95 * TR / 335 * 365 / 12, once: 600 * TR / 335 * 365 / 12}   # 01/01 → 01/12: 335 ngày
		bad = []
		for who in want:
			seen = {"Khách": [customer.get_customer_detail(who)["profile"][k] for k in ("hang", "avg_monthly")]}
			for months in (1, 3, 6, 12):
				seen[f"Hồ sơ khách, {months} tháng"] = [manager.customer_detail("npp", who, months)["profile"][k] for k in ("rank", "avg_monthly")]
			bad += [(who, k, v) for k, v in seen.items() if v[0] != want[who] or not near(v[1], average[who])]
		c("ngày mùng 1: trang Khách và Hồ sơ khách cùng một hạng, cùng một số bình quân", not bad, bad)
		bad = [(m, got) for m in (1, 3, 6, 12) for got in [{r["customer"]: r["rank"] for r in manager.overview("npp", m)["customers"] if r["customer"] in want}]
			if got != want]
		c("bảng khách của Tổng quan kênh: chọn kỳ nào hạng cũng vậy", not bad, bad)


# ═══ Giá trị rủi ro ══════════════════════════════════════════════════════════
def risk_(w):
	print("\n── Giá trị rủi ro ──")
	blank(w)
	small, late, fine, lost = of(w, "npp")[:4]      # thứ tự tên ngược với thứ tự rủi ro
	owes(lost, w.customer_group[lost], [(3 * TR, 40)])
	owes(late, w.customer_group[late], [(9 * TR, 10)])
	bills = [bill(back(100), lost, 120), bill(back(100), small, 12)] + [bill(back(n), who, 30) for who in (fine, late) for n in (200, 100, 10)]
	month = 365 / 12 / 358      # 01/01 → 24/12: 358 ngày
	with K.billed(w, *bills), K.on(TODAY):
		got = [(r["customer"], r["segment"], round(r["risk_value"]), round(r["losing"])) for r in manager.action_center("npp")["rows"]]
		want = [(lost, "Mất", round(3 * TR + 120 * TR * month), round(120 * TR * month)), (late, "Ổn định", 9 * TR, 0),
			(small, "Mất", round(12 * TR * month), round(12 * TR * month))]
		c("khách mất: nợ quá hạn + doanh số bình quân một tháng, khách lớn đứng trên; khách đang mua đều: chỉ nợ quá hạn", got == want, (got, want))


# ═══ Bán theo hộp ════════════════════════════════════════════════════════════
def boxes_(w):
	print("\n── Bán theo hộp cũng là bán ──")
	blank(w)
	x, y, z = of(w, "npp")[:3]
	mt = of(w, "mt")[0]
	bills = [bill("2026-12-02", x, 60), bill("2026-12-03", x, 40, uom="Thùng"),
		bill("2026-12-02", y, 160, "MH01"), bill("2026-12-03", y, 40, uom="Thùng"),
		bill("2026-12-04", z, 5, "MH06"),
		bill("2026-09-01", x, 7, "MH04", "Thùng"), bill("2026-12-20", x, 7, "MH04"),            # gần nhất bán theo hộp: không phải mã chậm
		bill("2026-09-02", x, 8, "MH08-DAC", "Thùng"), bill("2026-09-03", x, 9, "SP-THU-0009"),
		bill("2026-12-05", mt, 30), bill("2026-12-06", mt, 20, uom="Thùng")]
	with K.billed(w, *bills), K.on(TODAY):
		d = manager.customer_detail("npp", x, 1)
		got = [(r["item_code"], r["revenue"] / TR, r["qty"]) for r in d["products"]] + [(g["item_group"], g["revenue"] / TR, g["qty"]) for g in d["item_groups"]["by_group"]]
		c("Hồ sơ khách: đủ tiền cả hai đơn vị, số thùng chỉ đếm thùng", got == [("MH05", 100, 1), ("MH04", 7, None), (OLD_STYLE, 107, 1)], got)
		got = [(g["item_group"], g["revenue"] / TR) for g in manager.overview("npp", 1)["by_group"]]
		c("Tổng quan kênh, theo nhóm hàng", got == [(TET, 160), (OLD_STYLE, 152)], got)
		d = manager.products("npp", 1)
		got = {r["item_code"]: (r["revenue"] / TR, r["qty"]) for r in d["top"]}
		c("Sản phẩm kênh", got == {"MH05": (140, 2), "MH01": (160, None), "MH04": (7, None), "MH06": (5, None)}, got)
		got = {r["item_code"]: r["buyers"] for r in d["coverage"]}
		c("… độ phủ đếm cả khách mua theo hộp", got == {"MH05": 2, "MH01": 1, "MH04": 1, "MH06": 1}, got)
		d = manager.customer_detail("npp", y, 1)
		got = [d["item_groups"][k] for k in ("bought", "total_groups", "not_bought")] + [r["title"] for r in d["recommendations"] if "nhóm hàng" in r["title"]]
		c("khách mua hàng Tết theo hộp: đã nhập cả hai nhóm, không gợi ý chào hàng Tết", got == [2, 2, []], got)
		got = [r["customer"] for r in manager.white_space("npp", TET, 1)], [r["customer"] for r in manager.sku_white_space("npp", "MH01", 1)]
		c("… không nằm trong danh sách khách chưa mua", got == ([x, z], [x, z]), got)
		got = [(r["item_code"], r["qty"], r["days_since"]) for r in manager.slow_skus("npp")]
		c("Mã bán chậm: vừa bán theo hộp thì không chậm; không bán theo thùng thì không ghi số thùng", got == [("MH08-DAC", 1, 113), ("SP-THU-0009", None, 112)], got)
		got = {r["customer"]: r["sku_count"] for r in manager.catalog_depth("npp", 1)["rows"]}
		c("Độ dày danh mục đếm cả mã mua theo hộp", got == {x: 2, y: 2, z: 1}, got)
		got = [(g["item_group"], g["revenue"] / TR, g["qty"]) for g in manager.mt_outlet_detail(mt, manager.NO_ADDR, 1)["by_group"]]
		c("Siêu thị của chuỗi MT", got == [(OLD_STYLE, 50, 1)], got)


def plan_(w):
	print("\n── Câu đọc hàng bán đi từ hoá đơn của khách, không từ danh mục mặt hàng ──")
	x, real, first = of(w, "npp")[0], frappe.db.sql, []

	def sql(query, *a, **k):
		if "JOIN `tabItem` i" in str(query):
			first.append(real("EXPLAIN " + query, *a)[0][2])
		return real(query, *a, **k)

	with K.on(TODAY):
		frappe.db.sql = sql
		try:
			manager.products("npp", 12), manager.overview("npp", 12), manager.customer_detail("npp", x, 12), manager.slow_skus("npp")
		finally:
			del frappe.db.sql
	c("bảng đọc đầu tiên là hoá đơn ở mọi câu", len(first) >= 8 and set(first) == {"si"}, first)


# ═══ Trả hàng ════════════════════════════════════════════════════════════════
def returns_(w):
	print("\n── Trả hàng không phải một đơn, không phải đã mua ──")
	blank(w)
	x, only_back, never = of(w, "npp")[:3]
	mt = of(w, "mt")[0]
	codes = ["MH05", "MH04", "MH06", "MH08-DAC", "MH01", "MH02"]      # bốn mã truyền thống, hai mã Tết
	bills = [bill("2026-07-10", x, 10, i, "Thùng") for i in codes] + [bill("2026-12-19", x, 100, codes[0], "Thùng")] + [
		bill("2026-12-20", x, -1, i, "Thùng") for i in codes[1:]] + [bill("2026-07-10", only_back, 10), bill("2026-12-20", only_back, -1), bill("2026-12-21", never, -2)]
	frappe.db.sql("UPDATE `tabCustomer` SET territory = 'Hải Dương'")
	with K.billed(w, *bills), K.on(TODAY):
		frappe.db.sql("UPDATE `tabSales Invoice` SET `custom_tỉnh` = 'Hải Dương' WHERE docstatus = 1")
		frappe.db.commit()
		got = {r["item_code"]: r["days_since"] for r in manager.slow_skus("npp")}
		c("Mã bán chậm: tính từ lần bán, không phải lần trả", got == dict.fromkeys(codes[1:], 167), got)
		got = [(r["customer"], r["sku_count"]) for r in manager.catalog_depth("npp", 1)["rows"]]
		c("Độ dày danh mục: năm mã chỉ trả về không tính", got == [(x, 1)], got)
		got = [[r["customer"] for r in rows] for rows in (manager.sku_white_space("npp", "MH01", 1), manager.white_space("npp", TET, 1))]
		c("tháng này chỉ trả hàng Tết: vẫn là khách chưa mua hàng Tết", got == [[x], [x]], got)
		d = manager.customer_detail("npp", x, 1)
		got = d["sales"]["skus"], d["item_groups"]["bought"], d["item_groups"]["not_bought"], sorted(r["item_code"] for r in d["products_not_bought"])
		c("Hồ sơ khách: 1 mã, 1 trong 2 nhóm; năm mã kia là mã chưa nhập", got == (1, 1, [TET], sorted(codes[1:])), got)
		got = {r["item_code"]: r["buyers"] for r in manager.products("npp", 1)["coverage"]}
		c("Độ phủ: mã chỉ có trả về thì không có khách nào mua", got == {codes[0]: 1}, got)
		t = overview.get_overview()["total"]
		flow = governance.get_governance()["flow"][-1]
		got = [t["invoices"], t["buyers"], flow["invoices"], flow["buyers"]]
		c("Tổng quan, Giám sát: một hoá đơn bán, một khách mua", got == [1, 1, 1, 1], got)
		got, column = [geo.get_province_sales()["provinces"]], geo._prov_column
		geo._prov_column = lambda: None      # site chưa có cột tỉnh trên hoá đơn: suy từ hồ sơ khách
		got.append(geo.get_province_sales()["provinces"])
		geo._prov_column = column
		got = [[(p["invoices"], p["buyers"]) for p in d] for d in got]
		c("Bản đồ, có và không có cột tỉnh: chỉ đếm hoá đơn bán, khách có mua", got == [[(len(codes) + 2, 2)]] * 2, got)
	bills = [bill(d, who, v) for who in (x, mt) for d, v in (("2026-11-01", 100), ("2026-12-01", 100), ("2026-12-02", -1), ("2026-11-02", -1))]
	with K.billed(w, *bills), K.on(TODAY):
		d = manager.overview("npp", 2)
		one, s = row(d["customers"], x), manager.customer_detail("npp", x, 2)["sales"]
		m = manager.mt_chain_outlets(mt, 2)
		got = {"Tổng quan kênh": d["totals"], "… dòng của khách": one, "Hồ sơ khách": s, "Chuỗi MT": m["no_addr"]}
		got = {k: (v["orders"], v["aov"] / TR) for k, v in got.items()}
		c("hai lần mua 100 tr, mỗi lần trả 1 tr hôm sau: 2 đơn, bình quân 99 tr", set(got.values()) == {(2, 99)}, got)


# ═══ Hoá đơn ghi ngày chưa tới ═══════════════════════════════════════════════
def future_(w):
	print("\n── Hoá đơn ghi ngày chưa tới ──")
	blank(w)
	x, m = of(w, "npp")[0], of(w, "mt")[0]
	frappe.db.sql("DELETE FROM `tabChannel Sales Target`")
	goal("npp", 100)
	owes(x, w.customer_group[x], [(5 * TR, 40)])
	ahead = [bill("2026-12-28", x, 50, "MH01"), bill("2027-01-05", x, 70, "MH01")]
	with K.billed(w, bill("2026-12-05", x, 10, "MH01"), *ahead), K.on(TODAY):
		d = daily.get_daily_sales(2026, 12)
		b, page, own, chan = report.get_business_report(), customer.get_customer_detail(x), manager.customer_detail("npp", x, 1), manager.overview("npp", 1)
		season, year, aim = tet_business.get_tet_business(), manager.sales_matrix("npp"), row(targets.get_target_attainment(2026, 12)["matrix"], "npp", "kenh")
		got = {
			"Tổng quan": overview.get_overview()["total"]["mtd"],
			"Giám sát, tháng này": governance.get_governance()["flow"][-1]["gross"],
			"Theo ngày": d["totals"]["gross"],
			"Kinh doanh chung": b["totals"]["gross"],
			"Kinh doanh chung, top khách": b["top_customers"][0]["net"],
			"Kinh doanh chung, top mã": b["top_products_revenue"][0]["net"],
			"Kinh doanh chung, ngành hàng": row(b["nganh_hang"], TET, "label")["net"],
			"Chỉ tiêu": aim["actual"],
			"Chỉ tiêu, nhóm hàng": aim["by_item_group"][0]["actual"],
			"Thanh toán NPP, doanh số tính thưởng": npp_payment.get_npp_payment()["rows"][0]["doanh_so"],
			"Bản đồ": geo.get_province_sales()["total_net"],
			"Khách, biểu đồ 12 tháng": page["series_12m"][-1]["amount"],
			"Khách, nhóm hàng": page["top_sku_mix"][0]["amount"],
			"Khách, từng năm": customer.get_customer_detail(x, 1)["years"][0]["net"],
			"Hồ sơ khách, từng năm": manager.customer_detail("npp", x, 1, 1)["years"][0]["net"],
			"Hồ sơ khách": own["sales"]["revenue"],
			"Hồ sơ khách, biểu đồ": own["sales"]["monthly"][-1]["revenue"],
			"Tổng quan kênh": chan["totals"]["revenue"],
			"Tổng quan kênh, biểu đồ": chan["monthly"][-1]["revenue"],
			"Bảng doanh số": year["totals"]["grand_total"],
			"Kênh NPP, biểu đồ": channel.get_npp_dashboard()["series_12m"][-1]["amount"],
			"Tết, cả mùa": season["totals"]["gross"],
			"Tết, mặt hàng": season["products"][0]["net"],
			"Tết, luỹ kế": tet.get_tet_dashboard()["series"][-1]["total"],
			"Tết, bán trước cửa sổ": (tet.get_tet_dashboard(window=30).get("sold_before_window") or {}).get("amount"),
		}
		bad = {k: v for k, v in got.items() if not near(v, 10 * TR)}
		c(f"{len(got)} chỗ đều chỉ có 10 tr đã bán, chưa có 120 tr ghi ngày sau hôm nay", not bad, bad)
		c("Theo ngày: dự kiến cả tháng tính từ 10 tr của 24 ngày", near(d["totals"]["run_rate"], 10 * TR / 24 * 31), d["totals"]["run_rate"])
		got = page["cycle"]["last_order"], own["profile"]["last_order"], row(chan["customers"], x)["last_order"]
		c("lần mua gần nhất là ngày đã qua", set(got) == {"2026-12-05"}, got)
	with K.billed(w, bill("2026-12-05", m, 10, "MH01"), bill("2026-12-28", m, 50, "MH01")), K.on(TODAY):
		got = [r["net"] / TR for r in tet_business.get_tet_business()["outlets"]]
		c("Tết, từng điểm siêu thị", got == [10], got)
	with K.billed(w, bill("2026-12-05", x, 10), *ahead), K.on(TODAY):
		d = daily.get_daily_sales(2027, 1)
		got = d["totals"]["gross"], max(d["cum"]["prev"]) / TR
		c("Theo ngày, xem tháng chưa tới: chưa có số; đường tháng trước là 10 tr", got == (0, 10), got)
	with K.billed(w, bill("2026-12-05", x, 10, "MH01"), *ahead), K.on("2027-01-05"):
		got = overview.get_overview()["total"]["mtd"], report.get_business_report()["totals"]["gross"], daily.get_daily_sales(2026, 12)["totals"]["gross"]
		c("tới ngày đó thì tính", K.all_near(got, (70 * TR, 130 * TR, 60 * TR)), got)


# ═══ Gợi ý mục tiêu ══════════════════════════════════════════════════════════
def suggest_(w):
	print("\n── Gợi ý mục tiêu tháng: chỉ lấy tháng đã trọn ──")
	blank(w)
	back = "Khách mới thử 2026"   # không có ở hệ thống cũ
	steady, fresh, never = [x for x in of(w, "npp") if x != back][:3]
	bills = [bill(f"2026-{m:02d}-05", steady, 30) for m in range(6, 13)] + [bill(f"2026-{m}-10", fresh, 40) for m in (11, 12)]
	want = {"2026-11-30": {steady: 33, fresh: None, never: None}, "2026-12-01": {steady: 33, fresh: 44, never: None},
		"2026-12-24": {steady: 33, fresh: 44, never: None}, "2027-01-02": {steady: 33, fresh: 44, never: None}}
	bad = []
	with K.billed(w, *bills):
		for day, one in want.items():
			with K.on(day):
				got = {r["customer"]: r["suggested"] and r["suggested"] / TR for r in manager.targets("npp")["rows"] if r["customer"] in one}
				if got != one:
					bad.append((day, got, one))
	c("mua đều 30 tr một tháng: ngày nào cũng gợi ý 33 tr; khách mới chia cho số tháng đã mua, chưa có tháng trọn nào thì không gợi ý", not bad, bad)
	every = [bill(f"2026-{m:02d}-02", steady, 1) for m in range(5, 13)]   # tháng nào cũng có hoá đơn: bật số cũ thì không tháng nào bị coi là thiếu số
	two, got = [*every, bill("2026-10-10", back, 20), bill("2026-11-10", back, 20)], []
	for more in ([], [bill("2026-09-05", back, -50)], [bill("2026-10-20", back, -10)]):
		with K.billed(w, *two, *more), K.on(TODAY):
			got += [row(manager.targets("npp", 1, h)["rows"], back)["suggested"] / TR for h in (None, 1)]
	c("trả hàng trước tháng mua đầu không kéo số gợi ý xuống, trả trong các tháng đã mua thì có", got == [22, 22, 22, 22, 16.5, 16.5], got)
	frappe.db.sql("UPDATE `tabCustomer` SET custom_monthly_target = IF(name = %s, 120000000, 0)", steady)
	with K.billed(w, *bills), K.on(TODAY):
		t = manager.targets("npp")["totals"]
	c("chỉ một khách có mục tiêu 120 tr, bán 30 tr; khách kia bán 40 tr: kênh đạt 25%, không phải 58%", [t[k] for k in ("target", "revenue", "attainment_pct")] == [120 * TR, 70 * TR, 25], t)


# ═══ Hai kỳ liền nhau của chuỗi MT ═══════════════════════════════════════════
def mt_(w):
	print("\n── Chuỗi MT: hai kỳ ba tháng không chung ngày nào ──")
	blank(w)
	x = of(w, "mt")[0]
	with K.on(TODAY):
		none = channel.get_mt_dashboard()["hygiene"]
	with K.billed(w, bill("2026-12-05", x, 100)), K.on(TODAY):
		bare = channel.get_mt_dashboard()["hygiene"]
	c("chưa có hoá đơn nào thì không chê thiếu địa chỉ giao; có hoá đơn không ghi địa chỉ thì có", (none, bare) == ({"addr_pct": None, "addr_ok": True}, {"addr_pct": 0, "addr_ok": False}), (none, bare))
	bad = []
	for day, today, want in (("2026-09-24", TODAY, (0, 100)), ("2026-09-25", TODAY, (100, 0)), ("2026-11-28", "2027-02-28", (0, 100)),
			("2026-11-29", "2027-02-28", (100, 0)), ("2026-08-30", "2026-11-30", (0, 100)), ("2026-08-31", "2026-11-30", (100, 0))):
		with K.billed(w, bill(day, x, 100)), K.on(today):
			r = row(channel.get_mt_dashboard()["chains"], x)
			got = r["trailing_3m"] / TR, r["prev_3m_aligned"] / TR
			if got != want:
				bad.append((day, today, got, want))
	c("một hoá đơn chỉ nằm trong một kỳ", not bad, bad)


# ═══ Cơ cấu nhóm hàng ════════════════════════════════════════════════════════
def mix_(w):
	print("\n── Cơ cấu nhóm hàng ──")
	blank(w)
	x = of(w, "npp")[0]
	codes = [f"MA-NHOM-{i:02d}" for i in range(21)]
	w.item_group = {**w.item_group, **{code: f"Nhóm thử {i:02d}" for i, code in enumerate(codes)}}
	name = w.item_group
	bills = [bill("2026-12-05", x, 20 - i, code) for i, code in enumerate(codes[:11])]      # 20, 19, … 10 tr
	with K.billed(w, *bills), K.on(TODAY):
		d = overview.get_overview()
		got = [(r["item_group"], r["amount"] / TR) for r in d["mix_item_group"]][9:], d["mix_rest"]
		c("Tổng quan, 11 nhóm có bán: 10 nhóm + Khác, cộng lại đủ", got == ([(name[codes[9]], 11), ("Khác", 10)], None)
			and near(sum(r["amount"] for r in d["mix_item_group"]), 165 * TR), got)
	with K.billed(w, *bills, bill("2026-12-06", x, -30, codes[11])), K.on(TODAY):
		d = overview.get_overview()
		got = len(d["mix_item_group"]), d["mix_item_group"][0]["pct"], d["mix_rest"]
		c("… thêm một nhóm chỉ có trả về: không vẽ số âm, nói ra phần chưa gồm; % vẫn trên tổng thật", got == (10, 14.8, {"count": 2, "amount": -20 * TR}), got)
	with K.billed(w, *bills[:3], bill("2026-12-06", x, -1, codes[11])), K.on(TODAY):
		d = overview.get_overview()
		got = [r["amount"] / TR for r in d["mix_item_group"]], d["mix_rest"]
		c("… chỉ có 3 nhóm bán ra: nhóm trả về vẫn không lên biểu đồ", got == ([20, 19, 18], {"count": 1, "amount": -TR}), got)
	parts = [20, *[12] * 11, *[7.75] * 8]
	with K.billed(w, *[bill("2026-12-05", x, v, code) for v, code in zip(parts, codes)]), K.on(TODAY):
		d = customer.get_customer_detail(x)
		rest = d["mix_rest"]
		got = len(d["top_sku_mix"]), d["top_sku_mix"][0]["pct"], rest["count"], rest["amount"] / TR, rest["pct"]
		c("trang Khách, 20 nhóm: % trên cả 20 nhóm, 8 nhóm cuối gộp một dòng", got == (12, 9.3, 8, 62, 29.0), got)


# ═══ Tham số hỏng ════════════════════════════════════════════════════════════
def params_(w):
	print("\n── Tham số hỏng ──")
	x, m = of(w, "npp")[0], of(w, "mt")[0]
	good = {"nam": 2026, "thang": 12, "kenh": "npp", "chi_tieu_thang": 900 * TR}
	refused = {      # phải báo lỗi bằng tiếng Việt, không đoán
		"save_target, kênh là đối tượng": (targets.save_target, {**good, "kenh": {"a": 1}}),
		"save_target, kênh là danh sách": (targets.save_target, {**good, "kenh": ["npp"]}),
		"save_target, nhóm hàng là danh sách": (targets.save_target, {**good, "items": [{"item_group": ["x"], "chi_tieu": 5 * TR}]}),
		"save_target, tháng 13": (targets.save_target, {**good, "thang": 13}),
		"save_target, năm chữ": (targets.save_target, {**good, "nam": "abc"}),
		"get_targets, năm chữ": (targets.get_targets, "abc"),
		"get_target_attainment, năm chữ": (targets.get_target_attainment, "abc"),
		"get_target_attainment, tháng 13": (targets.get_target_attainment, 2026, 13),
		"get_npp_payment, năm 99999": (npp_payment.get_npp_payment, 99999, 1),
		"get_daily_sales, tháng 13": (daily.get_daily_sales, 2026, 13),
	}
	ignored = {      # không đọc được thì dùng giá trị mặc định
		"overview": (manager.overview, "npp", "abc"), "products": (manager.products, "npp", "abc"), "targets": (manager.targets, "npp", "abc"),
		"white_space": (manager.white_space, "npp", TET, "abc"), "sku_white_space": (manager.sku_white_space, "npp", "MH05", "abc"),
		"slow_skus": (manager.slow_skus, "npp", "x"), "catalog_depth": (manager.catalog_depth, "npp", "abc", "x"),
		"customer_detail": (manager.customer_detail, "npp", x, "abc"), "mt_chain_outlets": (manager.mt_chain_outlets, m, "abc"),
		"mt_outlet_detail": (manager.mt_outlet_detail, m, manager.NO_ADDR, "abc"), "sales_matrix": (manager.sales_matrix, "npp", "abc"),
		"get_tet_dashboard": (tet.get_tet_dashboard, "abc", None, None, "x"), "get_tet_business": (tet_business.get_tet_business, "abc"),
		"get_npp_payment": (npp_payment.get_npp_payment, "abc", "x"), "get_daily_sales": (daily.get_daily_sales, "abc", "x"),
	}
	with K.on(TODAY):
		bad = {k: got for k, (fn, *a) in refused.items() for got in [K.err(fn, *a)] if got != "ValidationError"}
		c(f"{len(refused)} lời gọi có tham số sai: báo lỗi hẳn hoi", not bad, bad)
		bad = {k: got for k, (fn, *a) in ignored.items() for got in [K.err(fn, *a)] if got}
		c(f"{len(ignored)} lời gọi có số viết bằng chữ: vẫn trả lời, không vỡ 500", not bad, bad)


GROUPS = {"target": target_, "compare": compare_, "rank": rank_, "risk": risk_, "boxes": boxes_, "plan": plan_, "returns": returns_, "future": future_,
	"suggest": suggest_, "mt": mt_, "mix": mix_, "params": params_}


def main():
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name](K.world())   # nhóm nào cũng sửa dữ liệu: dựng lại cho từng nhóm
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
