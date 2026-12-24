"""Đối chiếu CHÉO: cùng một con số thì mọi màn của /kd phải nói giống nhau, và giống tab Lịch sử bán hàng (số của app bc).

Mỗi báo cáo có câu truy vấn riêng và ghép số hệ thống cũ theo cách riêng; bộ này không biết số nào "đúng" (việc đó của
test_overview / test_reports / test_channels), chỉ bắt hai màn nói khác nhau. Hoá đơn sau "hôm nay" bị huỷ trước khi xem, như site thật
không có hoá đơn của ngày mai.

Chạy: BC_TEST_DB=pkd_test_cross python3 -B tests/test_cross.py [YYYY-MM-DD …]   (cần repo bc, xem kd_seed.py)
"""
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_cross")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, near, seed  # noqa: E402

from pkd.api import channel, customer, daily, debt, geo, governance, history, manager, overview, report, targets, tet_business  # noqa: E402

CH = ("npp", "mt", "dulich", "showroom", "khac")
MAIN = CH[:3]
DAYS = ("2027-06-15", "2027-02-20", "2026-12-24", "2026-10-31", "2026-06-10", "2026-05-20")   # mới → cũ: hoá đơn chỉ bị huỷ thêm
TOL = 60.0      # số cũ làm tròn đồng theo từng ô, mỗi màn cộng một kiểu ô
c = Check()


class Diffs(list):
	"""Các chỗ hai màn lệch nhau; n = số cặp đã so."""

	def __init__(self):
		super().__init__()
		self.n = 0

	def eq(self, what, a, b, tol=TOL):
		self.n += 1
		if (a is None) != (b is None) or (a is not None and not near(a, b, tol)):
			self.append((what, a, b))


def check(name, d: Diffs, least=1):
	c(f"{name} ({d.n} cặp số)", d.n >= least and not d, d[:4] if d else f"chỉ {d.n} cặp")


def label(period) -> str:
	return f"T{int(period[5:])}/{period[:4]}"


def cancel_after(day):
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2 WHERE docstatus = 1 AND posting_date > %s", day)
	frappe.db.commit()
	K.forget()


# ═══ Theo năm tài chính ══════════════════════════════════════════════════════
def fiscal(day):
	years, months, compared, places, kinds, tet = (Diffs() for _ in range(6))
	for ch in (None, *CH):
		hist = history.get_overview(ch)
		by_month = {m["period"]: m for m in hist["months"]}
		reports, maps = {}, {}
		for y in hist["years"]:
			fy = f"{y['fy']}-{y['fy'] + 1}"
			r = reports[y["fy"]] = report.get_business_report(fy, ch, 1)
			at = (day, ch, fy)
			for k, sign in (("gross", "sales"), ("returns", "returns"), ("net", "net")):
				years.eq((*at, k), r["totals"][k], -y["returns"] if k == "returns" else y[sign])
			for m in r["months"]:
				h = by_month.get(m["key"])
				months.eq((*at, m["key"], "bán ra"), m["gross"], h["sales"] if h else 0)
				months.eq((*at, m["key"], "trả"), m["returns"], -h["returns"] if h else 0)
			if not ch and y["by_channel"]:
				for k in CH:
					years.eq((*at, "bán ra kênh", k), next(x["gross"] for x in r["channels"] if x["key"] == k), y["by_channel"][k])
			g = maps[y["fy"]] = geo.get_province_sales(fy, ch, 1)
			places.eq((*at, "tỉnh"), g["total_net"], r["totals"]["net"])
			places.eq((*at, "cộng các dòng"), sum(p["net"] for p in g["provinces"] + g["unmatched"]), g["total_net"])
			kinds.eq((*at, "ngành hàng"), sum(x["net"] for x in r["nganh_hang"]), r["totals"]["net"])
			p = r["compare"]
			compared.eq((*at, "có cặp kỳ"), int(bool(p)), int(bool(g["compare"])))
			if p:
				for i, (a, b) in enumerate(((p["start"], p["end"]), (p["prev_start"], p["prev_end"]))):
					if K.month_end(b) == K.datetime.date.fromisoformat(b):
						span = [m for k, m in by_month.items() if a[:7] <= k <= b[:7]]
						compared.eq((*at, p["label"], i, "bán ra"), p["totals"]["gross"][i], sum(m["sales"] for m in span))
						compared.eq((*at, p["label"], i, "thực bán"), p["totals"]["net"][i], sum(m["net"] for m in span))
					compared.eq((*at, i, "ngành hàng"), sum(x["compare"][i] for x in r["nganh_hang"]), p["totals"]["net"][i])
					if not ch:
						compared.eq((*at, i, "kênh"), sum(v[i] for v in p["channels_net"].values()), p["totals"]["net"][i])
			b = tet_business.get_tet_business(y["fy"] + 1, ch, 1)
			if b["available"] and b["period"]["fiscal_year"] == fy and not ch:
				tet.eq((*at, "hàng Tết"), b["totals"]["net"], next(x["net"] for x in r["nganh_hang"] if x["label"] == "Hàng Tết"))
				tet.eq((*at, "mọi hàng"), sum(x[t]["net"] for x in b["channels"] for t in ("tet", "normal")), r["totals"]["net"])
				if b["prev"].get("totals") and b["prev"]["fiscal_year"]:   # None: năm chưa khai trên site
					before = report.get_business_report(b["prev"]["fiscal_year"], None, 1)
					tet.eq((*at, "hàng Tết mùa trước"), b["prev"]["totals"]["net"],
						next(x["net"] for x in before["nganh_hang"] if x["label"] == "Hàng Tết"))
		for fy, r in reports.items():
			if fy - 1 not in reports:
				continue
			years.eq((day, ch, fy, "năm trước"), r["prev"]["totals"]["net"], reports[fy - 1]["totals"]["net"])
			# phần không rõ tỉnh nằm ở dòng riêng, không có số so → chỉ so khi cả hai năm đều rõ tỉnh
			if r["compare"] and not maps[fy]["unmatched"] and not maps[fy - 1]["unmatched"]:
				for i in (0, 1):
					compared.eq((day, ch, fy, i, "tỉnh"), sum(x["compare"][i] for x in maps[fy]["provinces"]), r["compare"]["totals"]["net"][i])
	check(f"[{day}] Kinh doanh chung = tab Lịch sử: từng năm, từng kênh", years, 50)
	check(f"[{day}] Kinh doanh chung = tab Lịch sử: từng tháng", months, 300)
	check(f"[{day}] cặp kỳ đem so: Kinh doanh chung = tab Lịch sử = ngành hàng = kênh = tỉnh", compared, 40)
	check(f"[{day}] bản đồ tỉnh = Kinh doanh chung", places, 20)
	check(f"[{day}] cộng ngành hàng = tổng", kinds, 20)
	check(f"[{day}] Kinh doanh Tết = Kinh doanh chung", tet, 5)


