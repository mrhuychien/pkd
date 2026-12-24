# -*- coding: utf-8 -*-
"""history.* — tab "Lịch sử bán hàng" của /kd (`#/lichsu`): số bán hàng từ năm tài chính đầu của hệ thống cũ tới hôm nay.

Payload là của app bc (bc.api.ls, đọc qua pkd.api._history) — cùng số, cùng cache với tab ở cổng /bc. Khác duy nhất: ai có
quyền vào /kd (_guard) thì xem được, không phụ thuộc mảng ẩn của bc. Dấu của số theo bc: trả về là số DƯƠNG.
Chưa có số cũ → {"meta": {"available": False, "reason": …}}, không ném lỗi (reason: xem _history.status).
"""

from __future__ import annotations

import frappe
from frappe.utils import cint

from pkd.api import _history
from pkd.api.report import BC_FILTERS
from pkd.api.utils import _guard

DIMS = ("khach", "hang", "tinh")


def _channel(channel):
	if channel not in BC_FILTERS:
		frappe.throw(frappe._("Kênh không hợp lệ: {0}").format(channel))
	return channel or None


@frappe.whitelist()
def get_overview(channel=None, refresh=0):
	"""Năm tài chính, từng tháng, loại hàng, mùa Tết: {meta, years, months, kinds, seasons}."""
	_guard()
	channel = _channel(channel)
	return _history.tab(lambda gate: gate.tong_quan(channel, cint(refresh)))


@frappe.whitelist()
def get_matrix(dim="khach", channel=None, refresh=0):
	"""Bảng khách / mã hàng / tỉnh × năm tài chính: {meta, rows}. dim = khach | hang | tinh."""
	_guard()
	channel = _channel(channel)
	if dim not in DIMS:
		frappe.throw(frappe._("Bảng không hợp lệ: {0}").format(dim))
	return _history.tab(lambda gate: gate.bang(dim, channel, cint(refresh)))
