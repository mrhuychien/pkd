"""Nền chung cho các bộ thử của pkd: Python thật của pkd chạy trên Frappe giả + MariaDB thật.

Bộ giả, lược đồ v16 và thế giới bán hàng TỔNG HỢP (tên, số đều bịa) là của repo bc — `docs/verified/harness`, xem README ở
đó để cài (MariaDB, pymysql, ./fetch_schema.sh). Repo bc nằm cạnh repo này; nằm chỗ khác thì đặt BC_REPO=/đường/dẫn/bc.
Không mạng. Mỗi bộ thử một database riêng (BC_TEST_DB), bị XOÁ và dựng lại mỗi lần chạy.

world(**kw) → W (ls_seed.W): số hệ thống cũ 01/2023 → 04/2026 (mốc 2026-04) + hoá đơn ERPNext 05/2026 → 02/2027, thêm phần
pkd cần: PKD Settings (4 kênh, ngưỡng mặc định), Fiscal Year (FYS), cây Item Group. kw như ls_seed.world(), thêm fys=, pkd=.
expect(w, a, b, …) → số ĐÚNG của cửa sổ theo dấu của pkd, tính ngây thơ từ dòng trần (không gọi code đang thử).
near, all_near, same: so số; err(fn, …): tên lỗi hàm ném ra; month_end, months_of: lịch viết lại, không mượn frappe.
quit_old(w, khách, tháng) / quit_live(w, khách, ngày): khách nghỉ mua ở hệ thống cũ / trên ERPNext sau đó; owe(): cho một số
hoá đơn còn nợ; full_world(): thế giới đã dựng sẵn các ca đó. Chỉ trong một khối with: billed(w, …) thêm hoá đơn, regroup(w,
khách, nhóm) chuyển nhóm khách, second_tet_group(w, mã…) có hai nhóm hàng Tết, old_item_group(w, mã cũ, nhóm) đổi nhóm của mã cũ.
"""
from __future__ import annotations

import contextlib
import datetime
import functools
import os
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
PKD_ROOT = os.environ.get("PKD_APP_ROOT") or os.path.dirname(HERE)
BC_REPO = os.environ.get("BC_REPO") or os.path.join(os.path.dirname(PKD_ROOT), "bc")
HARNESS = os.path.join(BC_REPO, "docs", "verified", "harness")
if not os.path.isfile(os.path.join(HARNESS, "ls_seed.py")):
	print(f"BỎ QUA: không thấy bộ giả của repo bc ở {HARNESS} — đặt BC_REPO")
	sys.exit(0)
os.environ.setdefault("BC_APP_ROOT", BC_REPO)
os.environ.setdefault("APPS_ROOT", os.path.dirname(os.path.abspath(BC_REPO)))
os.environ.setdefault("BC_TEST_DB", "pkd_test")
sys.path.insert(0, HARNESS)

import ls_seed as S  # noqa: E402  (nạp seed: sys.path, bỏ qua khi không có MariaDB)
import ls_fixture as F  # noqa: E402
import seed  # noqa: E402
from seed import Check, insert, single  # noqa: E402, F401

import frappe  # noqa: E402  (giả)

sys.path.insert(0, PKD_ROOT)  # trước bản pkd mà bộ giả tự thêm (APPS_ROOT/pkd)
for _m in [m for m in sys.modules if m == "pkd" or m.startswith("pkd.")]:
	del sys.modules[_m]
import pkd  # noqa: E402

if not os.path.realpath(pkd.__file__).startswith(os.path.realpath(PKD_ROOT) + os.sep):
	raise SystemExit(f"Đang nạp nhầm bản pkd: {pkd.__file__}")

USER = "kd@example.com"  # vai Phòng Kinh doanh
FYS = [(f"{y}-{y + 1}", f"{y}-05-01", f"{y + 1}-04-30") for y in range(2024, 2027)]  # 2024-2025 … 2026-2027
SETTINGS = {"kenh_npp": "Nhà phân phối", "kenh_mt": "Siêu thị", "kenh_dulich": "Du lịch", "kenh_showroom": "Showroom",
	"nguong_tang_truong": 1.2, "nguong_suy_giam": 0.8, "ngay_ngu_dong": 30, "ngay_mat": 90, "cua_so_hoat_dong": 90,
	"he_so_qua_nhip": 1.5, "sku_toi_thieu": 3, "mt_ngay_im_lang": 30, "mt_trailing_thang": 3, "mt_addr_nguong_pct": 80,
	"hang_a_vnd": 200_000_000, "hang_b_vnd": 100_000_000, "tet_cua_so_ngay": 150, "tt_ngay_chot": 5, "tt_ngay_han": 10,
	"tt_thuong_pct": 2, "tt_phat_tu_ngay": 6, "tt_cat_tu_ngay": 11}
