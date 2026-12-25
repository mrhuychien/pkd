"""Số hệ thống cũ trong các màn kênh, trang khách, hàng đợi hành động, Quản lý kênh, Chỉ tiêu và Nhịp mùa Tết (channel.py,
customer.py, actions.py, manager.py, targets.py, tet.py). Kỳ vọng tính từ dòng TRẦN của thế giới thử, không gọi code đang thử.

Chạy: BC_TEST_DB=pkd_test_channels python3 -B tests/test_channels.py [nhóm …]   (cần repo bc, xem kd_seed.py)
	nhóm: tên trong GROUPS; "-tet" = mọi nhóm trừ tet; không ghi gì = mọi nhóm
"""
import contextlib
import datetime
import functools
import os
import sys
from collections import Counter
from fractions import Fraction

os.environ.setdefault("BC_TEST_DB", "pkd_test_channels")

import kd_seed as K  # noqa: E402
import frappe  # noqa: E402  (giả)
import ls_fixture as F  # noqa: E402
from kd_seed import S, Check, all_near, err, insert, month_end, months_of, near, seed, years_ago  # noqa: E402

from pkd.api import _debt_gl, _history, actions, channel, customer, manager, overview, targets, tet  # noqa: E402

D = datetime.date
DAY = datetime.timedelta(days=1)
THREE = ("npp", "mt", "dulich")
CUT = "2026-04"
CUT_END = D(2026, 4, 30)
META = {"cutover": CUT, "label": "T4/2026"}
c = Check()


# ═══ Lịch + số ngây thơ ══════════════════════════════════════════════════════
def iso(d) -> D:
	return D.fromisoformat(str(d))


def ym(d) -> str:
	return str(d)[:7]


def lab(m) -> str:
	return f"T{int(str(m)[5:7])}/{str(m)[:4]}"


def back(d, n) -> D:
	"""Cùng ngày, n tháng trước (tháng ngắn → ngày cuối tháng)."""
	d = iso(d)
	y, m = divmod(d.year * 12 + d.month - 1 - n, 12)
	first = D(y, m + 1, 1)
	return first.replace(day=min(d.day, month_end(first).day))


def pc(a, b, n=1):
	return round(float(a) / float(b) * 100, n) if b else None


def grow(a, b):
	return round((float(a) - float(b)) / float(b) * 100, 1) if b >= 1_000_000 else None


def ok_pct(got, want, tol=0.11) -> bool:
	return (got is None and want is None) or (got is not None and want is not None and abs(got - want) <= tol)


def roster(w, ch) -> set:
	"""Khách đang dùng, nhóm HIỆN TẠI thuộc kênh, chưa ngừng."""
	return {k for k, g in w.customer_group.items() if S.KENH_NHOM.get(g) == ch and k not in OFF}


OFF: set = set()          # khách bị đánh dấu ngừng dùng


def old_lines(w, a, b, ch=None, mode="current", who=None):
	"""(khoá khách, tháng, dòng) số cũ của các tháng nằm TRỌN trong [a, b]. mode "roster": khách trong roster + khách cũ chưa nối;
	"current": như "roster" và cả khách đã ngừng."""
	for r in w.rows:
		m, k = r["month"], w.keys["customers"][r["customer"]]
		if not w.first <= m <= w.cutover or iso(m + "-01") < iso(a) or month_end(m + "-01") > iso(b) or (who and k not in who):
			continue
		if ch and mode == "roster" and not (k in roster(w, ch) or (k.startswith("ls:") and w.channel[r["customer"]] == ch)):
			continue
		if ch and mode != "roster" and (w.channel if mode == "current" else w.old_channel)[r["customer"]] != ch:
			continue
		yield k, m, r


def live_lines(w, a, b, ch=None, mode="old", who=None):
	"""Dòng hoá đơn ERPNext trong [a, b]: kênh theo nhóm ghi trên hoá đơn; mode "roster": theo danh sách khách; "current": khách HIỆN thuộc
	kênh, kể cả đã ngừng."""
	for x in w.live:
		k = x["customer"]
		if not iso(a) <= x["date"] <= iso(b) or (who and k not in who):
			continue
		if ch and (k not in roster(w, ch) if mode == "roster" else
				S.KENH_NHOM.get(w.customer_group[k] if mode == "current" else x["customer_group"], "khac") != ch):
			continue
		yield x


def money(w, a, b, ch=None, mode="old", who=None, by=None, old=True, live=True):
	"""Thực bán của [a, b] = số cũ các tháng trọn + hoá đơn; by: None | "customer" | "item" | "group" | "month"."""
	out: dict = {}

	def add(k, v):
		out[k] = out.get(k, 0) + v

	for k, m, r in old_lines(w, a, b, ch, mode, who) if old else ():
		item = w.keys["items"][r["item"]]
		add({None: None, "customer": k, "month": m, "item": item, "group": w.item_group.get(item) or OLD_GROUP[r["item"]]}[by],
			r["sales"] - r["returns"])
	for x in live_lines(w, a, b, ch, mode, who) if live else ():
		add({None: None, "customer": x["customer"], "month": ym(x["date"]), "item": x["item_code"], "group": x["item_group"]}[by],
			x["amount"])
	return out.get(None, 0) if by is None else out


OLD_GROUP: dict = {}      # mã cũ → nhóm hàng cũ (điền ở main)


def boxes(w, a, b, by="item", **kw) -> dict:
	"""{mã hàng | nhóm hàng: số thùng} trên hoá đơn của [a, b]; không dòng nào bán theo thùng thì không có mặt."""
	out: dict = {}
	for x in live_lines(w, a, b, **kw):
		if K.boxed(x["item_code"]):
			k = x["item_code" if by == "item" else "item_group"]
			out[k] = out.get(k, 0) + x["qty"]
	return out


def buyers(w, a, b, by="item", old=False, **kw) -> dict:
	"""{mã hàng | nhóm hàng: những khách có MUA trong [a, b]}, đơn vị tính nào cũng tính; chỉ trả hàng thì chưa mua. old: cả hệ thống cũ."""
	out: dict = {}
	for x in live_lines(w, a, b, **kw):
		if not x["is_return"]:
			out.setdefault(x["item_code" if by == "item" else "item_group"], set()).add(x["customer"])
	for k, _, r in old_lines(w, a, b, **kw) if old else ():
		if r["sales"] > 0:
			item = w.keys["items"][r["item"]]
			out.setdefault(item if by == "item" else w.item_group.get(item) or OLD_GROUP[r["item"]], set()).add(k)
	return out


def average(w, t, k, old=True) -> float:
	"""Thực bán bình quân một tháng của khách, 12 tháng lịch gần nhất tính tới hôm nay: hạng A / B / C xếp theo số này ở mọi màn."""
	a = back(t.replace(day=1), 11)
	return float(money(w, a, t, who={k}, old=old)) / ((t - a).days + 1) * 365 / 12


def last12(t):
	"""[(tháng, cùng tháng năm trước)] của 12 tháng gần nhất."""
	return [(ym(a), ym(back(a, 12))) for a, _ in months_of(back(t.replace(day=1), 11), t)]


def spans(w) -> dict:
	"""{Customer: [ngày đầu của tháng mua đầu, ngày cuối của tháng mua cuối]} ở hệ thống cũ."""
	out: dict = {}
	for k, m, r in old_lines(w, "2000-01-01", CUT_END):
		if not k.startswith("ls:") and r["sales"] > 0:
			x = out.setdefault(k, [m, m])
			x[0], x[1] = min(x[0], m), max(x[1], m)
	return {k: (iso(a + "-01"), month_end(b + "-01")) for k, (a, b) in out.items()}


def dso_ok(got, owed, w, t, ch=None, who=None, old=True) -> bool:
	"""Số ngày thu tiền = nợ ÷ doanh số bình quân một ngày của 12 tháng gần nhất, của ĐÚNG những khách bị tính nợ: khách hiện thuộc kênh kể cả
	đã ngừng (ch), hay một khách (who)."""
	a = back(t.replace(day=1), 11) if old else back(t, 12)
	sold = float(money(w, a, t, ch, "current", who, old=old))
	return got is None if sold <= 0 or owed < -0.5 else near(got, float(owed) / sold * ((t - a).days + 1 if old else 365), 0.051)


def touches(a, b) -> bool:
	"""[a, b] có ngày thuộc tháng của số cũ (thế giới thử không có tháng hở sau 01/2023)."""
	return iso(a) <= CUT_END or iso(b) <= CUT_END


def pair(a, b, pa, pb):
	"""Cặp kỳ so được, viết lại từ định nghĩa: hai kỳ đều đủ số theo ngày → chính nó; không thì hết tháng đã trọn gần nhất."""
	a, b, pa, pb = map(iso, (a, b, pa, pb))

	def exact(x, y):
		return not any(m >= D(2023, 1, 1) and m <= CUT_END and (m < x or z > y) for m, z in months_of(x, y)) and x >= D(2023, 1, 1)

	if exact(a, b) and exact(pa, pb):
		return a, b, pa, pb, "cùng kỳ"
	n = (a.year - pa.year) * 12 + a.month - pa.month
	b = b.replace(day=1) - DAY
	pb = month_end(back(b.replace(day=1), n))
	return (a, b, pa, pb, f"hết T{b.month}") if b >= a and exact(a, b) and exact(pa, pb) else None


def said(p) -> dict | None:
	"""pair() ở dạng payload."""
	return p and {"label": p[4], "closed": p[4] != "cùng kỳ", "start": str(p[0]), "end": str(p[1]), "prev_start": str(p[2]),
		"prev_end": str(p[3])}


def life(w, k, own, ref, sp):
	"""(mua đầu, mua cuối) của khách tính cả hệ thống cũ; own = ngày các hoá đơn bán của khách."""
	days = [d for d in own if d <= ref] + list(sp.get(k, ()))
	return (min(days), max(days)) if days else (None, None)


def unsettled(t) -> bool:
	"""Chưa xét tăng / giảm: 180 ngày trước ngày ĐẦU THÁNG của t trở đi còn chạm số cũ (cả tháng một luật)."""
	return touches(iso(t).replace(day=1) - 179 * DAY, t)


def segment(w, k, own, ref, sp, r90, p90, partial):
	"""Phân khúc tại `ref`, một luật cho mọi màn: 90 ngày trước = 0 mà nay có mua → tăng trưởng, trừ khách quen vừa có hoá đơn ERPNext
	đầu tiên (chưa có kỳ trước để so)."""
	first, last = life(w, k, own, ref, sp)
	if not last:
		return "Chưa mua"
	gone = (ref - min(last, ref)).days
	if gone > 90:
		return "Mất"
	if gone > 30:
		return "Ngủ đông"
	if (ref - first).days <= 90:
		return "Mới"
	if partial or own and min(own) >= ref - 90 * DAY:
		return "Ổn định"
	return "Tăng trưởng" if r90 > p90 * 1.2 else "Suy giảm" if r90 < p90 * 0.8 else "Ổn định"


def segments(w, ch, ref) -> dict:
	"""{khách: phân khúc} của khách HIỆN thuộc kênh, xét mọi hoá đơn bán của họ (có thể vừa được chuyển vào kênh). Chưa mua lần nào: không có
	mặt."""
	ref, sp = iso(ref), spans(w)
	own = dates(w, ref, sales=True, ch=ch, mode="roster")
	late, early = (money(w, x, y, ch, "roster", by="customer", old=False) for x, y in ((ref - 89 * DAY, ref), (ref - 179 * DAY, ref - 90 * DAY)))
	return {k: segment(w, k, own.get(k, []), ref, sp, late.get(k, 0), early.get(k, 0), unsettled(ref)) for k in roster(w, ch)
		if k in own or k in sp and sp[k][0] <= ref}


def series_ok(got, amounts, ly_amounts, t, month="month") -> bool:
	"""12 tháng của payload = số theo tháng; `amounts`, `ly_amounts` = {"YYYY-MM": thực bán}."""
	want = last12(t)
	return len(got) == 12 and all(near(g[month], amounts.get(m, 0)) and near(g["ly"], ly_amounts.get(p, 0)) and g["old"] is (m <= CUT)
		and g["ym"] == m for g, (m, p) in zip(got, want))


def twelve(rows, amount="amount", ly="ly", key="month"):
	"""Dòng 12 tháng của các màn → cùng một dạng (Quản lý kênh ghi tháng "12/2026", doanh số ở khoá khác)."""
	return [{"ym": r[key] if r[key][4:5] == "-" else f"{r[key][3:]}-{r[key][:2]}", "month": r[amount], "ly": r[ly], "old": r["old"]} for r in rows]


def two_years(w, t, **kw) -> dict:
	return money(w, back(t.replace(day=1), 23), t, by="month", **kw)


def pareto(values) -> dict:
	v = sorted((x for x in values if x), reverse=True)
	n, s = 0, 0
	for x in v:
		s, n = s + x, n + 1
		if s >= sum(v) * 0.8:
			break
	return {"top5": pc(sum(v[:5]), sum(v)), "top10": pc(sum(v[:10]), sum(v)), "n80": n}


