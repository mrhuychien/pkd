"""Tab Công nợ, phần máy chủ (pkd/api/congno.py, _debt_gl.py): danh sách mọi khách còn số dư theo kênh, công nợ của một khách theo từng
hoá đơn, sổ chi tiết. Số kỳ vọng cộng tay, ghi thẳng ở đây (bằng triệu đồng), không nhờ code đang thử tính hộ.

Chạy: BC_TEST_DB=pkd_test_congno python3 -B tests/test_congno.py [nhóm …]   (cần repo bc, xem kd_seed.py; nhóm: GROUPS cuối tệp)
"""
import datetime
import inspect
import itertools
import json
import os
import re
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_congno")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import Check, near, seed  # noqa: E402
from test_figures import AGES, D, TODAY, blank, of  # noqa: E402

from pkd.api._debt_gl import aging, channel_debt  # noqa: E402
from pkd.api import actions, channel, congno, customer, debt, governance, manager, overview  # noqa: E402

c = Check()
TR, VND = 1_000_000, 1 / 1_000_000                     # một triệu đồng; một đồng, trong các bảng số ghi bằng triệu
MONEY = ("debt", "overdue", *AGES, "unknown")
LABELS = {"npp": "NPP", "mt": "MT", "dulich": "Du lịch", "showroom": "Showroom", "khac": "Khác"}
SI, PE, JE = "Sales Invoice", "Payment Entry", "Journal Entry"
NOT_FOUND, BAD_DAY = "Không tìm thấy khách này.", "Ngày không hợp lệ."
SEQ = itertools.count(1)


# ═══ Dữ liệu thử ═════════════════════════════════════════════════════════════
def new(name, group="NPP", territory=None, label=None, **kw) -> None:
	"""Một khách mới; label: tên khách, mặc định trùng mã."""
	K.insert("Customer", **{"name": name, "customer_name": label or name, "customer_group": group, "territory": territory, "disabled": 0, **kw})


def gl(who, debit, credit=0, day="2026-06-01", kind=JE, no=None, at="09:00:00", **kw) -> None:
	"""Một dòng sổ cái của khách (triệu đồng), ghi lúc `at` ngày `day`."""
	n = next(SEQ)
	K.insert("GL Entry", **{"name": f"GL-CN-{n:05d}", "posting_date": day, "creation": f"{day} {at}", "account": "131 - HGC",
		"party_type": "Customer", "party": who, "voucher_type": kind, "voucher_no": no or f"BT-CN-{n:05d}", "debit": vnd(debit), "credit": vnd(credit),
		"is_opening": "No", "is_cancelled": 0, **kw})


def bill(who, left, due, posted=None, no=None, whole=None, is_opening="No", **kw) -> None:
	"""Hoá đơn giá trị `whole`, còn nợ `left` triệu, hạn `due` (None = không ghi hạn), ghi ngày `posted`, mặc định 15 ngày trước hạn; đã duyệt
	thì sổ cái ghi đúng phần còn nợ. Tờ nào cũng ghi nhóm NPP: khách thuộc kênh nào là theo nhóm HIỆN TẠI của khách, không theo hoá đơn."""
	no, posted = no or f"HD-CN-{next(SEQ):05d}", posted or str(D(due) - datetime.timedelta(days=15))
	K.insert(SI, **{"name": no, "docstatus": 1, "posting_date": posted, "due_date": due, "customer": who, "customer_name": who, "customer_group": "NPP",
		"net_total": 0, "grand_total": vnd(whole or left), "outstanding_amount": vnd(left), "is_return": 0, "is_opening": is_opening, **kw})
	if kw.get("docstatus", 1) == 1:
		gl(who, max(left, 0), max(-left, 0), posted, SI, no, is_opening=is_opening)


def limit(who, amount, company="Công ty thử 1", **kw) -> None:
	K.insert("Customer Credit Limit", **{"parent": who, "parenttype": "Customer", "parentfield": "credit_limits", "company": company,
		"credit_limit": vnd(amount), **kw})


def ready() -> None:
	frappe.db.commit()
	K.forget()


# ═══ Số kỳ vọng ══════════════════════════════════════════════════════════════
def vnd(x) -> float:
	"""Triệu đồng → đồng."""
	return round(x * TR, 3)


def figures(owed, overdue, ages, unknown, oldest, cap, pct, over) -> dict:
	"""Các số của một khách; ages: (trong hạn, 1–30, 31–60, 61–90, trên 90 ngày)."""
	return {"debt": vnd(owed), "overdue": vnd(overdue), **{k: vnd(v) for k, v in zip(AGES, ages)}, "unknown": vnd(unknown), "oldest_days": oldest,
		"credit_limit": None if cap is None else vnd(cap), "usage_pct": pct, "over_limit": over}


def total(owed, overdue, ages, unknown, advance, owing, late, over) -> dict:
	"""Tổng của một kênh hay cả phòng."""
	return {"debt": vnd(owed), "overdue": vnd(overdue), **{k: vnd(v) for k, v in zip(AGES, ages)}, "unknown": vnd(unknown), "advance": vnd(advance),
		"owing": owing, "late": late, "over_limit": over}


O5 = (0,) * 5
NONE = total(0, 0, O5, 0, 0, 0, 0, 0)


def differ(got, want) -> dict:
	"""{khoá: (nhận được, phải là)} của các khoá khác nhau."""
	return {k: (got.get(k), want.get(k)) for k in {*got, *want} if got.get(k) != want.get(k)}


def said(fn, *a) -> str:
	"""Câu báo lỗi người dùng nhận được; lỗi loại khác thì kèm tên loại lỗi."""
	try:
		fn(*a)
	except frappe.ValidationError as e:
		return str(e)
	except Exception as e:  # noqa: BLE001
		return f"{type(e).__name__}: {e}"
	return "(chạy được)"


def sound(x) -> bool:
	"""Gửi được bằng JSON, không có số -0.0 (màn hình sẽ viết "-0")."""
	return not re.search(r"-0\.0\b", json.dumps(x))


def asked(fn, *a) -> tuple:
	"""(kết quả, số câu SQL, số câu đọc sổ cái)"""
	n = len(frappe.db.queries)
	out = fn(*a)
	return out, len(frappe.db.queries) - n, sum("tabGL Entry" in q for q in frappe.db.queries[n:])


