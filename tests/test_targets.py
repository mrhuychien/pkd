"""Ghi chỉ tiêu: mục tiêu theo khách (manager.set_target, set_targets_bulk) và chỉ tiêu kênh × tháng (targets.save_target).
Số tiền không đọc chắc được thì phải báo bằng câu chữ (ValidationError → 417) và KHÔNG ghi gì; đừng để thành 0 hay thành 150 đồng.

Chạy: BC_TEST_DB=pkd_test_targets python3 -B tests/test_targets.py   (cần repo bc, xem kd_seed.py)
"""
import datetime
import json
import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_targets")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, seed  # noqa: E402

from pkd.api import manager, targets  # noqa: E402
from pkd.pkd.doctype.channel_sales_target.channel_sales_target import ChannelSalesTarget  # noqa: E402

c = Check()
A, B = "NPP Thử Nghiệm A", "NPP Thử Nghiệm B"
# "150.000.000" gõ vào ô số của bản trước thành 150; tab cũ còn mở vẫn gửi như vậy
BAD_MONEY = [None, "", "abc", "150.000.000", "1,5", -5, "-5000000", 150, "150", 150.5, 999, "nan", float("nan"), "inf", True, [], 1e12, "1000000000000"]
EMPTY = [None, "", "null", "{", "0", "[]", "{}", '"abc"', "[1]", '{"nam": ']


def refused(fn, *a, **k):
	"""Câu báo của ValidationError | "Tên lỗi khác" | None khi chạy được."""
	try:
		fn(*a, **k)
	except Exception as e:  # noqa: BLE001
		return str(e) if type(e) is frappe.ValidationError else f"!{type(e).__name__}: {e}"
	return None


class Doc(ChannelSalesTarget):
	"""Đủ của Document cho save_target: controller thật của pkd, ghi thẳng vào bảng."""

	items = property(lambda self: self.get("items"))   # Document giả là dict: đừng để lẫn với dict.items
	saves = 0

	def append(self, field, row):
		self.setdefault(field, []).append(frappe._dict(row))

	def set(self, field, value):  # noqa: A003
		self[field] = value

	def save(self):
		self.before_validate()
		self.validate()
		Doc.saves += 1
		self["modified"] = f"2026-12-24 08:00:00.{Doc.saves:06d}"   # Frappe thật: chuỗi, mỗi lần ghi một dấu giờ mới
		values = {k: self.get(k) for k in ("nam", "thang", "kenh", "chi_tieu_thang", "ghi_chu", "modified")}
		if self.get("name"):
			frappe.db.set_value("Channel Sales Target", self["name"], values)
			frappe.db.delete("Channel Sales Target Item", {"parent": self["name"]})
		else:
			self["name"] = K.insert("Channel Sales Target", **values)
		for i, r in enumerate(self.items or [], 1):
			K.insert("Channel Sales Target Item", parent=self["name"], parenttype="Channel Sales Target", parentfield="items", idx=i, **r)


def _new_doc(doctype):
	return Doc()


def _get_doc(doctype, name, for_update=None):
	r = frappe.db.sql(f"SELECT * FROM `tab{doctype}` WHERE name = %s", name, as_dict=True)[0]
	return Doc({**r, "items": frappe.db.sql(f"SELECT item_group, chi_tieu FROM `tab{doctype} Item` WHERE parent = %s ORDER BY idx", name, as_dict=True)})


def stored(customer):
	return float(frappe.db.get_value("Customer", customer, "custom_monthly_target") or 0)