# Chỉ các bảng pkd + phần số cũ của bc đọc / ghi: dựng ngần này thay vì cả nghìn DocType → dựng lại DB dưới một giây
TABLES = {"Customer", "Customer Group", "Customer Credit Limit", "Item", "Item Group", "Sales Invoice", "Sales Invoice Item",
	"UOM Conversion Detail", "Fiscal Year", "Address", "Dynamic Link", "GL Entry", "Payment Entry", "User", "Territory",
	"Channel Sales Target", "Channel Sales Target Item", "PKD Settings", "Version", "BC Settings", "BC Tet Date",
	"BC Hidden Item", "BC Share Link", "BC AI Model Price", "BC AI Rule", "BC Sales History", "BC Sales History Customer",
	"BC Sales History Item"}


def world(fys=FYS, pkd=None, **kw):  # noqa: A002
	S.reset = functools.partial(seed.reset, only=TABLES)
	w = S.world(**kw)
	single("PKD Settings", **{**SETTINGS, **(pkd or {})})
	for name, a, b in fys:
		insert("Fiscal Year", name=name, year=name, year_start_date=a, year_end_date=b)
	insert("Item Group", name="All Item Groups", item_group_name="All Item Groups", is_group=1, lft=1, rgt=2 * len(S.NHOM_HANG_SONG) + 2)
	for i, g in enumerate(S.NHOM_HANG_SONG):
		frappe.db.sql("UPDATE `tabItem Group` SET parent_item_group = 'All Item Groups', lft = %s, rgt = %s WHERE name = %s",
			(2 * i + 2, 2 * i + 3, g))
	frappe.db.commit()
	forget()
	login(USER)
	return w


def forget() -> None:
	"""Quên mọi cache (Redis giả) — như hết hạn."""
	frappe.cache().store.clear()


def login(user, roles=("Sales Dashboard",)) -> None:
	frappe.ROLES[user] = list(roles)
	frappe.session.user = user


@contextlib.contextmanager
def on(day):
	"""Trong khối này "hôm nay" là `day`; cache của ngày khác bị quên."""
	forget()
	with S.on_day(day):
		yield
	forget()


def switch(on_: bool) -> None:
	"""Công tắc "Dùng trong báo cáo" của BC Settings."""
	frappe.db.set_single_value("BC Settings", "ls_in_reports", int(on_))
	forget()


def drop_old(w, where) -> None:
	"""Bỏ các dòng số cũ r mà where(r) đúng, ở cả DB lẫn w."""
	gone = {(r["month"], r["customer"], r["item"]) for r in w.rows if where(r)}
	assert gone
	for month, customer, item in gone:
		frappe.db.sql("DELETE FROM `tabBC Sales History` WHERE customer = %s AND item = %s AND period BETWEEN %s AND %s",
			(w.docnames["customers"][customer], w.docnames["items"][item], month + "-01", month_end(month + "-01")))
	w.rows = [r for r in w.rows if (r["month"], r["customer"], r["item"]) not in gone]
	frappe.db.commit()
	forget()


def quit_old(w, customer, after) -> None:
	"""Khách đang dùng (Customer.name) nghỉ mua ở hệ thống cũ sau tháng `after`."""
	old = [n for n, k in w.links["customers"].items() if k == customer]
	drop_old(w, lambda r: r["customer"] in old and r["month"] > after)


def quit_live(w, customer, after) -> None:
	"""Khách không còn hoá đơn ERPNext nào sau ngày `after`: huỷ các hoá đơn đó, bỏ khỏi w.live."""
	assert any(x["customer"] == customer and str(x["date"]) > after for x in w.live), customer
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2 WHERE customer = %s AND docstatus = 1 AND posting_date > %s", (customer, after))
	w.live = [x for x in w.live if not (x["customer"] == customer and str(x["date"]) > after)]
	frappe.db.commit()
	forget()