# ═══ Theo tháng ══════════════════════════════════════════════════════════════
def monthly(day):
	this, aims, lines, head = (Diffs() for _ in range(4))
	hist = {ch: {m["period"]: m for m in history.get_overview(ch)["months"]} for ch in (None, *CH)}
	cutover = history.get_overview()["meta"]["cutover"]
	y, m = int(day[:4]), int(day[5:7])
	for back in range(15):
		yy, mm = (y, m - back) if m > back else ((y - 1, m - back + 12) if m - back + 12 > 0 else (y - 2, m - back + 24))
		ym, ly = f"{yy}-{mm:02d}", f"{yy - 1}-{mm:02d}"
		for ch in (None, *CH):
			d = daily.get_daily_sales(yy, mm, ch, 1)
			ref = d["ref"] or {}
			at = (day, ch, ym)
			if ym > cutover:
				h = hist[ch].get(ym) or {"sales": 0, "returns": 0}
				this.eq((*at, "bán ra"), d["totals"]["gross"], h["sales"])
				this.eq((*at, "trả"), d["totals"]["returns"], -h["returns"])
			for side, p in (("this", ym), ("prev", ly)):
				if ref.get(side):
					h = hist[ch].get(p) or {"sales": 0, "returns": 0}
					this.eq((*at, side, "bán ra"), ref[side]["gross"], h["sales"])
					this.eq((*at, side, "trả"), ref[side]["returns"], -h["returns"])
	for nam in (y - 1, y):
		for x in targets.get_target_attainment(nam, None, 1)["matrix"]:
			ym, h = f"{nam}-{x['thang']:02d}", hist[x["kenh"]]
			aims.eq((day, x["kenh"], ym, "thực hiện"), x["actual"], h[ym]["net"] if ym in h else 0)
			if x["ly"] is not None:
				aims.eq((day, x["kenh"], ym, "năm trước"), x["ly"], (h.get(f"{nam - 1}-{x['thang']:02d}") or {"net": 0})["net"])
	npp, dl = channel.get_npp_dashboard(1), channel.get_tourism_dashboard(1)
	for ch, rows in (("npp", npp["series_12m"]), ("dulich", dl["series_12m"])):
		for x in rows:
			lines.eq((day, ch, x["month"]), x["amount"], (hist[ch].get(x["month"]) or {"net": 0})["net"])
			if x["ly"] is not None:
				ly = f"{int(x['month'][:4]) - 1}{x['month'][4:]}"
				lines.eq((day, ch, ly, "năm trước"), x["ly"], (hist[ch].get(ly) or {"net": 0})["net"])
	aging = {x["key"]: x for x in debt.get_debt_aging(None, 1)["by_channel"]}
	lines.eq((day, "DSO kênh NPP"), npp["debt"]["dso"], aging["npp"]["dso"], 0.01)
	o, d = overview.get_overview(1), {ch: daily.get_daily_sales(None, None, ch, 1) for ch in (None, *CH)}
	ly = f"{y - 1}-{m:02d}"
	for ch, x in ((None, o["total"]), *((x["key"], x) for x in o["channels"])):
		head.eq((day, ch, "bán ra tháng này"), x["mtd"], d[ch]["totals"]["gross"])
		head.eq((day, ch, "trả về tháng này"), x["returns_mtd"], d[ch]["totals"]["returns"])
		if x["ly_month"]:
			head.eq((day, ch, "cả tháng này năm trước"), x["ly_month"]["gross"], (hist[ch].get(ly) or {"sales": 0})["sales"])
			c(f"[{day}] {ch or 'toàn phòng'}: nhãn tháng năm trước", x["ly_month"]["label"] == label(ly), x["ly_month"])
	check(f"[{day}] Theo ngày = tab Lịch sử: 15 tháng, kể cả số tham chiếu năm trước", this, 100)
	check(f"[{day}] Chỉ tiêu = tab Lịch sử: thực hiện + năm trước từng tháng, từng kênh", aims, 72)
	check(f"[{day}] đường 12 tháng kênh NPP, Du lịch = tab Lịch sử; DSO NPP hai màn", lines, 25)
	check(f"[{day}] Tổng quan = Theo ngày = tab Lịch sử", head, 12)


