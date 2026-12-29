#!/usr/bin/env bash
# Chạy toàn bộ bộ thử của pkd trên MariaDB, không cần bench. Cần repo bc cạnh repo này (hoặc BC_REPO, xem kd_seed.py),
# mariadb-server đang chạy, pip pymysql. Giao diện: node + playwright, mạng tới jsdelivr (thiếu playwright thì bỏ qua).
# Mỗi bộ một database riêng (pkd_test_…), bị XOÁ và dựng lại.
set -uo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
fail=0
one() { local name=$1; shift; "$@" >"$out/$name" 2>&1; echo $? >"$out/$name.rc"; }
report() {
	local name
	for name in "$@"; do
		echo "═══ $name: $(tail -1 "$out/$name")"
		[ "$(cat "$out/$name.rc")" = 0 ] || { grep '✗' "$out/$name" || tail -5 "$out/$name"; fail=1; }
	done
}
for t in congno figures history maycu overview reports sales targets; do
	BC_TEST_DB=pkd_test_$t one "test_$t.py" python3 -B "test_$t.py" &
done
# nhóm chậm nhất chạy riêng, cùng lúc với phần còn lại
BC_TEST_DB=pkd_test_channels_tet one "test_channels.py tet" python3 -B test_channels.py tet &
BC_TEST_DB=pkd_test_channels one "test_channels.py -tet" python3 -B test_channels.py -tet &
# đối chiếu chéo: sáu "hôm nay" chia hai nửa chạy cùng lúc
BC_TEST_DB=pkd_test_cross_a one "test_cross.py a" python3 -B test_cross.py 2027-06-15 2026-12-24 2026-06-10 &
BC_TEST_DB=pkd_test_cross_b one "test_cross.py b" python3 -B test_cross.py 2027-02-20 2026-10-31 2026-05-20 &
wait
report test_congno.py test_figures.py test_history.py test_maycu.py test_overview.py test_reports.py test_sales.py test_targets.py "test_channels.py -tet" "test_channels.py tet" "test_cross.py a" "test_cross.py b"
if node -e "require('playwright')" 2>/dev/null; then
	# hai hàng chạy cùng lúc, mỗi hàng lần lượt từng bộ: mỗi bộ mở trình duyệt và máy chủ riêng
	for hang in "ui_channels ui_layout ui_congno ui_cuon" "ui_reports ui_lichsu ui_late ui_thaotac ui_figures"; do
		for t in $hang; do one "$t.mjs" node "$t.mjs"; done &
	done
	wait
	one ui_maycu.mjs node ui_maycu.mjs   # chạy một mình: nó tự mở bốn trang cùng lúc
	report ui_maycu.mjs ui_congno.mjs ui_cuon.mjs ui_figures.mjs ui_lichsu.mjs ui_reports.mjs ui_channels.mjs ui_layout.mjs ui_late.mjs ui_thaotac.mjs
else
	echo "═══ giao diện: BỎ QUA (không có playwright)"
fi
[ $fail = 0 ] && echo "TẤT CẢ ĐẠT" || echo "CÓ BỘ TRƯỢT"
exit $fail