@contextlib.contextmanager
def billed(w, *bills):
	"""Trong khối này có thêm các hoá đơn {day, customer, amount: âm = trả hàng, item: mã | None = dòng không ghi mã (name = tên hàng
	ghi tay), uom: đơn vị trên hoá đơn, mặc định Hộp, opening: True = hoá đơn đầu kỳ}, ghi nhóm khách hiện tại; vào cả w.live (trừ hoá
	đơn đầu kỳ)."""
	every, w.live = w.live, list(w.live)
	for i, b in enumerate(bills):
		name, day, back, item = f"SI-THEM-{i}", datetime.date.fromisoformat(b["day"]), int(b["amount"] < 0), b.get("item", "MH05")
		who, group = b["customer"], w.customer_group[b["customer"]]
		insert("Sales Invoice", name=name, docstatus=1, posting_date=day, customer=who, customer_name=w.customer_name[who], customer_group=group,
			net_total=b["amount"], grand_total=b["amount"], outstanding_amount=0, is_return=back, is_opening="Yes" if b.get("opening") else "No")
		insert("Sales Invoice Item", name=f"SII-THEM-{i}", parent=name, parenttype="Sales Invoice", docstatus=1, item_code=item, uom=b.get("uom", "Hộp"),
			item_name=b.get("name") or w.item_name.get(item, "Dòng không ghi mã"), item_group=w.item_group.get(item), qty=-1 if back else 1, net_amount=b["amount"])
		if not b.get("opening"):
			w.live.append({"date": day, "invoice": name, "customer": who, "customer_name": w.customer_name[who], "customer_group": group,
				"item_code": item, "item_name": w.item_name.get(item), "item_group": w.item_group.get(item), "amount": b["amount"],
				"qty": -1 if back else 1, "is_return": back, "province": None})
	frappe.db.commit()
	forget()
	try:
		yield
	finally:
		w.live = every
		frappe.db.sql("DELETE FROM `tabSales Invoice` WHERE name LIKE 'SI-THEM-%%'", ())
		frappe.db.sql("DELETE FROM `tabSales Invoice Item` WHERE name LIKE 'SII-THEM-%%'", ())
		frappe.db.commit()
		forget()


@contextlib.contextmanager
def regroup(w, customer, group):
	"""Trong khối này khách đang thuộc nhóm `group` (hoá đơn đã có vẫn ghi nhóm cũ)."""
	was = w.customer_group[customer]

	def put(g):
		frappe.db.sql("UPDATE `tabCustomer` SET customer_group = %s WHERE name = %s", (g, customer))
		frappe.db.commit()
		w.customer_group[customer] = g
		w.derive()
		forget()

	put(group)
	try:
		yield
	finally:
		put(was)


@contextlib.contextmanager
def second_tet_group(w, *items):
	"""Trong khối này các mã đó nằm ở một nhóm hàng Tết thứ hai (con của "Hàng Tết", tên không có chữ "Tết"): pkd coi là hàng Tết theo cây
	nhóm hàng, còn BC Settings chỉ ghi một nhóm."""
	group = "Quà biếu thử"
	was = {i: w.item_group[i] for i in items}

	def put(groups):
		for i, g in groups.items():
			frappe.db.sql("UPDATE `tabItem` SET item_group = %s WHERE name = %s", (g, i))
			frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_group = %s WHERE item_code = %s", (g, i))
			w.item_group[i] = g
		w.live = [{**x, "item_group": w.item_group.get(x["item_code"])} for x in w.live]
		w.derive()
		frappe.db.commit()
		forget()

	lft, rgt = frappe.db.sql("SELECT lft, rgt FROM `tabItem Group` WHERE name = 'Hàng Tết'")[0]
	frappe.db.sql("UPDATE `tabItem Group` SET rgt = rgt + 2 WHERE rgt >= %s", (rgt,))
	frappe.db.sql("UPDATE `tabItem Group` SET lft = lft + 2 WHERE lft > %s", (rgt,))
	insert("Item Group", name=group, item_group_name=group, parent_item_group="Hàng Tết", lft=rgt, rgt=rgt + 1)
	frappe.db.sql("UPDATE `tabItem Group` SET is_group = 1 WHERE name = 'Hàng Tết'")
	w.live_kind = lambda g: "tet" if g == group else S.W.live_kind(w, g)
	put(dict.fromkeys(items, group))
	try:
		yield group
	finally:
		del w.live_kind
		frappe.db.sql("DELETE FROM `tabItem Group` WHERE name = %s", (group,))
		frappe.db.sql("UPDATE `tabItem Group` SET is_group = 0 WHERE name = 'Hàng Tết'")
		frappe.db.sql("UPDATE `tabItem Group` SET lft = lft - 2 WHERE lft > %s", (rgt,))
		frappe.db.sql("UPDATE `tabItem Group` SET rgt = rgt - 2 WHERE rgt >= %s", (rgt,))
		put(was)


