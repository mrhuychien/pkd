// Khối báo lỗi thay cho khung xương khi lời gọi hỏng: nói lý do, có nút làm lại.
// File riêng: trang mở từ bản trước giữ các file chung cũ, view mới đòi thêm tên ở đó thì màn không mở được.

import { escapeHtml } from '../lib/format.js';
import { reload } from '../lib/router.js';
import { away, enter } from '../lib/scroll-place.js';

export const reloadPage = () => location.reload();

/** again: việc làm lại, mặc định là mở lại màn. Hết phiên hay không có quyền thì làm lại vô ích → nút tải lại cả trang. */
export function showError(el, err, again = reload, title = 'Không tải được dữ liệu') {
    if (!el) return;   // đã sang màn khác
    const page = again === reloadPage || [400, 401, 403].includes(err.status);
    el.innerHTML = `<div class="kd-empty kd-error" role="alert"><div class="kd-empty-icon" aria-hidden="true">⚠️</div>
        <div class="kd-empty-title">${escapeHtml(title)}</div><div class="kd-text-sm">${escapeHtml(err.message)}</div>
        <button type="button" class="kd-retry">${page ? 'Tải lại trang' : 'Thử lại'}</button></div>`;
    el.querySelector('.kd-retry').addEventListener('click', () => {
        if (page) { reloadPage(); return; }
        const drawn = away() ? enter({ again: true, block: true }) : undefined;   // quay lại đúng lúc hỏng: tải được thì về chỗ đọc dở
        el.innerHTML = '<div class="kd-skeleton" style="height:160px;"></div>';
        Promise.resolve(again()).finally(drawn);
    });
}
