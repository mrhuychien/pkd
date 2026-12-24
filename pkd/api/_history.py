# -*- coding: utf-8 -*-
"""pkd.api._history — số bán hàng của HỆ THỐNG CŨ (trước ERPNext) cho các báo cáo /kd.

NƠI DUY NHẤT của pkd nói chuyện với app bc về việc này. Số cũ chỉ nạp một lần, ở bc (`/bc#/nap-lich-su`); pkd đọc qua
cổng `bc.api._ls_app` nên hai cổng luôn ra cùng con số. Đọc MỀM: site chưa cài bc, bc bản cũ, chưa nạp, quản trị tắt
"Dùng trong báo cáo", hay lỗi bất kỳ → source() trả None và báo cáo chạy đúng như chưa từng có số cũ.

Cách một báo cáo dùng:
	def get_x(…, hist=None):
		_guard()
		return with_history(hist, lambda so: _x(…, so))      # so = History | None
- `hist=1` do giao diện mới gửi (lib/api.js). Không gửi (tab trình duyệt mở từ trước, app khác gọi) → payload y như
  trước khi có số cũ: giao diện cũ không biết đọc các khoá mới.
- SQL hoá đơn của báo cáo giữ nguyên, số cũ CỘNG THÊM sau: tháng ≤ mốc = số cũ + hoá đơn của tháng đó (hai hệ thống
  không ghi trùng nhau), tháng > mốc = chỉ hoá đơn. Ghép thì ghép CẢ HAI vế đem so.
- Số cũ chỉ có theo THÁNG. Cửa sổ cắt ngang một tháng số cũ là số ước theo tỷ lệ ngày ("est"), không bao giờ được sinh
  ra %; muốn so thì lấy pair() — cặp kỳ thật sự so được.

Dấu của số theo pkd: gross = bán ra (dương), returns = trả về (ÂM), net = gross + returns; tiền trước VAT. qty = số HỘP
đã trừ trả — không so được với "thùng" của pkd (cộng dòng hoá đơn có đơn vị Thùng/Box).
Kênh: mode="old" theo nhóm khách ghi ở hệ thống cũ (↔ si.customer_group trên hoá đơn: bảng tổng theo kênh);
mode="current" theo nhóm HIỆN TẠI của khách (↔ danh sách khách của một kênh: bảng từng khách).
Khách / mã cũ CHƯA nối với bản ghi đang dùng có khoá "ls:…", đổi sau mỗi lần nạp: không lưu, không đưa vào đường dẫn,
không mở được trang khách. Tên khách cũ là dữ liệu riêng: không ghi vào log, Error Log, thông báo lỗi.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import traceback

import frappe
from frappe import _
from frappe.utils import add_days, add_months, cint, flt, get_first_day, get_last_day, getdate, nowdate

from pkd.api.utils import channel_map, growth_pct, pct, tet_item_groups

CONTRACT = 2                   # phiên bản hợp đồng của bc.api._ls_app mà file này viết theo
CACHE_PREFIX = "pkd:history:"
CACHE_SECONDS = 600
MIN_BASE_VND = 1_000_000       # nền nhỏ hơn mức này không tính % (tránh hàng chục nghìn %)


# ─── Cổng của bc ─────────────────────────────────────────────────────────────
def _gate():
	"""(module bc.api._ls_app, None) hoặc (None, lý do): "chua_cai_bc" | "bc_cu" (bản chưa có cổng / khác hợp đồng)."""
	try:
		import bc  # noqa: F401
	except Exception:
		return None, "chua_cai_bc"
	try:
		from bc.api import _ls_app
	except Exception:
		return None, "bc_cu"
	return (_ls_app, None) if getattr(_ls_app, "PHIEN_BAN", None) == CONTRACT else (None, "bc_cu")


def status() -> dict:
	"""Trạng thái số cũ, không bao giờ ném lỗi:

	{available: xem được tab Lịch sử bán hàng, in_reports: được ghép vào báo cáo, reason: vì sao chưa (None = đang ghép) —
	"chua_cai_bc" | "bc_cu" | "chua_migrate" (gồm cả bench nhiều site mà site này không cài bc) | "chua_nap" | "chua_co_moc"
	| "dang_tat", cutover / first "YYYY-MM", imported_at, stamp}"""
	out = {"available": False, "in_reports": False, "reason": None, "cutover": None, "first": None, "imported_at": None,
		"stamp": ""}
	gate, reason = _gate()
	if gate is None:
		return {**out, "reason": reason}
	try:
		st = gate.trang_thai()
	except Exception:
		return {**out, "reason": "bc_cu"}
	return {"available": bool(st["available"]), "in_reports": bool(st["in_reports"]), "reason": st["ly_do"],
		"cutover": st["cutover"], "first": st["first"], "imported_at": st["imported_at"], "stamp": st["stamp"]}


def source(hist=1):
	"""History khi báo cáo được ghép số cũ (hist = 1 và "Dùng trong báo cáo" đang bật), không thì None."""
	if not cint(hist):
		return None
	st = status()
	return History(_gate()[0], st) if st["in_reports"] else None


def forget_channels() -> None:
	"""utils.channel_map() vừa đọc lại bản đồ nhóm khách → kênh: bảo bc đọc lại bản đồ của nó theo (bc nhớ riêng 10 phút)."""
	gate, _reason = _gate()
	if gate:
		gate.quen_kenh()


def _log(e: Exception, title: str, later: bool = False) -> None:
	"""Ghi Error Log: chỉ loại lỗi + các dòng code. Chữ của lỗi và biến cục bộ (log_error tự lấy) có thể mang tên khách cũ.
	later: request sắp ném lỗi — Frappe rollback cả dòng Error Log vừa ghi, nên đưa vào hàng đợi ghi sau."""
	frappe.log_error(title=title, message="\n".join([type(e).__name__,
		*(f"{f.filename}:{f.lineno} {f.name}" for f in traceback.extract_tb(e.__traceback__))]), defer_insert=later)


def tab(read) -> dict:
	"""Payload của tab Lịch sử bán hàng: read(cổng của bc) + meta.in_reports. Chưa xem được → chỉ {"meta": {"available":
	False, "reason"}} (reason "loi": đọc hỏng, xem Error Log — frappe.call của trang web không báo lỗi 500 nên không ném).
	Tab xem được cả khi quản trị tắt "Dùng trong báo cáo"."""
	st = status()
	if not st["available"]:
		return {"meta": {"available": False, "reason": st["reason"]}}
	try:
		out = read(_gate()[0])
	except (frappe.ValidationError, frappe.PermissionError):
		raise
	except Exception as e:
		_log(e, "pkd: đọc số hệ thống cũ lỗi (tab Lịch sử bán hàng)")
		return {"meta": {"available": False, "reason": "loi"}}
	return {**out, "meta": {**out["meta"], "in_reports": st["in_reports"]}}


def with_history(hist, build):
	"""build(so) với so = source(hist). Phần số cũ hỏng giữa chừng → ghi Error Log rồi dựng lại KHÔNG có số cũ: báo cáo
	của hoá đơn ERPNext không bao giờ chết vì phần tham chiếu. Lỗi nghiệp vụ (tham số sai, thiếu quyền) giữ nguyên."""
	so = source(hist)
	if so is None:
		return build(None)
	try:
		return build(so)
	except (frappe.ValidationError, frappe.PermissionError):
		raise
	except Exception as e:
		failed = e
	title = "pkd: ghép số hệ thống cũ lỗi, báo cáo chạy không có số cũ"
	try:
		out = build(None)
	except Exception as e:
		if type(e) is not type(failed):   # hỏng y như vậy cả khi không có số cũ = tham số sai, không phải do số cũ: không ghi log
			_log(failed, title, later=True)
			if isinstance(e, frappe.ValidationError):   # kỳ chỉ có ở hệ thống cũ: đừng báo là kỳ đó không tồn tại
				frappe.clear_last_message()
				frappe.throw(_("Chưa đọc được số hệ thống cũ nên chưa xem được kỳ này. Thử lại sau ít phút."))
		raise
	_log(failed, title)
	return out


# ─── Số cũ ───────────────────────────────────────────────────────────────────
def _money(v: dict) -> dict:
	"""Năm số của bc → bốn số theo dấu của pkd."""
	return {"gross": flt(v["sales"]), "returns": -flt(v["returns"]), "net": flt(v["net"]), "qty": flt(v["qty"])}


def zero() -> dict:
	return {"gross": 0.0, "returns": 0.0, "net": 0.0, "qty": 0.0}


def growth(cur, prev):
	"""% tăng trưởng, None khi kỳ trước dưới MIN_BASE_VND (kể cả âm: file cũ có dòng trả ghi ngược dấu)."""
	return growth_pct(cur, prev) if flt(prev) >= MIN_BASE_VND else None


def reached(cur, whole):
	"""`cur` (đến nay) bằng bao nhiêu % của số cả kỳ `whole`; None khi nền dưới MIN_BASE_VND."""
	return pct(cur, whole) if flt(whole) >= MIN_BASE_VND else None


def month_label(m) -> str:
	""""2026-04" / date → "T4/2026"."""
	m = m if isinstance(m, str) else m.strftime("%Y-%m")
	return f"T{int(m[5:7])}/{m[:4]}"


def span_label(start, end) -> str:
	"""Các tháng từ start đến end: "T9–T11/2026"; qua năm "T11/2025–T1/2026"; một tháng "T11/2026"."""
	start, end = getdate(start), getdate(end)
	if (start.year, start.month) == (end.year, end.month):
		return month_label(end)
	return f"{f'T{start.month}' if start.year == end.year else month_label(start)}–{month_label(end)}"


def old_only(key) -> bool:
	"""Khoá khách / mã hàng CHỈ có ở hệ thống cũ (chưa nối với bản ghi đang dùng)."""
	return str(key or "").startswith("ls:")


def of_roster(rows: dict, names) -> dict:
	"""{khoá khách: …} của một kênh → khách có trong danh sách `names` + khách cũ chưa nối. Dùng cho bảng theo danh sách khách
	hiện tại: khách đã ngừng dùng bị loại ở số cũ như ở hoá đơn."""
	names = set(names)
	return {k: v for k, v in rows.items() if k in names or old_only(k)}


def plus_old(invoices: dict, rows: dict, field="net") -> dict:
	"""{khoá: số trên hoá đơn} cộng số cũ của cùng khoá (rows của window() / rows())."""
	out = dict(invoices)
	for k, v in rows.items():
		out[k] = flt(out.get(k)) + v[field]
	return out


def lifetime(span, first, last) -> tuple:
	"""(ngày mua đầu, ngày mua cuối) tính cả hệ thống cũ: span = spans().get(khách), first / last = theo hoá đơn (None = chưa có)."""
	days = [getdate(x) for x in (first, last) if x]
	days += span or ()
	return (min(days), max(days)) if days else (None, None)


def came_back(span, first_buy, lost_days) -> bool:
	"""Khách cũ MUA LẠI: lần mua ERPNext đầu tiên cách tháng mua cuối ở hệ thống cũ quá `lost_days` ngày (ngưỡng "Mất") — khác với
	khách mua đều, chỉ là chuyển từ hệ thống cũ sang ERPNext. first_buy: ngày hoá đơn BÁN đầu tiên — trả hàng cũ hay hoá đơn đầu kỳ
	(công nợ chuyển sang) không phải mua lại."""
	return bool(span and first_buy) and (getdate(first_buy) - span[1]).days > lost_days


def pair_meta(pair: dict) -> dict:
	"""Cặp kỳ của History.pair() → payload."""
	return {"label": pair["label"], "closed": pair["closed"], **{k: str(pair[k]) for k in ("start", "end", "prev_start", "prev_end")}}


def is_month_end(d) -> bool:
	d = getdate(d)
	return d == getdate(get_last_day(d))


def year_before(d):
	"""Ngày này năm trước; ngày cuối tháng → ngày cuối tháng (28/02/2025 → 29/02/2024)."""
	d = getdate(d)
	x = getdate(add_months(d, -12))
	return getdate(get_last_day(x)) if is_month_end(d) else x


def whole_months(start, end) -> tuple | None:
	"""(ngày đầu, ngày cuối) của các tháng nằm TRỌN trong [start, end]; None khi không có tháng nào."""
	start, end = getdate(start), getdate(end)
	a = start if start.day == 1 else getdate(get_first_day(add_months(start, 1)))
	b = end if is_month_end(end) else getdate(get_first_day(end)) - datetime.timedelta(days=1)
	return (a, b) if a <= b else None


def twelve_months(today) -> tuple:
	"""12 tháng gần nhất tính bằng THÁNG LỊCH: (ngày 1 của tháng −11, hôm nay, số ngày). Không dùng "hôm nay − 12 tháng":
	mốc đó cắt ngang một tháng, mà số cũ chỉ có cả tháng."""
	today = getdate(today)
	start = getdate(get_first_day(add_months(today, -11)))
	return start, today, (today - start).days + 1


class History:
	"""Số cũ dùng được trong báo cáo. Mọi hàm đọc qua cổng của bc, nhớ lại CACHE_SECONDS theo (dấu số cũ, hôm nay, tham số)."""

	def __init__(self, gate, st: dict):
		self._gate = gate
		self._stamp = [st["stamp"], channel_map()]      # đổi nhóm một khách, một mã hàng hay cấu hình kênh → khoá cache khác
		self._memo: dict = {}
		self._tet: list | None = None
		self.cutover = st["cutover"]                    # tháng cuối của số cũ, "YYYY-MM"
		self.first = st["first"]                        # tháng đầu số cũ được dùng, None khi không tháng nào
		self.end = getdate(get_last_day(f"{self.cutover}-01"))

	def _cached(self, name: str, args, fn):
		key = CACHE_PREFIX + hashlib.sha1(json.dumps([CONTRACT, self._stamp, nowdate(), name, args], sort_keys=True,
			ensure_ascii=False, default=str).encode()).hexdigest()
		if key not in self._memo:
			hit = frappe.cache().get_value(key, expires=True)
			if hit is None:
				hit = fn()
				frappe.cache().set_value(key, hit, expires_in_sec=CACHE_SECONDS)
			self._memo[key] = hit
		return self._memo[key]

	def _coverage(self) -> dict:
		return self._cached("coverage", None, self._gate.do_phu)

	def _tet_groups(self, kind, by) -> list | None:
		"""Nhóm hàng Tết theo quy ước của pkd (utils.tet_item_groups), để số cũ lọc hay gom theo loại hàng dùng cùng quy ước với hoá
		đơn — bc chỉ có MỘT nhóm. None khi không đụng tới loại hàng."""
		if kind is None and by != "kind":
			return None
		if self._tet is None:
			self._tet = sorted(tet_item_groups())
		return self._tet

	# ── Cửa sổ ngày ──────────────────────────────────────────────────────────
	def window(self, start, end, by=None, kind=None, channel=None, mode="old", customers=None, tet=None) -> dict:
		"""CHỈ số cũ của [start, end]: {gross, returns, net, qty, rows: {khoá: bốn số + nhãn}, used, ok, q, gap}.

		used: chạm ít nhất một tháng số cũ. ok: đem so được (không ước theo ngày, không tháng nào hở giữa hai hệ thống).
		by: None | channel | customer | item | kind | group (nhóm hàng đang dùng) | province | period. kind: None | tet |
		traditional | other. customers: chỉ các Customer này (khách cũ chưa nối bị loại). Nhãn của dòng: customer_name /
		item_code, item_name / linked (False = chỉ có ở hệ thống cũ)."""
		start, end = getdate(start), getdate(end)
		loc = {"by": by, "kind": kind, "channels": channel or None, "channel_mode": mode, "tet": tet,
			"khach": sorted(customers) if customers is not None else None, "nhom_tet": self._tet_groups(kind, by)}
		w = self._cached("window", [start, end, loc],
			lambda: self._gate.cua_so({"w": (start, end)}, phu=self._coverage(), **loc)["w"])
		return {**_money(w["total"]), "used": w["used"], "q": w["q"], "gap": list(w["gap"]),
			"ok": w["q"] != "est" and not w["gap"],
			"rows": {k: {**{x: y for x, y in v.items() if x not in ("sales", "returns", "net", "qty", "cartons")}, **_money(v)}
				for k, v in w["rows"].items()}}

	def season(self, start, end, **kw) -> dict:
		"""window() của một đoạn mùa bán Tết, MỌI loại hàng (chỉ dùng net). Đoạn dừng giữa tháng có mùng 1: hàng Tết của tháng đó coi
		như bán hết trước mùng 1 và trả về sau mùng 1; loại hàng khác chia theo ngày như mọi tháng."""
		whole = self.window(start, end, **kw)
		if is_month_end(end) or getdate(end).month > 2:   # không dừng giữa tháng 1 / tháng 2: không có mùng 1 nào bị cắt
			return whole
		by_day, by_tet = (self.window(start, end, kind="tet", tet=t, **kw) for t in (False, True))
		rows = {k: dict(v) for k, v in whole["rows"].items()}
		for sign, w in ((-1, by_day), (1, by_tet)):
			for k, v in w["rows"].items():
				r = rows.setdefault(k, {**v, "net": 0.0})
				r["net"] += sign * v["net"]
		return {**whole, "net": whole["net"] - by_day["net"] + by_tet["net"], "rows": rows}

	def touches(self, start, end) -> bool:
		"""[start, end] có ngày thuộc tháng của số cũ (hay tháng không hệ thống nào đủ số): số chỉ lấy từ hoá đơn ERPNext là thiếu."""
		w = self.window(start, end)
		return w["used"] or bool(w["gap"])

	def unsettled(self, today) -> bool:
		"""Chưa xét được khách đang tăng hay giảm: 180 ngày gần nhất còn chạm tháng của số cũ (chỉ có theo tháng). Tính từ ngày ĐẦU
		THÁNG nên cả tháng dùng một luật — biến động phân khúc đem so hôm nay với đầu tháng."""
		return self.touches(add_days(get_first_day(today), -179), today)

	def rows(self, start, end, **kw) -> dict:
		"""window(…)["rows"] của các tháng nằm TRỌN trong [start, end] — cộng khớp với months(), không bao giờ là số ước."""
		tron = whole_months(start, end)
		return self.window(*tron, **kw)["rows"] if tron else {}

	def pair(self, start, end, prev_start, prev_end=None) -> dict | None:
		"""Cặp kỳ ĐEM SO ĐƯỢC của [start, end] với kỳ trước bắt đầu ở prev_start (prev_end mặc định = year_before(end)):

		1. cả hai kỳ đều đủ số theo ngày → chính hai kỳ đó, label "cùng kỳ", closed False;
		2. không thì hết tháng đã trọn gần nhất, hai bên cùng số tháng → label "hết T11", closed True;
		3. không cặp nào đứng được (vd năm tài chính mới sang tháng đầu) → None: không được hiện %.
		→ {start, end, prev_start, prev_end (date), label, closed}"""
		start, end, prev_start = getdate(start), getdate(end), getdate(prev_start)
		prev_end = getdate(prev_end) if prev_end else year_before(end)

		def ok(a, b):
			return self.window(a, b)["ok"]

		if ok(start, end) and ok(prev_start, prev_end):
			return {"start": start, "end": end, "prev_start": prev_start, "prev_end": prev_end, "label": "cùng kỳ",
				"closed": False}
		end = getdate(get_first_day(end)) - datetime.timedelta(days=1)
		back = (start.year - prev_start.year) * 12 + start.month - prev_start.month
		prev_end = getdate(get_last_day(add_months(end, -back)))
		if whole_months(start, end) and prev_end >= prev_start and ok(start, end) and ok(prev_start, prev_end):
			return {"start": start, "end": end, "prev_start": prev_start, "prev_end": prev_end, "label": f"hết T{end.month}",
				"closed": True}
		return None

	def compare(self, value, start, end, prev_start, prev_end=None) -> dict | None:
		"""pair() kèm số của hai kỳ: pair_meta + {cur, prev, pct}; value(a, b) = doanh số [a, b] ĐÃ ghép số cũ. None = không cặp nào
		so được."""
		p = self.pair(start, end, prev_start, prev_end)
		if not p:
			return None
		cur, prev = value(p["start"], p["end"]), value(p["prev_start"], p["prev_end"])
		return {**pair_meta(p), "cur": cur, "prev": prev, "pct": growth(cur, prev)}

	def last_year(self, value, start, end, cur) -> dict | None:
		"""Năm trước chỉ có số theo tháng → CẢ các tháng đó năm trước làm mốc: {label "T10–T12/2025", revenue, reached_pct: `cur` (đến
		nay) bằng bao nhiêu % của cả kỳ đó}. None: năm trước có đủ số theo ngày, hoặc thiếu số."""
		a, b = getdate(add_months(get_first_day(start), -12)), getdate(get_last_day(add_months(end, -12)))
		if not self.touches(a, b) or not self.window(a, b)["ok"]:
			return None
		whole = value(a, b)
		return {"label": span_label(a, b), "revenue": whole, "reached_pct": reached(cur, whole)}

	# ── Từng tháng trọn ──────────────────────────────────────────────────────
	def months(self, start, end, by=None, kind=None, channel=None, mode="old", customers=None) -> dict:
		"""Số cũ của từng tháng nằm TRỌN trong [start, end]: {khoá: {"YYYY-MM": {gross, returns, net, qty}}}; by=None →
		thẳng {"YYYY-MM": {…}}. Tháng / khoá không có số → không có mặt. by như window(), trừ group và period."""
		tron = whole_months(start, end)
		if not tron:
			return {}
		loc = {"by": by, "kind": kind, "channels": channel or None, "channel_mode": mode,
			"khach": sorted(customers) if customers is not None else None, "nhom_tet": self._tet_groups(kind, by)}
		tu, den = (d.strftime("%Y-%m") for d in tron)
		rows = self._cached("months", [tu, den, loc], lambda: list(self._gate.theo_thang(tu, den, **loc).items()))
		out = {k: {m: _money(v) for m, v in x.items()} for k, x in rows}
		return next(iter(out.values()), {}) if by is None else out

	def series_12m(self, invoices: dict, old: dict, today) -> list:
		"""12 tháng gần nhất [{month "YYYY-MM", amount, ly: cả tháng đó năm trước | None khi không hệ thống nào đủ số, old: có số
		của hệ thống cũ}]. invoices / old = {"YYYY-MM": thực bán} trên hoá đơn / ở hệ thống cũ của 24 tháng gần nhất."""
		start = getdate(get_first_day(add_months(today, -23)))
		months = [getdate(add_months(start, i)).strftime("%Y-%m") for i in range(24)]
		gap = self.window(start, today)["gap"]

		def amount(m):
			return flt(invoices.get(m)) + flt(old.get(m))

		return [{"month": m, "amount": amount(m), "ly": None if p in gap else amount(p), "old": m <= self.cutover}
			for p, m in zip(months[:12], months[12:])]

	def revenue_12m(self, invoices, today, **kw) -> tuple:
		"""(thực bán, số ngày) của 12 THÁNG LỊCH gần nhất để tính DSO; invoices(start, end) = phần của hoá đơn ERPNext.
		Thực bán None khi có tháng không hệ thống nào đủ số: thiếu doanh số thì DSO phồng lên."""
		start, end, days = twelve_months(today)
		w = self.window(start, end, **kw)
		return (None if w["gap"] else flt(invoices(start, end)) + w["net"]), days

	def monthly_average(self, invoices, today, **kw):
		"""Thực bán bình quân một tháng của 12 tháng lịch gần nhất (tháng đang chạy tính theo số ngày đã qua); None khi thiếu số."""
		net, days = self.revenue_12m(invoices, today, **kw)
		return None if net is None else net / days * 365 / 12

	# ── Một kênh theo danh sách khách hiện tại ───────────────────────────────
	def roster_rows(self, channel, names, start, end, by="customer") -> dict:
		"""rows() của khách đang thuộc kênh: `names` (danh sách khách hiện tại) + khách cũ chưa nối mà nhóm cũ thuộc kênh. Khách của
		kênh không có trong `names` (đã ngừng dùng) bị loại, như ở phần hoá đơn."""
		loc = {"by": by, "channel": channel, "mode": "current"}
		rows = self.rows(start, end, **loc)
		if by == "customer":
			return of_roster(rows, names)
		names = set(names)
		out = [k for k, v in self.customers().items() if v["linked"] and v["channel"] == channel and k not in names]
		for k, v in (self.rows(start, end, by=by, customers=out) if out else {}).items():
			r = rows.setdefault(k, {**v, **zero()})
			for x in zero():
				r[x] -= v[x]
		return {k: v for k, v in rows.items() if any(round(v[x], 3) for x in zero())}   # chỉ khách ngừng dùng mua: không còn gì

	def roster_months(self, channel, names, start, end) -> dict:
		"""{"YYYY-MM": thực bán} của roster_rows() theo từng tháng trọn."""
		out: dict = {}
		for by_month in of_roster(self.months(start, end, by="customer", channel=channel, mode="current"), names).values():
			for m, v in by_month.items():
				out[m] = out.get(m, 0.0) + v["net"]
		return out

	# ── Khách, mã hàng ───────────────────────────────────────────────────────
	def customers(self) -> dict:
		"""{khoá khách của số cũ: {customer_name, linked, channel: kênh HIỆN TẠI (chưa nối → kênh của nhóm khách cũ)}}."""
		return self._cached("customers", None, lambda: self._gate.nhan("customer"))

	def items(self) -> dict:
		"""{khoá mã hàng của số cũ: {item_code, item_name, linked}}."""
		return self._cached("items", None, lambda: self._gate.nhan("item"))

	def spans(self) -> dict:
		"""{Customer đang dùng: (ngày 1 của tháng mua đầu, ngày cuối của tháng mua cuối)} trong số cũ."""
		return {k: (getdate(f"{v['dau']}-01"), getdate(get_last_day(f"{v['cuoi']}-01")))
			for k, v in self._cached("spans", None, self._gate.moc_khach).items()}

	# ── Payload ──────────────────────────────────────────────────────────────
	def month_ref(self, year: int, month: int, channel=None) -> dict:
		"""Số CẢ THÁNG có phần của hệ thống cũ: {this: tháng đang xem | None, prev: cùng tháng năm trước | None, gap: bool};
		mỗi vế {label "T12/2025", gross, returns, net, mixed: có cả hoá đơn ERPNext}. None = tháng đó không thuộc số cũ."""
		r = self._gate.thang(year, month, channel or None)

		def ve(x, y):
			return {"label": f"T{month}/{y}", "gross": flt(x["sales"]), "returns": -flt(x["returns"]), "net": flt(x["net"]),
				"mixed": bool(x.get("mixed"))} if x else None

		return {"this": ve(r["this"], year), "prev": ve(r["ly"], year - 1), "gap": bool(r["meta"].get("gap"))}

	def meta(self) -> dict:
		"""Khoá `history` của payload có dùng số cũ — giao diện ghi "đến hết T4/2026 là số của hệ thống cũ"."""
		return {"cutover": self.cutover, "label": month_label(self.cutover)}
