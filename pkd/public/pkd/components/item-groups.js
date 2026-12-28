// Ô chọn nhóm hàng của Khám phá, Tết. Danh mục về sau thì điền sau: ô này không được giữ chân cả màn.

import * as api from '../lib/api.js';

/** Điền danh mục vào ô #id. Gọi lại được: đã điền thì thôi, lần trước hỏng thì tải lại (nút Làm mới, nút Chạy của màn). */
export async function fillItemGroups(id) {
    const sel = document.getElementById(id);   // lấy trước khi chờ: rời màn rồi quay lại thì đây là ô cũ, không điền hai lần vào ô mới
    let groups, failed = false;
    try {
        groups = await api.cached.itemGroups();
    } catch (err) {
        failed = true;
    }
    if (sel.dataset.filled) return;
    sel.querySelector('option[disabled]')?.remove();
    if (failed) {
        const o = new Option('Chưa tải được danh mục, bấm nút làm mới');
        o.disabled = true;
        sel.add(o);
        return;
    }
    sel.dataset.filled = '1';
    const now = sel.value;   // Quay lại thì nhóm đang chọn đã được thêm tạm vào ô (lib/kept.js): xếp lại đúng chỗ của nó
    [...sel.options].slice(1).forEach((o) => o.remove());
    [...groups.map((g) => g.name), ...(now && !groups.some((g) => g.name === now) ? [now] : [])].forEach((name) => sel.add(new Option(name, name)));
    sel.value = now;
}