@contextlib.contextmanager
def old_item_group(w, code, group):
	"""Trong khối này mã `code` của hệ thống cũ nằm ở nhóm hàng cũ `group`."""
	was = w.old_item_group[code]

	def put(g):
		frappe.db.sql("UPDATE `tabBC Sales History Item` SET old_group = %s WHERE item_code = %s", (g, code))
		frappe.db.commit()
		w.old_item_group[code] = g
		w.derive()
		forget()

	put(group)
	try:
		yield
	finally:
		put(was)


def owe() -> None:
	"""Khoảng một phần năm số hoá đơn bán còn nợ 30% (thế giới gốc đã thu đủ)."""
	frappe.db.sql("UPDATE `tabSales Invoice` SET outstanding_amount = ROUND(grand_total * 0.3) WHERE is_return = 0 AND docstatus = 1 "
		"AND MOD(CRC32(name), 5) = 0")
	ledger()


def ledger() -> None:
	"""Sổ cái khớp với hoá đơn: mỗi hoá đơn đã duyệt một dòng; phần đã thu của các hoá đơn trong tháng là một phiếu thu của khách, ghi ngày
	hoá đơn cuối cùng của tháng đó. Số dư của khách = tổng "còn nợ" của các hoá đơn."""
	frappe.db.sql("DELETE FROM `tabGL Entry` WHERE name LIKE 'GLE-%'")
	paid: dict = {}

	def entry(who, day, time, kind, voucher, amount):
		insert("GL Entry", name=f"GLE-{voucher}", posting_date=day, creation=f"{day} {time}", account="131 - HGC", party_type="Customer", party=who,
			voucher_type=kind, voucher_no=voucher, debit=max(amount, 0), credit=max(-amount, 0), is_opening="No", is_cancelled=0)

	for who, name, day, total, left in frappe.db.sql("SELECT customer, name, posting_date, grand_total, outstanding_amount FROM `tabSales Invoice` "
			"WHERE docstatus = 1 ORDER BY customer, posting_date, name"):
		entry(who, day, "09:00:00", "Sales Invoice", name, total)
		month = paid.setdefault((who, str(day)[:7]), [day, 0])
		month[:] = [day, month[1] + total - left]
	for i, ((who, _month), (day, amount)) in enumerate(paid.items()):
		if amount:
			entry(who, day, "17:00:00", "Payment Entry", f"PE-{i:04d}", -amount)
	frappe.db.commit()


def boxed(code) -> bool:
	"""Mã bán theo thùng trong full_world()."""
	return zlib.crc32(code.encode()) % 3 != 0


def full_world(them=(), **kw):
	"""world() + các ca mà nó thiếu: khách nghỉ lâu rồi mua lại, khách nghỉ hẳn, khách bị ngừng dùng (NPP Thử Nghiệm F), mã mới của
	một kênh, bán theo thùng, còn nợ."""
	w = world(them=[*them, F.dong("2025-10", "NPP Thử Nghiệm E", "MH04", 0, returns=5_000_000, qty=-16),
		F.dong("2026-03", "Siêu thị thử 04", "MH04", 0, returns=2_000_000, qty=-6)], **kw)
	quit_old(w, "Lữ hành thử 02", "2025-11")               # có hoá đơn ERPNext từ tháng 5/2026 → mua lại sau 5 tháng
	quit_old(w, "NPP Thử Nghiệm G", "2025-12")
	quit_old(w, "Lữ hành thử 05", "2025-06")               # không có hoá đơn nào → nghỉ hẳn
	quit_live(w, "NPP Thử Nghiệm C", "2026-04-30")         # nghỉ đúng lúc chuyển sang ERPNext
	quit_live(w, "Siêu thị thử 03", "2026-09-30")
	now = {n: S.KENH_NHOM.get(g, "khac") for n, g in w.customer_group.items()}

	def sold(r, code, ch):
		return w.keys["items"][r["item"]] == code and now.get(w.keys["customers"][r["customer"]], w.channel[r["customer"]]) == ch

	drop_old(w, lambda r: sold(r, "SP-THU-0009", "npp"))                          # mã mà kênh NPP chỉ có khách nay đã sang MT từng mua
	drop_old(w, lambda r: sold(r, "MH12", "mt") and r["month"] < "2026-02")       # mã mới có từ tháng 2/2026 ở kênh MT
	frappe.db.sql("UPDATE `tabCustomer` SET disabled = 1 WHERE name = 'NPP Thử Nghiệm F'")
	for code in {x["item_code"] for x in w.live}:
		if boxed(code):
			frappe.db.sql("UPDATE `tabSales Invoice Item` SET uom = 'Thùng' WHERE item_code = %s", code)
	owe()
	forget()
	return w