# ═══ Theo khách của kênh ═════════════════════════════════════════════════════
def roster(day):
	flow, people, life = Diffs(), Diffs(), Diffs()
	for ch in MAIN:
		gov = {f["key"]: f for f in governance.get_governance(ch, 1)["flow"]}
		o = manager.overview(ch, 12, 1)
		mine = {f"{x['month'][3:]}-{x['month'][:2]}": x for x in o["monthly"]}
		matrix = {}
		for fy in manager.sales_matrix(ch, None, 1)["fiscal_years"]:
			t = manager.sales_matrix(ch, fy, 1)
			for r in t["rows"]:
				matrix.setdefault(r["customer"], {}).update(r["monthly"])
			for k, v in t["totals"]["monthly"].items():
				matrix.setdefault("", {})[k] = v
			flow.eq((day, ch, fy, "cộng các khách"), sum(r["total"] for r in t["rows"]), t["totals"]["grand_total"])
		for k, f in gov.items():
			flow.eq((day, ch, k, "Giám sát – ma trận"), f["gross"] + f["returns"], matrix[""].get(k, 0))
			flow.eq((day, ch, k, "Quản lý kênh – ma trận"), mine[k]["revenue"], matrix[""].get(k, 0))
		flow.eq((day, ch, "12 tháng"), o["totals"]["revenue"], sum(x["revenue"] for x in mine.values()))
		flow.eq((day, ch, "cộng các khách + chưa nối"), sum(r["revenue"] for r in o["customers"]) + o["totals"]["unlinked"]["revenue"],
			o["totals"]["revenue"])
		for r in [r for r in o["customers"]][:9]:
			k = r["customer"]
			d = manager.customer_detail(ch, k, 12, 1)
			page = {x["month"]: x["amount"] for x in customer.get_customer_detail(k, 1)["series_12m"]}
			people.eq((day, ch, k, "12 tháng: trang khách – bảng kênh"), d["sales"]["revenue"], r["revenue"])
			for x in d["sales"]["monthly"]:
				ym = f"{x['month'][3:]}-{x['month'][:2]}"
				people.eq((day, ch, k, ym, "ma trận"), x["revenue"], matrix.get(k, {}).get(ym, 0))
				people.eq((day, ch, k, ym, "trang khách"), page[ym], x["revenue"])
	table = history.get_matrix("khach")
	years = [f"{y['fy']}-{y['fy'] + 1}" for y in table["meta"]["years"]]
	for r in [r for r in table["rows"] if not r["old_only"]]:
		got = {x["label"]: x["net"] for x in customer.get_customer_detail(r["customer_id"], 1)["years"]}
		for fy, net in zip(years, r["net"]):
			life.eq((day, r["customer_id"], fy), got.get(fy, 0), net)
	check(f"[{day}] Giám sát = Quản lý kênh = ma trận khách × tháng", flow, 80)
	check(f"[{day}] trang khách ở hai chỗ = ma trận", people, 200)
	check(f"[{day}] doanh số từng năm của khách = tab Lịch sử", life, 40)


def main():
	w = K.full_world(fys=[*K.FYS, ("2027-2028", "2027-05-01", "2028-04-30")])
	frappe.db.sql("UPDATE `tabBC Sales History Item` SET old_group = 'Quà Tết thử' WHERE name = %s", (w.docnames["items"]["MH13"],))   # mã chưa nối
	frappe.db.commit()
	days = sorted(sys.argv[1:], reverse=True) or DAYS
	for day in days:
		print(f"\n── hôm nay {day} ──")
		cancel_after(day)
		with K.on(day):
			for part in (fiscal, monthly, roster):
				part(day)
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
