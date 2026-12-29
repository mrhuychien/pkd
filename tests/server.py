"""Máy chủ thử của cổng /kd, dùng cho MỌI bộ thử giao diện: trang www/kd.html thật + Python thật của pkd trên Frappe giả +
MariaDB (bộ giả của repo bc, xem kd_seed.py). Không mạng.

	python3 tests/server.py <cổng> [YYYY-MM-DD]     "hôm nay" giả = ngày đó, mặc định 2026-12-24

DB = BC_TEST_DB, mặc định pkd_test_ui như seed_ui.py — nạp bằng seed_ui.py trước (nạp lại DB thì chạy lại máy chủ: cache Redis
giả nằm trong tiến trình này).
KD_UI_ROLE = kd (mặc định: chỉ vai Sales Dashboard) | admin (thêm System Manager).
KD_UI_MA   = mã CSRF của phiên đang có: khởi động lại máy chủ thật thì phiên (nằm trong Redis) còn nguyên, trang đang mở gọi tiếp được.
KD_UI_CSS  = file CSS thay cho GOC bên dưới, vd website.bundle.css dựng từ mã Frappe — để chụp ảnh đúng như trang thật.

GET  /kd                      www/kd.html, biến jinja lấy từ get_context() thật của www/kd.py, trong đúng các thẻ bọc của Frappe
GET  /bc                      một trang khác của cùng phiên: chỉ xin mã CSRF
GET  /kd-assets/<ver>/<file>  PKDAssetRenderer thật: phiên bản theo nội dung, chỉ .js .css .json, chặn ".."
POST / (cmd=pkd.api.…)        như frappe.call của trang web (tests/frappe_call.js); POST /api/method/pkd.api.… cũng được
Mỗi lời gọi là một request như site thật — giao dịch, mã lỗi 403 / 417 / 500 — theo docs/verified/harness/server.py của repo bc.
"""
from __future__ import annotations

import datetime
import importlib
import importlib.util
import inspect
import json
import os
import re
import secrets
import sys
import traceback
import types
import urllib.parse

os.environ.setdefault("BC_TEST_DB", "pkd_test_ui")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kd_seed as K  # noqa: E402  (nạp trước: đặt sys.path cho đúng bản pkd đang thử)

import frappe  # noqa: E402  (giả)
import frappe.utils  # noqa: E402
from frappe._werkzeug import Request  # noqa: E402

_spec = importlib.util.spec_from_file_location("bc_server", os.path.join(K.HARNESS, "server.py"))   # trùng tên file này
bc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bc)

HOM_NAY = "2026-12-24"
VAI = {"kd": ("Sales Dashboard",), "admin": ("Sales Dashboard", "System Manager")}
API = "/api/method/"

# Phần website.bundle.css của Frappe v16 chạm tới trang /kd: khung .container (bề rộng thật của trang), [hidden] thắng mọi CSS,
# cỡ + lề của thẻ trần (tiêu đề, đoạn, nhãn, ô đánh dấu) rò vào các màn, chữ giãn 2%.
GOC = """
*, *::before, *::after { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; display: flex; flex-direction: column; font-family: InterVariable, Inter, sans-serif; font-size: 16px; line-height: 1.5;
	letter-spacing: .02em; color: #525252; }
[hidden] { display: none !important; }
h1, h2, h3, h4 { margin: 2rem 0 .5rem; font-weight: 600; line-height: 1.2; color: #171717; }
h1 { font-size: 2rem; } h2 { font-size: 1.4rem; } h3 { font-size: 1.2rem; } h4 { font-size: 1.1rem; }
p { margin: 0 0 1rem; line-height: 1.7; }
a { color: #171717; text-decoration: none; } a:hover { color: black; text-decoration: underline; }
b, strong { font-weight: bolder; }
label { display: inline-block; margin-bottom: .5rem; }
button, input, select, textarea { margin: 0; font-family: inherit; font-size: inherit; line-height: inherit; }
table { border-collapse: collapse; } th { text-align: inherit; }
img { max-width: 100%; height: auto; }
input[type=checkbox] { position: relative; width: 14px !important; height: 14px; margin-right: 5px !important; padding: 0; appearance: none;
	border: 1px solid #999; border-radius: 4px; }
input[type=checkbox]:checked { background: #171717 linear-gradient(#fff, #fff) center / 57% 2px no-repeat; border: none; }
.container { width: 100%; margin: 0 auto; padding: 0 1.25rem; }
.page_content { min-height: 50vh; }
@media (min-width: 576px) { .container { max-width: 540px; padding: 0; } h1 { font-size: 2.5rem; } h2 { font-size: 2rem; } h3 { font-size: 1.4rem; } }
@media (min-width: 768px) { .container { max-width: 840px; } }
@media (min-width: 992px) { .container { max-width: 1090px; padding: 0 2.5rem; } }
@media (min-width: 1200px) { .container { max-width: 1290px; padding: 0 5rem; }
	h1 { font-size: 3.5rem; } h2 { font-size: 2.5rem; } h3 { font-size: 1.9rem; } h4 { font-size: 1.5rem; } }
@media (min-width: 1440px) { .container { padding: 0 1.5rem; } }
@media (max-width: 992px) { .page-content-wrapper .container { padding: 0 1.5rem; } }
"""
# templates/base.html + templates/web.html (trang không đặt full_width)
KHUNG = """<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><title>{title}</title><style>{css}</style>
<script>window.frappe = {{}}; frappe.csrf_token = "{ma}";</script>{head}</head>
<body data-path="kd"><div id="page-kd" data-path="kd"><div class="page-content-wrapper"><div class="page-breadcrumbs"></div>
<main class="container"><div class="page-header-wrapper"><div class="page-header"></div></div>
<div class="page_content">{body}</div><div class="page-footer"></div></main></div></div>
<script>{frappe_call}</script></body></html>"""


