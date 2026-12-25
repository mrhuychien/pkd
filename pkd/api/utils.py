# -*- coding: utf-8 -*-
"""Helpers dùng chung cho mọi method pkd.api.* — blueprint Mục 2.4, 3, 8.

Nguyên tắc số liệu (frappe-sales-analytics), in vào code:
- Doanh số/sản lượng: docstatus=1 + loại is_opening.  Công nợ: GIỮ opening.
- Doanh số = TRƯỚC THUẾ: si.net_total / sii.net_amount. grand_total (gồm VAT)
  CHỈ dùng cho công nợ/giá trị hoá đơn phải thanh toán.
- So kỳ period-aligned (giữ nguyên số ngày đã trôi).
- CẤM margin/COGS: KHÔNG method nào query giá vốn (blueprint QĐ #3) — loại từ tầng SQL.
- Attribution doanh số dùng si.customer_group (snapshot trên hoá đơn), KHÔNG join
  Customer hiện tại → lịch sử ổn định khi khách đổi nhóm.
- Mọi tỷ lệ guard chia 0 → None (FE hiện "—").
"""

from __future__ import annotations

import json
import math

import frappe
from frappe import _
from frappe.utils import add_days, add_months, flt, get_first_day, get_last_day, getdate, nowdate

# ─── Phân quyền: 1 lớp duy nhất gate cả app (blueprint QĐ #2) ───────────────
SALES_ROLES = {"Sales Dashboard", "System Manager"}

# ─── Kênh ───────────────────────────────────────────────────────────────────
# 3 kênh CHÍNH (có trang phân tích riêng + QLK). Showroom là kênh PHỤ: chỉ xuất
# hiện ở các bảng so sánh chung (Tổng quan MTD, Kinh doanh chung) — không view riêng.
CHANNEL_KEYS = ("npp", "mt", "dulich")
CHANNEL_KEYS_EXT = ("npp", "mt", "dulich", "showroom")
CHANNEL_LABELS = {"npp": "NPP", "mt": "MT", "dulich": "Du lịch", "showroom": "Showroom", "khac": "Khác"}
_CHANNEL_MAP_CACHE = "pkd:channel_map"

# ─── Đơn vị thùng (blueprint luật #4) — [VERIFY tên UOM trên site] ──────────
BOX_UOMS = ("Thùng", "Box")

# ─── Bảng mùng 1 Tết âm (blueprint Mục 10) ─────────────────────────────────
# Nguồn chính: BC Settings › BC Tet Date của app bc (một nguồn cho cả hệ thống — xem
# tet_dates_map). Bảng dưới chỉ là DỰ PHÒNG cho site chưa cài bc / năm bc chưa khai.
# Đã đối chiếu từng năm 2015–2035 với âm lịch VIỆT NAM (múi giờ UTC+7) — không phải lịch Trung Quốc
# (UTC+8): hai lịch có năm lệch nhau một ngày, vd 2030 là 02/02 ở Việt Nam, 03/02 ở Trung Quốc.
TET_DATES = {
	2015: "2015-02-19", 2016: "2016-02-08", 2017: "2017-01-28", 2018: "2018-02-16",
	2019: "2019-02-05", 2020: "2020-01-25", 2021: "2021-02-12", 2022: "2022-02-01",
	2023: "2023-01-22", 2024: "2024-02-10", 2025: "2025-01-29", 2026: "2026-02-17",
	2027: "2027-02-06", 2028: "2028-01-26", 2029: "2029-02-13", 2030: "2030-02-02",
	2031: "2031-01-23", 2032: "2032-02-11", 2033: "2033-01-31", 2034: "2034-02-19",
	2035: "2035-02-08",
}


# ─── Guard ──────────────────────────────────────────────────────────────────
def _guard():
	"""Chặn Guest + user không có role Phòng KD. Gọi ở DÒNG ĐẦU mọi method."""
	if frappe.session.user == "Guest":
		frappe.throw(_("Vui lòng đăng nhập"), frappe.PermissionError)
	if not SALES_ROLES & set(frappe.get_roles()):
		frappe.throw(_("Chỉ Phòng Kinh doanh truy cập được."), frappe.PermissionError)