# ═══ Danh sách ═══════════════════════════════════════════════════════════════
# Nợ nhiều trước. Khách, kênh, tỉnh, đã ngừng │ nợ, quá hạn, năm ô tuổi nợ, không rõ │ quá hạn lâu nhất, hạn mức, % đã dùng, vượt │ tiền lẻ
LIST = (
	("NPP Thử 02", "npp", "TP HCM", False, 255, 254, (1, 6, 24, 96, 128), 0, 91, None, None, False, False,
		"quá hạn 0, 1, 30, 31, 60, 61, 90, 91 ngày: tờ nào vào đúng ô của tờ đó; hạn mức đặt cho nhóm khách trùng tên không phải của khách"),
	("NPP Thử 01", "npp", "Đồng Nai", False, 155, 145, (10, 20, 30, 40, 50), 5, 106, 150, 155 / 150 * 100, True, False,
		"đủ năm ô, thêm bút toán ở công ty khác, tài khoản khác; hạn mức hai công ty cộng lại; dòng đã huỷ, dòng của nhà cung cấp cùng mã không tính"),
	("KH-0101", "mt", "Cà Mau", False, 13, 13, (0, 13, 0, 0, 0), 0, 20, None, None, False, False,
		"hoá đơn lập khi còn là NPP, nay thuộc MT; tỉnh chỉ có trong tên khách"),
	("NPP Thử 03", "npp", "Khác", True, 11, 11, (0, 0, 0, 11, 0), 0, 70, 10, 11 / 10 * 100, True, False, "khách đã ngừng, nợ từ hoá đơn đầu kỳ: vẫn là nợ"),
	("NPP Thử 09", "npp", "Khác", False, 10 + 0.6 * VND, 0, (10 + 0.6 * VND, 0, 0, 0, 0), 0, 0, 10, 10_000_000.6 / 10_000_000 * 100, True, False, "hơn hạn mức 0,6 đồng: vượt"),
	("NPP Thử 08", "npp", "Khác", False, 10 + 0.5 * VND, 0, (10 + 0.5 * VND, 0, 0, 0, 0), 0, 0, 10, 10_000_000.5 / 10_000_000 * 100, False, False, "hơn đúng 0,5 đồng: chưa vượt"),
	("Khách bịa 01", "khac", "Hà Nội", False, 8, 2, (6, 0, 2, 0, 0), 0, 40, None, None, False, False,
		"khách lẻ, ngoài bốn kênh; tên có tỉnh khác thì theo địa bàn"),
	("NPP Thử 05", "npp", "Khác", False, 7, 7, O5, 7, None, None, None, False, False,
		"nợ chỉ bằng bút toán: không biết từ bao giờ; hoá đơn nháp, hoá đơn huỷ không phải nợ"),
	("NPP Thử 06", "npp", "Khác", False, 5, 5, (0, 5, 0, 0, 0), 0, 10, None, None, False, False, "trả 15 triệu chưa gắn hoá đơn: trừ tờ cũ, còn nợ tờ mới"),
	("NPP Thử 07", "npp", "Khác", False, 3, 0, (3, 0, 0, 0, 0), 0, 0, None, None, False, False, "hoá đơn ghi trước cho tuần sau; hạn mức 0 = chưa đặt"),
	("Siêu thị thử 22", "mt", "Khác", False, 2.5, 2.5, (0, 2.5, 0, 0, 0), 0, 30, None, None, False, False, "khách nằm thẳng ở nhóm gốc của kênh"),
	("Khách bịa Z", "khac", "Khác", False, 2, 0, (2, 0, 0, 0, 0), 0, 0, None, None, False, False, "ba khách nợ bằng nhau, xếp theo mã: thứ nhất"),
	("Khách bịa a", "khac", "Khác", False, 2, 0, (2, 0, 0, 0, 0), 0, 0, None, None, False, False, "… thứ hai"),
	("Khách bịa Đ", "khac", "Khác", False, 2, 0, (2, 0, 0, 0, 0), 0, 0, None, None, False, False, "… thứ ba"),
	("Khách bịa 02", "khac", "Khác", False, 1.5, 1.5, (0, 1.5, 0, 0, 0), 0, 1, None, None, False, False, "chưa xếp nhóm, chưa ghi tên: hiện mã khách"),
	("Khách bịa 03", "khac", "Khác", False, 1.2, 0, (1.2, 0, 0, 0, 0), 0, 0, None, None, False, False, "ở nhóm gốc của cả cây; hạn hôm nay là chưa quá hạn"),
	("Siêu thị thử 25", "mt", "Khác", False, 1000 * VND, 1000 * VND, (0, 1000 * VND, 0, 0, 0), 0, 10, None, None, False, False, "đúng 1.000 đồng: là nợ"),
	("Siêu thị thử 23", "mt", "Khác", False, 999 * VND, 999 * VND, (0, 999 * VND, 0, 0, 0), 0, 0, None, None, False, True, "999 đồng: tiền lẻ"),
	("Siêu thị thử 28", "mt", "Khác", False, 0.6 * VND, 0.6 * VND, O5, 0.6 * VND, 0, None, None, False, True, "còn 0,6 đồng"),
	("Siêu thị thử 29", "mt", "Khác", False, -0.6 * VND, 0, O5, 0, 0, None, None, False, True, "trả thừa 0,6 đồng"),
	("Siêu thị thử 24", "mt", "Khác", False, -999 * VND, 0, O5, 0, 0, None, None, False, True, "trả thừa 999 đồng: cũng là tiền lẻ"),
	("NPP Thử 04", "npp", "Vùng thử 7", False, -9, 0, O5, 0, 0, 20, 0.0, False, False,
		"trả trước 9 triệu, còn một tờ chưa gắn: không nợ, không quá hạn; địa bàn không phải tỉnh thì để nguyên"),
)
NAMES = {"KH-0101": "Siêu thị thử 21 Cà Mau", "Khách bịa 01": "Khách bịa 01 Cà Mau",       # các khách có tên khác mã
	"Khách bịa Z": "Khách bịa 06", "Khách bịa a": "Khách bịa 05", "Khách bịa Đ": "Khách bịa 04"}
# Cộng tay từ LIST
TOTALS = {
	"npp": total(447 + 1.1 * VND, 422, (34 + 1.1 * VND, 31, 54, 147, 178), 12, 9, 8, 5, 3),
	"mt": total(15.5 + 1000 * VND, 15.5 + 1999.6 * VND, (0, 15.5 + 1999 * VND, 0, 0, 0), 0.6 * VND, 999.6 * VND, 3, 3, 0),
	"dulich": NONE,
	"khac": total(16.7, 3.5, (13.2, 1.5, 2, 0, 0), 0, 0, 6, 2, 0)}
EVERY = total(479.2 + 1001.1 * VND, 441 + 1999.6 * VND, (47.2 + 1.1 * VND, 48 + 1999 * VND, 56, 147, 178), 12 + 0.6 * VND, 9 + 999.6 * VND, 17, 10, 3)


def many() -> None:
	"""Các khách của LIST và những ai không được có mặt ở đó."""
	new("NPP Thử 01", territory="Tỉnh Đồng Nai")
	for left, due in ((10, "2027-01-19"), (20, "2026-12-10"), (30, "2026-11-09"), (40, "2026-10-10"), (50, "2026-09-09")):   # còn hạn; quá 14, 45, 75, 106 ngày
		bill("NPP Thử 01", left, due)
	gl("NPP Thử 01", 5, company="Công ty thử 2", account="1388 - CT2")
	gl("NPP Thử 01", 99, is_cancelled=1)
	gl("NPP Thử 01", 88, party_type="Supplier")
	new("NPP Thử 02", territory="Hồ Chí Minh")
	dues = ("2026-12-24", "2026-12-23", "2026-11-24", "2026-11-23", "2026-10-25", "2026-10-24", "2026-09-25", "2026-09-24")
	for i, due in enumerate(dues):
		bill("NPP Thử 02", 2 ** i, due)                # mỗi tờ một luỹ thừa của 2: vào nhầm ô nào cũng ra số khác
	new("NPP Thử 03", disabled=1)
	bill("NPP Thử 03", 11, "2026-10-15", is_opening="Yes")
	new("NPP Thử 04", territory="Vùng thử 7")
	bill("NPP Thử 04", 4, "2026-12-01")
	gl("NPP Thử 04", 0, 13, kind=PE)
	new("NPP Thử 05", territory="All Territories")
	gl("NPP Thử 05", 7)
	bill("NPP Thử 05", 7, "2026-12-01", docstatus=0)
	bill("NPP Thử 05", 7, "2026-12-02", docstatus=2)
	new("NPP Thử 06")
	bill("NPP Thử 06", 12, "2026-09-15")
	bill("NPP Thử 06", 8, "2026-12-14")
	gl("NPP Thử 06", 0, 15, "2026-12-20", PE)
	new("NPP Thử 07")
	bill("NPP Thử 07", 3, "2027-01-27", "2026-12-28")
	for who, odd in (("NPP Thử 08", 0.5), ("NPP Thử 09", 0.6)):
		new(who)
		bill(who, 10 + odd * VND, "2027-01-08")
	new("KH-0101", "Co.op", "Việt Nam", NAMES["KH-0101"])
	bill("KH-0101", 13, "2026-12-04")
	new("Siêu thị thử 22", "Siêu thị")
	bill("Siêu thị thử 22", 2.5, "2026-11-24")
	for i, left in ((23, 999), (25, 1000)):
		new(f"Siêu thị thử {i}", "Co.op")
		bill(f"Siêu thị thử {i}", left * VND, "2026-12-14")
	for i, debit, credit in ((24, 0, 999), (26, 6 * TR, 6 * TR), (27, 0.5, 0), (28, 0.6, 0), (29, 0, 0.6), (30, 0, 0.5)):   # 26, 27, 30: coi như hết nợ
		new(f"Siêu thị thử {i}", "Co.op")
		gl(f"Siêu thị thử {i}", debit * VND, credit * VND)
	new("Khách bịa 01", "Khách lẻ", "Hà Nội", NAMES["Khách bịa 01"])
	bill("Khách bịa 01", 6, "2026-12-25")
	bill("Khách bịa 01", 2, "2026-11-14")
	new("Khách bịa 02", None, customer_name=None)
	bill("Khách bịa 02", 1.5, "2026-12-23")
	new("Khách bịa 03", "All Customer Groups")
	bill("Khách bịa 03", 1.2, TODAY)
	for who in "Khách bịa Đ", "Khách bịa a", "Khách bịa Z":      # MariaDB xếp a, Đ, Z; Python xếp Z, a, Đ
		new(who, "Khách lẻ", label=NAMES[who])
		bill(who, 2, "2027-01-08")
	gl("Khách bịa 99", 77)                             # không còn bản ghi Customer
	for who, *caps in (("NPP Thử 01", 100, 50), ("NPP Thử 03", 10), ("NPP Thử 04", 20), ("NPP Thử 07", 0), ("NPP Thử 08", 10), ("NPP Thử 09", 10)):
		for i, cap in enumerate(caps):
			limit(who, cap, f"Công ty thử {i}")
	limit("NPP Thử 02", 1, parenttype="Customer Group")
	ready()