class _BaseRenderer:
	def __init__(self, path=None, http_status_code=None):
		self.path = path


class _Response:
	"""Đủ cho pkd/asset_renderer.py: thân, mã, header."""

	def __init__(self, response=b"", status=200, mimetype="text/plain", headers=None):
		self.body = response.encode() if isinstance(response, str) else response
		self.status, self.headers = status, {"Content-Type": mimetype, **(headers or {})}

	def set_etag(self, etag):
		self.headers["ETag"] = f'"{etag}"'

	def make_conditional(self, request):
		return self


def _gia(ten: str, **co) -> None:
	"""Module mà bộ giả chưa có — chỉ những tên pkd/asset_renderer.py nhập."""
	sys.modules.setdefault(ten, types.ModuleType(ten)).__dict__.update(co)


_gia("frappe.website.page_renderers.base_renderer", BaseRenderer=_BaseRenderer)
_gia("werkzeug.wrappers", Response=_Response)
frappe.get_app_path = lambda app, *phan: os.path.join(K.PKD_ROOT, app, *phan)
from pkd.asset_renderer import PKDAssetRenderer  # noqa: E402


_PHIEN = {"ma": os.environ.get("KD_UI_MA")}   # mã CSRF của phiên (frappe.session.data.csrf_token): chưa trang nào xin thì chưa có, Frappe cũng chưa kiểm


def _xin_ma() -> str:
	_PHIEN["ma"] = _PHIEN["ma"] or secrets.token_hex(16)
	return _PHIEN["ma"]


frappe.sessions = types.SimpleNamespace(get_csrf_token=_xin_ma)


def page_html() -> str:
	from pkd.www import kd
	with open(os.path.join(K.PKD_ROOT, "pkd", "www", "kd.html"), encoding="utf-8") as f:
		src = f.read()
	ctx = kd.get_context(frappe._dict())
	ten = {**ctx, "frappe": types.SimpleNamespace(utils=frappe.utils)}

	def bien(m):
		"""{{ biểu thức | tojson }}: mọi biểu thức trong kd.html cũng là biểu thức Python."""
		bieu_thuc, *loc = (x.strip() for x in m[1].split("|"))
		v = eval(bieu_thuc, {"__builtins__": {}}, ten)  # noqa: S307
		return json.dumps(v).replace("<", "\\u003c").replace("&", "\\u0026") if loc == ["tojson"] else str(v)

	def khoi(name):
		s = re.search(r"{%\s*block " + name + r"\s*%}(.*?){%\s*endblock\s*%}", src, re.S)[1]
		s = re.sub(r"{%\s*if (.+?)\s*%}(.*?){%\s*else\s*%}(.*?){%\s*endif\s*%}",
			lambda m: m[2 if eval(m[1], {"__builtins__": {}}, ten) else 3], s, flags=re.S)  # noqa: S307
		s = re.sub(r"{{(.*?)}}", bien, s)
		if "{%" in s or "{{" in s:
			raise ValueError(f"kd.html, khối {name}: còn cú pháp jinja mà máy chủ thử chưa hiểu")
		return s

	with open(os.path.join(HERE, "frappe_call.js"), encoding="utf-8") as f:
		frappe_call = f.read()
	css = GOC
	if os.environ.get("KD_UI_CSS"):
		with open(os.environ["KD_UI_CSS"], encoding="utf-8") as f:
			css = f.read()
	return KHUNG.format(title=khoi("title"), css=css, ma=_PHIEN["ma"], head=khoi("head_include"), body=khoi("page_content"), frappe_call=frappe_call)


