import { formatNumber } from './format.js';

/** Số ngày để đọc: 13.7 → "14 ngày"; 0.3 (chuỗi có vài đơn mỗi ngày) → "dưới 1 ngày", không phải "0 ngày". */
export const daysText = (v) => (v > 0 && v < 0.5 ? 'dưới 1 ngày' : `${formatNumber(v)} ngày`);
