// Phần hai màn của tab Công nợ (views/congno.js, views/congno-khach.js) dùng chung, và đường dẫn vào đó từ các màn khác.
// File riêng: trang mở từ bản trước giữ các file chung cũ, view mới đòi thêm tên ở đó thì màn không mở được.

import { formatVNDShort } from '../lib/format.js';

/** Trang công nợ của một khách, đặt thẳng vào href="…" được. */
export const debtHref = (customer) => `#/congno/${encodeURIComponent(customer)}`;

/** Ô tuổi nợ: khoá trong phản hồi của máy chủ, nhãn, màu khi có tiền. */
export const BUCKETS = [
    ['current', 'Trong hạn', ''], ['d1_30', '1–30 ngày', ''], ['d31_60', '31–60 ngày', 'warning'],
    ['d61_90', '61–90 ngày', 'warning'], ['over_90', '> 90 ngày', 'danger'],
];

/** Dưới 1.000 ₫ chỉ là tiền lẻ làm tròn, không gọi là nợ (MIN_DEBT của máy chủ). */
export const owes = (v) => v >= 1000;

/** Số gọn như mọi màn, riêng từ 10 đến 100 tỷ giữ một số lẻ: "12 tỷ" lệch tới nửa tỷ, cộng các phần không ra tổng. */
export const short = (v) => (Math.abs(v) >= 9.95e9 && Math.abs(v) < 99.95e9 ? `${(Math.round(v / 1e8) / 10).toFixed(1).replace('.', ',')}\u00a0tỷ` : formatVNDShort(v));

export const none = '<span class="kd-text-muted">–</span>';
export const closedTag = (r) => (r.closed ? ' <span class="kd-badge kd-badge-muted kd-ls-tag">đã ngừng</span>' : '');

/** Thẻ một con số. value, sub: HTML đã dựng sẵn. */
export const stat = (label, value, sub = '', color = '') => `<div class="kd-kpi-card"><div class="kd-kpi-label">${label}</div>
    <div class="kd-kpi-value ${color}">${value}</div>${sub ? `<div class="kd-kpi-sub">${sub}</div>` : ''}</div>`;

/** Bấm chuột trái, không kèm phím mở thẻ mới: chỉ khi đó màn mới tự xử lý thay cho đường dẫn. */
export const plainClick = (e) => !(e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);