def _ham(cmd: str):
	"""pkd.api.<module>.<hàm> có @frappe.whitelist() đứng trên (bộ giả bỏ qua decorator này); không thì 403. frappe.client cũng 403:
	trên site thật tài khoản cổng (Website User, chỉ vai Sales Dashboard) không đọc được danh mục nào của ERPNext."""
	if re.fullmatch(r"pkd\.api(\.\w+){2}", cmd):
		ten, fn = cmd.rsplit(".", 1)
		mod = importlib.import_module(ten)
		if re.search(r"^@frappe\.whitelist\(.*\)\n(?:@.*\n)*def " + fn + r"\(", inspect.getsource(mod), re.M):
			return getattr(mod, fn)
	raise frappe.PermissionError(f"Not allowed: {cmd}")


def _goi(fn, args: dict):
	"""Như frappe.call() của site thật: tham số nào hàm không nhận thì bỏ, không báo lỗi."""
	nhan = inspect.signature(fn).parameters
	return fn(**{k: v for k, v in args.items() if k in nhan or any(x.kind is x.VAR_KEYWORD for x in nhan.values())})


_LOCAL = set(vars(frappe.local))


def _request_moi(req, cmd=None) -> None:
	"""Đầu request: kết nối mới (chế độ giao dịch), frappe.local sạch — không nhớ gì của request trước."""
	for k in set(vars(frappe.local)) - _LOCAL:
		delattr(frappe.local, k)
	bc._ket_noi_moi()
	frappe.set_request(req, cmd=cmd)


class H(bc.H):
	timeout = 2   # một luồng: Chrome hay mở sẵn kết nối rồi để không, đừng để nó giữ cả máy chủ

	def _tra(self, code, body, headers):
		self.send_response(code)
		for k, v in {**headers, "Content-Length": str(len(body))}.items():
			self.send_header(k, v)
		self.end_headers()
		self.wfile.write(body)

	def do_GET(self):
		path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
		if path == "/favicon.ico":
			return self._send(204, "")
		asset = PKDAssetRenderer(path.lstrip("/"))
		if asset.can_render():
			r = asset.render()
			return self._tra(r.status, r.body, r.headers)
		if path == "/bc":
			return self._send(200, _xin_ma(), "text/plain")
		if path != "/kd":
			return self._send(404, "not found", "text/plain")
		_request_moi(Request("GET", self.path, self.headers.items()))
		try:
			out = 200, page_html(), "text/html; charset=utf-8"
		except Exception:
			out = 500, traceback.format_exc(), "text/plain; charset=utf-8"
		finally:
			frappe.db.rollback()
			frappe.clear_request()
		return self._send(*out)

	def do_POST(self):
		n = int(self.headers.get("Content-Length") or 0)
		if n > bc.MAX_BODY:
			return self._qua_lon(n)
		req = Request("POST", self.path, self.headers.items(), self.rfile.read(n))
		path, args = urllib.parse.urlparse(self.path).path, req.form.to_dict()
		cmd = args.pop("cmd", "") if path == "/" else path.removeprefix(API)
		if _PHIEN["ma"] and self.headers.get("X-Frappe-CSRF-Token", _PHIEN["ma"]) != _PHIEN["ma"]:   # không gửi mã = bộ thử gọi thẳng
			return self._send(400, json.dumps({"exc_type": "CSRFTokenError", "_server_messages": json.dumps([json.dumps({"message": "Invalid Request"})])}))
		_request_moi(req, cmd)
		try:
			out = 200, json.dumps({"message": _goi(_ham(cmd), args)}, default=str)
			frappe.db.commit()
		except Exception as e:
			frappe.db.rollback()
			code = 403 if isinstance(e, frappe.PermissionError) else 417 if isinstance(e, frappe.ValidationError) else 500
			if code == 500:
				traceback.print_exc()
			noi = {} if code == 500 else {"_server_messages": json.dumps([json.dumps({"message": str(e)})])}   # lỗi 500 thật không kèm câu nào
			out = code, json.dumps({"exc_type": type(e).__name__, "exception": f"{type(e).__name__}: {e}", **noi})
		finally:
			frappe.clear_request()
		return self._send(*out)


if __name__ == "__main__":
	cong = int(sys.argv[1]) if len(sys.argv) > 1 else 8190
	frappe.utils.FAKE_TODAY = datetime.date.fromisoformat(sys.argv[2] if len(sys.argv) > 2 else HOM_NAY)
	vai = os.environ.get("KD_UI_ROLE") or "kd"
	if vai not in VAI:
		sys.exit(f"KD_UI_ROLE phải là {' | '.join(VAI)}")
	K.login(K.USER, VAI[vai])
	bc.H = H   # serve() dựng máy chủ từ lớp H của module nó
	srv = bc.serve(cong)
	goc = f"http://127.0.0.1:{srv.server_address[1]}"
	frappe.utils.get_url = lambda uri="", *a, **k: goc + (uri or "")   # bộ giả chưa có; kd.html và pkd.api.admin dùng
	print(f"{goc}/kd hôm nay={frappe.utils.nowdate()} vai={vai}", flush=True)
	srv.serve_forever()