def adds_up(d) -> list:
	"""Các chỗ mà cộng từng dòng, cộng từng kênh, tổng phòng không ra cùng một số, hay các ô không cộng thành quá hạn, thành nợ."""
	bad, by = [], {x["key"]: x["totals"] for x in d["channels"]}
	rows = [{**r, "advance": max(0, -r["debt"]), "owing": r["debt"] >= 1000, "late": r["overdue"] >= 1000} for r in d["rows"]]
	for k, whole in d["totals"].items():
		if not near(sum(t[k] for t in by.values()), whole, 0.01):
			bad.append((k, "cộng các kênh"))
		for key, t in (*by.items(), (None, d["totals"])):
			if not near(sum(r[k] for r in rows if key in (r["channel"], None)), t[k], 0.01):
				bad.append((k, key or "cả phòng", "cộng các dòng"))
	for x in (*rows, *by.values(), d["totals"]):
		if not (near(x["overdue"], x["d1_30"] + x["d31_60"] + x["d61_90"] + x["over_90"] + x["unknown"], 0.01)
				and near(x["debt"], x["current"] + x["overdue"] - x["advance"], 0.01)):
			bad.append(("các ô không cộng thành tổng", x))
	return bad


def list_(w):
	print("\n── Danh sách: mọi khách còn số dư, nhóm theo kênh ──")
	blank(w)
	ready()
	shown = lambda keys, sums: [{"key": k, "label": LABELS[k], "totals": sums[k]} for k in keys]  # noqa: E731
	with K.on(TODAY):
		d = congno.get_debt_list()
		c("chưa ai nợ: không có dòng nào; NPP, MT, Du lịch vẫn hiện với số 0, không có Showroom và Khác", d == {"as_of": TODAY, "totals": NONE,
			"rows": [], "channels": shown(("npp", "mt", "dulich"), dict.fromkeys(LABELS, NONE))}, d)

	many()
	with K.on(TODAY):
		congno.get_debt_list()                         # lượt đầu còn đọc cây nhóm khách, ghi nhớ 10 phút
		d, n, read = asked(congno.get_debt_list)
		rows, names = {r["customer"]: r for r in d["rows"]}, [x[0] for x in LIST]
		c("đủ mọi khách còn số dư, không thừa ai: hết nợ, còn lẻ 0,5 đồng, mã không còn bản ghi khách thì không có dòng",
			set(rows) == set(names) and len(d["rows"]) == len(names), set(rows) ^ set(names))
		got = [r["customer"] for r in d["rows"]]
		c("nợ nhiều trước, bằng nhau thì theo mã, khách trả trước ở cuối", got == names, got)
		for who, ch, province, closed, owed, overdue, ages, unknown, oldest, cap, pct, over, small, why in LIST:
			want = {"customer": who, "customer_name": NAMES.get(who, who), "channel": ch, "province": province, "closed": closed,
				**figures(owed, overdue, ages, unknown, oldest, cap, pct, over), "small": small}
			c(f"{who}: {why}", rows.get(who) == want, differ(rows.get(who, {}), want))
		c("kênh Khác có khách thì hiện, Showroom chưa có khách nào thì không; tổng từng kênh",
			d["channels"] == shown(("npp", "mt", "dulich", "khac"), TOTALS), d["channels"])
		c("tổng cả phòng", d["totals"] == EVERY, differ(d["totals"], EVERY))
		c("cộng từng dòng = cộng từng kênh = tổng phòng ở mọi con số; các ô cộng đúng thành quá hạn, thành nợ", not adds_up(d), adds_up(d)[:3])
		c("không có khoá nào ngoài hợp đồng; gửi được bằng JSON, không có -0.0", set(d) == {"as_of", "totals", "channels", "rows"} and d["as_of"] == TODAY
			and sound(d), set(d))

		bad = []
		for r in d["rows"]:
			one = congno.get_customer_debt(r["customer"])
			same = all({**one, **one["profile"]}[k] == v for k, v in r.items() if k != "small")
			if not same or congno.get_ledger(r["customer"])["closing"] != r["debt"]:
				bad.append((r, one))
		c("bấm vào một khách: trang của khách ra đúng mọi số của dòng đó, sổ chi tiết kết thúc bằng đúng số nợ", not bad, bad[:1])
		gone = {said(f, "Khách bịa 99") for f in (congno.get_customer_debt, congno.get_ledger)}
		c("mã còn sổ cái mà không còn bản ghi khách: không vào tổng, như Tổng quan; hỏi riêng thì nói không tìm thấy",
			near(overview.get_overview()["aging_total"]["total"], d["totals"]["debt"]) and gone == {NOT_FOUND}, gone)

	new("Showroom thử 21", "Showroom HN")
	gl("Showroom thử 21", 4)
	for i in range(40):
		new(f"Khách đông {i:02d}", "Khách lẻ")
		bill(f"Khách đông {i:02d}", 1, "2027-01-08")
	frappe.db.sql("UPDATE `tabCustomer` SET customer_group = 'Du lịch' WHERE name = 'NPP Thử 06'")
	ready()
	with K.on(TODAY):
		congno.get_debt_list()
		d, more, read_more = asked(congno.get_debt_list)
		by = {x["key"]: x["totals"] for x in d["channels"]}
		c("có khách Showroom thì thêm kênh Showroom, đứng trước Khác", [(x["key"], x["label"]) for x in d["channels"]] == [*LABELS.items()]
			and by["showroom"] == total(4, 4, O5, 4, 0, 1, 1, 0), d["channels"])
		c("khách chuyển sang Du lịch: cả số nợ cũ đi theo, NPP bớt đúng ngần ấy", by["dulich"] == total(5, 5, (0, 5, 0, 0, 0), 0, 0, 1, 1, 0)
			and by["npp"] == total(442 + 1.1 * VND, 417, (34 + 1.1 * VND, 26, 54, 147, 178), 12, 9, 7, 4, 3), (by["dulich"], by["npp"]))
		c("tổng phòng chỉ thêm khách mới: 4 + 40 triệu, 41 khách còn nợ; vẫn cộng khớp", (d["totals"]["debt"], d["totals"]["owing"])
			== (vnd(523.2 + 1001.1 * VND), 58) and not adds_up(d), d["totals"])
		c("đọc sổ cái đúng một lần, thêm 41 khách không thêm câu SQL nào", (read, read_more) == (1, 1) and n == more, (n, more, read, read_more))


# ═══ Cùng một số với các màn khác ════════════════════════════════════════════
def by_hand(who) -> dict:
	"""Công nợ của một khách tính lại từ từng dòng sổ cái và hoá đơn: đã trả bao nhiêu thì trừ tờ cũ trước, còn lại nằm ở các tờ mới nhất."""
	owed = sum(float(a - b) for a, b in frappe.db.sql(
		"SELECT debit, credit FROM `tabGL Entry` WHERE party = %s AND party_type = 'Customer' AND is_cancelled = 0", who))
	ages, left, oldest = dict.fromkeys(AGES, 0.0), max(0, owed), 0
	for day, due, amount in frappe.db.sql("SELECT posting_date, due_date, outstanding_amount FROM `tabSales Invoice` WHERE customer = %s "
			"AND docstatus = 1 AND outstanding_amount > 0 ORDER BY posting_date DESC, name DESC", who):
		part = min(float(amount), left)
		left -= part
		late = (D(TODAY) - (due or day + datetime.timedelta(days=30))).days
		ages[next(k for k, top in zip(AGES, (0, 30, 60, 90, 9999)) if late <= top)] += part
		oldest = max(oldest, late if part >= 1000 else 0)
	return {"debt": owed, "overdue": max(0, owed) - ages["current"], **ages, "unknown": left, "advance": max(0, -owed),
		"oldest_days": oldest or (None if left >= 1000 else 0)}


