import { formatNumber } from './format.js';

/** Số ngày để đọc: 13.7 → "14 ngày"; 0.3 (chuỗi có vài đơn mỗi ngày) → "dưới 1 ngày", không phải "0 ngày". */
export const daysText = (v) => (v > 0 && v < 0.5 ? 'dưới 1 ngày' : `${formatNumber(v)}\u00a0ngày`);

/** "2026-01" → "T1/26", như nhãn tháng máy chủ ghi cho các biểu đồ khác. */
export const monthText = (ym) => `T${Number(ym.slice(5, 7))}/${ym.slice(2, 4)}`;
