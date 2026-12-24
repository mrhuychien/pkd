# -*- coding: utf-8 -*-
"""Đặt cửa sổ Tết mặc định = 150 ngày (theo yêu cầu Phòng KD, 12/2026).

Cửa sổ cũ 60 ngày (D-60) bỏ sót hàng Tết bán từ tháng 9–11 — phần lớn mùa. 150 ngày
(~từ đầu tháng 9 với Tết đầu tháng 2) phủ trọn đầu mùa. Patch chạy đúng 1 lần mỗi site
(Patch Log); sau đó admin đổi tự do trong PKD Settings → "Cửa sổ Tết".
set_single_value (Frappe v16) xoá-rồi-ghi dòng tabSingles (chạy được cả khi Settings
chưa từng lưu) và tự clear_document_cache → get_settings() đọc ngay giá trị mới.
"""

import frappe


def execute():
	frappe.db.set_single_value("PKD Settings", "tet_cua_so_ngay", 150)