def screens_(w):
	print("\n── Cùng một con số với mọi màn khác ──")
	a, closed, quit_, chain, trip, shop = ("NPP Thử Nghiệm A", "NPP Thử Nghiệm F", "NPP Thử Nghiệm C", "KH-THU-0101", "Lữ hành thử 05", "Showroom thử 01")
	gl(a, 0, 2, kind=PE)                               # trả chưa gắn vào hoá đơn
	gl(quit_, 0, 9, kind=PE)                           # không còn hoá đơn nào: trả trước
	gl(trip, 7)                                        # chưa mua lần nào từ khi lên ERPNext, nợ cũ ghi bằng bút toán
	gl(chain, 1.5)                                     # vừa có hoá đơn vừa có bút toán
	for who, *caps in ((a, 5, 3), (closed, 4), (quit_, 5), (chain, 10), (trip, 7), (shop, 6)):
		for i, cap in enumerate(caps):
			limit(who, cap, f"Công ty thử {i}")
	ready()
	every = {k: by_hand(k) for k in w.customer_group}
	want = {k: v for k, v in every.items() if abs(v["debt"]) > 0.5}
	c("(thế giới thử có đủ ca: cả năm kênh, đã ngừng, trả trước, nợ bút toán, còn trong hạn, quá 90 ngày)", all(set(of(w, ch)) & set(want) for ch in LABELS)
		and closed in want and want[quit_]["advance"] and want[trip]["oldest_days"] is None and {k for v in want.values() for k in AGES if v[k]} == set(AGES))

	def add(ch=None) -> dict:
		"""Cộng mọi khách của một kênh, None = cả phòng."""
		return {k: sum(v[k] for who, v in want.items() if ch is None or who in of(w, ch)) for k in (*MONEY, "advance")}

	def same(got, sums, **names) -> bool:
		"""Khoá nào màn kia có thì phải ra số của sums; names: khoá → tên gọi ở màn kia."""
		keys = [k for k in (*MONEY, "advance") if k in sums and names.get(k, k) in got]
		return len(keys) >= 5 and all(near(got[names.get(k, k)], sums[k], 0.01) for k in keys)

	def pick(rows, *keys, **where) -> list:
		return [tuple(r[k] for k in keys) for r in rows if all(r[k] == v for k, v in where.items())]

	aging = {"debt": "total", "over_90": "d90p"}       # tên gọi trong khối tuổi nợ của các màn khác
	with K.on(TODAY):
		d = congno.get_debt_list()
		rows, by = {r["customer"]: r for r in d["rows"]}, {x["key"]: x["totals"] for x in d["channels"]}
		bad = [(k, v, rows.get(k)) for k, v in want.items() if k not in rows or not same(rows[k], v) or rows[k]["oldest_days"] != v["oldest_days"]]
		c("danh sách: đủ khách, mỗi khách đúng số tính lại từ từng dòng sổ cái và hoá đơn", set(rows) == set(want) and not bad, bad[:2])
		c("tổng từng kênh, tổng phòng", all(same(by[ch], add(ch)) for ch in LABELS) and same(d["totals"], add()) and not adds_up(d), (by, d["totals"]))

		o = overview.get_overview()["aging_total"]
		c("Tổng quan, tuổi nợ cả phòng: tổng, năm ô, không rõ, trả trước", {"total", *AGES[:4], "d90p", "unknown", "advance"} <= {*o}
			and same(o, add(), **aging) and same(o, d["totals"], **aging), o)
		bad = []
		for ch in ("npp", "mt", "dulich"):
			r, t, mine = manager.receivables(ch), by[ch], [x for x in d["rows"] if x["channel"] == ch]
			if not (same({**r["buckets"], **r["totals"]}, t) and same({**r["buckets"], **r["totals"]}, add(ch)) and r["totals"]["npp_with_debt"] == t["late"]):
				bad.append((ch, "tổng", r["buckets"], r["totals"], t))
			got = [(x["customer"], x["customer_name"], x["territory"], round(x["overdue"], 2), x["closed"]) for x in r["top"]]
			late = sorted((x for x in mine if x["overdue"] >= 1000), key=lambda x: (-x["overdue"], x["customer"]))
			if got != pick(late, "customer", "customer_name", "province", "overdue", "closed"):
				bad.append((ch, "khách quá hạn", got, late))
			got = {x["customer"]: (x["credit_limit"], round(x["outstanding"], 2), x["usage_pct"]) for x in r["credit"] if x["customer"] in rows}
			if got != {x["customer"]: (x["credit_limit"], max(0, x["debt"]), x["usage_pct"]) for x in mine if x["credit_limit"]} or not got:
				bad.append((ch, "hạn mức", got))
		c("Quản lý kênh › Công nợ: tổng và năm ô của từng kênh, từng khách quá hạn, từng hạn mức", not bad, bad[:1])

		bad = []
		for who, v in every.items():
			one, book_ = congno.get_customer_debt(who), congno.get_ledger(who)
			owed, ch = sum(x["owed"] for x in one["bills"]), next(x for x in LABELS if who in of(w, x))
			if not (same(one, v) and one["oldest_days"] == v["oldest_days"] and near(owed + one["unknown"], max(0, v["debt"]))
					and (one["profile"]["channel"], one["profile"]["channel_label"]) == (ch, LABELS[ch])):
				bad.append(("trang một khách của tab Công nợ", who, one, v))
			if not near(book_["closing"], v["debt"], 0.01) or (book_["rows"] and not near(book_["rows"][0]["balance"], v["debt"], 0.01)):
				bad.append(("sổ chi tiết", who, book_["closing"], v["debt"]))
			k = customer.get_customer_detail(who)["debt"]
			if not (near(k["outstanding"], v["debt"]) and same(k["buckets"], v, **aging) and near(k["unmatched"], one["unmatched"])):
				bad.append(("trang Khách", who, k, v))
			if ch in ("npp", "mt", "dulich"):
				m = manager.customer_detail(ch, who)["finance"]
				if not (same({**m["buckets"], "debt": m["debt"], "overdue": m["overdue"]}, v) and near(m["credit_limit"], one["credit_limit"] or 0)
						and m["credit_usage_pct"] == one["usage_pct"]
						and near(sum(x["outstanding"] for x in m["open_invoices"]), owed + one["unmatched"] + min(0, v["debt"]))):
					bad.append(("Chi tiết khách của Quản lý kênh", who, m, v))
		c("từng khách, cả khách không nợ: tab Công nợ = sổ chi tiết = trang Khách = Chi tiết khách của Quản lý kênh", not bad, bad[:1])

		bad, g, n = [], debt.get_debt_aging(), channel.get_npp_dashboard()["debt"]
		bad += [("tuổi nợ từng kênh", x) for x in g["by_channel"] if not same(x, add(x["key"]), **aging)]
		four = {k: sum(by[ch][k] for ch in ("npp", "mt", "dulich", "showroom")) for k in (*MONEY, "advance")}      # màn này không có nhóm Khác
		if not same(g["buckets"], four, **aging) or not same(n["buckets"], add("npp"), **aging):
			bad.append(("tuổi nợ bốn kênh, Kênh NPP", g["buckets"], four, n["buckets"]))
		for name, top, mine in (("nợ nhiều nhất", g["top"], [x for x in d["rows"] if x["channel"] != "khac"][:20]), ("Kênh NPP, nợ nhiều nhất", n["top"],
				[x for x in d["rows"] if x["channel"] == "npp"])):
			got = [(x["customer"], round(x["outstanding"], 2), x["oldest_days"]) for x in top]
			if got != pick((x for x in mine if x["debt"] >= 1000), "customer", "debt", "oldest_days"):
				bad.append((name, got))
		each = [("bảng chuỗi MT", x["customer"], x["outstanding"]) for x in channel.get_mt_dashboard()["chains"]]
		for ch in (None, "npp", "mt", "dulich"):
			g, t = governance.get_governance(ch)["debt"], by[ch] if ch else d["totals"]
			got = {"debt": g["balance"], "overdue": g["overdue"], "over_90": g["over_90"], "advance": g["owed"] - g["balance"]}
			if not all(near(v, t[k]) for k, v in got.items()):
				bad.append(("Giám sát", ch, g, t))
			if not ch:
				continue
			m = manager.overview(ch)
			got = {"debt": m["totals"]["debt"], "advance": m["totals"]["advance"], "overdue": m["risk"]["overdue"], "over_90": m["risk"]["over_90"]}
			if not all(near(v, t[k]) for k, v in got.items()):
				bad.append(("Tổng quan kênh", ch, got, t))
			for name, table in ("bảng khách của kênh", m["customers"]), ("Cần xử lý", manager.action_center(ch)["rows"]):
				each += [(name, x["customer"], x["debt"]) for x in table]
		queue = next(q for q in actions.get_action_queues()["queues"] if q["id"] == "no_31_60")["items"]
		late = sorted((x for x in d["rows"] if x["d31_60"] >= 1000), key=lambda x: (-x["d31_60"], x["customer"]))
		if [(x["customer"], round(x["value"], 2)) for x in queue] != pick(late, "customer", "d31_60") or not late:
			bad.append(("hàng đợi Nợ 31–60 ngày", queue))
		c("tuổi nợ từng kênh, Kênh NPP, Giám sát, Tổng quan kênh, hàng đợi Nợ 31–60 ngày", not bad, bad[:1])
		bad = [x for x in each if not near(x[2], rows.get(x[1], {"debt": 0})["debt"], 0.01)]
		c("số nợ ghi cạnh từng khách ở bảng chuỗi MT, bảng khách của kênh, Cần xử lý", len(each) > 20 and not bad, (len(each), bad[:3]))