def rank(v) -> str:
	return "A" if v >= 200_000_000 else "B" if v >= 100_000_000 else "C"


DAYS = ("2026-05-20", "2026-07-31", "2026-09-15", "2026-12-24", "2027-02-20", "2027-06-15")


@contextlib.contextmanager
def at(w, day):
	"""Hôm nay là `day` và chưa có hoá đơn nào sau đó (thế giới gốc có hoá đơn tới 28/02/2027). Trả ngày + sổ ghi chỗ sai."""
	every, w.live = w.live, [x for x in w.live if x["date"] <= iso(day)]
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 7 WHERE docstatus = 1 AND posting_date > %s", day)
	frappe.db.commit()
	try:
		with K.on(day):
			yield iso(day), Bad()
	finally:
		w.live = every
		frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 1 WHERE docstatus = 7")
		frappe.db.commit()


class Bad(list):
	"""Chỗ sai của một lượt kiểm: chk("tên", đúng?, chi tiết)."""

	def __call__(self, name, ok, detail="") -> None:
		if not ok:
			self.append(f"{name}: {str(detail)[:220]}")


def span(a, b) -> str:
	"""Nhãn các tháng từ a đến b."""
	a, b = iso(a), iso(b)
	return lab(ym(b)) if ym(a) == ym(b) else f"{f'T{a.month}' if a.year == b.year else lab(ym(a))}–{lab(ym(b))}"


def dates(w, t, sales=False, **kw) -> dict:
	"""{khách: [ngày từng hoá đơn]} tới ngày t (một hoá đơn tính một lần); sales: chỉ hoá đơn bán, bỏ trả hàng."""
	seen: dict = {}
	for x in live_lines(w, "2000-01-01", t, **kw):
		if not (sales and x["is_return"]):
			seen.setdefault(x["customer"], {})[x["invoice"]] = x["date"]
	return {k: sorted(v.values()) for k, v in seen.items()}


# ═══ Kênh NPP ════════════════════════════════════════════════════════════════
def npp_(w, days=(*DAYS, "2026-06-10", "2026-10-31"), note=""):
	print(f"\n── Kênh NPP{note} ──")
	for day in days:
		with at(w, day) as (t, bad):
			d, b = channel.get_npp_dashboard(1), channel.get_npp_dashboard()
			first, a = t.replace(day=1), back(t.replace(day=1), 11)
			amounts = two_years(w, t, ch="npp")
			bad("12 tháng", series_ok(twelve(d["series_12m"]), amounts, amounts, t), d["series_12m"])
			year = money(w, a, t, "npp", by="customer")
			p = pareto(year.values())
			bad("tập trung", (d["pareto"]["top5_pct"], d["pareto"]["top10_pct"], d["pareto"]["npp_for_80"]) == (p["top5"], p["top10"], p["n80"]),
				(d["pareto"], p))
			seg, before = segments(w, "npp", t), segments(w, "npp", first)
			want = Counter(seg.values()) + Counter({"Chưa mua": len(roster(w, "npp") - set(seg))})
			bad("phân khúc", {x["segment"]: x["count"] for x in d["segments"]} == dict(want), (d["segments"], want))
			mtd = money(w, first, t, "npp", by="customer", old=False)
			bad("doanh số phân khúc", all(near(x["amount"], sum(mtd.get(k, 0) for k, s in seg.items() if s == x["segment"])) for x in d["segments"]))
			bad("biến động", {(x["customer"], x["from"], x["to"]) for x in d["segment_changes"]} ==
				{(k, before[k], s) for k, s in seg.items() if k in before and before[k] != s}, d["segment_changes"])
			bad("DSO", dso_ok(d["debt"]["dso"], d["debt"]["buckets"]["total"], w, t, "npp") and dso_ok(b["debt"]["dso"], b["debt"]["buckets"]["total"],
				w, t, "npp", old=False), (d["debt"]["dso"], b["debt"]["dso"]))
			groups = Counter(k for who in buyers(w, t - 90 * DAY, t, "group", ch="npp", mode="roster").values() for k in who)
			bad("mua đủ nhóm hàng trong 90 ngày, tính trên bao nhiêu NPP", (d["sku_mix"]["buyers"], d["sku_mix"]["short"], {x["customer"]: x["groups_bought"]
				for x in d["sku_mix"]["thieu"]}) == (len(groups), sum(n < 3 for n in groups.values()), {k: n for k, n in groups.items() if n < 3}), (d["sku_mix"], groups))
			loose = {k for k, _, _ in old_lines(w, a, t, "npp", "old") if k.startswith("ls:")}
			bad("mốc", d["history"] == {**META, "gap": [], "unlinked": len(loose), "partial": touches(t - 90 * DAY, t)}, (d["history"], loose))
			bad("khoá khác giữ nguyên", all(d[k] == b[k] for k in ("coverage", "sku_mix", "overdue_reorder")) and "history" not in b
				and "ly" not in b["series_12m"][0])
		c(f"{day}: đường 12 tháng, tập trung, phân khúc, biến động, DSO khớp dòng trần", not bad, bad)
	if note:
		return
	with at(w, "2026-05-20"):
		b, d = ({x["segment"]: x["count"] for x in channel.get_npp_dashboard(h)["segments"]} for h in (None, 1))
		c("tháng đầu dùng ERPNext: khách quen không thành khách mới", b["Mới"] >= 4 and d["Mới"] == 1 and "Chưa mua" not in d, (b, d))
	with at(w, "2024-03-15"):
		d = channel.get_npp_dashboard(1)
		c("12 tháng có tháng không đủ số ở cả hai hệ thống: năm trước để trống, không đoán", [x["ly"] is None for x in d["series_12m"]]
			== [m < "2023-01" for _, m in last12(D(2024, 3, 15))] and d["history"]["gap"] == [], d["history"])


# ═══ Kênh MT ═════════════════════════════════════════════════════════════════
def mt_(w, days=("2026-05-20", "2026-05-31", "2026-09-15", "2026-10-30", "2026-10-31", "2026-12-24", "2027-01-20", "2027-02-20",
		"2027-06-15", "2027-08-20"), note=""):
	print(f"\n── Kênh MT{note} ──")
	for day in days:
		with at(w, day) as (t, bad):
			d, b = channel.get_mt_dashboard(None, 1), channel.get_mt_dashboard()
			base = {x["customer"]: x for x in b["chains"]}
			bad("đủ chuỗi", {x["customer"] for x in d["chains"]} == set(base) and d["hygiene"] == b["hygiene"] and d["history"] == META)
			old_ly = touches(back(t, 15) + DAY, back(t, 12))
			end = t if t == month_end(t) else t.replace(day=1) - DAY
			start = back(end.replace(day=1), 2)
			ps, pe = back(start, 12), month_end(back(end.replace(day=1), 12))
			bad("yoy", d["yoy"] == ({"label": span(start, end), "prev_label": span(ps, pe), "start": str(start), "end": str(end),
				"prev_start": str(ps), "prev_end": str(pe), "ok": True} if old_ly else None), d["yoy"])
			for x in d["chains"]:
				k = x["customer"]
				if old_ly:
					two = [money(w, start, end, who={k}), money(w, ps, pe, who={k})]
					bad(f"chuỗi {k}", all_near(x["yoy"], two) and ok_pct(x["yoy_pct"], grow(*two)), (x["yoy"], two))
				else:
					bad(f"chuỗi {k}", "yoy" not in x and x["yoy_pct"] == base[k]["yoy_pct"], x)
				bad(f"kỳ trước {k}", x["growth_pct"] == (None if touches(back(t, 6) + DAY, t) else base[k]["growth_pct"]), x["growth_pct"])
			if old_ly:
				amounts = {k: v for k, v in _plus(money(w, ps, pe, "mt", "current", by="customer", live=False),
					money(w, ps, pe, "mt", by="customer", old=False)).items() if v > 0}
				last = {}
				for k, m, r in old_lines(w, ps, t, "mt", "current"):
					if r["sales"] > 0:
						last[k] = max(last.get(k, m), m)
				for k, own in dates(w, t, sales=True).items():
					last[k] = max(last.get(k, ym(own[-1])), ym(own[-1]))
				want = sorted((-v, lab(last[k]), k.startswith("ls:")) for k, v in amounts.items() if last[k] < ym(start))
				got = sorted((-x["amount"], x["last"], x["old_only"]) for x in d["gone"]["rows"])
				bad("chuỗi đã nghỉ", len(got) == len(want) and all(near(p[0], q[0]) and p[1:] == q[1:] for p, q in zip(got, want))
					and all(g["count"] == sum(x[2] is old for x in want) and near(g["total"], -sum(x[0] for x in want if x[2] is old))
						for g, old in ((d["gone"], False), (d["gone"]["unlinked"], True)))
					and all((x["route"] is None) is x["old_only"] and not x["customer_name"].startswith("ls:") for x in d["gone"]["rows"]), (got, want))
			else:
				bad("chuỗi đã nghỉ", "gone" not in d)
		c(f"{day}: YoY theo tháng trọn, kỳ trước, chuỗi đã nghỉ khớp dòng trần", not bad, bad)


def _plus(*parts) -> dict:
	out: dict = {}
	for p in parts:
		for k, v in p.items():
			out[k] = out.get(k, 0) + v
	return out


# ═══ Kênh Du lịch ════════════════════════════════════════════════════════════
def dulich_(w):
	print("\n── Kênh Du lịch ──")
	seen = set()
	for day in ("2026-05-20", "2026-05-31", "2026-06-15", "2026-12-24", "2027-06-15"):
		with at(w, day) as (t, bad):
			d, b = channel.get_tourism_dashboard(1), channel.get_tourism_dashboard()
			amounts = two_years(w, t, ch="dulich")
			bad("12 tháng", series_ok(twelve(d["series_12m"]), amounts, amounts, t), d["series_12m"])
			own, sp = dates(w, t, sales=True, ch="dulich", mode="roster"), spans(w)
			first = {k: v[0] for k, v in own.items()}
			new = {k for k, x in first.items() if x >= t.replace(day=1) and k not in sp}
			again = {k for k, x in first.items() if x >= t.replace(day=1) and k in sp and (x - sp[k][1]).days > 90}
			for key, want in (("new_customers", new), ("returning_customers", again)):
				bad(key, {x["customer"] for x in d[key]["list"]} == want and d[key]["count"] == len(want), (d[key], want))
			seen |= {("mới", k) for k in new} | {("quay lại", k) for k in again}
			recent = [k for k, x in first.items() if (t - x).days <= 180 and k not in sp]
			bad("đơn thứ hai", d["second_order_rate"] == (pc(sum(len(set(own[k])) >= 2 for k in recent), len(recent)) if recent else None),
				(d["second_order_rate"], recent))
			bad("mốc", d["history"] == {**META, "territory_partial": touches(back(t, 12), t)}, d["history"])
			bad("khoá khác giữ nguyên", all(d[k] == b[k] for k in ("by_territory", "territory_clean", "quiet_regulars")) and "history" not in b)
		c(f"{day}: 12 tháng, khách mới, khách cũ mua lại, đơn thứ hai khớp dòng trần", not bad, bad)
	c("có gặp khách cũ mua lại; khách mua đều không bị gọi là mới hay quay lại", ("quay lại", "Lữ hành thử 02") in seen
		and not any(k == "Lữ hành thử 01" for _, k in seen), seen)


# ═══ Trang một khách ═════════════════════════════════════════════════════════
def customer_(w):
	print("\n── Trang một khách ──")
	for day in (*DAYS, "2026-10-31"):   # 31/10: 180 ngày qua không còn chạm số cũ, 180 ngày trước ngày 1 thì còn — cả tháng một luật
		with at(w, day) as (t, bad):
			sp, own = spans(w), dates(w, t, sales=True)
			for k in w.customer_group:
				d, b, me = customer.get_customer_detail(k, 1), customer.get_customer_detail(k), {k}
				amounts = two_years(w, t, who=me)
				bad(f"{k} 12 tháng", series_ok(twelve(d["series_12m"]), amounts, amounts, t), d["series_12m"])
				a, avg, live_avg = back(t.replace(day=1), 11), average(w, t, k), average(w, t, k, old=False)
				bad(f"{k} bình quân tháng, hạng", near(d["profile"]["avg_monthly"], avg) and d["profile"]["hang"] == rank(avg)
					and near(b["profile"]["avg_monthly"], live_avg) and b["profile"]["hang"] == rank(live_avg), (d["profile"], avg))
				seg = segment(w, k, own.get(k, []), t, sp, money(w, t - 89 * DAY, t, who=me, old=False),
					money(w, t - 179 * DAY, t - 90 * DAY, who=me, old=False), unsettled(t))
				bad(f"{k} phân khúc", d["segment"] == seg, (d["segment"], seg))
				mix = sorted(((float(v), g) for g, v in money(w, a, t, who=me, by="group").items() if v), key=lambda x: (-x[0], x[1]))
				got = [(x["amount"], x["item_group"]) for x in d["top_sku_mix"] if x["amount"]]
				bad(f"{k} nhóm hàng", len(got) == len(mix) and all(near(x[0], y[0]) and x[1] == y[1] for x, y in zip(got, mix))
					and all(ok_pct(x["pct"], pc(x["amount"], sum(v for v, _ in mix))) for x in d["top_sku_mix"] if sum(v for v, _ in mix)), (got, mix))
				bad(f"{k} mốc", d["history"] == {**META, "linked": k in w.keys["customers"].values(), "gap": [],
					"first": lab(ym(sp[k][0])) if k in sp else None, "last": lab(ym(sp[k][1])) if k in sp else None}, d["history"])
				bad(f"{k} từng năm", years_ok(w, d["years"], t, k), d["years"])
				bad(f"{k} khoá khác giữ nguyên", all(d[x] == b[x] for x in ("cycle", "debt", "invoices")) and "years" not in b)
		c(f"{day}: 12 tháng, hạng, phân khúc, nhóm hàng, từng năm của mọi khách khớp dòng trần", not bad, bad[:6])


