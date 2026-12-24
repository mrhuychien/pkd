"""Bộ thử lớp đọc số hệ thống cũ (pkd.api._history) và API của tab Lịch sử bán hàng (pkd.api.history).

Kỳ vọng tính từ dòng TRẦN của thế giới thử (kd_seed.expect / vòng lặp nhỏ ở đây), không gọi code đang thử.
Chạy: BC_TEST_DB=pkd_test_history python3 -B tests/test_history.py   (cần repo bc, xem kd_seed.py)
"""
import ast
import copy
import datetime
import json
import os
import random
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_history")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
from kd_seed import S, Check, seed  # noqa: E402

from bc.api import _ls_app, ls  # noqa: E402
from pkd.api import _history, history, report, utils  # noqa: E402

D = datetime.date
CHANNELS = ("npp", "mt", "dulich", "showroom", "khac")
MONEY = ("gross", "returns", "net", "qty")
c = Check()


def err(fn, *a, **k):
	try:
		fn(*a, **k)
	except Exception as e:  # noqa: BLE001
		return type(e).__name__
	return None


def plain(x):
	"""Payload bỏ hai khoá máy chủ thêm theo lượt gọi."""
	x = copy.deepcopy(x)
	for k in ("cached", "generated_at"):
		x["meta"].pop(k, None)
	return x


def setting(field, value):
	frappe.db.set_single_value("BC Settings", field, value)
	K.forget()


def of(w, customers):
	"""Thế giới chỉ còn dòng của các khách cũ nối tới `customers`."""
	w2 = copy.copy(w)
	w2.rows = [r for r in w.rows if w.links["customers"][r["customer"]] in customers]
	return w2


def rows_ok(got: dict, want: dict) -> bool:
	return set(got) == set(want) and all(K.same(got[k], want[k], MONEY, 1.0) for k in want)


# ═══ 1. Đọc mã nguồn ═════════════════════════════════════════════════════════
def source_rules():
	print("\n── mã nguồn ──")
	api = os.path.join(K.PKD_ROOT, "pkd", "api")
	users = set()
	for f in sorted(os.listdir(api)):
		if not f.endswith(".py"):
			continue
		tree = ast.parse(open(os.path.join(api, f), encoding="utf-8").read())
		for n in ast.walk(tree):
			mods = [n.module or ""] if isinstance(n, ast.ImportFrom) else [x.name for x in n.names] if isinstance(n, ast.Import) else []
			if any(m == "bc" or m.startswith("bc.") for m in mods):
				users.add(f)
	c("chỉ _history.py (và bảng ngày Tết của utils.py) nhập code của bc", users <= {"_history.py", "utils.py"}
		and "_history.py" in users, users)
	text = open(os.path.join(api, "_history.py"), encoding="utf-8").read()
	c("_history.py không đọc thẳng bảng BC Sales History*", "tabBC" not in text and "whitelist" not in text)
	tree = ast.parse(open(os.path.join(api, "history.py"), encoding="utf-8").read())
	fns = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.decorator_list]
	c("mỗi method của tab gọi _guard() trước hết", {n.name for n in fns} == {"get_overview", "get_matrix"} and all(
		ast.unparse([x for x in n.body if not (isinstance(x, ast.Expr) and isinstance(x.value, ast.Constant))][0]) == "_guard()"
		for n in fns))


# ═══ 2. Trạng thái ═══════════════════════════════════════════════════════════
class without:
	"""Giả module không nạp được (None) hoặc là bản khác."""

	def __init__(self, name, value=None):
		self.name, self.value = name, value

	def __enter__(self):
		self.old = sys.modules.get(self.name)
		self.parent, _, self.child = self.name.rpartition(".")
		self.attr = getattr(sys.modules.get(self.parent), self.child, None) if self.parent else None
		if self.parent and hasattr(sys.modules[self.parent], self.child):
			delattr(sys.modules[self.parent], self.child)
		sys.modules[self.name] = self.value
		if self.value is not None and self.parent:
			setattr(sys.modules[self.parent], self.child, self.value)
		K.forget()

	def __exit__(self, *exc):
		sys.modules[self.name] = self.old
		if self.parent and self.attr is not None:
			setattr(sys.modules[self.parent], self.child, self.attr)
		K.forget()


