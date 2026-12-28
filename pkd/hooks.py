# -*- coding: utf-8 -*-
"""Frappe hooks for pkd — Dashboard Điều hành Phòng Kinh doanh RVHG."""

from . import __version__ as app_version  # noqa: F401

app_name = "pkd"
app_title = "PKD Dashboard"
app_publisher = "Hoang Giang JSC"
app_description = "Dashboard điều hành Phòng Kinh doanh RVHG"
app_email = "chien@1nguoi.com"
app_license = "MIT"

# ─────────────────────────────────────────────────────────────────────
# Static assets — KHÔNG nhồi vào mọi desk page. Assets của SPA nạp riêng
# trong www/kd.html qua <link>/<script>, theo đường dẫn có phiên bản (asset_renderer.py).
# ─────────────────────────────────────────────────────────────────────
app_include_css = []
app_include_js = []
web_include_css = []
web_include_js = []

# ─────────────────────────────────────────────────────────────────────
# Fixtures — chỉ export Role "Sales Dashboard" (1 lớp gate cả app).
# KHÔNG có Custom Field / Property Setter (blueprint Mục 6: zero custom field).
# DocType + child + Single ship qua module JSON chuẩn, không qua fixtures.
# Filter đúng tên role để export không gom role khác (nextcode-build).
# ─────────────────────────────────────────────────────────────────────
fixtures = [
    {"doctype": "Role", "filters": [["name", "in", ["Sales Dashboard", "PKD Truong Phong", "PKD Quan Ly Kenh"]]]},
]

# MVP: mọi số liệu query-on-demand → KHÔNG cần doc_events/scheduler (Mục 5).

# ─────────────────────────────────────────────────────────────────────
# Asset portal /kd phục vụ theo ĐƯỜNG DẪN CÓ PHIÊN BẢN /kd-assets/<ver>/…
# (đọc thẳng từ code app, phiên bản = băm nội dung) — miễn nhiễm CDN bỏ query
# string và không cần `bench build`. Xem pkd/asset_renderer.py.
# ─────────────────────────────────────────────────────────────────────
page_renderer = ["pkd.asset_renderer.PKDAssetRenderer"]