def years_ok(w, got, t, k) -> bool:
	"""Doanh số từng năm tài chính của khách (năm tài chính tháng 5 → tháng 4), mới → cũ, bỏ các năm trước lần mua đầu."""
	want = []
	for y in range(min(t.year - (t.month < 5), 2026), 2021, -1):
		a, b = D(y, 5, 1), D(y + 1, 4, 30)
		want.append([f"{y}-{y + 1}", money(w, a, b, who={k}), b >= t, y == 2022])
	while want and not want[-1][1]:
		want.pop()
	ok = len(got) == len(want)
	for i, (g, x) in enumerate(zip(got, want)):
		prev = want[i + 1] if i + 1 < len(want) else None
		up = grow(x[1], prev[1]) if prev and not (x[2] or x[3] or prev[3]) else None
		ok = ok and g["label"] == x[0] and near(g["net"], x[1]) and (g["running"], g["gap"]) == (x[2], x[3]) and ok_pct(g["pct"], up)
		ok = ok and g["since"] == ("T1/2023" if x[3] else None)
	return ok


# ═══ Hàng đợi hành động ══════════════════════════════════════════════════════
def actions_(w, days=("2026-05-20", "2026-06-10", "2026-07-31", "2026-10-31", "2026-11-05", "2026-12-24", "2027-03-15"), note=""):
	print(f"\n── Hàng đợi hành động{note} ──")
	order = ["Tăng trưởng", "Mới", "Ổn định", "Suy giảm", "Ngủ đông", "Mất"]   # tốt → xấu
	total = 0
	for day in days:
		with at(w, day) as (t, bad):
			q, b = ({x["id"]: x for x in actions.get_action_queues(None, h)["queues"]} for h in (1, None))
			now, before = segments(w, "npp", t), segments(w, "npp", t.replace(day=1))
			fell = {k: f"{before[k]} → {s}" for k, s in now.items() if k in before and order.index(s) > order.index(before[k])}
			got = {x["customer"]: x["metric"] for x in q["rot_segment"]["items"]}
			total += len(fell)
			bad("rớt phân khúc", got == fell, (got, fell))
			mark = {"erp_only": "T4/2026"} if touches(t - 90 * DAY, t) else {}
			bad("hàng đợi khác giữ nguyên, thiếu nhóm hàng ghi rõ chỉ đếm trên hoá đơn", all(q[k] == ({**b[k], **mark} if k == "thieu_sku" else b[k])
				for k in q if k != "rot_segment") and set(q) == set(b), q["thieu_sku"])
			bad("số trên Tổng quan", overview.get_overview(1)["action_counts"] == {k: v["count"] for k, v in q.items()})
		c(f"{day}: rớt phân khúc tính cả lần mua ở hệ thống cũ", not bad, bad)
	c("có khách rớt phân khúc để kiểm", total > 0 or note, total)


# ═══ Quản lý kênh ════════════════════════════════════════════════════════════
def cmp_ok(got, want, w, ch=None, who=None, exact=None) -> bool:
	"""Khối so kỳ {label, start, …, cur, prev, pct} khớp cặp kỳ `want` (từ pair()) và hai số tính từ dòng trần."""
	if want is None or got is None:
		return got is None and want is None
	two = [money(w, a, b, ch, "roster" if ch else "old", who) for a, b in (want[:2], want[2:4])]
	return {k: got[k] for k in said(want)} == said(want) and all_near([got["cur"], got["prev"]], two) and ok_pct(got["pct"], grow(*two))


def full_ok(got, w, start, t, revenue, ch=None, who=None) -> bool:
	"""Mốc "cả các tháng đó năm trước"."""
	a, b = back(start, 12), month_end(back(t.replace(day=1), 12))
	if not touches(a, b):
		return got is None
	whole = money(w, a, b, ch, "roster" if ch else "old", who)
	return got["label"] == span(a, b) and near(got["revenue"], whole) and ok_pct(got["reached_pct"], pc(revenue, whole) if whole >= 1_000_000 else None)


def ql_tongquan_(w):
	print("\n── Quản lý kênh › Tổng quan ──")
	seen = set()
	for day in ("2026-05-20", "2026-07-31", "2026-10-20", "2026-12-24", "2027-02-20", "2027-06-15"):
		with at(w, day) as (t, bad):
			sp, own, avg = spans(w), dates(w, t, sales=True), {k: average(w, t, k) for k in w.customer_group}
			for ch in THREE:
				for months in (1, 3, 12):
					d, b, at_ = manager.overview(ch, months, 1), manager.overview(ch, months), f"{ch} {months}T"
					start, names = back(t.replace(day=1), months - 1), roster(w, ch)
					who = money(w, start, t, ch, "roster", by="customer")
					loose = {k: v for k, v in who.items() if k.startswith("ls:")}
					total = sum(who.values())
					bad(f"{at_} từng khách", {r["customer"] for r in d["customers"]} == names and
						all(near(r["revenue"], who.get(r["customer"], 0)) and r["rank"] == rank(avg[r["customer"]]) for r in d["customers"]))
					T = d["totals"]
					bad(f"{at_} khách vừa có đơn", (T["active"], T["active_days"]) == (sum((t - own[k][-1]).days <= 14 for k in names if k in own), 14), T)
					bad(f"{at_} tổng", near(T["revenue"], total) and T["unlinked"]["count"] == len(loose) and near(T["unlinked"]["revenue"],
						sum(loose.values())), (T, float(total), loose))
					p = pareto(who.values())
					bad(f"{at_} tập trung", all(abs(d["concentration"][x] - (p[y] or 0)) <= 0.06 for x, y in (("top5_pct", "top5"), ("top10_pct", "top10")))
						and (d["concentration"]["npp_for_80"] == p["n80"] or not total), (d["concentration"], p))
					g = d["growth"]
					prev, ly = pair(start, t, back(start, months), back(t, months)), pair(start, t, back(start, 12), back(t, 12))
					bad(f"{at_} so kỳ trước", cmp_ok(g["prev"], prev, w, ch), (g["prev"], prev))
					bad(f"{at_} so năm trước", cmp_ok(g["ly"], ly, w, ch), (g["ly"], ly))
					bad(f"{at_} khoá cũ", (g["prev_revenue"], g["growth_pct"], g["ly_revenue"], g["yoy_pct"]) == tuple(
						v for x in (g["prev"], g["ly"]) for v in ((x["prev"], x["pct"]) if x else (None, None))))
					bad(f"{at_} cả kỳ năm trước", full_ok(g["ly_full"], w, start, t, total, ch), g["ly_full"])
					amounts = two_years(w, t, ch=ch, mode="roster")
					bad(f"{at_} 12 tháng", series_ok(twelve(d["monthly"], "revenue", "revenue_ly"), amounts, amounts, t)
						and all((m["qty"] is None) is m["old"] and (m["old"] or m["qty"] == n["qty"]) for m, n in zip(d["monthly"], b["monthly"])), d["monthly"])
					partial = touches(start, t)
					bad(f"{at_} mốc", d["history"] == {**META, "partial": partial, "gap": []}, d["history"])
					in_box = boxes(w, start, t, "group", ch=ch, mode="roster")
					for x, old in ((d, True), (b, False)):
						grp = {k: v for k, v in money(w, start, t, ch, "roster", by="group", old=old).items() if v}
						bad(f"{at_} nhóm hàng, số cũ {old}", {g["item_group"] for g in x["by_group"] if g["revenue"]} == set(grp) and
							all(near(g["revenue"], grp.get(g["item_group"], 0)) and g["qty"] == (None if old and partial else in_box.get(g["item_group"]))
								for g in x["by_group"]), (x["by_group"], grp, in_box))
						tab = {g["item_group"]: g["revenue"] for g in manager.products(ch, months, 1 if old else None)["groups"]}
						bad(f"{at_} nhóm hàng như tab Sản phẩm", tab == {g["item_group"]: g["revenue"] for g in x["by_group"]}, (tab, x["by_group"]))
					bad(f"{at_} DSO: 12 tháng, không theo kỳ đang xem", dso_ok(T["dso"], T["debt"], w, t, ch) and d["risk"]["dso"] == T["dso"]
						and dso_ok(b["totals"]["dso"], b["totals"]["debt"], w, t, ch, old=False), (T["dso"], T["debt"], b["totals"]["dso"]))
					new = {k for k in names if k in own and k not in sp and own[k][0] >= start}
					again = {k for k in names if k in own and k in sp and own[k][0] >= start and (own[k][0] - sp[k][1]).days > 90}
					seen |= {("mới", ch, k) for k in new} | {("quay lại", ch, k) for k in again}
					bad(f"{at_} khách mới, mua lại", {r["customer"] for r in d["customers"] if r["is_new"]} == new
						and {r["customer"] for r in d["customers"] if r["is_back"]} == again and (T["new"], T["back"]) == (len(new), len(again)),
						(new, again))
					seg = {**dict.fromkeys(names, "Chưa mua"), **segments(w, ch, t)}
					bad(f"{at_} phân khúc", {r["customer"]: r["segment"] for r in d["customers"]} == seg
						and {k: v for k, v in d["segments"].items() if v} == dict(Counter(seg.values())), d["segments"])
					idle = {k for k in names if k in sp and k not in own}
					bad(f"{at_} khách chỉ có ở hệ thống cũ", {r["customer"]: r["last_old"] for r in d["customers"] if r["last_old"]} ==
						{k: lab(ym(sp[k][1])) for k in idle} and all(r["status"] == "Ngủ đông" and r["last_order"] is None
							for r in d["customers"] if r["customer"] in idle), idle)
					keep = [{k: r[k] for k in ("qty", "debt", "orders", "aov", "required_payment", "last_order", "days_since", "avg_cycle", "overdue_reorder")}
						for r in b["customers"]]
					bad(f"{at_} cột của hoá đơn", [{k: r[k] for k in keep[0]} for r in d["customers"]] == keep
						and all(T[k] == b["totals"][k] for k in ("qty", "debt", "orders", "run_rate", "npp_count", "active", "aov")))
		c(f"{day}: doanh số, so kỳ, 12 tháng, phân khúc, tập trung, DSO của 3 kênh × 1/3/12 tháng khớp dòng trần", not bad, bad[:6])
	c("có gặp khách mới thật và khách cũ mua lại", {x[0] for x in seen} == {"mới", "quay lại"}, seen)