def states():
	print("\n── trạng thái ──")
	st = _history.status()
	c("đang dùng", (st["available"], st["in_reports"], st["reason"], st["cutover"], st["first"]) ==
		(True, True, None, "2026-04", "2023-01") and bool(st["stamp"]) and bool(st["imported_at"]), st)
	c("cờ hist: chỉ 1 mới ghép", [bool(_history.source(x)) for x in (None, "", 0, "0", 1, "1")] ==
		[False, False, False, False, True, True])
	so = _history.source(1)
	c("mốc trong payload", so.meta() == {"cutover": "2026-04", "label": "T4/2026"} and so.end == D(2026, 4, 30)
		and so.first == "2023-01")

	def off(reason, available=False):
		st = _history.status()
		o, m = history.get_overview(), history.get_matrix("khach")
		tab = [x["meta"] for x in (o, m)]
		return (st["reason"] == reason and st["available"] is available and not st["in_reports"]
			and err(history.get_matrix, "nhanvien") == err(history.get_overview, "abc") == "ValidationError"
			and _history.source(1) is None
			and (all(x["available"] and x["in_reports"] is False for x in tab) if available else
				o == m == {"meta": {"available": False, "reason": reason}}))

	with without("bc"):
		c("site không cài bc", off("chua_cai_bc"), _history.status())
	with without("bc.api._ls_app"):
		c("bc bản chưa có cổng", off("bc_cu"), _history.status())
	import types
	other = types.ModuleType("bc.api._ls_app")
	other.__dict__.update(_ls_app.__dict__, PHIEN_BAN=_history.CONTRACT + 1)   # vẫn chạy được, chỉ khác số phiên bản
	with without("bc.api._ls_app", other):
		c("bc bản khác hợp đồng", off("bc_cu"), _history.status())
	broken = types.ModuleType("bc.api._ls_app")
	broken.PHIEN_BAN = _history.CONTRACT
	broken.trang_thai = lambda: 1 / 0
	with without("bc.api._ls_app", broken):
		c("cổng hỏng: không ném lỗi", off("bc_cu"), _history.status())
	c("trở lại như cũ", _history.status()["reason"] is None and _history.source(1) is not None)
	K.switch(False)
	c("tắt \"Dùng trong báo cáo\": tab còn, báo cáo không ghép", off("dang_tat", True), _history.status())
	K.switch(True)
	setting("ls_cutover", "")
	c("chưa đặt mốc", off("chua_co_moc"), _history.status())
	setting("ls_cutover", "2020-01")
	so = _history.source(1)
	x = so.window("2025-01-01", "2025-12-31")
	c("mốc trước tháng đầu số cũ: không tháng nào được dùng, không lỗi", so.first is None and not x["used"]
		and x["gross"] == 0 and so.months("2025-01-01", "2025-12-31") == {} and so.spans() == {}, x)
	setting("ls_cutover", "2026-04")
	frappe.db.sql("RENAME TABLE `tabBC Sales History` TO `tabBC Sales History X`")
	K.forget()
	c("chưa migrate: thiếu bảng", off("chua_migrate"), _history.status())
	frappe.db.sql("RENAME TABLE `tabBC Sales History X` TO `tabBC Sales History`")
	K.forget()
	c("không trạng thái nào ghi Error Log", not frappe.LOGGED, frappe.LOGGED[:1])


