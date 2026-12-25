"""Seed cho các bộ thử giao diện của /kd: thế giới bán hàng tổng hợp của kd_seed.world() + vài ca giao diện hay vỡ — tên khách và
tên hàng có HTML, tên rất dài, khách chỉ có hàng trả, hoá đơn không ghi tỉnh, khách / mã ngừng bán đã lâu, ba dòng số cũ ghi
sai ngày (như docs/verified/harness/seed_ui_ls.py của repo bc). Tên và số đều bịa.

	python3 tests/seed_ui.py seed     đã nạp số hệ thống cũ, công tắc "Dùng trong báo cáo" bật
	python3 tests/seed_ui.py off      như seed, công tắc tắt
	python3 tests/seed_ui.py empty    chưa nạp số hệ thống cũ (chỉ có hoá đơn ERPNext)

Cho các màn báo cáo (thêm các ca của kd_seed.full_world(), chỉ tiêu tháng; hoá đơn sau "hôm nay" giả bị bỏ, như ngày đó thật):
	python3 tests/seed_ui.py reports|reports-off|reports-empty [YYYY-MM-DD]     mặc định 2026-12-24

DB = BC_TEST_DB, mặc định pkd_test_ui — bị XOÁ và dựng lại. Máy chủ đang chạy trên DB này phải khởi động lại sau khi seed.
"""
from __future__ import annotations

import os
import sys

os.environ.setdefault("BC_TEST_DB", "pkd_test_ui")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kd_seed as K  # noqa: E402
import ls_fixture as F  # noqa: E402
import seed_ui_ls  # noqa: E402

import frappe  # noqa: E402  (giả)


# Công nợ chỉ có trên sổ cái (âm = khách trả): trả mà chưa gắn vào hoá đơn nào · nợ ghi bằng bút toán, không có hoá đơn · trả trước.
# Thêm hai ca có sẵn của full_world(): NPP Thử Nghiệm F đã ngừng mà còn nợ, NPP Thử Nghiệm D nay thuộc MT.
NO_SO_CAI = {"NPP Thử Nghiệm A": -3_000_000, "NPP Thử Nghiệm B": 7_000_000, "NPP Thử Nghiệm C": -9_000_000, "Siêu thị thử 02": -1_500_000}


def _bao_cao(ngay: str) -> None:
	"""Phần riêng của các màn báo cáo: hoá đơn sau ngày đó chưa có; chỉ tiêu của vài tháng, có tháng chia theo nhóm hàng; công nợ."""
	frappe.db.sql("UPDATE `tabSales Invoice` SET docstatus = 2 WHERE posting_date > %s", ngay)
	K.ledger()
	for i, (khach, tien) in enumerate(NO_SO_CAI.items()):
		K.insert("GL Entry", name=f"GL-UI-{i}", posting_date="2026-06-01", account="131 - HGC", party_type="Customer", party=khach,
			debit=max(tien, 0), credit=max(-tien, 0), is_cancelled=0)
	for i, (nam, thang, kenh, tien) in enumerate((n, t, k, v * t) for n, t in ((2027, 1), (2026, 12), (2026, 11), (2026, 4), (2025, 12))
			for k, v in (("Nhà phân phối", 70_000_000), ("Siêu thị", 40_000_000))):
		ma = K.insert("Channel Sales Target", name=f"CT-UI-{i}", nam=nam, thang=str(thang), kenh=kenh, chi_tieu_thang=tien)
		if thang == 12:
			K.insert("Channel Sales Target Item", name=f"CTI-UI-{i}", parent=ma, parenttype="Channel Sales Target", parentfield="items",
				idx=1, item_group="Hàng Tết", chi_tieu=tien // 2)


def seed(kieu: str, ngay: str = "2026-12-24") -> None:
	bao_cao, kieu = kieu.startswith("reports"), kieu.removeprefix("reports").lstrip("-") or "seed"
	(K.full_world if bao_cao else K.world)(them=F.LE)
	seed_ui_ls._them_canh()
	if bao_cao:
		_bao_cao(ngay)
	if kieu == "off":
		K.switch(False)
	if kieu == "empty":
		from bc.api import ls_nap
		K.login("Administrator", ("System Manager",))
		ls_nap.clear()
	frappe.db.commit()
	so = {t: frappe.db.sql(f"SELECT COUNT(*) FROM `tab{t}`")[0][0] for t in ("BC Sales History", "Sales Invoice")}
	print(f"{kieu}: {so['BC Sales History']} dòng số cũ · {so['Sales Invoice']} hoá đơn")


if __name__ == "__main__":
	if sys.argv[1:2] not in ([x] for x in ("seed", "off", "empty", "reports", "reports-off", "reports-empty")):
		sys.exit("dùng: seed_ui.py seed | off | empty | reports | reports-off | reports-empty [YYYY-MM-DD]")
	seed(*sys.argv[1:3])
