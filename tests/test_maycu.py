"""/kd trên iPhone cũ (iOS 13.4 trở lên): phần không cần trình duyệt. Phần mở trang thật: ui_maycu.mjs. Không cần MariaDB, không cần repo bc.

css     CSS không dùng thứ máy cũ chưa hiểu mà thiếu là hỏng: inset, :is() / :where(), :has() lẫn trong danh sách bộ chọn (cả luật bị bỏ),
        gap của khung flex (14.5), overflow-wrap: anywhere và :has() (15.4), cqi (16) phải có phần thay thế
js      cú pháp và hàm mà máy cũ chưa có; gap viết thẳng trong style="…"; biểu đồ có Chart.js 3 dự phòng
path    phiên bản nằm trong đường dẫn: không import map, import nào cũng tương đối và trỏ tới tệp có thật
server  pkd/asset_renderer.py: nội dung, kiểu tệp, thời hạn giữ, 304, 404; phiên bản đổi khi và chỉ khi nội dung đổi

Chạy: python3 -B tests/test_maycu.py [css js path server]
"""
import importlib.util
import os
import re
import shutil
import sys
import tempfile
import types

ROOT = os.environ.get("PKD_APP_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB, WWW = (os.path.join(ROOT, "pkd", x) for x in ("public/pkd", "www"))
so = {"đạt": 0, "trượt": 0}


def c(nhan, dung, them=""):
	so["đạt" if dung else "trượt"] += 1
	print(f"  {'✓' if dung else '✗'} {nhan}{'' if dung else f'  {str(them)[:900]}'}")


def rong(nhan, ds, them=True):
	"""Đạt khi ds rỗng (và them đúng)."""
	c(nhan, not ds and them, f"{len(ds)} chỗ: " + " · ".join(map(str, ds[:8])))


def doc(tep):
	with open(tep, encoding="utf-8") as f:
		return f.read()


def ten(tep):
	return os.path.relpath(tep, PUB)


def bo_ghi_chu(s, js=False):
	"""Bỏ lời ghi. JS: `//` ngay sau dấu hai chấm hay dấu nháy là địa chỉ web, không phải lời ghi."""
	s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
	return re.sub(r"(?<![:\"'`])//[^\n]*", "", s) if js else s


TEP = sorted(os.path.join(d, t) for d, _con, ds in os.walk(PUB) for t in ds)
CSS, JS = ([t for t in TEP if t.endswith(x)] for x in (".css", ".js"))
MA = {t: bo_ghi_chu(doc(t), True) for t in JS}
HTML = re.sub(r"<!--.*?-->|{#.*?#}", "", doc(f"{WWW}/kd.html"), flags=re.S)


# ─── CSS ─────────────────────────────────────────────────────────────────────
def luat_css(css):
	"""[(các @… bao ngoài, [bộ chọn], {thuộc tính: giá trị cuối}, [(thuộc tính, giá trị)])]"""
	ra, ngan = [], []
	for m in re.finditer(r"([^{}]*)([{}])", bo_ghi_chu(css)):
		if m[2] == "{":
			ngan.append(re.split(r';(?=(?:[^"]*"[^"]*")*[^"]*$)', m[1])[-1].strip())   # dấu ; trong [style*="…"] là của bộ chọn
			continue
		bo_chon = " ".join(ngan.pop().split())
		khai = [(k, v.strip()) for k, v in re.findall(r"([\w-]+)\s*:((?:[^;()]|\([^()]*(?:\([^()]*\)[^()]*)*\))+)", m[1])]
		if khai:
			ra.append((list(ngan), [x.strip() for x in re.split(r",(?![^(\[]*[)\]])", bo_chon)], dict(khai), khai))
	return ra


def px(gia_tri):
	"""gap → khe rộng nhất, đổi ra px."""
	return max([float(n) * (16 if dv == "rem" else 1) for n, dv in re.findall(r"([\d.]+)(px|rem)", gia_tri)] or [0])


LUAT = [x for t in CSS for x in luat_css(doc(t))]
THUONG = [x for x in LUAT if not any("@supports not" in b for b in x[0])]


def thay_the(dieu_kien):
	"""{bộ chọn: khai báo} trong @supports not (dieu_kien)."""
	return {x: d for bao, bc, d, _k in LUAT if f"@supports not ({dieu_kien})" in bao for x in bc}


KHONG_GAP, KHONG_ANYWHERE = thay_the("margin-inline: 0"), thay_the("overflow-wrap: anywhere")
FLEX, LUOI = ({x for _b, bc, d, _k in THUONG if re.fullmatch(kieu, d.get("display", "")) for x in bc} for kieu in (r"(?:inline-)?flex", r"(?:inline-)?grid"))
# Lớp chép từ cổng NPP sang mà chưa màn nào dùng: chưa cần phần thay thế. Dùng tới thì phép dưới đòi ngay.
CHU = "\n".join([*MA.values(), HTML])
DAU_LOP = {x for x in re.findall(r"(kd-[\w-]+-)\$\{", CHU)}   # `kd-badge-${kieu}`


def co_dung(bo_chon):
	return all(re.search(rf"(?<![\w-]){re.escape(x)}(?![\w-])", CHU) or x.startswith(tuple(DAU_LOP)) for x in re.findall(r"\.(kd-[\w-]+)", re.sub(r":not\([^)]*\)", "", bo_chon)))


def css():
	c("có đủ tệp để soát", CSS == [f"{PUB}/shell.css"] and len(JS) >= 55 and len(LUAT) > 700 and "<style" not in CHU, [CSS, len(JS), len(LUAT)])
	INSET = r"(?<![\w-])inset(?:-(?:inline|block)(?:-(?:start|end))?)?\s*:|\.style\.inset"
	rong("không nơi nào dùng inset (14.5): viết top / right / bottom / left", [f"{ten(t)}: {m[0]}" for t in [*CSS, *JS, f"{WWW}/kd.html"] for m in re.finditer(INSET, bo_ghi_chu(doc(t), t.endswith(".js")))])
	c("… phép này nhận ra inset thật, bỏ qua env(safe-area-inset-…), box-shadow: inset", re.search(INSET, ".a{inset:0}") and not re.search(INSET, "padding: env(safe-area-inset-bottom); box-shadow: inset 0 1px #fff"))
	rong("không bộ chọn nào dùng :is() / :where() (dưới 14 thì cả luật bị bỏ)", [x for _b, bc, _d, _k in LUAT for x in bc if re.search(r":(?:is|where)\(", x)])
	RIENG = r":(?:has\(|focus-visible|fullscreen|modal)|::-webkit-date"
	rong(":has(), :focus-visible đứng ở luật riêng, không kéo bộ chọn thường mất theo", [bc for _b, bc, _d, _k in LUAT if len({bool(re.search(RIENG, x)) for x in bc}) > 1])
	DON_VI = r"\d(?:[dsl]v[hw]|cq(?:w|h|i|b|min|max))\b"
	co = [(bc, i, k, v, khai) for _b, bc, _d, khai in LUAT for i, (k, v) in enumerate(khai) if re.search(DON_VI, v)]
	rong(f"{len(co)} cỡ chữ theo cqi (16), dvh …: ngay trước đó có dòng cùng thuộc tính viết bằng đơn vị cũ",
		[f"{bc} {{ {k}: {v} }}" for bc, i, k, v, khai in co if not any(k2 == k and not re.search(DON_VI, v2) for k2, v2 in khai[:i])], len(co) >= 4)
	rong("appearance (15.4), backdrop-filter (18) đều kèm bản -webkit-", [f"{bc} {{ {k} }}" for _b, bc, d, _k in LUAT for k in ("appearance", "backdrop-filter") if k in d and d.get(f"-webkit-{k}") != d[k] and all(map(co_dung, bc))])

	def be_rong(bao):
		return " ".join(b for b in bao if b.startswith("@media"))

	# không phải lưới thì là khung flex, kể cả lớp chỉ ghi gap (display nằm ở lớp khác của cùng thẻ)
	phai = {(x, be_rong(bao)) for bao, bc, d, _k in THUONG for k in ("gap", "column-gap", "row-gap") if px(d.get(k, "0")) >= 4 for x in bc if co_dung(x) and not {x, x.split()[-1]} & LUOI}
	co_le = [(y.replace(" > ", " "), be_rong(bao)) for bao, bc, d, _k in LUAT if "@supports not (margin-inline: 0)" in bao for y in bc if " " in y and any(re.search("[1-9]", v) for k, v in d.items() if re.match("margin|padding", k))]
	# chỉ chứa một dòng chữ · gap viết lại trong style="…" của npp.js, nhóm js soát · ô bảng: phép ngay dưới · lề ghi theo tên từng phần tử con
	MIEN = {".kd-mini-panel .kd-mini-head", ".kd-aging-list", ".kd-table td", ".kd-ls-bar"}
	# ".kd-mini-panel .kd-old-mini" cũng là ".kd-old-mini": lề thay thế viết cho phần cuối của bộ chọn là đủ; viết ở một @media khác thì không
	rong(f"cả {len(phai)} khung flex có gap từ 4px đang dùng đều có lề thay thế trong @supports not (margin-inline: 0), ở đúng những bề rộng có gap",
		sorted(f"{x} {b}" for x, b in phai if x not in MIEN and not any(b2 in ("", b) and re.match(re.escape(z) + r"(?::not\([^)]*\))? ", y) for y, b2 in co_le for z in {x.replace(" > ", " "), x.split()[-1]})), len(phai) > 50)
	c("… ô của bảng dạng thẻ thì có ở phần của iOS dưới 15.4 (cả hai đời máy đều không có :has())", any(x.startswith(".kd-table td") and x.endswith("::before") and "margin-right" in d for x, d in KHONG_ANYWHERE.items()))

	anywhere = {x for _b, bc, d, _k in THUONG if "anywhere" in d.get("overflow-wrap", "") and ":has(" not in "".join(bc) for x in bc if co_dung(x)}
	rong(f"cả {len(anywhere)} nơi dùng overflow-wrap: anywhere (15.4) đều có phần thay thế trong @supports not (overflow-wrap: anywhere)", sorted(anywhere - set(KHONG_ANYWHERE)), len(anywhere) >= 9)
	rong("khung có aspect-ratio (15) thì phải có chiều cao thay thế: chưa màn nào dùng", [x for _b, bc, d, _k in LUAT if "aspect-ratio" in d for x in bc if co_dung(x)] + [ten(t) for t, s in MA.items() if "aspect-ratio" in s])


# ─── JS ──────────────────────────────────────────────────────────────────────
def khop(cum, the, lop, kieu):
	"""Thẻ `the` có các lớp `lop`, style `kieu` khớp cụm bộ chọn đơn `cum` không (tên thẻ, .lớp, [style*="…"], :not(…) của hai thứ đó)."""
	tru = [khop(x, the, lop, kieu) for x in re.findall(r":not\(((?:[^()\"]|\"[^\"]*\")*)\)", cum)]
	cum = re.sub(r":not\((?:[^()\"]|\"[^\"]*\")*\)", "", cum)
	return not any(tru) and all(x in kieu for x in re.findall(r'\[style\*="([^"]+)"\]', cum)) and set(re.findall(r"\.([\w-]+)", con := re.sub(r"\[[^\]]*\]", "", cum))) <= lop and re.match(r"[a-z]*", con)[0] in ("", the)


def js():
	THE = re.compile(r"""<([a-z][a-z0-9]*)((?:\s+[\w-]+(?:=(?:"[^"]*"|'[^']*'))?)*)""")
	tong, chua = 0, []
	for t, s in MA.items():
		khe = [(m[1], dict(re.findall(r'([\w-]+)="([^"]*)"', m[2]))) for m in THE.finditer(s)]
		khe = [(the, set(re.findall(r"[\w-]+", a.get("class", ""))), a["style"]) for the, a in khe if re.search(r"(?<![\w-])gap:", a.get("style", ""))]
		if len(khe) != len(re.findall(r"(?<![\w-])gap:", s)) or re.search(r"\.(?:gap|rowGap|columnGap)\s*=", s):
			chua.append(f"{ten(t)}: có gap nằm ngoài style=\"…\" của một thẻ, phép này không soát được")
		for the, lop, kieu in khe:
			if "grid" in re.sub(r"grid-", "", kieu) or not ("flex" in kieu or any(f".{x}" in FLEX for x in lop)):
				continue
			tong += 1
			rong_ = re.search(r"(?<![\w-])gap:\s*(\d+)px", kieu)
			if not rong_ or (int(rong_[1]) >= 4 and not any(khop(y.split(" > ")[0], the, lop, kieu) and re.search(rf"(?<![\d.]){rong_[1]}px", " ".join(d.get(f"margin-{b}", "") for b in ("left", "right", "bottom")))
					for y, d in KHONG_GAP.items() if " > " in y)):
				chua.append(f"{ten(t)}: <{the} class=\"{' '.join(sorted(lop))}\" style=\"{kieu[:70]}\">")
	rong(f"{tong} khung flex viết gap thẳng trong JS đều có lề thay thế đúng cỡ", chua, tong > 20)
	rong("overflow-wrap: anywhere viết thẳng trong JS thì cũng vậy", [f"{ten(t)}: {x}" for t, s in MA.items() for x in re.findall(r"overflow-wrap:\s*anywhere", s) if f'[style*="{x}"]' not in KHONG_ANYWHERE])
	for nhan, mau in {   # cú pháp thì cả tệp không chạy, hàm thì hỏng giữa chừng
		"??= ||= &&= (14)": r"\?\?=|\|\|=|&&=",
		"await ngoài hàm (15)": r"(?m)^(?:(?:export )?(?:const|let|var) [^=\n]+= *)?await\b",
		"thuộc tính lớp (14.5), thành phần riêng của lớp (15), khối static (16.4)": r"\bthis\.#\w|\bstatic\s*\{|\bstatic\s+\w+\s*[=;]",
		"nhìn lùi trong biểu thức chính quy (16.4)": r"\(\?<[=!]",
		".at(), .findLast() (15.4), .toSorted() … (16)": r"\.(?:at|findLast|findLastIndex|toSorted|toReversed|toSpliced)\(",
		"replaceAll (13.4 đã có), Object.hasOwn, structuredClone, randomUUID (15.4), AbortSignal.timeout (16)": r"\bObject\.hasOwn\(|\bstructuredClone\(|\brandomUUID\(|\bAbortSignal\.(?:timeout|any)\(",
		"replaceChildren (14)": r"\.replaceChildren\(",
	}.items():
		rong(f"không dùng {nhan}", [f"{ten(t)}: {m[0]}" for t, s in MA.items() for m in re.finditer(mau, s)])

	s = MA[f"{PUB}/components/chart.js"]
	ban = re.findall(r"(SRC\w*) = '[^']*chart\.js@([\d.]+)/", s)
	c("biểu đồ: nạp Chart.js 4, vẫn trống (dưới 14.5 không đọc được bản 4) thì nạp 3.9.1", [b for _t, b in ban] == ["4.4.0", "3.9.1"] and all(f"if (!window.Chart) await loadScript({t});" in s for t, _b in ban), ban)
	vien = [(ten(t), s[max(0, m.start() - 200):m.end() + 200]) for t, s in MA.items() for m in re.finditer(r"border:\s*{\s*display:\s*false", s)]
	rong("… trục nào bỏ đường viền kiểu bản 4 (border: { display: false }) cũng bỏ theo kiểu bản 3 (grid: { drawBorder: false })", [t for t, s in vien if "drawBorder: false" not in s], len(vien) >= 1)


# ─── Đường dẫn ───────────────────────────────────────────────────────────────
def path():
	def toi(t, x):
		return os.path.normpath(os.path.join(os.path.dirname(t), x))

	tinh = [(t, m[1] or m[2]) for t, s in MA.items() for m in re.finditer(r"""(?m)^[ \t]*(?:import|export)\b[^'"`;()]*?\bfrom\s*['"]([^'"]+)['"]|^[ \t]*import\s*['"]([^'"]+)['"]""", s)]
	rong(f"cả {len(tinh)} câu import tĩnh đều tương đối, không mang ?v= (sinh ra bản thứ hai của cùng một tệp), trỏ tới tệp có thật",
		[f"{ten(t)}: {x}" for t, x in tinh if not (x.startswith(("./", "../")) and os.path.isfile(toi(t, x)))], len(tinh) > 200)
	shell = MA[f"{PUB}/shell.js"]
	man = re.findall(r"import\(withV\('\./views/([\w-]+\.js)'\)\)", shell)
	c("import() chỉ có ở shell.js, mỗi màn khai đúng một tệp có thật", len(man) >= 22 and len(man) == len(set(man)) == len(re.findall(r"\bimport\(", "\n".join(MA.values()))) and all(os.path.isfile(f"{PUB}/views/{x}") for x in man), man)
	c("kd.html: không import map, nạp shell.css và shell.js qua asset_base", not re.search("importmap", HTML) and all(f'"{{{{ asset_base }}}}/{x}"' in HTML for x in ("shell.css", "shell.js")) and "/assets/pkd" not in HTML + "\n".join(MA.values()))
	hai = re.search(r"const BUILD = '([^']+)'", shell)[1], re.search(r'SHELL_BUILD = "([^"]+)"', doc(f"{WWW}/kd.py"))[1]
	c("dấu bản trong shell.js và kd.py khớp nhau", hai[0] == hai[1], hai)
	c("báo máy cũ cần iOS 13.4, thử bằng đúng cú pháp của đời đó", "iPhone cần iOS 13.4 trở lên" in HTML and "new Function('a?.b ?? c')" in HTML and any(re.search(r"\?\?|\?\.(?!\d)", s) for s in MA.values()))


# ─── Máy chủ trả tệp ─────────────────────────────────────────────────────────
class Response:
	"""Phần của werkzeug mà asset_renderer.py dùng."""

	def __init__(self, response=b"", status=200, mimetype="text/plain", headers=None):
		self.body = response.encode() if isinstance(response, str) else response
		self.status, self.headers = status, {"Content-Type": mimetype, **(headers or {})}

	def set_etag(self, etag):
		self.headers["ETag"] = f'"{etag}"'

	def make_conditional(self, request):
		if request.get("If-None-Match") == self.headers["ETag"]:
			self.status, self.body = 304, b""


class BaseRenderer:
	def __init__(self, path=None, http_status_code=None):
		self.path = path


def server():
	fr = types.ModuleType("frappe")
	fr.get_app_path, fr.local = lambda app, *phan: os.path.join(ROOT, app, *phan), types.SimpleNamespace(request=None)
	gia = {"frappe": fr, "frappe.website": None, "frappe.website.page_renderers": None, "frappe.website.page_renderers.base_renderer": {"BaseRenderer": BaseRenderer}, "werkzeug": None, "werkzeug.wrappers": {"Response": Response}}
	cu = {k: sys.modules.get(k) for k in gia}
	for k, v in gia.items():
		sys.modules[k] = v if isinstance(v, types.ModuleType) else types.ModuleType(k)
		sys.modules[k].__dict__.update(v if isinstance(v, dict) else {})
	spec = importlib.util.spec_from_file_location("ar", f"{ROOT}/pkd/asset_renderer.py")
	ar = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(ar)
	for k, v in cu.items():
		sys.modules.pop(k) if v is None else sys.modules.__setitem__(k, v)

	def tra(duong, etag=None):
		"""Như Frappe: lớp khai ở hooks.py nhận địa chỉ thì trả lời, không thì None (Frappe đi tiếp tới các trang www)."""
		r = ar.PKDAssetRenderer(duong.lstrip("/"))
		fr.local.request = {"If-None-Match": etag}
		return r.render() if r.can_render() else None

	def ban():
		ar._state["checked"] = 0.0   # quá 5 giây rồi
		return ar.asset_version()

	c("khai ở hooks.py, đúng lớp này", re.search(r'(?m)^page_renderer = \[?"pkd\.asset_renderer\.PKDAssetRenderer"\]?', doc(f"{ROOT}/pkd/hooks.py")))
	c("chỉ nhận /kd-assets/…, không đụng trang nào khác", all(tra(x) is None for x in ("/kd", "/kd-asset", "/bc-assets/1/shell.js", "/app/kd-assets/1/shell.js", "/login")))
	base, sai = ar.asset_base(), []
	c("asset_base = /kd-assets/<12 ký tự băm>", re.fullmatch(r"/kd-assets/[0-9a-f]{12}", base) and base.endswith(ban()), base)
	for t in [*CSS, *JS]:
		r = tra(f"{base}/{ten(t)}")
		with open(t, "rb") as f:
			if not (r.status == 200 and r.body == f.read() and r.headers["Content-Type"].startswith("text/css" if t.endswith(".css") else "application/javascript") and r.headers["Cache-Control"] == "public, max-age=31536000, immutable"):
				sai.append((ten(t), r.status, r.headers))
	rong("tệp .js, .css nào cũng đúng nội dung, đúng kiểu, được giữ một năm", sai)

	goc, tam = ar.asset_root, os.path.realpath(tempfile.mkdtemp(prefix="pkd-maycu-"))
	try:
		pub = os.path.join(tam, "pkd")
		os.makedirs(f"{pub}/lib")
		ar.asset_root = lambda: pub

		def ghi(rel, chu, cu=""):
			with open(os.path.join(pub, rel), "w", encoding="utf-8") as f:
				f.write(chu)

		ghi("shell.js", "mot")
		ghi("lib/api.js", "hai")
		ghi("ghi-chu.md", "x")
		v1 = ban()
		os.utime(f"{pub}/shell.js", (1, 1))
		ghi("ghi-chu.md", "yy")
		c("phiên bản đứng yên khi chỉ giờ sửa đổi, khi tệp không phục vụ đổi", ban() == v1)
		cac = {"đầu": v1}
		for viec, lam in {
			"sửa một tệp, cỡ không đổi": lambda: ghi("lib/api.js", "ba!"),
			"thêm tệp": lambda: ghi("lib/them.js", "x"),
			"đổi tên tệp": lambda: os.rename(f"{pub}/lib/them.js", f"{pub}/lib/ten.js"),
			"đổi chỗ nội dung hai tệp": lambda: (ghi("shell.js", "ba!"), ghi("lib/api.js", "mot")),
			"xoá tệp": lambda: os.remove(f"{pub}/lib/ten.js"),
		}.items():
			lam()
			cac[viec] = ban()
		c(f"phiên bản đổi khi {', '.join(list(cac)[1:])}; mỗi nội dung một phiên bản", len(set(cac.values())) == len(cac), cac)
		r = tra(f"/kd-assets/{v1}/lib/api.js")
		c("tab đang giữ phiên bản cũ: nhận nội dung đang có trên máy chủ, không được giữ lại", r.status == 200 and r.body == b"mot" and r.headers["Cache-Control"] == "no-cache", r.headers)
		r = tra(f"/kd-assets/{ban()}/lib/api.js")
		c("… phiên bản đang chạy: cùng nội dung, giữ một năm", r.body == b"mot" and "immutable" in r.headers["Cache-Control"], r.headers)
		r = tra(f"/kd-assets/{ban()}/lib/api.js", r.headers["ETag"])
		c("máy khách đang giữ đúng bản đó → 304, không gửi lại thân", r.status == 304 and not r.body, r.status)
		with open(f"{tam}/ngoai.js", "w", encoding="utf-8") as f:
			f.write("bí mật")
		la = {x: (r.status, r.body[:30]) for x in ("khong-co.js", "../ngoai.js", "lib/../../ngoai.js", "/etc/passwd", f"{tam}/ngoai.js", "ghi-chu.md", "lib", "lib/", "")
			if (r := tra(f"/kd-assets/{ban()}/{x}")).status != 404 or r.headers["Cache-Control"] != "no-cache"}
		c("tệp không có, thoát khỏi thư mục, loại khác → 404, không được giữ lại", not la and tra("/kd-assets/shell.js").status == 404, la)
	finally:
		ar.asset_root = goc
		shutil.rmtree(tam)


NHOM = {"css": css, "js": js, "path": path, "server": server}

if __name__ == "__main__":
	for x in sys.argv[1:] or NHOM:
		print(f"\n── {x} ──")
		NHOM[x]()
	print(f"\n{so['đạt']} đạt, {so['trượt']} trượt")
	sys.exit(1 if so["trượt"] else 0)