def guard_target_write():
	"""Cấp 'PKD Quan Ly Kenh' CHỈ XEM — ghi chỉ tiêu cần Trưởng phòng.

	Chỉ chặn user mang role Quan Ly Kenh mà KHÔNG có quyền cao hơn — user cũ
	(chỉ Sales Dashboard) giữ nguyên quyền như trước, không hồi quy. Gọi SAU
	_guard() ở mọi method ghi chỉ tiêu (targets.save_target, manager.set_target*)."""
	roles = set(frappe.get_roles())
	if "PKD Quan Ly Kenh" in roles and not ({"System Manager", "PKD Truong Phong"} & roles):
		frappe.throw(_("Quyền Quản lý kênh chỉ xem — sửa chỉ tiêu cần cấp Trưởng phòng."),
			frappe.PermissionError)


# ─── Đọc dữ liệu gửi lên (các lời gọi GHI) ──────────────────────────────────
MONEY_MIN, MONEY_MAX = 1_000, 1_000_000_000_000   # cột tiền của Frappe, decimal(21,9), chứa tối đa 12 chữ số hàng đơn vị


def posted(data, kind):
	"""Tham số JSON của lời gọi ghi → dict / list các dict. Rỗng, hỏng hay sai dạng thì báo bằng câu chữ, không để vỡ thành lỗi 500."""
	if isinstance(data, str):
		try:
			data = json.loads(data)
		except ValueError:
			data = None
	if not data or not isinstance(data, kind) or (kind is list and not all(isinstance(x, dict) for x in data)):
		frappe.throw(_("Chưa có số liệu nào để lưu."))
	return data


def posted_money(value, what: str) -> float:
	"""Số tiền gửi lên → float. Chữ, trống, âm, quá cỡ thì báo lỗi chứ KHÔNG coi là 0: flt("abc") = 0 sẽ xoá mất số đang có. 1–999 đồng
	cũng không nhận: đó là "150.000.000" bị đọc dấu chấm hàng nghìn thành dấu thập phân, trang mở từ bản trước vẫn gửi lên như vậy."""
	try:
		n = float(value) if not isinstance(value, bool) else math.nan
	except (TypeError, ValueError):
		n = math.nan
	if not 0 <= n < MONEY_MAX:   # gồm cả nan
		frappe.throw(_("{0}: số tiền không hợp lệ.").format(what))
	if 0 < n < MONEY_MIN:
		frappe.throw(_("{0}: {1}đ là quá nhỏ, có lẽ dấu chấm hàng nghìn đã bị đọc nhầm. Tải lại trang rồi nhập lại.").format(what, f"{n:g}"))
	return n


# ─── Settings ────────────────────────────────────────────────────────────────
def get_settings():
	"""Trả PKD Settings (cached doc). Ngưỡng segment/aging/MT/hạng/Tết đọc từ đây."""
	return frappe.get_cached_doc("PKD Settings")


# ─── Channel map (Customer Group tree → 3 kênh) ─────────────────────────────
def channel_map() -> dict:
	"""Map MỌI Customer Group con → 'npp'|'mt'|'dulich' bằng nested set (lft/rgt).

	Cache 10 phút (cây group ít đổi). Attribution doanh số dùng si.customer_group
	nên cần đủ mọi group con của 3 root.
	"""
	cached = frappe.cache().get_value(_CHANNEL_MAP_CACHE)
	if cached is not None:
		return cached

	settings = get_settings()
	# .get cho kenh_showroom: field mới — site chưa migrate vẫn chạy (bỏ qua showroom).
	roots = {"npp": settings.kenh_npp, "mt": settings.kenh_mt, "dulich": settings.kenh_dulich,
		"showroom": settings.get("kenh_showroom")}
	mapping: dict[str, str] = {}
	for key, root in roots.items():
		if not root:
			continue
		node = frappe.db.get_value("Customer Group", root, ["lft", "rgt"], as_dict=True)
		if not node:
			continue
		# Mọi group con: lft >= root.lft AND rgt <= root.rgt (nested set).
		children = frappe.get_all(
			"Customer Group",
			filters={"lft": [">=", node.lft], "rgt": ["<=", node.rgt]},
			pluck="name",
		)
		for g in children:
			mapping[g] = key

	frappe.cache().set_value(_CHANNEL_MAP_CACHE, mapping, expires_in_sec=600)
	from pkd.api import _history   # _history đọc từ file này nên không nhập được ở đầu file

	_history.forget_channels()
	return mapping