def ql_sanpham_(w):
	print("\n── Quản lý kênh › Sản phẩm ──")
	seen, names_of = Counter(), {x["code"]: x["name"] for x in w.fixture["items"]}
	for day in ("2026-05-20", "2026-07-31", "2026-09-15", "2026-12-24", "2027-06-15"):
		with at(w, day) as (t, bad):
			for ch in THREE:
				for months in (1, 3, 6, 12):
					d, b, at_ = manager.products(ch, months, 1), manager.products(ch, months), f"{ch} {months}T"
					start = back(t.replace(day=1), months - 1)
					ps, pe = back(start, months), back(t, months)
					partial, merged = touches(start, t), touches(start, t) or touches(ps, pe)
					p = pair(start, t, ps, pe) if merged else None
					bad(f"{at_} cặp kỳ", d["compare"] == said(p), (d["compare"], said(p)))
					bad(f"{at_} mốc", {k: d["history"][k] for k in ("cutover", "label", "partial", "gap")} == {**META, "partial": partial, "gap": []})
					by = {"ch": ch, "mode": "roster", "by": "item"}
					now, top = money(w, start, t, **by), {x["item_code"]: x for x in d["top"]}
					bad(f"{at_} doanh số mã", {k for k, v in now.items() if v} <= set(top) and all(near(x["revenue"], now.get(k, 0)) for k, x in top.items()),
						(sorted(top), {k: float(v) for k, v in now.items()}))
					bad(f"{at_} không có dòng rỗng", all(x["revenue"] or x["qty"] for x in d["top"]))
					in_box, live_now = boxes(w, start, t, ch=ch, mode="roster"), money(w, start, t, **by, old=False)
					bad(f"{at_} thùng", all(x["qty"] == in_box.get(x["item_code"]) for x in (*d["top"], *b["top"])), (d["top"], in_box))
					bad(f"{at_} doanh số mã, không số cũ", {k for k, v in live_now.items() if v} <= {x["item_code"] for x in b["top"]} and
						all(near(x["revenue"], live_now.get(x["item_code"], 0)) for x in b["top"]), (b["top"], live_now))
					if merged:
						cur, prev = (money(w, x, y, **by) for x, y in (p[:2], p[2:4])) if p else ({}, {})
						bad(f"{at_} so kỳ", all((x["compare"] is None) if not p else all_near(x["compare"], [cur.get(k, 0), prev.get(k, 0)])
							for k, x in top.items()) and all(ok_pct(x["growth_pct"], grow(cur.get(k, 0), prev.get(k, 0)) if p and not k.startswith("ls:")
							else None) for k, x in top.items()))
						fall = sorted((cur.get(k, 0) - v, k) for k, v in prev.items() if cur.get(k, 0) < v)[:10]
						rise = sorted((v2 - cur[k], k) for k in cur for v2 in (prev.get(k, 0),) if cur[k] > v2)[:10]
						bad(f"{at_} mã giảm", [x["item_code"] for x in d["movers"]["down"]] == [k for _, k in fall], (d["movers"]["down"], fall))
						bad(f"{at_} mã tăng", [x["item_code"] for x in d["movers"]["up_abs"]] == [k for _, k in rise], (d["movers"]["up_abs"], rise))
						bad(f"{at_} mã giảm chỉ có ở hệ thống cũ", all(bool(x.get("old_only")) is x["item_code"].startswith("ls:") and
							not x["item_name"].startswith("ls:") for x in d["movers"]["down"]))
						seen["giảm, mã cũ"] += sum(1 for x in d["movers"]["down"] if x.get("old_only"))
					else:
						bad(f"{at_} như trước", d["top"] == b["top"] and all(d["movers"][k] == b["movers"][k] for k in ("up_abs", "up_pct", "down")))
					before = {k for k, _, r in old_lines(w, "2000-01-01", start - DAY, ch, "roster") if r["sales"] > 0}
					last: dict = {}
					for _k, m, r in old_lines(w, "2000-01-01", start - DAY, ch, "current"):
						if r["sales"] > 0:
							code = w.keys["items"][r["item"]]
							if code.startswith("ls:"):          # mã cũ chưa nối mà trùng tên một mã đang dùng: chính là mã đó
								code = {v: k for k, v in w.item_name.items()}.get(names_of[r["item"]], code)
								seen["mã cũ trùng tên"] += code in top and not code.startswith("ls:")
							last[code] = max(last.get(code, iso("2000-01-01")), month_end(m + "-01"))
					for x in live_lines(w, "2000-01-01", start - DAY, ch, "roster"):
						if not x["is_return"]:
							last[x["item_code"]] = max(last.get(x["item_code"], x["date"]), x["date"])
					sold = sorted(((float(-x["revenue"]), k) for k, x in top.items() if x["revenue"] > 0 and not k.startswith("ls:")))
					new = [k for _, k in sold if k not in last][:10]
					again = [(k, lab(ym(last[k]))) for _, k in sold if k in last and last[k] < ps][:10]
					seen["mới"] += len(new)
					seen["bán lại"] += len(again)
					bad(f"{at_} mã mới", [x["item_code"] for x in d["movers"]["new"]] == new, (d["movers"]["new"], new, before))
					bad(f"{at_} mã bán lại", [(x["item_code"], x["last"]) for x in d["movers"]["back"]] == again, (d["movers"]["back"], again))
					had, all_ = buyers(w, start, t, ch=ch, mode="roster"), len(roster(w, ch))
					want = sorted(((len(v), -float(live_now[k]), k) for k, v in had.items() if len(v) < all_))[:40]
					bad(f"{at_} độ phủ", d["coverage"] == b["coverage"] and [(x["buyers"], -x["revenue"], x["item_code"]) for x in b["coverage"]] == want
						and all(x["missing"] == all_ - x["buyers"] for x in b["coverage"]), (b["coverage"], want))
					in_box, had = boxes(w, start, t, "group", ch=ch, mode="roster"), buyers(w, start, t, "group", ch=ch, mode="roster")
					bad(f"{at_} thùng, số khách mua của nhóm", all((x["qty"], x["buyers"]) == (in_box.get(x["item_group"]), len(had.get(x["item_group"], ())))
						for x in b["groups"]), (b["groups"], in_box, had))
					if merged:
						grp = {k: v for k, v in money(w, start, t, ch, "roster", by="group").items() if v}
						on_inv = {x["item_group"]: x for x in b["groups"]}
						bad(f"{at_} nhóm", {x["item_group"] for x in d["groups"] if x["revenue"]} == set(grp) and all(near(x["revenue"], grp.get(x["item_group"], 0))
							and (x["qty"], x["buyers"], x["coverage_pct"]) == tuple(on_inv.get(x["item_group"], {}).get(k) for k in ("qty", "buyers", "coverage_pct"))
							for x in d["groups"]), (d["groups"], grp))
					else:
						bad(f"{at_} nhóm", d["groups"] == b["groups"])
		c(f"{day}: mã hàng, tăng / giảm, mã mới, mã bán lại, nhóm của 3 kênh × 1/3/6/12 tháng khớp dòng trần", not bad, bad[:6])
	c("có gặp mã mới, mã bán lại, mã chỉ có ở hệ thống cũ, mã cũ chưa nối trùng tên mã đang bán", seen["mới"] and seen["bán lại"] and seen["giảm, mã cũ"]
		and seen["mã cũ trùng tên"], seen)
	# Dòng hoá đơn giữ tên hàng lúc bán: mã đổi tên giữa kỳ thì mỗi tên một dòng trong câu đọc
	with at(w, "2026-12-24"):
		def rows_of() -> list:
			views = [manager.products("npp", m, 1)["top"] for m in (6, 12)] + [manager.customer_detail("npp", "NPP Thử Nghiệm A", m, 1)["products"] for m in (6, 12)]
			return [{x["item_code"]: (len([y for y in v if y["item_code"] == x["item_code"]]), x["revenue"], x["qty"], x["compare"]) for x in v} for v in views]
		was = rows_of()
		frappe.db.sql("""UPDATE `tabSales Invoice Item` sii JOIN `tabSales Invoice` si ON si.name = sii.parent
			SET sii.item_name = CONCAT('Tên trước: ', sii.item_name) WHERE si.posting_date < '2026-09-15'""")
		frappe.db.commit()
		try:
			now = rows_of()
		finally:
			frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_name = SUBSTRING(item_name, 12) WHERE item_name LIKE 'Tên trước: %%'", ())
			frappe.db.commit()
	c("mã đổi tên giữa kỳ: mỗi mã một dòng, đủ doanh số và số thùng", was == now and all(v and all(n == 1 for n, *_ in v.values()) for v in now),
		[{k: (a.get(k), b.get(k)) for k in {*a, *b} if a.get(k) != b.get(k)} for a, b in zip(was, now)])


	# Hai mã đang dùng cùng tên với một mã cũ chưa nối (kênh NPP từng mua): cả hai đều không phải mã mới
	with at(w, "2026-12-24"):
		def rename(names) -> list:
			for code, name in names.items():
				frappe.db.sql("UPDATE `tabItem` SET item_name = %s WHERE name = %s", (name, code))
				frappe.db.sql("UPDATE `tabSales Invoice Item` SET item_name = %s WHERE item_code = %s", (name, code))
			frappe.db.commit()
			K.forget()
			return [x["item_code"] for x in manager.products("npp", 8, 1)["movers"]["new"]]
		twins = ("MH99", "MH-KHAC")
		new = rename(dict.fromkeys(twins, names_of["MH10"]))
		was = rename({k: w.item_name[k] for k in twins})
	c("hai mã cùng tên với một mã cũ chưa nối: không mã nào là mã mới", set(twins) < set(was) and new == [k for k in was if k not in twins], (was, new))


def suggest(w, k, t, own, sp, old):
	"""Mục tiêu gợi ý một tháng: bình quân 3 tháng trọn trước tháng này × 1,1; khách mới mua thì chia cho số tháng kể từ tháng mua đầu."""
	z = t.replace(day=1) - DAY
	a = back(z.replace(day=1), 2)
	first = life(w, k, own, t, sp)[0]
	n = len([*months_of(max(a, first.replace(day=1)), z)]) if first and first <= z else 0
	return max(0, float(money(w, a, z, who={k}, old=old)) / n * 1.1) if n else None


def ql_chitieu_(w):
	print("\n── Quản lý kênh › Mục tiêu, Cần xử lý ──")
	seen = Counter()
	for day in ("2026-05-20", "2026-12-24", "2027-02-20", "2027-06-15"):
		with at(w, day) as (t, bad):
			sp, own = spans(w), dates(w, t, sales=True)
			for ch in THREE:
				for months in (1, 3, 12):
					d, b, at_ = manager.targets(ch, months, 1), manager.targets(ch, months), f"{ch} {months}T"
					start = back(t.replace(day=1), months - 1)
					now = money(w, start, t, ch, "roster", by="customer")
					a, z = back(start, 12), month_end(back(t.replace(day=1), 12))
					ly = money(w, a, z, ch, "roster", by="customer")
					names = roster(w, ch)
					bad(f"{at_} doanh số", {r["customer"] for r in d["rows"]} == names and all(near(r["revenue"], now.get(r["customer"], 0)) and
						near(r["ly"], ly.get(r["customer"], 0)) and ok_pct(r["attainment_pct"], pc(now.get(r["customer"], 0), r["target"], 6) if r["target"] else None, 0.01)
						for r in d["rows"]))
					bad(f"{at_} tổng", near(d["totals"]["revenue"], sum(v for k, v in now.items() if k in names)) and near(d["totals"]["ly"],
						sum(v for k, v in ly.items() if k in names)) and d["totals"]["target"] == b["totals"]["target"], d["totals"])
					loose, loose_now = ({k: v for k, v in x.items() if k.startswith("ls:")} for x in (ly, now))
					h = d["history"]
					seen["khách cũ chưa nối, kỳ này"] += len(loose_now)
					bad(f"{at_} mốc", {k: h[k] for k in ("cutover", "label", "ly_label")} == {**META, "ly_label": span(a, z)} and
						h["ly_unlinked"]["count"] == len(loose) and near(h["ly_unlinked"]["revenue"], sum(loose.values())) and
						h["unlinked"]["count"] == len(loose_now) and near(h["unlinked"]["revenue"], sum(loose_now.values())), h)
					bad(f"{at_} khoá khác", {r["customer"]: r["target"] for r in d["rows"]} == {r["customer"]: r["target"] for r in b["rows"]}
						and d["expected_pace_pct"] == b["expected_pace_pct"])
					for x, old in ((d, True), (b, False)):
						want = {k: suggest(w, k, t, own.get(k, []), sp if old else {}, old) for k in names}
						got = {r["customer"]: r["suggested"] for r in x["rows"]}
						bad(f"{at_} gợi ý, số cũ {old}", all((got[k] is None and v is None) or near(got[k], v, 501) for k, v in want.items()), (got, want))
						seen["chưa có gợi ý"] += sum(v is None for v in want.values())
				a, b = manager.action_center(ch, 1), manager.action_center(ch)
				want = {**dict.fromkeys(roster(w, ch), "Chưa mua"), **segments(w, ch, t)}
				shut = [[r for r in x["rows"] if r["closed"]] for x in (a, b)]    # khách đã ngừng: chỉ để thu nợ quá hạn, không xét phân khúc
				owing = {k: v["overdue"] for k, v in _debt_gl.group_debt([g for g, x in S.KENH_NHOM.items() if x == ch], t).items() if k in OFF}
				bad(f"{ch} cần xử lý: khách đã ngừng còn nợ quá hạn", shut[0] == shut[1] and {r["customer"]: r["overdue"] for r in shut[0]} ==
					{k: v for k, v in owing.items() if v >= 1000} and all((r["segment"], r["avg_cycle"], r["action"]) == (None, None, "Gọi thu nợ")
						for r in shut[0]), (shut, owing))
				seen["đã ngừng"] += len(shut[0])
				got, was = ({r["customer"]: r for r in x["rows"] if not r["closed"]} for x in (a, b))
				# Chỉ mua ở hệ thống cũ, không nợ quá hạn: không nằm trong danh sách, đếm những người đã nghỉ
				idle = {k for k in want if k in sp and k not in own and not was.get(k, {}).get("overdue")}
				rest = sum(want[k] in ("Ngủ đông", "Mất") for k in idle)
				seen["nghỉ từ hệ thống cũ"] += rest
				bad(f"{ch} cần xử lý: phân khúc", all(r["segment"] == want[k] for k, r in got.items()), {k: (r["segment"], want[k]) for k, r in got.items()})
				bad(f"{ch} cần xử lý: đủ khách", {k for k, s in want.items() if s in ("Ngủ đông", "Mất")} - idle <= set(got) and not idle & set(got), (set(got), want))
				bad(f"{ch} cần xử lý: số khách nghỉ từ hệ thống cũ", a["history"] == {**META, "stopped": rest} and "history" not in b, (a["history"], idle))
				bad(f"{ch} cần xử lý: cột của hoá đơn", all(r[x] == was[k][x] for k, r in got.items() if k in was
					for x in ("debt", "overdue", "over90", "days_since", "avg_cycle")))
				for x, old in ((a, True), (b, False)):
					lose = {r["customer"]: max(0.0, average(w, t, r["customer"], old)) if r["segment"] in ("Suy giảm", "Ngủ đông", "Mất") else 0.0 for r in x["rows"]}
					bad(f"{ch} cần xử lý: giá trị rủi ro = nợ quá hạn + một tháng doanh số bình quân của khách đang mất, số cũ {old}", all(
						near(r["losing"], lose[r["customer"]]) and near(r["risk_value"], r["overdue"] + lose[r["customer"]]) for r in x["rows"]), (x["rows"], lose))
		c(f"{day}: doanh số kỳ, cùng tháng năm trước, phân khúc cần xử lý của 3 kênh khớp dòng trần", not bad, bad[:6])
	who = "Lữ hành thử 05"                                      # mua lần cuối ở hệ thống cũ, chưa có hoá đơn ERPNext nào
	with K.billed(w, {"day": "2026-05-01", "customer": who, "amount": 8_000_000, "opening": True}), at(w, "2026-12-24"):
		K.insert("GL Entry", name="GL-THEM-0", is_cancelled=0, party_type="Customer", party=who, debit=8_000_000, credit=0)
		row = next((r for r in manager.action_center("dulich", 1)["rows"] if r["customer"] == who), None)
		n = manager.action_center("dulich", 1)["history"]["stopped"]
		frappe.db.sql("DELETE FROM `tabGL Entry` WHERE name = 'GL-THEM-0'")
	with at(w, "2026-12-24"):
		m = manager.action_center("dulich", 1)["history"]["stopped"]
	c("khách nghỉ từ hệ thống cũ mà còn nợ quá hạn: vẫn phải thu nợ, ghi đúng phân khúc, không đếm vào số đã nghỉ", row and (row["segment"],
		row["action"], n) == ("Mất", "Gọi thu nợ", m - 1), (row, n, m))
	c("có gặp khách nghỉ từ hệ thống cũ, khách cũ chưa nối có mua trong kỳ này, khách đã ngừng còn nợ quá hạn, khách chưa có mục tiêu gợi ý",
		seen["nghỉ từ hệ thống cũ"] and seen["khách cũ chưa nối, kỳ này"] and seen["đã ngừng"] and seen["chưa có gợi ý"], seen)