# ═══ Công nợ của một khách ═══════════════════════════════════════════════════
# Bảy tờ của KH-0301: số, ngày, hạn ghi trên tờ, giá trị, còn nợ trên tờ │ hạn phải hiện, phần thật sự còn nợ, quá hạn mấy ngày
BILLS = (
	("HD-7", "2026-12-20", "2026-12-25", 9, 9, "2026-12-25", 9, -1),                             # hạn ngày mai
	("HD-6", "2026-12-15", "2026-12-24", 20, 8, "2026-12-24", 8, 0),                             # hạn hôm nay; tờ 20 triệu đã trả 12
	("HD-5", "2026-12-10", "2026-12-23", 7, 7, "2026-12-23", 7, 1),                              # hạn hôm qua
	("HD-4", "2026-11-25", None, 6, 6, "2026-12-25", 6, -1),                                     # không ghi hạn: 30 ngày từ ngày hoá đơn
	("HD-3", "2026-11-24", None, 5, 5, "2026-12-24", 5, 0),
	("HD-2", "2026-11-23", None, 4, 4, "2026-12-23", 2, 1),                                      # khách trả 5 triệu chưa gắn: hết HD-1, một nửa HD-2
	("HD-1", "2026-06-01", "2026-07-01", 12, 3, None, 0, None),
)
# Vì sao │ hoá đơn (số, ngày, hạn, còn nợ, …) │ sổ cái ngoài hoá đơn (nợ, có) │ → nợ, quá hạn, không rõ, lâu nhất │ các tờ còn nợ (số, bao nhiêu,
# quá hạn mấy ngày) │ trả chưa gắn │ coi như đã trả xong (số tờ, tiền)
OLD, NEW = ("2026-11-19", "2026-12-04"), ("2026-12-01", "2026-12-16")                                # quá hạn 20 ngày, 8 ngày
CASES = (
	("nợ chỉ bằng bút toán: không có hoá đơn, không biết từ bao giờ", (), (7, 0), (7, 7, 7, None), (), 0, (0, 0)),
	("vừa hoá đơn vừa bút toán: phần không ứng với hoá đơn nào nói riêng", (("X1", *OLD, 10),), (5, 0), (15, 15, 5, 20), (("X1", 10, 20),), 0, (0, 0)),
	("trả trước 7 triệu trong khi còn một tờ chưa gắn: không còn tờ nào phải đòi", (("X1", *OLD, 5),), (0, 12), (-7, 0, 0, 0), (), 12, (1, 5)),
	("trả trước, không còn tờ nào", (), (0, 3), (-3, 0, 0, 0), (), 3, (0, 0)),
	("chưa từng nợ", (), (0, 0), (0, 0, 0, 0), (), 0, (0, 0)),
	("trả đủ mà chưa gắn vào hoá đơn", (("X1", *OLD, 4), ("X2", *NEW, 2)), (0, 6), (0, 0, 0, 0), (), 6, (2, 6)),
	("tiền trả vừa đúng một tờ cũ", (("X1", *OLD, 8), ("X2", *NEW, 10)), (0, 8), (10, 10, 0, 8), (("X2", 10, 8),), 8, (1, 8)),
	("hai tờ cùng ngày: phần đã trả là của tờ số nhỏ", (("XB", *NEW, 4), ("XA", *NEW, 3)), (0, 2), (5, 5, 0, 8), (("XB", 4, 8), ("XA", 1, 8)), 2, (0, 0)),
	("trừ theo ngày hoá đơn, không theo hạn trả; quá hạn lâu nhất không phải là tờ cũ nhất",
		(("X1", "2026-12-10", "2026-12-15", 3), ("X2", "2026-11-01", "2027-01-10", 9)), (0, 4), (8, 3, 0, 9), (("X1", 3, 9), ("X2", 5, -17)), 4, (0, 0)),
	("hoá đơn nháp, hoá đơn huỷ, hàng trả lại chưa gắn không phải tờ còn nợ; hàng trả lại vẫn trừ vào nợ", (("X1", "2026-12-24", "2027-01-08", 10),
		("X2", "2026-12-23", "2027-01-07", 3, {"docstatus": 0}), ("X3", "2026-12-22", "2027-01-06", 4, {"docstatus": 2}),
		("X4", "2026-12-21", "2026-12-21", -2, {"is_return": 1})), (0, 0), (8, 0, 0, 0), (("X1", 8, -15),), 2, (0, 0)),
	("hoá đơn ghi trước cho tuần sau", (("X1", "2026-12-30", "2027-01-14", 6),), (0, 0), (6, 0, 0, 0), (("X1", 6, -21),), 0, (0, 0)),
	("nợ từ hoá đơn đầu kỳ", (("X1", *OLD, 6, {"is_opening": "Yes"}),), (0, 0), (6, 6, 0, 20), (("X1", 6, 20),), 0, (0, 0)),
	("tờ chỉ còn lẻ 0,3 đồng: không liệt kê, không đếm là tờ đã trả", (("X1", "2026-12-15", "2026-12-30", 0.3 * VND), ("X2", "2026-12-01", "2026-12-31", 4),
		("X3", "2026-10-01", "2026-10-31", 0.3 * VND)), (0, 0.3 * VND), (4 + 0.3 * VND, 0, 0, 0), (("X2", 4, -7),), 0.3 * VND, (0, 0)),
	("tờ quá hạn 95 ngày, trên tờ còn 3 triệu mà khách đã trả gần hết, chỉ còn 999 đồng: không tính là nợ lâu nhất",
		(("X1", "2026-09-05", "2026-09-20", 3), ("X2", "2026-12-01", "2026-12-21", 1)), (0, 3 - 999 * VND), (1 + 999 * VND, 1 + 999 * VND, 0, 3),
		(("X2", 1, 3), ("X1", 999 * VND, 95)), 3 - 999 * VND, (0, 0)),
	("ba tờ quá hạn, tờ nào cũng chỉ lẻ 900 đồng mà cộng lại 2.700 đồng: vẫn biết trễ từ bao giờ", (("X1", *OLD, 900 * VND),
		("X2", "2026-11-25", "2026-12-10", 900 * VND), ("X3", *NEW, 900 * VND)), (0, 0), (2700 * VND, 2700 * VND, 0, 20),
		(("X3", 900 * VND, 8), ("X2", 900 * VND, 14), ("X1", 900 * VND, 20)), 0, (0, 0)),
	("hai tờ quá hạn lẻ 400 đồng: cộng lại vẫn là tiền lẻ, không kể số ngày", (("X1", *OLD, 400 * VND), ("X2", *NEW, 400 * VND)), (0, 0),
		(800 * VND, 800 * VND, 0, 0), (("X2", 400 * VND, 8), ("X1", 400 * VND, 20)), 0, (0, 0)),
	("bút toán lẻ đúng nửa đồng ngoài hoá đơn: các ô vẫn cộng thành số quá hạn", (("X1", "2026-12-15", "2026-12-30", 4),), (0.5 * VND, 0),
		(4 + 0.5 * VND, 0.5 * VND, 0.5 * VND, 0), (("X1", 4, -6),), 0, (0, 0)),
	("trả thiếu 0,4 đồng: tờ đó coi như trả xong", (("X1", *OLD, 5), ("X2", "2026-12-01", "2026-12-31", 4)), (0, 5 - 0.4 * VND), (4 + 0.4 * VND, 0, 0, 0),
		(("X2", 4, -7),), 5 - 0.4 * VND, (1, 5)),
)