def customers():
	print("\n── Mục tiêu theo khách ──")
	got = [manager.set_target(A, v)["monthly_target"] == stored(A) == float(v) for v in (150_000_000, "150000000", "150000000.0", 1000, 0, 90_000_000)]
	c("lưu một khách: số và chuỗi số đều được, 0 = bỏ mục tiêu", all(got), got)
	bad = [(v, m) for v in BAD_MONEY for m in [refused(manager.set_target, A, v)] if not m or m[0] == "!" or A not in m or stored(A) != 9e7]
	c("lưu một khách: số không đọc chắc được thì báo tên khách, không ghi", not bad, bad[:3])
	m = refused(manager.set_target, A, 150) or ""
	c("… nói vì sao 150đ không được nhận", "150đ là quá nhỏ" in m, m)
	c("khách không có, không gửi khách", all(m and m[0] != "!" for m in (refused(manager.set_target, x, 5_000_000) for x in ("Không Có", "", None))))

	manager.set_target(B, 80_000_000)
	bad = [(v, m) for v in BAD_MONEY for m in [refused(manager.set_targets_bulk, json.dumps([{"customer": B, "amount": 70_000_000},
		{"customer": A, "amount": None if v != v else v}]))] if not m or m[0] == "!" or A not in m or (stored(A), stored(B)) != (9e7, 8e7)]
	c("lưu hàng loạt: một số hỏng thì không ghi dòng nào", not bad, bad[:3])
	bad = [(v, m) for v in [*EMPTY, [], {}, 5] for m in [refused(manager.set_targets_bulk, v)] if not m or m[0] == "!"]
	c("lưu hàng loạt: gửi rỗng, hỏng → báo câu dễ hiểu, không vỡ 500", not bad, bad[:3])
	r = manager.set_targets_bulk([{"customer": A, "amount": 60_000_000}, {"customer": "Không Có", "amount": 5_000_000}, {"customer": "", "amount": 1}, {"customer": B, "amount": "0"}])
	c("lưu hàng loạt: ghi khách có thật, nêu khách không còn", r == {"updated": 2, "missing": ["Không Có"]} and (stored(A), stored(B)) == (6e7, 0), r)


def channels():
	print("\n── Chỉ tiêu kênh × tháng ──")
	frappe.new_doc, frappe.get_doc = _new_doc, _get_doc

	def cell(thang=12, kenh="npp"):
		return next(x for x in targets.get_targets(2026)["cells"] if (x["thang"], x["kenh"]) == (thang, kenh))

	good = {"nam": 2026, "thang": 12, "kenh": "npp", "chi_tieu_thang": 900_000_000,
		"items": [{"item_group": "Hàng Tết", "chi_tieu": 600_000_000}, {"item_group": "Bánh đậu xanh", "chi_tieu": 300_000_000}]}
	r = targets.save_target(json.dumps(good))
	c("lưu mới, có chia nhóm hàng", (cell()["chi_tieu_thang"], len(cell()["items"]), r["thang"]) == (9e8, 2, 12), (cell(), r))
	frappe.db.set_value("Channel Sales Target", r["name"], "ghi_chu", "Đã chốt với kênh")
	targets.save_target({**good, "thang": "12", "kenh": K.SETTINGS["kenh_npp"], "chi_tieu_thang": "800000000", "items": []})
	c("lưu lại đúng ô đó; ghi chú nhập trên Desk còn nguyên (màn Chỉ tiêu không gửi ghi chú)",
		(cell()["name"], cell()["chi_tieu_thang"], cell()["items"], cell()["ghi_chu"]) == (r["name"], 8e8, [], "Đã chốt với kênh"), cell())
	targets.save_target({**good, "ghi_chu": None})
	c("… gửi ghi chú thì ghi", cell()["ghi_chu"] is None, cell())
	was = cell()
	bad = [(v, m) for v in [*EMPTY, [], {}, 5, [good]] for m in [refused(targets.save_target, v)] if not m or m[0] == "!"]
	c("gửi rỗng, hỏng → báo câu dễ hiểu, không vỡ 500", not bad, bad[:3])
	bad = [(k, v, m) for k, vs in {"nam": (None, "", "x", 0, 26), "thang": (None, "", 0, 13, "x"), "kenh": (None, "", "abc"), "chi_tieu_thang": BAD_MONEY,
		"items": ([1], "abc", [{"item_group": "Hàng Tết", "chi_tieu": "600.000.000"}], [{"item_group": "Hàng Tết", "chi_tieu": 1_000_000}])}.items()
		for v in vs for m in [refused(targets.save_target, {**good, k: v})] if not m or m[0] == "!" or cell() != was]
	c("thiếu hay sai năm, tháng, kênh, số tiền → báo, ô cũ còn nguyên", not bad, bad[:3])

	print("\n── Hai người sửa cùng một ô ──")
	said = "người khác sửa"
	mine = {**good, "modified": cell()["modified"]}   # hai người cùng mở ô lúc này
	r = targets.save_target({**mine, "chi_tieu_thang": 950_000_000, "items": []})
	c("ô còn đúng như lúc mở: ghi được, trả dấu giờ mới của ô", cell()["chi_tieu_thang"] == 9.5e8 and r["modified"] == cell()["modified"] != mine["modified"], (r, mine["modified"]))
	was = cell()
	m = refused(targets.save_target, mine) or ""
	c("người thứ hai lưu sau: báo, số của người trước còn nguyên", said in m and cell() == was, (m, cell()))
	targets.save_target({**mine, "modified": was["modified"], "chi_tieu_thang": 700_000_000, "items": []})
	c("… mở lại rồi lưu thì được", cell()["chi_tieu_thang"] == 7e8, cell())
	empty = {**good, "thang": 11, "modified": cell(11)["modified"]}
	c("ô còn trống: dấu giờ là null, lưu được", empty["modified"] is None and targets.save_target(empty) and cell(11)["chi_tieu_thang"] == 9e8, cell(11))
	m = refused(targets.save_target, {**empty, "chi_tieu_thang": 1_000_000, "items": []}) or ""
	c("lúc mở còn trống, nay người khác đã nhập: báo, không ghi đè", said in m and cell(11)["chi_tieu_thang"] == 9e8, (m, cell(11)))
	stamp = cell(11)["modified"]
	frappe.db.delete("Channel Sales Target", {"name": cell(11)["name"]})
	m = refused(targets.save_target, {**empty, "modified": stamp}) or ""
	c("lúc mở có số, nay đã bị xoá: báo", said in m and cell(11)["name"] is None, (m, cell(11)))
	targets.save_target({**good, "chi_tieu_thang": 800_000_000, "items": []})
	c("tab mở từ bản trước không gửi dấu giờ: vẫn lưu được", cell()["chi_tieu_thang"] == 8e8, cell())


