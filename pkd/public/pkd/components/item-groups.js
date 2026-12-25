// Ô chọn nhóm hàng của Khám phá, Tết. Danh mục về sau thì điền sau: ô này không được giữ chân cả màn.

import * as api from '../lib/api.js';

export async function fillItemGroups(id) {
    const sel = document.getElementById(id);   // lấy trước khi chờ: rời màn rồi quay lại thì đây là ô cũ, không điền hai lần vào ô mới
    let groups;
    try {
        groups = await api.cached.itemGroups();
    } catch (err) {
        const o = new Option('Chưa tải được danh mục, bấm nút làm mới');
        o.disabled = true;
        sel.add(o);
        return;
    }
    groups.forEach((g) => sel.add(new Option(g.name, g.name)));
}