def customer_(w):
	print("\n── Công nợ của một khách: nợ những hoá đơn nào ──")
	blank(w)
	a, both = "KH-0301", (congno.get_customer_debt, congno.get_ledger)
	new(a, "NPP", "Tỉnh Đồng Nai", "NPP Thử 31")
	for no, posted, due, whole, left, *_want in BILLS:
		bill(a, left, due, posted, no, whole)
	gl(a, 0, 5, kind=PE)
	limit(a, 40)
	limit(a, 10, "Công ty thử 2")
	odd = "KH-'\"%/\\ %s 01"                           # mã khách có dấu nháy, %, gạch chéo
	new(odd, None, customer_name=None, disabled=1)
	bill(odd, 3, "2026-12-14", no="HD-'\"%s")
	new("KH-0302")
	gl("KH-0302", 0, 0.004 * VND)
	for who, owed in ("010203", 1), ("10203", 2):      # mã toàn chữ số: MariaDB so cột chữ với số 10203 thì mã nào cũng bằng
		new(who)
		gl(who, owed)
	for i, (_why, bills, (debit, credit), *_want) in enumerate(CASES):
		who = f"Khách bịa {i:02d}"
		new(who)
		for no, posted, due, left, *kw in bills:
			bill(who, left, due, posted, f"{no}-{i:02d}", **(kw[0] if kw else {}))
		if debit or credit:
			gl(who, debit, credit)
	ready()

	with K.on(TODAY):
		got = congno.get_customer_debt(a)
		want = {"as_of": TODAY, **figures(37, 9, (28, 9, 0, 0, 0), 0, 1, 50, 74.0, False), "unmatched": 5 * TR, "settled": {"count": 1, "amount": 3 * TR},
			"profile": {"customer": a, "customer_name": "NPP Thử 31", "channel": "npp", "channel_label": "NPP", "province": "Đồng Nai", "closed": False},
			"bills": [{"name": no, "posting_date": posted, "due_date": shown, "assumed": due is None, "total": whole * TR, "outstanding": left * TR,
				"owed": owed * TR, "days": days} for no, posted, due, whole, left, shown, owed, days in BILLS if owed]}
		for k, why in (("profile", "khách là ai, kênh nào"), ("bills", "từng tờ còn nợ, mới nhất trước: hạn hôm qua, hôm nay, ngày mai, không ghi hạn"),
				("unmatched", "tiền trả chưa gắn vào hoá đơn"), ("settled", "tờ nhờ vậy coi như đã trả xong")):
			c(why, got[k] == want[k], (got[k], want[k]))
		c("nợ, quá hạn, tuổi nợ, hạn mức; không có khoá nào ngoài hợp đồng", got == want, differ(got, want))

		for i, (why, bills, _gl, numbers, live, unmatched, settled) in enumerate(CASES):
			x = congno.get_customer_debt(f"Khách bịa {i:02d}")
			owed, opened = sum(b["owed"] for b in x["bills"]), sum(b[3] for b in bills if b[3] > 0 and not (len(b) > 4 and "docstatus" in b[4]))
			got = ([x[k] for k in ("debt", "overdue", "unknown", "oldest_days")], [(b["name"], b["owed"], b["days"]) for b in x["bills"]], x["unmatched"], x["settled"])
			want = ([v and vnd(v) for v in numbers[:3]] + [numbers[3]], [(f"{no}-{i:02d}", vnd(part), days) for no, part, days in live], vnd(unmatched),
				{"count": settled[0], "amount": vnd(settled[1])})
			g = aging(channel_debt([f"Khách bịa {i:02d}"]))           # khối tuổi nợ của Tổng quan, Kênh NPP
			c(why, got == want and sound(x) and near(owed + x["unknown"], max(0, x["debt"]))
				and near(owed + x["unmatched"], vnd(opened) + max(0, -x["debt"]))            # trả trước: phần dư sau khi trừ hết các tờ
				and near(g["unknown"], x["unknown"], 0.01) and near(g["total"], x["debt"], 0.01), (got, want, g))

		x, rows = congno.get_customer_debt(odd), congno.get_ledger(odd, "2026-11-29", "2026-11-29")["rows"]
		c("mã khách có dấu nháy, %, gạch chéo; khách đã ngừng, chưa xếp nhóm, chưa ghi tên", x["profile"] == {"customer": odd, "customer_name": odd,
			"channel": "khac", "channel_label": "Khác", "province": "Khác", "closed": True} and [(b["name"], b["owed"], b["days"]) for b in x["bills"]]
			== [("HD-'\"%s", 3 * TR, 10)] and x["debt"] == 3 * TR and [(r["voucher"], r["debit"]) for r in rows] == [("HD-'\"%s", 3 * TR)], (x, rows))
		new("KH-0303")
		bill("KH-0303", 84.46, "2027-01-08")
		limit("KH-0303", 100)
		ready()
		x, m = congno.get_customer_debt("KH-0303"), manager.customer_detail("npp", "KH-0303")["finance"]
		c("dùng 84,46% hạn mức: trả số chưa làm tròn; làm tròn sẵn 84,5 thì màn ghi 85% trong khi Quản lý kênh ghi 84%",
			near(x["usage_pct"], 84.46, 1e-9) and x["usage_pct"] == m["credit_usage_pct"], (x["usage_pct"], m["credit_usage_pct"]))
		new("KH-0304")                                 # tỷ giá 25.000; sổ cái luôn ghi đồng
		for no, money, account, rate, whole, left, owed, due in (("HD-81", "USD", "USD", 25_000, 1000, 400, 10, "2026-12-14"),
				("HD-82", "USD", "VND", 25_000, 300, 7.5 * TR, 7.5, "2027-01-08"), ("HD-83", "VND", "VND", 0, 2 * TR, 2 * TR, 2, "2026-11-24")):
			bill("KH-0304", owed, due, no=no, currency=money, party_account_currency=account, conversion_rate=rate, grand_total=whole, outstanding_amount=left)
		ready()
		x = congno.get_customer_debt("KH-0304")
		c("hoá đơn ngoại tệ: mọi số ra đồng, dù tài khoản phải thu theo dõi bằng ngoại tệ hay bằng đồng; hoá đơn cũ không ghi tỷ giá thì để nguyên",
			[(b["name"], b["total"] / TR, b["outstanding"] / TR, b["owed"] / TR, b["days"]) for b in x["bills"]]
			== [("HD-82", 7.5, 7.5, 7.5, -15), ("HD-81", 25, 10, 10, 10), ("HD-83", 2, 2, 2, 30)]
			and (x["debt"], x["overdue"], x["current"], x["d1_30"], x["unknown"], x["unmatched"]) == (19.5 * TR, 12 * TR, 7.5 * TR, 12 * TR, 0, 0), x)
		x = [asked(congno.get_customer_debt, who)[1:] for who in (a, "KH-0302")]
		c("khách có bảy hoá đơn hay không tờ nào cũng chừng ấy câu SQL, đọc sổ cái một lần", x[0] == x[1] and x[0][1] == 1, x)
		x = congno.get_customer_debt("KH-0302")
		c("dư có 0,004 đồng: hiện 0, không hiện -0", x["debt"] == 0 and sound(x) and sound(congno.get_ledger("KH-0302")), x)

		one, book_ = congno.get_customer_debt(a), congno.get_ledger(a, "2026-11-24")
		bad = [sent for sent in ("kh-0301", "Kh-0301", "KH-0301 ", "kh-0301   ") if congno.get_customer_debt(sent) != one
			or congno.get_ledger(sent, "2026-11-24") != book_]
		c("mã gõ khác chữ hoa thường, thừa dấu cách cuối: vẫn đúng khách đó, trả về mã chuẩn", not bad and one["profile"]["customer"] == book_["customer"] == a, bad)
		got = [(congno.get_customer_debt(sent)["debt"] / TR, congno.get_ledger(sent)["closing"] / TR) for sent in (10203, "10203", "010203")]
		c("mã toàn chữ số, gửi lên dạng số hay chữ: đúng khách mang mã đó", got == [(2, 2), (2, 2), (1, 1)], got)
		wrong = ("KH-030", "KH-03011", "KH-%", "KH-____", " KH-0301", 0, 123, "", None, True, ["!=", ""], ["like", "%"], {"name": a}, "' OR '1'='1")
		bad = [(sent, f.__name__, said(f, sent)) for sent in wrong for f in both if said(f, sent) != NOT_FOUND]
		c("mã không có, gần giống, là số, rỗng, None, danh sách, câu SQL: báo không tìm thấy, không mở nhầm khách khác", not bad, bad[:3])


# ═══ Sổ chi tiết ═════════════════════════════════════════════════════════════
# Sổ của KH-0401, cũ trước: ngày, loại, số chứng từ, tăng, giảm, còn nợ sau chứng từ đó
BOOK = (
	("2026-01-01", "opening", "DK-01", 10, 0, 10),
	("2026-03-05", "invoice", "HD-11", 20, 0, 30),
	("2026-03-05", "payment", "PT-11", 0, 15, 15),
	("2026-04-10", "return", "HT-11", 0, 2, 13),
	("2026-05-01", "refund", "PC-11", 3, 0, 16),
	("2026-06-15", "entry", "BT-11", 0, 1, 15),
	("2026-07-20", "invoice", "HD-12", 8, 8, 15),            # khách trả tiền ngay: tăng 8, giảm 8
	("2026-08-08", "payment", "PT-12", 0, 5, 10),            # phiếu thu gỡ 4 ở tờ này, gắn 9 ở tờ khác: khách chỉ trả 5
	("2026-10-10", "invoice", "HD-13", 12, 2, 20),           # hai dòng nợ 5 + 7, trả ngay 2
	("2026-11-30", "entry", "BT-13", 4, 0, 24),              # nhận nợ của khách khác chuyển sang
)