def signed(x: dict, qty=True) -> dict:
	"""Số của ls_seed (trả về dương) → dấu của pkd."""
	out = {"gross": x["sales"], "returns": -x["returns"], "net": x["sales"] - x["returns"]}
	return {**out, "qty": x["qty"]} if qty else out


def expect(w, a, b, by=None, kind=None, channel=None, mode="old", live=True, hist=True, tet=None) -> dict:
	"""{khoá: {gross, returns, net, qty}} (by=None → thẳng bốn số) = số cũ + hoá đơn của [a, b], Fraction chưa làm tròn.
	Kênh của hoá đơn: nhóm khách ghi trên hoá đơn; kênh của số cũ: theo mode (như History.window)."""
	parts = []
	if hist:
		parts.append(S.naive_hist(w, a, b, kind=kind, by=by, channels=channel, mode=mode, tet=tet))
	if live:
		parts.append(S.naive_live(w, a, b, kind=kind, by=by, channels=channel))
	if by is None:
		return signed({k: sum(p["total"][k] for p in parts) for k in ("sales", "returns", "qty")})
	out: dict = {}
	for p in parts:
		for k, v in p["rows"].items():
			o = out.setdefault(k, {"sales": 0, "returns": 0, "qty": 0})
			for x in o:
				o[x] += v[x]
	return {k: signed(v) for k, v in out.items()}


def so_far(w, a, b, **kw) -> dict:
	"""expect() của [a, b] tính tới hôm nay (K.on): hoá đơn ghi trước cho ngày mai chưa phải doanh số."""
	return expect(w, a, min(str(b), str(frappe.utils.nowdate())), **kw)


def near(a, b, tol=1.0) -> bool:
	"""Hai số tiền bằng nhau tới `tol` đồng (số cũ làm tròn đồng theo từng ô)."""
	return a is not None and b is not None and abs(float(a) - float(b)) <= tol


def all_near(got, want, tol=1.0) -> bool:
	return len(got) == len(want) and all(near(a, b, tol) for a, b in zip(got, want))


def same(a: dict, b: dict, keys=("gross", "returns", "net"), tol=1.0) -> bool:
	return all(near(a.get(k), b.get(k), tol) for k in keys)


ZERO = {"gross": 0, "returns": 0, "net": 0, "qty": 0}


def err(fn, *a, **k) -> str | None:
	"""Tên loại lỗi fn ném ra, None khi chạy được."""
	try:
		fn(*a, **k)
	except Exception as e:  # noqa: BLE001
		return type(e).__name__
	return None


def month_end(d) -> datetime.date:
	d = datetime.date.fromisoformat(str(d))
	return (d.replace(day=28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1)


def months_of(a, b):
	"""(ngày đầu, ngày cuối) của từng tháng từ tháng chứa a đến tháng chứa b."""
	d = datetime.date.fromisoformat(str(a)).replace(day=1)
	while d <= datetime.date.fromisoformat(str(b)):
		yield d, month_end(d)
		d = month_end(d) + datetime.timedelta(days=1)


def years_ago(d, n=1) -> datetime.date:
	"""Ngày 1 của tháng chứa d, n năm trước."""
	d = datetime.date.fromisoformat(str(d))
	return datetime.date(d.year - n, d.month, 1)