def rights():
	print("\n── Quyền ──")
	was = stored(A), targets.get_targets(2026)
	K.login(K.USER, ("Sales Dashboard", "PKD Quan Ly Kenh"))
	calls = (manager.set_target, A, 5_000_000), (manager.set_targets_bulk, [{"customer": A, "amount": 5_000_000}]), \
		(targets.save_target, {"nam": 2026, "thang": 12, "kenh": "npp", "chi_tieu_thang": 5_000_000})
	c("cấp Quản lý kênh chỉ xem: cả ba lời gọi ghi bị từ chối", [K.err(*x) for x in calls] == ["PermissionError"] * 3)
	K.login(K.USER)
	c("… không đổi số nào", (stored(A), targets.get_targets(2026)) == was)

	# frappe.client.save / delete và /api/resource chỉ xét vai Sales Dashboard (được sửa DocType này), nên DocType phải tự gác
	doc = Doc(nam=2026, thang=10, kenh=K.SETTINGS["kenh_npp"], chi_tieu_thang=5_000_000)
	def tried(*roles):
		K.login(K.USER, roles)
		return [K.err(f) for f in (doc.validate, doc.on_trash)]
	got = tried("Sales Dashboard", "PKD Quan Ly Kenh"), tried("Sales Dashboard", "PKD Truong Phong"), tried("System Manager", "PKD Quan Ly Kenh")
	c("ghi, xoá thẳng bản ghi Chỉ tiêu: cấp Quản lý kênh bị từ chối, trưởng phòng và quản trị thì được", got == (["PermissionError"] * 2, [None] * 2, [None] * 2), got)
	K.login(K.USER)


GROUPS = {"customers": customers, "channels": channels, "rights": rights}


def main():
	K.world()
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name]()
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