def groups_of_year(w, ch, t) -> set:
	"""Các nhóm hàng kênh đang bán: 365 ngày qua có doanh số dương, tính cả số cũ (tháng lẻ ước theo ngày), và còn mã hàng đang dùng."""
	a, out = t - 365 * DAY, Counter()
	for _, m, r in old_lines(w, a.replace(day=1), t, ch, "roster"):
		m1, mz = iso(m + "-01"), month_end(m + "-01")
		item = w.keys["items"][r["item"]]
		out[w.item_group.get(item) or OLD_GROUP[r["item"]]] += Fraction((mz - max(m1, a)).days + 1, mz.day) * (r["sales"] - r["returns"])
	for x in live_lines(w, a, t, ch, "roster"):
		out[x["item_group"]] += x["amount"]
	return {g for g, v in out.items() if v > 0} & set(w.item_group.values())


def ql_khach_(w):
	print("\n── Quản lý kênh › Khách ──")
	tips, gone = set(), set()
	for day in ("2026-05-20", "2026-08-10", "2026-12-24", "2027-06-15"):
		with at(w, day) as (t, bad):
			sp, own = spans(w), dates(w, t, sales=True)
			for ch in THREE:
				for k in sorted(roster(w, ch)):
					for months in (3, 12):
						d, b, at_, me = manager.customer_detail(ch, k, months, 1), manager.customer_detail(ch, k, months), f"{k} {months}T", {k}
						start = back(t.replace(day=1), months - 1)
						ps, pe = back(start, months), back(t, months)
						total = money(w, start, t, who=me)
						S_ = d["sales"]
						bad(f"{at_} doanh số", near(S_["revenue"], total), (S_["revenue"], total))
						prev, ly = pair(start, t, ps, pe), pair(start, t, back(start, 12), back(t, 12))
						bad(f"{at_} so kỳ", cmp_ok(S_["prev"], prev, w, who=me) and cmp_ok(S_["ly"], ly, w, who=me), (S_["prev"], S_["ly"]))
						bad(f"{at_} cả kỳ năm trước", full_ok(S_["ly_full"], w, start, t, total, who=me), S_["ly_full"])
						amounts = two_years(w, t, who=me)
						bad(f"{at_} 12 tháng", series_ok(twelve(S_["monthly"], "revenue", "revenue_ly"), amounts, amounts, t)
							and all((m["qty"] is None) is m["old"] for m in S_["monthly"]), S_["monthly"])
						bad(f"{at_} hạng", all(near(x["profile"]["avg_monthly"], average(w, t, k, old)) and x["profile"]["rank"] == rank(average(w, t, k, old))
							for x, old in ((d, True), (b, False))))
						debt = d["finance"]["debt"]
						bad(f"{at_} DSO", dso_ok(d["finance"]["dso"], debt, w, t, who=me) and dso_ok(b["finance"]["dso"], debt, w, t, who=me, old=False),
							(d["finance"]["dso"], b["finance"]["dso"], debt))
						seg = segment(w, k, own.get(k, []), t, sp, money(w, t - 89 * DAY, t, who=me, old=False),
							money(w, t - 179 * DAY, t - 90 * DAY, who=me, old=False), unsettled(t))
						bad(f"{at_} phân khúc", d["profile"]["segment"] == seg, (d["profile"]["segment"], seg))
						bad(f"{at_} khách chỉ có ở hệ thống cũ", d["profile"]["last_old"] == (lab(ym(sp[k][1])) if k in sp and k not in own else None))
						partial, merged = touches(start, t), touches(start, t) or touches(ps, pe)
						p = pair(start, t, ps, pe) if merged else None
						bad(f"{at_} cặp kỳ mã hàng", d["products_compare"] == said(p), (d["products_compare"], said(p)))
						bad(f"{at_} không có dòng rỗng", all(x["revenue"] or x["qty"] for x in d["products"]), d["products"])
						now, rows = money(w, start, t, who=me, by="item"), {x["item_code"]: x for x in d["products"]}
						in_box = boxes(w, start, t, who=me)
						bad(f"{at_} thùng", all(x["qty"] == in_box.get(x["item_code"]) for x in (*d["products"], *b["products"]))
							and S_["qty"] == b["sales"]["qty"] == sum(in_box.values()), (d["products"], in_box))
						bad(f"{at_} mã hàng", {x for x, v in now.items() if v} <= set(rows) and all(near(x["revenue"], now.get(i, 0)) and
							ok_pct(x["pct_of_total"], pc(now.get(i, 0), sum(now.values()), 6) or 0, 0.01) for i, x in rows.items()), (rows, now))
						if merged:
							cur, was = (money(w, x, y, who=me, by="item") for x, y in (p[:2], p[2:4])) if p else ({}, {})
							bad(f"{at_} so mã hàng", all((x["compare"], x["delta"], x["growth_pct"]) == (None, None, None) if not p else
								all_near(x["compare"], [cur.get(i, 0), was.get(i, 0)]) and near(x["delta"], cur.get(i, 0) - was.get(i, 0)) and
								ok_pct(x["growth_pct"], None if i.startswith("ls:") else grow(cur.get(i, 0), was.get(i, 0))) for i, x in rows.items()))
						else:
							bad(f"{at_} so mã hàng", d["products"] == b["products"])
						grp = {g: v for g, v in money(w, start, t, who=me, by="group").items() if v}
						G = d["item_groups"]
						for x, old in ((d, True), (b, False)):
							g_, groups = x["item_groups"], set(buyers(w, start, t, "group", old=old, who=me))
							of_channel = groups_of_year(w, ch, t) if old and touches(t - 365 * DAY, t) else set(buyers(w, t - 365 * DAY, t, "group", ch=ch, mode="roster"))
							bad(f"{at_} độ phủ nhóm, số cũ {old}", x["sales"]["groups_bought"] == g_["bought"] == len(groups & of_channel) and g_["total_groups"] ==
								len(of_channel) and set(g_["not_bought"]) == of_channel - groups and ok_pct(g_["coverage_pct"], pc(len(groups & of_channel),
									len(of_channel)) or 0) and g_["stopped"] == sorted(groups - of_channel), (g_, groups, of_channel))
							gone |= groups - of_channel
							had = set(buyers(w, start, t, old=old, who=me))
							sale = buyers(w, t - 365 * DAY, t, ch=ch, mode="roster")
							tip = [y["item_code"] for y in x["products_not_bought"]]
							bad(f"{at_} số mã đã mua, mã chưa nhập, số cũ {old}", x["sales"]["skus"] == len(had) and len(tip) == min(25, len(set(sale) - had))
								and set(tip) <= set(sale) - had and all(y["buyers"] == len(sale[y["item_code"]]) for y in x["products_not_bought"]),
								(x["sales"]["skus"], had, tip))
						if merged:
							got = G["by_group"]
							bad(f"{at_} nhóm hàng", {x["item_group"] for x in got if x["revenue"]} == set(grp) and all(near(x["revenue"], grp.get(x["item_group"], 0))
								for x in got) and ok_pct(sum(x["pct"] for x in got), 100 if sum(grp.values()) else 0, 0.01), (got, grp))
						else:
							bad(f"{at_} nhóm hàng", G["by_group"] == b["item_groups"]["by_group"], G["by_group"])
						bad(f"{at_} mốc", d["history"] == {**META, "linked": k in w.keys["customers"].values(), "gap": [], "partial": partial,
							"first": lab(ym(sp[k][0])) if k in sp else None, "last": lab(ym(sp[k][1])) if k in sp else None}, d["history"])
						bad(f"{at_} từng năm", years_ok(w, d["years"], t, k), d["years"])
						bad(f"{at_} cột của hoá đơn", all(S_[x] == b["sales"][x] for x in ("qty", "orders", "aov")) and
							{x: v for x, v in d["finance"].items() if x != "dso"} == {x: v for x, v in b["finance"].items() if x != "dso"} and
							all(d["profile"][x] == b["profile"][x] for x in ("first_order", "last_order", "days_since", "orders_all", "avg_cycle", "next_expected",
								"closed")) and not b["profile"]["closed"])
						if k in sp and k not in own:
							tips |= {x["detail"] for x in d["recommendations"] if "hệ thống cũ" in x["detail"]}
		c(f"{day}: trang phân tích của mọi khách 3 kênh × 3/12 tháng khớp dòng trần", not bad, bad[:6])
	with at(w, "2026-12-24") as (t, _):   # 3 tháng không đụng số cũ, 365 ngày qua thì có: hai vế của độ phủ cùng đếm mọi đơn vị tính
		start, who = back(t.replace(day=1), 2), None
		for k in sorted(roster(w, "npp")):
			had = manager.customer_detail("npp", k, 3, 1)["item_groups"]
			new = sorted(set(had["not_bought"]) - {x["item_group"] for x in live_lines(w, start, t, who={k})})
			if new:
				who, item = k, next(i for i, g in w.item_group.items() if g == new[0])
				break
		with K.billed(w, {"day": "2026-11-10", "customer": who, "amount": 3_000_000, "item": item}):   # bán lẻ theo hộp
			got = manager.customer_detail("npp", who, 3, 1)["item_groups"]
		c("độ phủ nhóm hàng: kỳ xem không có số cũ vẫn đếm nhóm khách mua lẻ theo hộp", got["bought"] == had["bought"] + 1
			and new[0] not in got["not_bought"] and got["total_groups"] == had["total_groups"], (new, had, got))
	c("có gặp nhóm hàng khách từng mua mà kênh không còn bán", gone == {"Hộp", "Sản phẩm"}, gone)
	c("khách chỉ mua ở hệ thống cũ: gợi ý nêu tháng mua gần nhất, không ghi số ngày trống", tips and all("None" not in x and "T" in x for x in tips), tips)