def groups_of(channel: str) -> list[str]:
	"""Danh sách Customer Group thuộc 1 kênh — dùng cho `si.customer_group IN %s`."""
	cmap = channel_map()
	return [g for g, k in cmap.items() if k == channel]


def channel_root(channel: str) -> str | None:
	"""Root Customer Group của 1 kênh (target.kenh lưu root này)."""
	settings = get_settings()
	return {"npp": settings.kenh_npp, "mt": settings.kenh_mt, "dulich": settings.kenh_dulich,
		"showroom": settings.get("kenh_showroom")}.get(channel)


def channel_of_group(group: str) -> str | None:
	"""Kênh của 1 Customer Group (dùng khi cần map ngược 1 giá trị)."""
	return channel_map().get(group)


def clear_channel_cache():
	"""Xoá cache channel_map (gọi khi PKD Settings đổi 3 root)."""
	frappe.cache().delete_value(_CHANNEL_MAP_CACHE)


# ─── Kỳ thời gian (period-aligned) ──────────────────────────────────────────
def period_mtd(today=None) -> dict:
	"""Kỳ month-to-date: {start(first day), end(today), days_passed, days_total}."""
	today = getdate(today) if today else getdate(nowdate())
	start = get_first_day(today)
	return {
		"start": start,
		"end": today,
		"days_passed": (today - start).days + 1,
		"days_total": get_last_day(today).day,
	}


def shift_period(period: dict, months: int) -> dict:
	"""Dịch kỳ month-aligned lùi `months` tháng, GIỮ số ngày đã trôi.

	prev tháng: months=1; YoY: months=12. (frappe-sales-analytics luật #2:
	prev_end = prev_first + (days_passed-1)), không quá ngày cuối của tháng đó: ngày 31/12 so với 01/11–30/11.
	"""
	start = add_months(period["start"], -months)
	end = min(getdate(add_days(start, period["days_passed"] - 1)), getdate(get_last_day(start)))
	return {
		"start": start,
		"end": end,
		"days_passed": period["days_passed"],
		"days_total": get_last_day(start).day,
	}


def shift_range(date_from, date_to, mode) -> tuple:
	"""Kỳ so sánh của một khoảng ngày bất kỳ (Khám phá): (từ, đến, bước); bước = (n, "MONTH" | "DAY") cộng vào một ngày của kỳ so sánh
	thì ra ngày tương ứng của kỳ này. mode khác "prev", "yoy" → (None, None, None).

	- "yoy": đúng các ngày đó năm trước.
	- "prev", khoảng bắt đầu ngày 1: lùi nguyên số tháng của khoảng, giữ số ngày đã trôi như mọi màn khác — 01–24/12 so với 01–24/11 chứ
	  không phải 07–30/11, quý này so với quý trước. Khoảng khác: đúng ngần ấy ngày liền trước.
	Lùi theo tháng thì ngày cuối tháng ứng với ngày cuối tháng."""
	df, dt = getdate(date_from), getdate(date_to)
	months = 12 if mode == "yoy" else (dt.year - df.year) * 12 + dt.month - df.month + 1 if mode == "prev" and df.day == 1 else 0
	if months:
		end = getdate(add_months(dt, -months))
		return getdate(add_months(df, -months)), getdate(get_last_day(end)) if dt == getdate(get_last_day(dt)) else end, (months, "MONTH")
	if mode == "prev":
		days = (dt - df).days + 1
		return getdate(add_days(df, -days)), getdate(add_days(df, -1)), (days, "DAY")
	return None, None, None


def until_today(day):
	"""Ngày cuối của một kỳ, không quá hôm nay: hoá đơn ghi ngày sau hôm nay chưa tính vào doanh số của màn nào."""
	return min(getdate(day), getdate(nowdate()))


# ─── Tỷ lệ (luôn guard chia 0) ──────────────────────────────────────────────
def pct(numerator, denominator, digits: int = 1):
	"""Trả % (đã ×100), None nếu mẫu = 0/None."""
	d = flt(denominator)
	if not d:
		return None
	return round(flt(numerator) / d * 100, digits)