def book(who, a=None, b=None) -> dict:
	"""Kỳ [a, b] cắt ra từ BOOK."""
	rows, before = [x for x in BOOK if (not a or x[0] >= a) and (not b or x[0] <= b)], [x for x in BOOK if a and x[0] < a]
	opening = before[-1][5] if before else 0
	return {"customer": who, "from_date": a or None, "to_date": b or None, "more": None, "opening": opening * TR, "debit": sum(x[3] for x in rows) * TR,
		"credit": sum(x[4] for x in rows) * TR, "closing": (rows[-1][5] if rows else opening) * TR, "rows": [{"date": day, "kind": kind, "voucher": no,
			"debit": up * TR, "credit": down * TR, "balance": left * TR} for day, kind, no, up, down, left in reversed(rows)]}


def ledger_(w):
	print("\n── Sổ chi tiết của một khách ──")
	blank(w)
	a, other, b, tiny, long, empty = (f"KH-040{i}" for i in range(1, 7))
	for who in (a, other, b, tiny, long, empty):
		new(who)
	for no, back in (("HD-11", 0), ("HD-12", 0), ("HD-13", 0), ("HT-11", 1), ("HT-DK", 1)):
		K.insert(SI, name=no, docstatus=1, posting_date="2026-03-05", customer=a, is_return=back, grand_total=0, outstanding_amount=0)
	for debit, credit, day, kind, no, *kw in (
			(10, 0, "2026-01-01", JE, "DK-01", {"is_opening": "Yes"}), (20, 0, "2026-03-05", SI, "HD-11"), (0, 15, "2026-03-05", PE, "PT-11", {"at": "17:00:00"}),
			(0, 2, "2026-04-10", SI, "HT-11"), (3, 0, "2026-05-01", PE, "PC-11"), (0, 1, "2026-06-15", JE, "BT-11", {"is_opening": None}),
			(8, 0, "2026-07-20", SI, "HD-12"), (0, 8, "2026-07-20", SI, "HD-12"), (4, 0, "2026-08-08", PE, "PT-12"), (0, 9, "2026-08-08", PE, "PT-12"),
			(5, 0, "2026-10-10", SI, "HD-13"), (7, 2, "2026-10-10", SI, "HD-13"), (4, 0, "2026-11-30", JE, "BT-13"),
			(6, 0, "2026-09-09", JE, "BT-12"), (0, 6, "2026-09-09", JE, "BT-12"), (5, 5, "2026-09-10", PE, "PT-13"),      # chuyển qua lại: nợ không đổi, không có dòng
			(100, 0, "2026-03-05", SI, "HD-11", {"is_cancelled": 1}), (0, 50, "2026-07-01", SI, "HD-HUY", {"is_cancelled": 1}),      # dòng đã huỷ, cả của tờ vẫn còn
			(60, 0, "2026-06-15", JE, "BT-11", {"party_type": "Supplier"})):
		gl(a, debit, credit, day, kind, no, **(kw[0] if kw else {}))
	gl(other, 0, 4, "2026-11-30", JE, "BT-13")

	# Cùng ngày: theo giờ ghi, chứng từ nhiều dòng thì theo dòng ghi cuối; cùng giờ thì theo số chứng từ
	for debit, at, no in ((1, "17:00:00", "BT-A1"), (2, "08:00:00", "BT-Z1"), (4, "07:00:00", "BT-M1"), (8, "20:00:00", "BT-M1"), (32, "12:00:00", "BT-B2"),
			(64, "12:00:00", "BT-B3"), (16, "12:00:00", "BT-B1"), (256, "12:00:00", "BT-B5"), (128, "12:00:00", "BT-B4")):
		gl(b, debit, 0, "2026-12-01", JE, no, at)
	# Một số chứng từ, hai loại, hai ngày: ba việc khác nhau
	gl(b, 100, 0, "2026-12-02", SI, "TRUNG-1", "09:00:00")
	gl(b, 0, 30, "2026-12-02", JE, "TRUNG-1", "10:00:00")
	gl(b, 5, 0, "2026-12-03", JE, "TRUNG-1")
	# Đầu kỳ ghi bằng loại chứng từ nào cũng là đầu kỳ, kể cả khi chỉ một dòng của nó có dấu
	for debit, credit, day, kind, no, flag in ((7, 0, "2026-12-04", SI, "HD-DK", "Yes"), (0, 3, "2026-12-05", PE, "PT-DK", "Yes"),
			(0, 2, "2026-12-06", SI, "HT-DK", "Yes"), (1, 0, "2026-12-07", JE, "BT-DK", "No"), (1, 0, "2026-12-07", JE, "BT-DK", "Yes")):
		gl(b, debit, credit, day, kind, no, is_opening=flag)

	gl(tiny, 0.3 * VND, 0, "2026-12-01")
	gl(tiny, 0, 0.1 * VND, "2026-12-02")
	gl(tiny, 0, 0.2 * VND, "2026-12-03")

	for i, (day, debit) in enumerate((("2026-01-05", 7), ("2026-02-05", 5), ("2026-03-05", 3)), 1):
		gl(long, debit, 0, day, JE, f"BT-X{i}")
	for day in "2026-02-20", "2026-12-01":             # nợ không đổi: không phải một dòng, cũng không đếm vào số chứng từ cũ hơn
		gl(long, 9, 9, day, JE, f"BT-0-{day}")
	for i in range(1, 1001):
		gl(long, 1000 * VND, 0, "2026-12-01", JE, f"BT-N{i:04d}", f"09:{i // 60:02d}:{i % 60:02d}")
	ready()

	numbers = lambda x: tuple(x[k] / TR for k in ("opening", "debit", "credit", "closing"))  # noqa: E731
	with K.on(TODAY):
		got, want = congno.get_ledger(a), book(a)
		for (_day, kind, no, *_nums), i in zip(reversed(BOOK), itertools.count()):
			c(f"{no}, {kind}", got["rows"][i:i + 1] == [want["rows"][i]], (got["rows"][i:i + 1], want["rows"][i]))
		c("cả sổ: đủ chứng từ, mới nhất trước; không có bút toán huỷ, chuyển tiền qua lại, nhà cung cấp cùng mã", got == want, differ(got, want))
		for start, end, *want in (("2026-03-05", "2026-05-01", 10, 23, 17, 16, 4), ("2026-03-06", "2026-04-30", 15, 0, 2, 13, 1),
				("2026-03-05", "2026-03-05", 10, 20, 15, 15, 2), ("2026-07-20", None, 15, 24, 15, 24, 4), (None, "2026-04-10", 0, 30, 17, 13, 4),
				("2025-01-01", "2025-12-31", 0, 0, 0, 0, 0), ("2026-12-01", "2026-12-31", 24, 0, 0, 24, 0), ("2026-09-09", "2026-09-10", 10, 0, 0, 10, 0),
				("", "", 0, 57, 33, 24, 10)):
			x = congno.get_ledger(a, start, end)
			c(f"kỳ {start or '…'} → {end or '…'}: đầu kỳ, tăng, giảm, cuối kỳ, số dòng", [*numbers(x), len(x["rows"])] == want
				and (x["from_date"], x["to_date"]) == (start or None, end or None), x)
		days, n, bad = sorted({str(D(x[0]) + datetime.timedelta(days=i)) for x in BOOK for i in (-1, 0, 1)}), 0, []
		for start, end in itertools.product((None, *days), repeat=2):
			if start and end and start > end:
				continue
			n, x = n + 1, congno.get_ledger(a, start, end)
			if x != book(a, start, end) or not near(x["opening"] + x["debit"] - x["credit"], x["closing"], 0.001) or not sound(x):
				bad.append((start, end, x))
		c(f"{n} kỳ, bắt đầu và kết thúc trước, đúng, sau ngày của từng chứng từ: đầu kỳ + tăng − giảm = cuối kỳ, đúng các dòng trong kỳ",
			n > 300 and not bad, bad[:1])
		x = congno.get_ledger(other)
		c("bút toán chuyển nợ giữa hai khách: mỗi bên chỉ thấy phần của mình", numbers(x) == (0, 0, 4, -4) and x["rows"] == [{"date": "2026-11-30", "kind": "entry",
			"voucher": "BT-13", "debit": 0, "credit": 4 * TR, "balance": -4 * TR}], x)

		rows = [(r["date"][-2:], r["voucher"], r["kind"], r["debit"] / TR, r["credit"] / TR, r["balance"] / TR) for r in congno.get_ledger(b)["rows"]]
		c("cùng ngày: ghi sau đứng trước, tính theo dòng ghi cuối của chứng từ; cùng giờ thì số lớn đứng trước", rows[7:] == [("01", "BT-M1", "entry", 12, 0, 511),
			("01", "BT-A1", "entry", 1, 0, 499), ("01", "BT-B5", "entry", 256, 0, 498), ("01", "BT-B4", "entry", 128, 0, 242), ("01", "BT-B3", "entry", 64, 0, 114),
			("01", "BT-B2", "entry", 32, 0, 50), ("01", "BT-B1", "entry", 16, 0, 18), ("01", "BT-Z1", "entry", 2, 0, 2)], rows[7:])
		c("một số chứng từ dùng cho hai loại, hai ngày: ba dòng riêng", rows[4:7] == [("03", "TRUNG-1", "entry", 5, 0, 586), ("02", "TRUNG-1", "entry", 0, 30, 581),
			("02", "TRUNG-1", "invoice", 100, 0, 611)], rows[4:7])
		c("đầu kỳ ghi bằng hoá đơn, phiếu thu, hàng trả, hay chỉ một dòng của bút toán có dấu đầu kỳ", rows[:4] == [("07", "BT-DK", "opening", 2, 0, 590),
			("06", "HT-DK", "opening", 0, 2, 588), ("05", "PT-DK", "opening", 0, 3, 590), ("04", "HD-DK", "opening", 7, 0, 593)], rows[:4])

		x = congno.get_ledger(tiny)
		c("tăng 0,3 rồi giảm 0,1 và 0,2 đồng: còn đúng 0, không phải -0", sound(x) and x["closing"] == 0 and [r["balance"] for r in x["rows"]] == [0, 0.2, 0.3]
			and sound(congno.get_ledger(tiny, "2026-12-04")), x)
		x = congno.get_ledger(empty)
		c("khách chưa có chứng từ nào: sổ trống", x == {"customer": empty, "from_date": None, "to_date": None, "opening": 0, "debit": 0, "credit": 0, "closing": 0,
			"rows": [], "more": None}, x)

		(x, n, read), y = asked(congno.get_ledger, long), asked(congno.get_ledger, empty)
		c("sổ 1.003 chứng từ hay sổ trống cũng chừng ấy câu SQL, đọc sổ cái một lần", (n, read) == y[1:] and read == 1, (n, read, y[1:]))
		ends = [(r["voucher"], r["balance"]) for r in (x["rows"][0], x["rows"][-1])]
		c("1.003 chứng từ: liệt kê 1.000 tờ mới nhất, nói còn 3 tờ cũ hơn và số dư trước đó; tăng, cuối kỳ vẫn của đủ 1.003 tờ", len(x["rows"]) == 1000
			and ends == [("BT-N1000", 16 * TR), ("BT-N0001", 15_001_000)] and x["more"] == {"count": 3, "balance": 15 * TR} and numbers(x) == (0, 16, 0, 16),
			(x["more"], ends, numbers(x)))
		x, y = congno.get_ledger(long, "2026-03-05"), congno.get_ledger(long, "2026-03-06")
		c("… kỳ có 1.001 tờ: đầu kỳ 12 triệu, còn một tờ 3 triệu cũ hơn, số dư trước các tờ đang hiện là 15 triệu", numbers(x) == (12, 4, 0, 16)
			and x["more"] == {"count": 1, "balance": 15 * TR}, (x["more"], numbers(x)))
		c("… kỳ có đúng 1.000 tờ: liệt kê đủ, không nói còn tờ nào", y["more"] is None and len(y["rows"]) == 1000 and numbers(y) == (15, 1, 0, 16),
			(y["more"], numbers(y)))

		wrong = ("1", "5/2026", "2026", "2026-02-30", "2026-13-01", "0000-00-00", "2026-1-5", "24/12/2026", "2026-12-24 00:00:00", "2026-12-24\n", " 2026-12-24",
			"20261224", 20261224, 1, True, "hôm nay", "2026-W52-4", "２０２６-12-24", ["2026-12-24"], "2026-12-24' OR '1'='1")
		frappe.utils.GETDATE_THAT = True               # getdate() như Frappe thật: 30/02 báo bằng tiếng Anh, 0000-00-00 thành không giới hạn
		bad = [(x, args) for x in wrong for args in ((x, None), (None, x), ("2026-01-01", x), (x, "2026-12-31")) if said(congno.get_ledger, a, *args) != BAD_DAY]
		frappe.utils.GETDATE_THAT = False
		c(f"{len(wrong)} kiểu ngày sai, ở cả hai ô: báo ngày không hợp lệ, không đoán thành một ngày nào đó", not bad, bad[:3])
		got = [said(congno.get_ledger, a, *x) for x in (("2026-03-06", "2026-03-05"), ("2026-03-05", "2026-03-05"))]
		c("từ ngày sau đến ngày thì báo đúng câu, cùng một ngày thì được", got == ["Từ ngày phải trước đến ngày.", "(chạy được)"], got)