def ql_bang_(w):
	print("\n── Quản lý kênh › Bảng doanh số ──")
	most = 0   # nhiều nhất bao nhiêu khách cũ chưa nối cùng có tổng bằng 0 trong một bảng
	for day in ("2026-05-20", "2026-12-24", "2027-04-30", "2027-06-15"):
		with at(w, day) as (t, bad):
			years = list(range(min(t.year - (t.month < 5), 2026), 2021, -1))
			for ch in THREE:
				b = manager.sales_matrix(ch)
				for y in [None, *years]:
					d, at_ = manager.sales_matrix(ch, y and f"{y}-{y + 1}", 1), f"{ch} {y}"
					y = y or years[0]
					a, z = D(y, 5, 1), D(y + 1, 4, 30)
					end = min(z, month_end(t))
					bad(f"{at_} năm", d["fiscal_year"] == f"{y}-{y + 1}" and d["fiscal_years"] == [f"{x}-{x + 1}" for x in years], (d["fiscal_year"], d["fiscal_years"]))
					keys = [ym(x) for x, _ in months_of(a, end)]
					bad(f"{at_} tháng", [m["key"] for m in d["months"]] == keys, d["months"])
					lines: dict = {}
					for k, m, r in old_lines(w, a, end, ch, "roster"):
						lines.setdefault(k, Counter())[m] += r["sales"] - r["returns"]
					for x in live_lines(w, a, end, ch, "roster"):
						lines.setdefault(x["customer"], Counter())[ym(x["date"])] += x["amount"]
					p = pair(a, z if z < t else t, back(a, 12), month_end(back(z.replace(day=1), 12)) if z < t else back(t, 12))
					if y == 2022 or (p and p[2] < D(2023, 1, 1)):
						p = None
					bad(f"{at_} cặp kỳ", d["compare"] == said(p) or (p is not None and d["compare"] is not None and d["compare"]["label"] == "cả năm"
						and d["compare"]["start"] == str(p[0]) and d["compare"]["prev_end"] == str(p[3])), (d["compare"], said(p)))
					cur, prev = (money(w, i, j, ch, "roster", by="customer") for i, j in (p[:2], p[2:4])) if p else ({}, {})
					rows = {r["customer"]: r for r in d["rows"]}
					bad(f"{at_} đủ khách", set(rows) == roster(w, ch) | {k for k in {*lines, *cur, *prev} if k.startswith("ls:")}, set(rows))
					bad(f"{at_} từng ô", all(near(r["monthly"][m], lines.get(k, {}).get(m, 0)) for k, r in rows.items() for m in keys) and
						all(near(r["total"], sum(lines.get(k, {}).values())) for k, r in rows.items()))
					bad(f"{at_} so năm trước", all(r["compare"] is None and r["growth_pct"] is None if not p else all_near(r["compare"], [cur.get(k, 0), prev.get(k, 0)])
						and ok_pct(r["growth_pct"], None if k.startswith("ls:") else grow(cur.get(k, 0), prev.get(k, 0))) for k, r in rows.items()))
					T = d["totals"]
					bad(f"{at_} tổng", near(T["grand_total"], sum(sum(v.values()) for v in lines.values()), 3) and (T["compare"] is None if not p else
						all_near(T["compare"], [sum(cur.values()), sum(prev.values())], 3) and ok_pct(T["growth_pct"], grow(sum(cur.values()), sum(prev.values())))), T)
					bad(f"{at_} khách cũ chưa nối", all(bool(r.get("old_only")) is k.startswith("ls:") and not r["customer_name"].startswith("ls:") for k, r in rows.items()))
					nghi = [(-r["total"], -(r["compare"] or (0, 0))[1]) for r in d["rows"] if r.get("old_only")]
					bad(f"{at_} khách cũ cùng bằng 0 xếp theo năm trước", nghi == sorted(nghi), nghi)
					most = max(most, sum(1 for total, _ in nghi if not total))
				bad(f"{ch} như trước", [m["key"] for m in b["months"]] == [ym(x) for x, _ in months_of(b["fy_start"], month_end(t))] and "compare" not in b)
		c(f"{day}: từng ô khách × tháng, tổng, so năm trước của mọi năm khớp dòng trần", not bad, bad[:6])
	c("có bảng ba khách cũ cùng bằng 0 (thử được thứ tự)", most >= 3, most)
	with at(w, "2026-12-24"):
		c("năm không có thật → báo lỗi", err(manager.sales_matrix, "npp", "1999-2000", 1) == "ValidationError")
		was = manager.sales_matrix("npp", None, 1)
		insert("Fiscal Year", name="2027-2028", year="2027-2028", year_start_date="2027-05-01", year_end_date="2028-04-30")
		c("năm tài chính tạo sẵn cho năm sau: chưa chọn được", manager.sales_matrix("npp", None, 1) == was)
		frappe.db.sql("DELETE FROM `tabFiscal Year` WHERE name = '2027-2028'")
		frappe.db.commit()


# ═══ Chỉ tiêu ════════════════════════════════════════════════════════════════
def target(nam, thang, kenh) -> None:
	name = f"CT-{nam}-{thang}-{kenh}"
	insert("Channel Sales Target", name=name, nam=nam, thang=str(thang), kenh=kenh, chi_tieu_thang=900_000_000)
	insert("Channel Sales Target Item", name=name + "-1", parent=name, parenttype="Channel Sales Target", parentfield="items", idx=1,
		item_group="Hàng Tết", chi_tieu=500_000_000)


def chitieu_(w):
	print("\n── Chỉ tiêu ──")
	roots = {"npp": "Nhà phân phối", "mt": "Siêu thị", "dulich": "Du lịch"}
	frappe.db.sql("DELETE FROM `tabChannel Sales Target`")
	frappe.db.sql("DELETE FROM `tabChannel Sales Target Item`")
	for nam, thang in ((2025, 12), (2026, 4), (2026, 12), (2027, 2)):
		for ch in ("npp", "mt"):
			target(nam, thang, roots[ch])
	frappe.db.commit()
	for day in ("2026-05-20", "2026-12-24", "2026-12-31", "2027-02-20"):
		with at(w, day) as (t, bad):
			for nam in (2024, 2025, 2026, 2027):
				d, b = targets.get_target_attainment(nam, None, 1), targets.get_target_attainment(nam)
				for x, y in zip(d["matrix"], b["matrix"]):
					m1 = D(nam, x["thang"], 1)
					act = money(w, m1, month_end(m1), x["kenh"])
					p1 = back(m1, 12)
					ly = money(w, p1, month_end(p1), x["kenh"]) if month_end(p1) < t and p1 >= D(2023, 1, 1) else None
					at_ = f"{nam}-{x['thang']} {x['kenh']}"
					bad(f"{at_} thực hiện", near(x["actual"], act) and (x["target"], x["pace_pct"]) == (y["target"], y["pace_pct"]) and
						x["attainment_pct"] == (pc(x["actual"], x["target"]) if x["target"] else None), (x, float(act)))
					bad(f"{at_} năm trước", (x["ly"] is None and ly is None) or near(x["ly"], ly), (x["ly"], ly))
				bad(f"{nam} mốc", d["history"] == {**META, "gap": []} and "history" not in b and "ly" not in b["matrix"][0], d["history"])
			for nam, thang in ((2025, 12), (2026, 4), (2026, 12), (2027, 2), (2027, 12)):
				d = targets.get_target_attainment(nam, thang, 1)
				for x in d["matrix"]:
					m1, p1 = D(nam, thang, 1), back(D(nam, thang, 1), 12)
					act = money(w, m1, month_end(m1), x["kenh"], by="group")
					done = month_end(p1) < t
					ly = money(w, p1, month_end(p1), x["kenh"], by="group") if done else {}
					got = {g["item_group"]: g for g in x["by_item_group"]}
					bad(f"{nam}-{thang} {x['kenh']} nhóm hàng", {k for k, v in {**act, **ly}.items() if v} <= set(got) and all(near(g["actual"], act.get(k, 0)) and
						(near(g["ly"], ly.get(k, 0)) if done else g["ly"] is None) and g["pct"] == (pc(g["actual"], g["target"]) if g["target"] else None)
						for k, g in got.items()) and ("Hàng Tết" in got or thang == 12 and nam == 2027), (got, act))
		c(f"{day}: thực hiện, cùng tháng năm trước, nhóm hàng của 4 năm × 3 kênh khớp dòng trần", not bad, bad[:6])
	with K.billed(w, {"day": "2026-12-05", "customer": "NPP Thử Nghiệm A", "amount": 7_000_000, "item": None}), at(w, "2026-12-24"):
		rows = [next(x for x in targets.get_target_attainment(2026, 12, h)["matrix"] if x["kenh"] == "npp")["by_item_group"] for h in (1, None)]
	none = [[g for g in x if not g["item_group"]] for x in rows]
	c("dòng hoá đơn không ghi mã hàng: bảng nhóm hàng vẫn ra, có số năm trước", none == [[{"item_group": None, "target": None, "actual": 7e6, "pct": None,
		"ly": 0.0}], [{"item_group": None, "target": None, "actual": 7e6, "pct": None}]] and sum(g["ly"] for g in rows[0]) > 0, none)


# ═══ Nhịp mùa Tết ════════════════════════════════════════════════════════════
def portion(w, a, b, ch, by=None, group=None, gross=False) -> dict:
	"""Số cũ của [a, b], tháng lẻ ước theo ngày; tháng lẻ có mùng 1: hàng Tết bán hết trước mùng 1, trả về sau mùng 1. gross: chỉ
	phần bán ra."""
	out: dict = {}
	a, b = iso(a), iso(b)
	for m1, mz in months_of(a, b):
		if not D(2023, 1, 1) <= m1 <= CUT_END:
			continue
		d0, d1, length = max(a, m1).day, min(b, mz).day, mz.day
		days = d1 - d0 + 1
		tet_day = next((x for x in TET.values() if ym(x) == ym(m1)), None) if days < length else None
		for (k, kind), (sales, returns) in month_sums(w, m1, ch, by, group).items():
			sold = given = Fraction(days, length)
			if tet_day and kind == "tet":
				T = tet_day.day
				sold, given = Fraction(max(0, min(d1, T) - d0 + 1), T), Fraction(max(0, d1 - max(d0, T + 1) + 1), length - T)
			out[k] = out.get(k, 0) + sold * sales - (0 if gross else given * returns)
	return out