# ═══ 3. Cửa sổ, từng tháng ═══════════════════════════════════════════════════
def windows(w):
	print("\n── cửa sổ ngày ──")
	so = _history.source(1)
	x = so.window("2025-05-01", "2026-04-30")
	e = K.expect(w, "2025-05-01", "2026-04-30", live=False)
	c("dấu của pkd: bán ra dương, trả về ÂM, net = cộng thẳng", K.same(x, e, MONEY) and x["gross"] > 0 > x["returns"]
		and abs(x["gross"] + x["returns"] - x["net"]) <= 1, x)
	q = [(a, b, (y["used"], y["ok"], y["q"], y["gap"])) for a, b, y in ((a, b, so.window(a, b)) for a, b in (
		("2025-05-01", "2026-04-30"), ("2025-05-01", "2025-12-24"), ("2026-05-01", "2026-12-24"), ("2026-04-01", "2026-05-31"),
		("2022-11-01", "2023-01-31")))]
	c("dùng / đem so được / ước / hở", [y[2] for y in q] == [(True, True, "exact", []), (True, False, "est", []),
		(False, True, "exact", []), (True, True, "exact", []), (True, False, "exact", ["2022-11", "2022-12"])], q)
	r = random.Random(20261224)
	linked = sorted({x for x in w.links["customers"].values() if x})
	bad = []
	for i in range(90):
		a = D(2022, 12, 1) + datetime.timedelta(days=r.randrange(1400))
		b = a + datetime.timedelta(days=r.randrange(400))
		if i % 2:
			a = a.replace(day=1)
		kw = {"by": r.choice((None, "channel", "customer", "item", "kind", "province")), "mode": r.choice(("old", "current")),
			"channel": r.choice((None, "npp", "mt", "khac")), "kind": r.choice((None, None, "tet", "other"))}
		who = r.choice((None, None, r.sample(linked, 4)))
		x = so.window(a, b, customers=who, **kw)
		e = K.expect(of(w, set(who)) if who else w, a, b, live=False, **kw)
		if not (rows_ok(x["rows"], e) if kw["by"] else K.same(x, e, MONEY)):
			bad.append((a, b, kw, who))
	c("90 cửa sổ ngẫu nhiên khớp dòng trần", not bad, bad[:2])
	x = so.window("2025-05-01", "2026-04-30", by="customer")["rows"]
	c("nhãn của dòng khách: tên, đã nối chưa", all(v["linked"] is (not k.startswith("ls:")) and v["customer_name"]
		for k, v in x.items()) and any(k.startswith("ls:") for k in x))
	x = so.window("2025-05-01", "2026-04-30", by="item")["rows"]
	c("nhãn của dòng hàng", all(v["item_name"] and v["item_code"] for v in x.values()) and bool(x))
	x = so.window("2025-05-01", "2026-04-30", by="group")["rows"]
	c("nhóm hàng đang dùng", {"Hàng Tết", "Hàng truyền thống"} <= set(x), list(x))
	with K.second_tet_group(w, "MH02", "MH12") as group:
		so, bad = _history.source(1), []
		for ch, mode in ((None, "old"), ("npp", "old"), ("mt", "current")):
			for kind in ("tet", "traditional", "other"):
				kw = {"kind": kind, "channel": ch, "mode": mode}
				e = K.expect(w, "2025-05-01", "2026-04-30", live=False, **kw)
				if not K.same(so.window("2025-05-01", "2026-04-30", **kw), e, MONEY) or not K.near(
						sum(v["net"] for v in so.months("2025-05-01", "2026-04-30", **kw).values()), e["net"], 3):
					bad.append(kw)
		c("hai nhóm hàng Tết: số cũ gọi hàng Tết theo cùng quy ước với hoá đơn", not bad and so.window("2025-05-01", "2026-04-30", by="group",
			kind="tet")["rows"][group]["gross"] > 0, bad)
	so = _history.source(1)

	print("\n── từng tháng trọn ──")
	x = so.months("2025-04-10", "2025-08-20")
	c("chỉ tháng nằm trọn trong khoảng", list(x) == ["2025-05", "2025-06", "2025-07"], list(x))
	c("khoảng không có tháng trọn", so.months("2025-04-10", "2025-05-20") == {} == so.months("2025-04-10", "2025-04-20", by="channel"))
	c("một tháng đúng", list(so.months("2025-02-01", "2025-02-28")) == ["2025-02"])
	bad = []
	for _i in range(40):
		t1 = D(2022, 11, 1) + datetime.timedelta(days=r.randrange(1200))
		t2 = t1 + datetime.timedelta(days=r.randrange(20, 500))
		kw = {"by": r.choice((None, "channel", "customer", "kind")), "mode": r.choice(("old", "current")),
			"channel": r.choice((None, "npp", "dulich"))}
		x, want, d = so.months(t1, t2, **kw), {}, t1.replace(day=1)
		while d <= t2:
			end = (d.replace(day=28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1)
			if d >= t1 and end <= t2:
				e = K.expect(w, d, end, live=False, **kw)
				for k, v in (e if kw["by"] else {None: e}).items():
					if any(v.values()):
						want.setdefault(k, {})[d.strftime("%Y-%m")] = v
			d = end + datetime.timedelta(days=1)
		x = x if kw["by"] else ({None: x} if x else {})
		if not (set(x) == set(want) and all(rows_ok(x[k], want[k]) for k in want)):
			bad.append((t1, t2, kw))
	c("40 khoảng tháng ngẫu nhiên khớp dòng trần", not bad, bad[:2])


# ═══ 4. Cặp kỳ so sánh ═══════════════════════════════════════════════════════
def pairs():
	print("\n── cặp kỳ ──")
	def p(a, b, pa, pb=None):
		x = _history.source(1).pair(a, b, pa, pb)
		return x and (str(x["start"]), str(x["end"]), str(x["prev_start"]), str(x["prev_end"]), x["label"], x["closed"])

	with K.on("2026-12-24"):
		c("năm tài chính đang chạy: hết tháng đã trọn", p("2026-05-01", "2026-12-24", "2025-05-01") ==
			("2026-05-01", "2026-11-30", "2025-05-01", "2025-11-30", "hết T11", True), p("2026-05-01", "2026-12-24", "2025-05-01"))
		c("ngày cuối tháng: cùng kỳ", p("2026-05-01", "2026-12-31", "2025-05-01") ==
			("2026-05-01", "2026-12-31", "2025-05-01", "2025-12-31", "cùng kỳ", False))
		c("hai kỳ cùng thuộc số cũ, đủ tháng", p("2025-05-01", "2026-04-30", "2024-05-01") ==
			("2025-05-01", "2026-04-30", "2024-05-01", "2025-04-30", "cùng kỳ", False))
		c("tháng đầu năm tài chính: không cặp nào", p("2026-05-01", "2026-05-20", "2025-05-01") is None)
		c("hai kỳ cùng thuộc ERPNext: theo ngày", p("2027-05-01", "2027-07-14", "2026-05-01") ==
			("2027-05-01", "2027-07-14", "2026-05-01", "2026-07-14", "cùng kỳ", False))
		c("kỳ trước rơi vào trước tháng đầu số cũ: không cặp nào", p("2023-05-01", "2024-04-30", "2022-05-01") is None)
		c("kỳ này dừng giữa một tháng số cũ, kỳ trước đủ tháng: vẫn phải lùi về tháng trọn", p("2025-05-01", "2026-04-15",
			"2024-05-01", "2025-04-30") == ("2025-05-01", "2026-03-31", "2024-05-01", "2025-03-31", "hết T3", True),
			p("2025-05-01", "2026-04-15", "2024-05-01", "2025-04-30"))
		c("cuối tháng 2 năm thường ↔ cuối tháng 2 năm nhuận", p("2024-05-01", "2025-02-28", "2023-05-01") ==
			("2024-05-01", "2025-02-28", "2023-05-01", "2024-02-29", "cùng kỳ", False), p("2024-05-01", "2025-02-28", "2023-05-01"))
		c("kỳ trước truyền tường minh", p("2026-11-01", "2026-11-30", "2025-11-01", "2025-11-30") ==
			("2026-11-01", "2026-11-30", "2025-11-01", "2025-11-30", "cùng kỳ", False))
	c("các tháng trọn của một khoảng", [_history.whole_months(*x) for x in (("2025-05-01", "2026-04-30"), ("2025-05-02", "2025-07-30"),
		("2025-05-02", "2025-06-29"), ("2024-02-01", "2024-02-29"))] == [(D(2025, 5, 1), D(2026, 4, 30)), (D(2025, 6, 1), D(2025, 6, 30)),
		None, (D(2024, 2, 1), D(2024, 2, 29))])
	c("ngày này năm trước", [str(_history.year_before(x)) for x in ("2026-12-24", "2025-02-28", "2024-02-29", "2026-04-30")] ==
		["2025-12-24", "2024-02-29", "2023-02-28", "2025-04-30"])
	c("tháng trong tên", (_history.month_label("2026-04"), _history.month_label(D(2025, 12, 1))) == ("T4/2026", "T12/2025"))
	c("% tăng: nền dưới 1 triệu hay âm → không có", [_history.growth(*x) for x in ((150, 100), (3e6, 2e6), (1e6, 2e6),
		(5e6, -4e6), (5e6, None), (5e6, 0))] == [None, 50.0, -50.0, None, None, None], _history.growth(3e6, 2e6))
	c("đã đạt bao nhiêu %: nền dưới 1 triệu → không có", [_history.reached(*x) for x in ((5e5, 999_999), (5e5, 1e6), (0, 2e6), (5, None))]
		== [None, 50.0, 0.0, None])
	c("chưa xét tăng / giảm: cả tháng một luật", [_history.source(1).unsettled(x) for x in ("2026-10-01", "2026-10-31", "2026-11-01", "2026-12-24")]
		== [True, True, False, False])
	c("12 tháng lịch", _history.twelve_months("2026-12-24") == (D(2026, 1, 1), D(2026, 12, 24), 358)
		and _history.twelve_months("2026-02-28")[0] == D(2025, 3, 1) and _history.twelve_months("2027-01-31")[0] == D(2026, 2, 1))


# ═══ 5. Khách, tháng tham chiếu ══════════════════════════════════════════════
def customers_and_months(w):
	print("\n── khách, tháng tham chiếu ──")
	so = _history.source(1)
	want = {}
	for r in w.rows:
		k = w.links["customers"][r["customer"]]
		if k and r["sales"] > 0 and w.first <= r["month"] <= w.cutover:
			a, b = want.get(k, (r["month"], r["month"]))
			want[k] = (min(a, r["month"]), max(b, r["month"]))
	x = so.spans()
	c("tháng mua đầu / cuối: ngày đầu tháng đầu → ngày cuối tháng cuối", {k: (a.strftime("%Y-%m"), b.strftime("%Y-%m"))
		for k, (a, b) in x.items()} == want and all(a.day == 1 and (b + datetime.timedelta(days=1)).day == 1
		for a, b in x.values()) and len(x) > 5)
	with K.on("2026-12-24"):
		so = _history.source(1)
		for ch in (None, "mt"):
			r = so.month_ref(2026, 12, ch)
			e = K.expect(w, "2025-12-01", "2025-12-31", channel=ch, live=False)
			c(f"tháng 12/2026 ({ch or 'mọi kênh'}): cả T12/2025 làm tham chiếu", r["this"] is None and not r["gap"]
				and r["prev"]["label"] == "T12/2025" and not r["prev"]["mixed"] and K.same(r["prev"], e), r)
		r = so.month_ref(2026, 3)
		c("tháng thuộc số cũ: có cả hai vế", r["this"]["label"] == "T3/2026" and r["prev"]["label"] == "T3/2025"
			and K.same(r["this"], K.expect(w, "2026-03-01", "2026-03-31")) and K.same(r["prev"], K.expect(w, "2025-03-01", "2025-03-31")))
	with K.on("2027-02-20"):
		r = _history.source(1).month_ref(2027, 2)
		c("trả về mang dấu âm", r["prev"]["returns"] <= 0 < r["prev"]["gross"])
	with K.on("2027-07-02"):
		r = _history.source(1).month_ref(2027, 7)
		c("cùng tháng năm trước đã ở ERPNext: không có tham chiếu", r == {"this": None, "prev": None, "gap": False}, r)


# ═══ 6. Nhớ tạm, ghép hỏng ═══════════════════════════════════════════════════
def caching():
	print("\n── nhớ tạm ──")
	K.forget()
	so = _history.source(1)
	args = {"start": "2025-05-01", "end": "2026-04-30", "by": "customer"}
	a = so.window(**args)
	n = len(frappe.db.queries)
	b = so.window(**args)
	a["rows"].clear()
	c("đọc lại không chạy SQL, người gọi sửa kết quả không hỏng bản nhớ", len(frappe.db.queries) == n and bool(b["rows"])
		and bool(so.window(**args)["rows"]))
	other = _history.source(1)
	n = len(frappe.db.queries)
	c("lượt gọi sau lấy từ Redis", other.window(**args) == b and len(frappe.db.queries) == n)
	c("khoá có tiền tố riêng", any("pkd:history:" in str(k) for k in frappe.cache().store))
	m = so.months("2025-05-01", "2026-04-30")
	c("by=None giữ được qua Redis", _history.source(1).months("2025-05-01", "2026-04-30") == m and len(m) == 12)
	name = frappe.db.sql("SELECT name FROM `tabBC Sales History` WHERE period BETWEEN '2025-06-01' AND '2025-06-30' AND sales > 0 LIMIT 1")[0][0]
	before = so.window("2025-06-01", "2025-06-30")["gross"]
	frappe.db.sql("UPDATE `tabBC Sales History` SET sales = sales + 7000000 WHERE name = %s", (name,))
	info = json.loads(frappe.db.get_single_value("BC Settings", "ls_info"))
	frappe.db.set_single_value("BC Settings", "ls_info", json.dumps({**info, "at": "2026-12-01 08:00:00"}))   # như bộ nạp của bc
	new = _history.source(1)
	c("nạp lại số cũ → dấu đổi → số mới ngay", new._stamp != so._stamp
		and new.window("2025-06-01", "2025-06-30")["gross"] == before + 7_000_000, (new._stamp, so._stamp))
	frappe.db.sql("UPDATE `tabBC Sales History` SET sales = sales - 7000000 WHERE name = %s", (name,))
	K.forget()


def regrouped(w):
	"""Số cũ gán theo nhóm khách, nhóm hàng, kênh ĐANG DÙNG: đổi một trong các thứ đó khi cache còn nóng thì lượt gọi sau ra số mới."""
	print("\n── đổi nhóm khi đang nhớ ──")
	customers = {x for x in w.links["customers"].values() if x}
	groups = utils.channel_map()
	moved = next(k for k in customers if groups.get(w.customer_group.get(k)) == "npp" and k in _history.source(1).spans())
	item = next(x for x in w.links["items"].values() if x and w.item_group.get(x) == "Hàng truyền thống")
	below = next(g for g, k in groups.items() if k == "mt" and g != K.SETTINGS["kenh_mt"])
	mt = {"channel": "mt", "mode": "current", "by": "customer"}

	def channel_setting(field, value):
		frappe.db.set_single_value("PKD Settings", field, value)
		utils.clear_channel_cache()   # như PKDSettings.on_update

	for name, do, undo, args in (
			("nhóm của một khách", lambda: frappe.db.set_value("Customer", moved, "customer_group", below),
				lambda: frappe.db.set_value("Customer", moved, "customer_group", w.customer_group[moved]), mt),
			("tên của một khách", lambda: frappe.db.set_value("Customer", moved, "customer_name", "Tên khác (thử)"),
				lambda: frappe.db.set_value("Customer", moved, "customer_name", w.customer_name[moved]), {"by": "customer"}),
			("nhóm của một mã hàng", lambda: frappe.db.set_value("Item", item, "item_group", "Hàng Tết"),
				lambda: frappe.db.set_value("Item", item, "item_group", "Hàng truyền thống"), {"kind": "tet", "by": "item"}),
			("nhóm gốc của kênh MT", lambda: channel_setting("kenh_mt", "Khách lẻ"),
				lambda: channel_setting("kenh_mt", K.SETTINGS["kenh_mt"]), mt),
			("nhóm gốc của kênh Du lịch, theo kênh ghi ở số cũ", lambda: channel_setting("kenh_dulich", "Khách lẻ"),
				lambda: channel_setting("kenh_dulich", K.SETTINGS["kenh_dulich"]), {"by": "channel"})):
		def read():
			return _history.source(1).window("2025-05-01", "2026-04-30", **args)
		K.forget()
		old = read()
		do()
		warm = read()
		K.forget()
		cold = read()
		undo()
		c(f"đổi {name}: số mới ngay, y như khi chưa nhớ gì; đổi lại thì về như cũ", warm == cold != old and read() == old)
	K.forget()


def failures(w):
	print("\n── ghép hỏng ──")
	seen = []

	def build(so):
		seen.append(so)
		if so is not None:
			secret = next(iter(so.window("2025-05-01", "2026-04-30", by="customer")["rows"].values()))["customer_name"]
			raise RuntimeError(f"hỏng ở khách {secret}")
		return {"ok": 1}

	n = len(frappe.LOGGED)
	c("ghép hỏng: báo cáo chạy lại không có số cũ", _history.with_history(1, build) == {"ok": 1}
		and [x is None for x in seen] == [False, True])
	log = frappe.LOGGED[n:]
	names = [x["name"] for x in w.fixture["customers"]]
	c("ghi đúng một Error Log, không mang tên khách cũ", len(log) == 1 and "RuntimeError" in str(log)
		and "test_history.py" in str(log) and not any(x in str(log) for x in names), log)
	c("không xin ghép: không đụng tới số cũ", _history.with_history(None, lambda so: so) is None and len(frappe.LOGGED) == n + 1)

	def refuse(so):
		frappe.throw("tham số sai")

	def deny(so):
		raise frappe.PermissionError("không có quyền")

	c("lỗi nghiệp vụ / quyền đi thẳng ra ngoài, không ghi log", err(_history.with_history, 1, refuse) == "ValidationError"
		and err(_history.with_history, 1, deny) == "PermissionError" and len(frappe.LOGGED) == n + 1)

	def broken(so):
		raise ValueError("tháng abc" if so is None else f"hỏng ở khách {names[0]}")

	try:
		_history.with_history(1, broken)
	except ValueError as e:
		x = e
	c("không có số cũ cũng hỏng: ra đúng lỗi của báo cáo, không đổ cho số cũ, không kéo theo tên khách", str(x) == "tháng abc"
		and x.__context__ is None and len(frappe.LOGGED) == n + 1, frappe.LOGGED[n + 1:])

	def both(so):
		raise ValueError("tháng abc") if so is None else KeyError(names[0])

	c("hỏng vì số cũ rồi hỏng tiếp vì lý do khác: ra lỗi của báo cáo, vẫn ghi lại lỗi của số cũ", err(_history.with_history, 1, both) == "ValueError"
		and len(frappe.LOGGED) == n + 2 and "KeyError" in str(frappe.LOGGED[-1]) and names[0] not in str(frappe.LOGGED[-1]), frappe.LOGGED[n + 1:])
	real = _ls_app.cua_so

	def boom(*a, **k):
		raise RuntimeError(f"hỏng ở khách {names[0]}")

	_ls_app.cua_so = boom
	K.forget()
	try:
		report.get_business_report("2023-2024", None, 1)   # năm tài chính chỉ có ở hệ thống cũ
	except frappe.ValidationError as e:
		x = e
	finally:
		_ls_app.cua_so = real
	log = frappe.LOGGED[n + 2:]
	c("đang xem năm chỉ có ở hệ thống cũ mà đọc hỏng: báo chưa đọc được, không báo năm không tồn tại; lỗi gốc vào Error Log qua hàng đợi "
		"(request ném lỗi thì dòng ghi thẳng bị rollback)", "Chưa đọc được số hệ thống cũ" in str(x) and len(log) == 1 and "RuntimeError" in str(log)
		and log[0][1].get("defer_insert") is True and names[0] not in str(log), (x, log))
	c("ghép hỏng mà báo cáo vẫn chạy: ghi thẳng", not frappe.LOGGED[n][1].get("defer_insert"))
	del frappe.LOGGED[n + 2:]
	real = _ls_app.tong_quan

	_ls_app.tong_quan = boom
	try:
		x = history.get_overview()
	finally:
		_ls_app.tong_quan = real
	c("tab: đọc hỏng → lý do \"loi\", có Error Log không mang tên khách", x == {"meta": {"available": False, "reason": "loi"}}
		and len(frappe.LOGGED) == n + 3 and names[0] not in str(frappe.LOGGED[-1]), x)
	del frappe.LOGGED[n:]


# ═══ 7. API của tab ══════════════════════════════════════════════════════════
def tab_api():
	print("\n── API của tab ──")
	K.login("viewer@example.com", ["BC Viewer"])
	base = {("tq", k): plain(ls.get_overview(k, 1)) for k in ("", *CHANNELS)}
	base.update({(d, k): plain(ls.get_matrix(d, k, 1)) for d in ("khach", "hang", "tinh") for k in ("", "npp", "khac")})
	c("người chỉ có vai của bc không gọi được API của pkd", err(history.get_overview) == "PermissionError"
		and err(history.get_matrix, "khach") == "PermissionError")
	K.login(K.USER)
	c("người Phòng Kinh doanh không cần vai của bc", err(ls.get_overview) == "PermissionError" and err(history.get_overview) is None)
	bad = []
	for (d, k), want in base.items():
		got = plain(history.get_overview(k, 1) if d == "tq" else history.get_matrix(d, k, 1))
		if got["meta"].pop("in_reports", None) is not True or got != want:
			bad.append((d, k))
	c("mọi kênh, mọi bảng: đúng payload của bc + meta.in_reports", not bad, bad)
	c("tham số sai bị chặn", [err(history.get_overview, "abc"), err(history.get_matrix, "nhanvien"), err(history.get_matrix, "khach", "abc"),
		err(history.get_matrix, None)] == ["ValidationError"] * 4)
	c("tham số rỗng / chuỗi như trình duyệt gửi", plain(history.get_overview("", "0"))["meta"]["channel"] in (None, "")
		and history.get_matrix("tinh", "", "")["meta"]["dim"] == "tinh")
	setting("hidden_sections", "lich-su")
	c("mảng ẩn của bc không áp cho cổng /kd", history.get_overview()["meta"]["available"] is True)
	setting("hidden_sections", "")
	n = len(frappe.db.queries)
	history.get_overview(None, 1)
	history.get_matrix("khach", None, 1)
	so = _history.source(1)
	so.pair("2026-05-01", "2026-10-27", "2025-05-01")
	so.spans()
	q = frappe.db.queries[n:]
	c("chỉ đọc", bool(q) and all(str(x).lstrip(" \t\n(").lower().startswith("select") for x in q))
	K.login("khach@example.com", [])
	c("không có vai nào: bị chặn", err(history.get_overview) == "PermissionError")
	K.login(K.USER)


def main():
	source_rules()
	w = K.world()
	states()
	windows(w)
	pairs()
	customers_and_months(w)
	caching()
	regrouped(w)
	failures(w)
	tab_api()
	frappe.db.sql("DELETE FROM `tabBC Sales History`")
	K.forget()
	c("bảng số trống: chưa nạp", history.get_overview() == {"meta": {"available": False, "reason": "chua_nap"}}
		and _history.source(1) is None)
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