def growth_pct(cur, prev, digits: int = 1):
	"""% tăng trưởng (cur-prev)/prev × 100, None nếu prev = 0."""
	p = flt(prev)
	if not p:
		return None
	return round((flt(cur) - p) / p * 100, digits)


def vnd(v) -> str:
	"""6126840 → "6.126.840 ₫", như formatCurrency của giao diện."""
	return f"{flt(v):,.0f}".replace(",", ".") + " ₫"


def days_text(v) -> str:
	"""13.7 → "~14 ngày"; 0.3 (chuỗi có vài đơn mỗi ngày) → "dưới 1 ngày"."""
	return "dưới 1 ngày" if 0 < v < 0.5 else f"~{round(v)} ngày"


def pace_pct(period: dict):
	"""Nhịp kỳ vọng = days_passed/days_total × 100."""
	return pct(period["days_passed"], period["days_total"])


def run_rate(mtd_value, period: dict):
	"""Ước cả tháng = MTD/ngày_đã_qua × ngày_trong_tháng (ước tính, cảnh báo sớm)."""
	if not period["days_passed"]:
		return None
	return flt(mtd_value) / period["days_passed"] * period["days_total"]


# ─── Tết ─────────────────────────────────────────────────────────────────────
def _bc_tet_dates() -> dict:
	"""{năm: 'YYYY-MM-DD'} khai trong BC Settings (app bc). Đọc mềm: site chưa cài bc /
	bảng chưa migrate → {} (bench nhiều site: package bc import được mà site không có)."""
	try:
		if not (frappe.db.exists("DocType", "BC Tet Date") and frappe.db.table_exists("BC Tet Date")):
			return {}
		rows = frappe.get_all("BC Tet Date", fields=["year", "tet_date"],
			filters={"parent": "BC Settings", "parenttype": "BC Settings", "parentfield": "tet_dates"})
	except Exception:
		return {}
	return {int(r.year): str(getdate(r.tet_date)) for r in rows if r.year and r.tet_date}


def is_tet_group(name) -> bool:
	"""Nhóm hàng Tết = tên nhóm chứa "tết" (so NFC + lower phía Python: LOWER của SQL và
	dữ liệu nhập NFD/NFC lẫn lộn không tin được với tiếng Việt)."""
	import unicodedata
	return "tết" in unicodedata.normalize("NFC", name or "").lower()


def tet_item_groups() -> set:
	"""Item Group HÀNG TẾT = nhóm có "tết" trong tên + MỌI nhóm con của nó (lft/rgt)."""
	rows = frappe.get_all("Item Group", fields=["name", "lft", "rgt"])
	roots = [(r.lft, r.rgt) for r in rows if is_tet_group(r.name)]
	return {r.name for r in rows if any(lo <= r.lft and r.rgt <= hi for lo, hi in roots)}


def tet_dates_map() -> dict:
	"""{năm: 'YYYY-MM-DD'}: BC Settings đè TỪNG NĂM lên TET_DATES (dự phòng khi bc chưa cài / năm chưa khai)."""
	return {**TET_DATES, **_bc_tet_dates()}


def tet_date(year: int, dates: dict | None = None):
	"""Ngày mùng 1 Tết dương lịch của `year` (getdate) hoặc None nếu chưa có mốc."""
	d = (dates if dates is not None else tet_dates_map()).get(int(year))
	return getdate(d) if d else None


def iso(d):
	"""Chuyển date → chuỗi ISO 'YYYY-MM-DD' để trả FE (None-safe)."""
	return str(getdate(d)) if d else None


def tet_banner_info(today=None, window: int = 150):
	"""Thông tin thẻ "Mùa Tết" cho Tổng quan. None nếu chưa có mốc Tết sắp tới (BC Settings/TET_DATES).

	in_window = còn trong cửa sổ Tết sắp tới (days_to_tet <= window).
	"""
	today = getdate(today) if today else getdate(nowdate())
	upcoming = sorted(getdate(d) for d in tet_dates_map().values() if getdate(d) >= today)
	if not upcoming:
		return None
	td = upcoming[0]
	days = (td - today).days
	return {"tet_year": td.year, "tet_date": str(td), "days_to_tet": days, "in_window": days <= int(window)}