def sold_before(w, year, n, ch, group) -> dict | None:
	"""Đã bán trước cửa sổ của một mùa nằm trọn ở hệ thống cũ: đi lùi từng tháng tới khi cả công ty bán cả tháng dưới 1% phần trong cửa
	sổ, rồi cộng phần của kênh đang lọc trong các tháng đó."""
	g = group or "Hàng Tết"

	def sold(a, b, kenh=None):
		return portion(w, a, b, kenh, group=g, gross=True).get(None, 0)

	start, end = TET[year - 1] + DAY, TET[year] - (n + 1) * DAY
	floor, total, first, est = sold(end + DAY, TET[year]) / 100, 0, None, False
	while end >= start and sold(end.replace(day=1), month_end(end)) >= floor > 0:
		a = max(start, end.replace(day=1))
		if sold(a, end, ch):
			total, first, est = total + sold(a, end, ch), a, est or (a.day, end) != (1, month_end(end))
		end = a - DAY
	return first and {"amount": total, "first_date": str(first), "from": str(start), "to": str(TET[year] - (n + 1) * DAY), "groups": [g],
		"estimated": est, "scope": "item_group" if group else "tet_groups",
		"suggested_window": min(200, -(-(TET[year] - first).days // 30) * 30)}


@functools.lru_cache(None)
def month_sums(w, m1, ch, by, group) -> dict:
	"""{(khách | None, loại hàng): [bán ra, trả về]} của một tháng số cũ (số cũ không đổi trong nhóm Tết)."""
	out: dict = {}
	for _, _, r in old_lines(w, m1, month_end(m1), ch):
		if group and (w.item_group.get(w.keys["items"][r["item"]]) or OLD_GROUP[r["item"]]) != group:
			continue
		x = out.setdefault((w.keys["customers"][r["customer"]] if by == "customer" else None, w.kind[r["item"]]), [0, 0])
		x[0] += r["sales"]
		x[1] += r["returns"]
	return out


TET = {2023: D(2023, 1, 22), 2024: D(2024, 2, 10), 2025: D(2025, 1, 29), 2026: D(2026, 2, 17), 2027: D(2027, 2, 6), 2028: D(2028, 1, 26)}


def tet_(w, days=("2026-08-20", "2026-11-10", "2026-12-24", "2027-01-31", "2027-02-20", "2027-04-10"),
		filters=((150, None), (150, "Hàng Tết"), (90, None), (200, "Hàng truyền thống")), note=""):
	print(f"\n── Nhịp mùa Tết{note} ──")
	for day in days:
		with at(w, day) as (t, bad):
			for ch in (None, "npp", "mt", "khac"):
				for n, group in filters:
					d = tet.get_tet_dashboard(2027, ch, group, n, 1)
					at_ = f"{ch} {n} {group}"
					off = min(0, (t - TET[2027]).days)
					hidden = t < TET[2027] - n * DAY

					by_day = Counter()
					for x in live_lines(w, "2000-01-01", t, ch):
						by_day[x["date"]] += x["amount"] if group in (None, x["item_group"]) else 0

					def cum(y, o):
						a, b = TET[y] - n * DAY, TET[y] + o * DAY
						return sum(v for x, v in by_day.items() if a <= x <= b) + sum(portion(w, a, min(b, CUT_END), ch, group=group).values())

					for s in d["series"]:
						y, z = s["year"], TET[s["year"]]
						old = touches(z - n * DAY, z)
						whole = z - n * DAY >= D(2023, 1, 1)
						if old:
							bad(f"{at_} {y} kiểu đường", s["coverage"] == ("month" if whole else "partial"), s["coverage"])
						for p in s["points"]:
							x = z + p["off"] * DAY
							future = y == 2027 and p["off"] > off
							shown = not future and (not old or ((p["off"] == 0 or x == month_end(x) or x > CUT_END) and x >= D(2023, 1, 1)))
							if (p["cum"] is not None) != shown or (shown and not near(p["cum"], cum(y, p["off"]), 3)):
								bad(f"{at_} {y} D{p['off']}", False, (p["cum"], float(cum(y, p["off"]))))
								break
						bad(f"{at_} {y} cả mùa", near(s["total"], cum(y, 0), 3), (s["total"], float(cum(y, 0))))
					C, prev = d["cards"], cum(2026, off)
					bad(f"{at_} thẻ", near(C["cum_current"], 0 if hidden else cum(2027, off), 3) and near(C["prev_full_season"], cum(2026, 0), 3)
						and (C["cum_prev_same_offset"] is None if prev < 1_000_000 else near(C["cum_prev_same_offset"], prev, 3)), (C, float(prev)))
					bad(f"{at_} số ước thì không có %", C["prev_estimated"] is True and C["cur_estimated"] is False and C["vs_prev_pct"] is None, C)
					full = float(cum(2027, off) / prev * cum(2026, 0)) if prev >= 1_000_000 and not hidden else 0
					bad(f"{at_} ước cả mùa", abs((C["est_full_season"] or 0) - full) <= max(5, full * 1e-6), (C, full))
					A = d["accum"]
					kh = ch or "npp"
					if hidden:
						bad(f"{at_} theo khách", A["rows"] == [], A["rows"][:1])
					else:
						a27, a26 = TET[2027] - n * DAY, TET[2026] - n * DAY
						cur = money(w, a27, TET[2027] + off * DAY, kh, by="customer", old=False)
						was = _plus(money(w, a26, TET[2026] + off * DAY, kh, by="customer", old=False), portion(w, a26, TET[2026] + off * DAY, kh, "customer"))
						rows = {r["customer"]: r for r in A["rows"]}
						bad(f"{at_} theo khách", {k for k, v in {**cur, **was}.items() if v} <= set(rows) and all(near(r["cur"], cur.get(k, 0)) and
							near(r["prev"], was.get(k, 0)) and r["growth_pct"] is None and (r["route"] is None) is k.startswith("ls:") and
							not r["customer_name"].startswith("ls:") for k, r in rows.items()), (A["rows"][:3], cur, was))
						bad(f"{at_} tổng theo khách", near(A["total"]["prev"], sum(was.values()), 5) and A["prev_estimated"] and not A["cur_estimated"])
					if ch in (None, "npp"):
						now = {x["customer"] for x in live_lines(w, TET[2027] - n * DAY, TET[2027] + off * DAY, "npp")}
						before = {k for k, _, r in old_lines(w, (TET[2026] - n * DAY).replace(day=1), month_end(TET[2026]), "npp") if r["sales"] > 0}
						want = {"current": len(now), "prev_same_offset": 0 if hidden else len(before) if off == 0 else None}
						bad(f"{at_} độ phủ", d["coverage_npp"] == want, (d["coverage_npp"], want))
					bad(f"{at_} mốc, mùa chọn được", d["history"] == META and d["season_years"] == [y for y in sorted(TET) if TET[y] - n * DAY >= D(2023, 1, 1) and
						y <= t.year + 1 or t.year - 3 <= y <= t.year + 1], d["season_years"])
					was = tet.get_tet_dashboard(2027, ch, group, n)["sold_before_window"]
					bad(f"{at_} đã bán trước cửa sổ: mùa ở ERPNext như không có số cũ", d["sold_before_window"] == was, (d["sold_before_window"], was))
		c(f"{day}: đường luỹ kế, thẻ, theo khách, độ phủ của 4 kênh × {len(filters)} bộ lọc khớp dòng trần", not bad, bad[:6])


def tet_cu_(w):
	print("\n── Mùa Tết nằm ở hệ thống cũ; hai nhóm hàng Tết ──")
	with at(w, "2026-12-24") as (t, bad):
		kinds, amounts = set(), {}
		for year in (2025, 2026):
			for ch in (None, "npp", "mt"):
				for n in (14, 47, 60, 150):
					for group in (None, "Hàng Tết", "Hàng truyền thống"):
						got, want = tet.get_tet_dashboard(year, ch, group, n, 1)["sold_before_window"], sold_before(w, year, n, ch, group)
						kinds.add(want and want["estimated"])
						amounts.setdefault((year, n, group), {})[ch] = (got or {}).get("amount", 0)
						bad(f"{year} {ch} {n} {group}", got == want or (got and want and near(got["amount"], want["amount"], 5)
							and {**got, "amount": 0} == {**want, "amount": 0}), (got, want and {**want, "amount": float(want["amount"])}))
	c("mùa ở hệ thống cũ: số đã bán trước cửa sổ khớp dòng trần, tháng cắt ngang ghi là số ước", not bad and {True, False} <= kinds, (bad[:3], kinds))
	over = [(k, v, every[None]) for k, every in amounts.items() for v in every.values() if v > every[None] + 1]
	c("đã bán trước cửa sổ: không kênh nào bán nhiều hơn cả công ty", len(amounts) == 24 and not over, over[:4])
	with K.old_item_group(w, "MH13", "Quà Tết thử"), at(w, "2026-12-24") as (t, bad):
		for year, ch, n in ((2025, None, 14), (2026, None, 60), (2026, "npp", 14)):
			got, want = tet.get_tet_dashboard(year, ch, None, n, 1)["sold_before_window"], sold_before(w, year, n, ch, None)
			bad(f"{year} {ch} {n}", got and want and near(got["amount"], want["amount"], 5) and got["groups"] == want["groups"], (got, want))
	c("nhóm cũ có chữ Tết mà không phải nhóm hàng Tết đã chọn: không tính vào số đã bán trước cửa sổ", not bad, bad)
	month_sums.cache_clear()
	with K.second_tet_group(w, "MH02", "MH12") as group:
		tet_(w, ("2026-12-24",), ((150, None), (150, group)), ", hai nhóm hàng Tết")
	month_sums.cache_clear()
	with at(w, "2026-12-24") as (t, bad):
		for year in (2025, 2026):
			d = tet.get_tet_dashboard(year, None, None, 150, 1)
			bad(f"{year} mùa đã xong", d["cards"]["cur_estimated"] and d["cards"]["vs_prev_pct"] is None and d["accum"]["cur_estimated"], d["cards"])
			a, z = TET[year] - 150 * DAY, TET[year]
			buyers = {k for k, _, r in old_lines(w, a.replace(day=1), month_end(z)) if r["sales"] > 0}   # mua ở kênh nào cũng là đã mua
			moved = {k for k, _, _ in old_lines(w, a.replace(day=1), month_end(z), "npp", "old")} & roster(w, "mt")
			ms = _history.with_history(1, lambda so, y=year: tet._mt_status([g for g, k in S.KENH_NHOM.items() if k == "mt"], TET[y], 150, t, so))
			bad(f"{year} không có bảng chuỗi đã / chưa đặt", d["mt_status"] is None, d["mt_status"])
			bad(f"{year} chuỗi đã mua", {x["customer"] for x in ms["ordered"]} == buyers & roster(w, "mt") and moved <= buyers and
				ms["ordered_count"] + ms["pending_count"] == len(roster(w, "mt")), (ms["ordered_count"], buyers))
			bad("có khách đổi từ NPP sang MT để thử", bool(moved) or year != 2026, moved)
		now, plain = (tet.get_tet_dashboard(2027, None, None, 150, h)["mt_status"] for h in (1, None))
		bad("mùa đang chạy vẫn có bảng chuỗi đã / chưa đặt", now and now["ordered"] and now["ordered_count"] == plain["ordered_count"], (now, plain))
	c("xem lại mùa nằm hẳn ở hệ thống cũ: số ước, chuỗi đã mua lấy theo hệ thống cũ", not bad, bad)
	with at(w, "2026-12-24"):
		d, b = (tet.get_tet_dashboard(2025, None, None, 150, h) for h in (1, None))
		s = {x["year"]: x for x in d["series"]}
		drawn = [str(TET[2023] + p["off"] * DAY) for p in s[2023]["points"] if p["cum"] is not None]
	c("mùa trước tháng đầu của hệ thống cũ: chưa có; mùa bắt đầu giữa chừng: thiếu số, không vẽ trước tháng đầu", (s[2022]["coverage"],
		s[2023]["coverage"], drawn, d["data_start"], b["data_start"]) == ("none", "partial", [str(TET[2023])], "2023-01-01", "2026-05-01"),
		(s[2022]["coverage"], s[2023]["coverage"], drawn, d["data_start"], b["data_start"]))
	with at(w, "2026-12-24"):
		x = {y: tet.get_tet_dashboard(y, None, None, 150, 1)["cards"] for y in (2024, 2025)}
	c("mùa trước thiếu số: không ước cả mùa; mùa trước đủ số thì có", x[2024]["prev_coverage"] == "partial" and x[2024]["prev_full_season"] > 0
		and x[2024]["est_full_season"] is None and x[2025]["est_full_season"] > 0, x)


# ═══ Trả hàng, hoá đơn đầu kỳ, khách chuyển nhóm ═════════════════════════════
def ca_(w):
	print("\n── Trả hàng, hoá đơn đầu kỳ, khách chuyển nhóm, dòng không ghi mã ──")
	who, day = "Lữ hành thử 05", "2026-12-24"                # mua lần cuối ở hệ thống cũ tháng 6/2025, chưa có hoá đơn ERPNext nào

	def screens() -> dict:
		"""Khách đó trên các màn: (mua lại?, phân khúc, tháng mua cuối ở hệ thống cũ, ngày mua cuối, số đơn)."""
		row = next(x for x in manager.overview("dulich", 3, 1)["customers"] if x["customer"] == who)
		p = manager.customer_detail("dulich", who, 3, 1)["profile"]
		todo = {x["customer"]: x["segment"] for x in manager.action_center("dulich", 1)["rows"]}
		return {"mua lại": (row["is_back"], who in {x["customer"] for x in channel.get_tourism_dashboard(1)["returning_customers"]["list"]}),
			"mới": row["is_new"], "phân khúc": {row["segment"], p["segment"], customer.get_customer_detail(who, 1)["segment"], todo.get(who, row["segment"])},
			"tháng cũ": (row["last_old"], p["last_old"]), "ngày": (row["last_order"], p["last_order"], p["orders_all"])}

	back, buy = {"day": "2026-11-10", "customer": who, "amount": -2_000_000}, {"day": "2026-12-20", "customer": who, "amount": 30_000_000}
	begin = {"day": "2026-12-01", "customer": who, "amount": 8_000_000, "opening": True}
	quiet = {"mua lại": (False, False), "mới": False, "phân khúc": {"Mất"}, "tháng cũ": ("T6/2025",) * 2, "ngày": (None, None, 0)}
	for name, bills, want in (
			("chưa có hoá đơn ERPNext nào", [], quiet),
			("chỉ có hoá đơn đầu kỳ: công nợ chuyển sang, không phải lần mua", [begin], quiet),
			("chỉ trả hàng cũ: không phải lần mua", [back], quiet),
			("trả hàng tháng trước, mua tháng này: mua lại; chưa có kỳ trước nên chưa gọi là tăng trưởng", [back, begin, buy],
				{**quiet, "mua lại": (True, True), "phân khúc": {"Ổn định"}, "tháng cũ": (None, None), "ngày": ("2026-12-20",) * 2 + (1,)})):
		with K.billed(w, *bills), at(w, day):
			got = screens()
			c(f"khách cũ {name}", got == want, got)
	frappe.db.sql("UPDATE `tabCustomer` SET customer_name = 'Tên hiển thị thử' WHERE name = %s", (who,))
	with K.billed(w, back, buy), at(w, day):
		x = channel.get_tourism_dashboard(1)["returning_customers"]["list"]
		c("… màn Du lịch ghi tên hiển thị của khách mua lại, không ghi mã khách", [y["customer_name"] for y in x if y["customer"] == who] == ["Tên hiển thị thử"], x)
	frappe.db.sql("UPDATE `tabCustomer` SET customer_name = %s WHERE name = %s", (w.customer_name[who], who))
	frappe.db.commit()
	new = "Khách mới thử 2026"
	with K.billed(w, {"day": "2026-05-01", "customer": new, "amount": 8_000_000, "opening": True}), at(w, day):
		x = [[manager.customer_detail("npp", new, 12, h)["profile"][k] for k in ("first_order", "orders_all")] for h in (1, None)]
		own = dates(w, D(2026, 12, 24), sales=True)[new]
	c("hoá đơn đầu kỳ là nợ chuyển sang, không phải lần mua đầu — cả khi khách không có số ở hệ thống cũ", x == [[str(own[0]), len(own)]] * 2
		and str(own[0]) > "2026-05-01", (x, own))

	shop = "Siêu thị thử 03"                                    # chuỗi mua lần cuối 28/09/2026
	with K.billed(w, {"day": "2026-12-20", "customer": shop, "amount": -2_000_000}):
		mt_(w, ("2027-01-20",), ", chuỗi đã nghỉ rồi trả hàng")
		with at(w, "2027-01-20"):
			c("chuỗi đó vẫn nằm trong danh sách chưa mua lại", (shop, "T9/2026") in {(x["customer"], x["last"]) for x in channel.get_mt_dashboard(None, 1)["gone"]["rows"]})
	with K.regroup(w, "Khách thử 001", "NPP"):
		npp_(w, (day,), ", có khách vừa chuyển vào kênh")
		actions_(w, (day,), ", có khách vừa chuyển vào kênh")
	views = {"tổng quan": lambda: manager.overview("npp", 12, 1)["by_group"], "sản phẩm": lambda: manager.products("npp", 12, 1),
		"khách": lambda: manager.customer_detail("npp", "NPP Thử Nghiệm A", 12, 1)["products"]}
	with at(w, day):
		was = {k: f() for k, f in views.items()}
	with K.billed(w, {"day": "2026-12-05", "customer": "NPP Thử Nghiệm A", "amount": 2_000_000, "item": None}), at(w, day):
		c("dòng hoá đơn không ghi mã hàng: không thành một mặt hàng trống tên", [k for k, f in views.items() if f() != was[k]] == [])
	buys = [{"day": d, "customer": "NPP Thử Nghiệm C", "amount": v * 1_000_000} for d, v in (("2026-11-15", 100), ("2026-12-01", 75), ("2026-12-30", 1))]
	for bills, want in ((buys, False), ([buys[0], buys[2]], True)):   # 76 triệu so với 100 triệu; 1 triệu so với 100 triệu
		with K.billed(w, *bills), at(w, "2026-12-31"):
			x = [a["message"] for a in manager.insights("npp")["alerts"] if a["type"] == "declining" and a["customer"] == buys[0]["customer"]]
			c(f"ngày 31, so cùng kỳ tháng trước: {'báo giảm khi giảm thật' if want else 'ngày 1 tháng này không bị tính vào tháng trước'}", bool(x) is want, x)


# ═══ Tắt số cũ ═══════════════════════════════════════════════════════════════
CALLS = {
	"npp": lambda h: channel.get_npp_dashboard(h), "mt": lambda h: channel.get_mt_dashboard("KH-THU-0101", h),
	"du lịch": lambda h: channel.get_tourism_dashboard(h), "khách": lambda h: customer.get_customer_detail("NPP Thử Nghiệm A", h),
	"hàng đợi": lambda h: actions.get_action_queues(None, h), "tổng quan kênh": lambda h: manager.overview("npp", 3, h),
	"sản phẩm": lambda h: manager.products("npp", 3, h), "mục tiêu": lambda h: manager.targets("npp", 1, h),
	"cần xử lý": lambda h: manager.action_center("npp", h), "khách của kênh": lambda h: manager.customer_detail("npp", "NPP Thử Nghiệm A", 12, h),
	"bảng doanh số": lambda h: manager.sales_matrix("npp", None, h), "chỉ tiêu": lambda h: targets.get_target_attainment(2026, 12, h),
	"Tết": lambda h: tet.get_tet_dashboard(None, None, None, None, h),
}


def tat_(w):
	print("\n── Tắt / hỏng / không có quyền ──")
	with K.on("2026-12-24"):
		base = {k: f(None) for k, f in CALLS.items()}
		on = {k: f(1) for k, f in CALLS.items()}
		c("không gửi hist → không có khoá nào của số cũ", not any("history" in str(v) for v in base.values()),
			[k for k, v in base.items() if "history" in str(v)])
		c("bật số cũ thì mọi màn đều đổi", [k for k in CALLS if on[k] == base[k]] in ([], ["hàng đợi"], ["cần xử lý"], ["hàng đợi", "cần xử lý"]),
			[k for k in CALLS if on[k] == base[k]])
		logged = len(frappe.LOGGED)
		c("không màn nào ghi Error Log", logged == 0, frappe.LOGGED[:2])
		K.switch(False)
		c("quản trị tắt \"Dùng trong báo cáo\" → như chưa có số cũ", all(f(1) == base[k] for k, f in CALLS.items()),
			[k for k, f in CALLS.items() if f(1) != base[k]])
		K.switch(True)
		from pkd.api import _history as H
		keep = H.History.window

		def broken(self, *a, **k):
			raise RuntimeError("Khách bí mật 007")

		H.History.window = broken
		try:
			K.forget()
			c("lớp đọc số cũ hỏng → báo cáo vẫn chạy như chưa có số cũ", all(f(1) == base[k] for k, f in CALLS.items()),
				[k for k, f in CALLS.items() if f(1) != base[k]])
			c("Error Log không mang chữ của lỗi", len(frappe.LOGGED) > logged and "bí mật" not in str(frappe.LOGGED), frappe.LOGGED[-1:])
		finally:
			H.History.window = keep
			del frappe.LOGGED[:]
			K.forget()
		K.login("nguoi.la@example.com", roles=("Sales User",))
		c("không có vai Phòng Kinh doanh → bị chặn ở mọi màn", {err(f, 1) for f in CALLS.values()} == {"PermissionError"}, {k: err(f, 1) for k, f in CALLS.items()})
		K.login(K.USER)
		c("tham số sai vẫn báo lỗi nghiệp vụ", (err(manager.overview, "xx", 3, 1), err(customer.get_customer_detail, "không có", 1),
			err(tet.get_tet_dashboard, None, "xx", None, None, 1), err(manager.customer_detail, "mt", "NPP Thử Nghiệm A", 12, 1)) == ("ValidationError",) * 4)


@contextlib.contextmanager
def cutover(month):
	"""Mốc số cũ lùi về `month`: các tháng sau đó tới 4/2026 không hệ thống nào có số."""
	frappe.db.set_single_value("BC Settings", "ls_cutover", month)
	K.forget()
	try:
		yield
	finally:
		frappe.db.set_single_value("BC Settings", "ls_cutover", CUT)
		K.forget()


def ho_(w):
	print("\n── Có tháng không hệ thống nào đủ số ──")
	gap = ["2026-03", "2026-04"]
	with cutover("2026-02"):
		with at(w, "2026-12-24"):
			d = channel.get_npp_dashboard(1)
			c("NPP: 12 tháng thiếu số → không tính DSO", d["debt"]["dso"] is None and d["history"]["gap"] == gap, (d["debt"]["dso"], d["history"]))
			d = manager.overview("npp", 12, 1)
			c("Quản lý kênh: kỳ thiếu tháng → không %, không DSO, vẫn có mốc cả năm trước", d["growth"]["prev"] is None and d["growth"]["ly"] is None
				and (d["growth"]["growth_pct"], d["growth"]["yoy_pct"], d["totals"]["dso"], d["risk"]["dso"]) == (None,) * 4
				and d["growth"]["ly_full"]["label"] == "T1–T12/2025" and d["history"]["gap"] == gap, (d["growth"], d["history"]))
			c("… không xếp hạng khách theo bình quân tháng thấp giả: hạng tính trên 12 tháng nên xem kỳ nào cũng vậy", all({r["rank"] for r in
				manager.overview("npp", n, 1)["customers"]} == {None} for n in (3, 12)) and {r["losing"] for r in manager.action_center("npp", 1)["rows"]} == {0.0})
			d = manager.products("npp", 12, 1)
			c("Sản phẩm: không cặp kỳ → không so mã nào", d["compare"] is None and d["top"] and all(x["compare"] is None and x["growth_pct"] is None
				for x in d["top"]) and not (d["movers"]["up_abs"] or d["movers"]["down"]) and d["history"]["gap"] == gap, d["history"])
			d = customer.get_customer_detail("NPP Thử Nghiệm A", 1)
			c("Trang khách: năm thiếu tháng không tính %, không có bình quân tháng và hạng", [(x["label"], x["gap"], x["since"], x["pct"]) for x in d["years"][:2]] ==
				[("2026-2027", False, None, None), ("2025-2026", True, None, None)] and d["years"][2]["pct"] is not None and d["history"]["gap"] == gap
				and (d["profile"]["avg_monthly"], d["profile"]["hang"]) == (None, None), (d["years"], d["profile"]))
			d = manager.customer_detail("npp", "NPP Thử Nghiệm A", 12, 1)
			c("Phân tích khách: không so, không DSO, không hạng", d["sales"]["growth_pct"] is None and d["finance"]["dso"] is None and d["products_compare"] is None
				and (d["profile"]["avg_monthly"], d["profile"]["rank"]) == (None, None)
				and all(x["delta"] is None for x in d["products"]) and d["history"]["gap"] == gap, d["sales"]["prev"])
			d = manager.sales_matrix("npp", "2025-2026", 1)
			c("Bảng doanh số: năm thiếu tháng không so", d["compare"] is None and d["totals"]["compare"] is None and d["history"]["gap"]["cur"] == gap, d["history"])
			c("Chỉ tiêu: ghi rõ tháng thiếu của năm đang xem", targets.get_target_attainment(2026, None, 1)["history"]["gap"] == gap)
		with at(w, "2027-04-10"):
			ly = {x["month"]: x["ly"] for x in channel.get_npp_dashboard(1)["series_12m"]}
			c("cùng kỳ rơi vào tháng thiếu → để trống", ly["2027-03"] is None and ly["2027-04"] is None and ly["2027-02"] > 0, ly)
			t, m = manager.targets("npp", 1, 1), {x["thang"]: x["ly"] for x in targets.get_target_attainment(2027, None, 1)["matrix"] if x["kenh"] == "npp"}
			c("Mục tiêu, Chỉ tiêu: cùng tháng năm trước thiếu số → để trống", t["totals"]["ly"] is None and all(r["ly"] is None for r in t["rows"])
				and m[3] is None and m[2] > 0, (t["totals"], m))
			target(2027, 4, "Nhà phân phối")
			g = [x for r in targets.get_target_attainment(2027, 4, 1)["matrix"] for x in r["by_item_group"]]
			c("… từng nhóm hàng cũng vậy", [(x["item_group"], x["target"], x["ly"]) for x in g] == [("Hàng Tết", 500_000_000, None)], g)
		with at(w, "2027-05-20"):
			d = channel.get_mt_dashboard(None, 1)
			c("MT: năm trước thiếu số → không YoY, không kết luận chuỗi đã nghỉ", d["yoy"]["ok"] is False and "gone" not in d
				and all(x["yoy"] is None and x["yoy_pct"] is None for x in d["chains"]), d["yoy"])
	with cutover("2025-12"), at(w, "2026-12-24"):
		s = {x["year"]: x for x in tet.get_tet_dashboard(2027, None, None, 150, 1)["series"]}[2026]
		days = [str(TET[2026] + p["off"] * DAY) for p in s["points"] if p["cum"] is not None]
		c("Tết: mốc nằm giữa mùa → vẽ cuối tháng tới mốc, sau mốc vẽ từng ngày, ghi thiếu số", s["coverage"] == "partial"
			and days[:4] == ["2025-09-30", "2025-10-31", "2025-11-30", "2025-12-31"] and days[4:] == [str(D(2026, 1, 1) + i * DAY) for i in range(48)], days[:6])


GROUPS = {"npp": npp_, "mt": mt_, "dulich": dulich_, "khach": customer_, "hanhdong": actions_, "ql_tongquan": ql_tongquan_,
	"ql_sanpham": ql_sanpham_, "ql_chitieu": ql_chitieu_, "ql_khach": ql_khach_, "ql_bang": ql_bang_, "chitieu": chitieu_, "tet": tet_, "tet_cu": tet_cu_, "ho": ho_,
	"ca": ca_, "tat": tat_}


def main():
	args = sys.argv[1:]
	wrong = [a for a in args if a.removeprefix("-") not in GROUPS]
	if wrong:
		sys.exit(f"không có nhóm {wrong}, chỉ có: {' '.join(GROUPS)}")
	w = K.full_world()
	OFF.add("NPP Thử Nghiệm F")
	for code, kind in w.kind.items():   # mã chưa nối: hàng Tết / truyền thống vào nhóm đang dùng, còn lại giữ tên nhóm ở hệ thống cũ
		OLD_GROUP[code] = {"tet": "Hàng Tết", "traditional": "Hàng truyền thống"}.get(kind) or {"MH13": "Hộp"}.get(code, "Sản phẩm")
	for name in [a for a in args if a in GROUPS] or [g for g in GROUPS if f"-{g}" not in args]:
		GROUPS[name](w)
	seed.reset(only=K.TABLES)
	c.done()


if __name__ == "__main__":
	main()