# ═══ Quyền xem ═══════════════════════════════════════════════════════════════
# Mọi khoá mà ba lời gọi được phép trả về: thêm khoá nào thì phải nghĩ xem Phòng Kinh doanh có được xem không
KEYS = {"as_of", "totals", "channels", "rows", "key", "label", *MONEY, "advance", "owing", "late", "over_limit", "customer", "customer_name", "channel",
	"province", "closed", "oldest_days", "credit_limit", "usage_pct", "small", "profile", "channel_label", "bills", "name", "posting_date", "due_date", "assumed",
	"total", "outstanding", "owed", "days", "unmatched", "settled", "count", "amount", "from_date", "to_date", "opening", "debit", "credit", "closing", "more",
	"date", "kind", "voucher", "balance"}


def keys_in(x) -> set:
	if isinstance(x, dict):
		return {*x}.union(*map(keys_in, x.values()))
	return set().union(*map(keys_in, x)) if isinstance(x, list) else set()


def rights_(w):
	print("\n── Ai được xem, được xem gì ──")
	who = "NPP Thử Nghiệm A"
	calls = ((congno.get_debt_list,), (congno.get_customer_debt, who), (congno.get_ledger, who),
		(congno.get_customer_debt, "KH-KHONG-CO"), (congno.get_ledger, who, "1"))       # hỏi sai cũng chỉ nghe là không được xem
	stop = "PermissionError: Chỉ Phòng Kinh doanh truy cập được."
	for user, roles, want in (("Guest", (), "PermissionError: Vui lòng đăng nhập"), ("la@example.com", (), stop),
			("ketoan@example.com", ("Accounts User", "Employee"), stop)):
		K.login(user, roles)
		n, got = len(frappe.db.queries), [said(*x) for x in calls]
		c(f"{user}, vai {', '.join(roles) or 'không có'}: bị chặn ở cả ba lời gọi, trước khi đọc dữ liệu", {*got} == {want} and len(frappe.db.queries) == n, got)
	for role in "Sales Dashboard", "System Manager":
		K.login("kd2@example.com", (role,))
		got = [said(*x) for x in calls[:3]]
		c(f"vai {role}: xem được cả ba", {*got} == {"(chạy được)"}, got)
	K.login(K.USER)
	c("cả ba chỉ mở cho người đã đăng nhập", all(inspect.getsource(f).startswith("@frappe.whitelist()\n") for f, *_ in calls))

	# Mọi ô chữ mà màn này không dùng tới (ghi chú, người lập, người sửa, người phụ trách, …) mang một dấu riêng: lộ ô nào là thấy ngay
	secret, used = "KHONG-DUOC-LO", {"Customer": ("name", "customer_name", "customer_group", "territory"), SI: ("name", "customer", "is_opening"),
		"GL Entry": ("name", "party_type", "party", "voucher_type", "voucher_no", "is_opening")}
	K.owe()
	for table, keep in used.items():
		cols = [x for (x,) in frappe.db.sql("SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = %s "
			"AND data_type IN ('varchar', 'text', 'longtext', 'mediumtext')", f"tab{table}") if x not in keep]
		assert {"owner", "modified_by"} < {*cols} and (table == "Customer" or "remarks" in cols), cols
		frappe.db.sql(f"UPDATE `tab{table}` SET " + ", ".join(f"`{x}` = %s" for x in cols), [secret] * len(cols))
	frappe.db.sql("UPDATE `tabSales Invoice Item` SET incoming_rate = 987654321")
	ready()
	with K.on(TODAY):
		one = [f(x) for f in (congno.get_customer_debt, congno.get_ledger) for x in of(w, "npp") + of(w, "mt")]
		seen = [congno.get_debt_list(), *one]
		text = json.dumps(seen, ensure_ascii=False)
		c("không có giá vốn, ghi chú, tên nhân viên trong bất cứ câu trả lời nào", not any(x in text for x in (secret, "987654321", "example.com"))
			and len(seen[0]["rows"]) > 5 and any(x.get("bills") for x in one) and any(x.get("rows") for x in one))
		c("chỉ có các khoá đã duyệt", keys_in(seen) == KEYS, keys_in(seen) ^ KEYS)


GROUPS = {"list": list_, "screens": screens_, "customer": customer_, "ledger": ledger_, "rights": rights_}


def main():
	for name in sys.argv[1:] or GROUPS:
		GROUPS[name](K.full_world() if name == "screens" else K.world())   # nhóm nào cũng sửa dữ liệu: dựng lại cho từng nhóm
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
