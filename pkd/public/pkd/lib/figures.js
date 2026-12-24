// Cách ghi số của app bc (bc/public/bc/lib/format.js) cho các màn có số hệ thống cũ: cùng một con số thì hai cổng /bc và /kd ghi
// cùng một chuỗi — tiền rút gọn giữ một số lẻ ("33,5 tr"; formatVNDShort ghi "34 tr"), % và tăng trưởng có dấu phẩy thập phân.
// Số nguyên và tiền đủ chữ số: formatNumber, formatCurrency ở lib/format.js. Thuần, không đụng trang.

import { formatNumber } from './format.js';

const NUM0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const NUM1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Tiền rút gọn: 1.600.000.000 → "1,6 tỷ"; 133.000.000 → "133 tr"; 33.500.000 → "33,5 tr"; 12.000 → "12k". */
export function fmtMoney(n) {
    n = Number(n) || 0;
    const a = Math.abs(n);
    const one = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');
    if (a >= 1e9) return one(n / 1e9) + ' tỷ';
    if (a >= 1e6) return (a >= 1e8 ? formatNumber(n / 1e6) : one(n / 1e6)) + ' tr';
    if (a >= 1e3) return formatNumber(n / 1e3) + 'k';
    return formatNumber(n);
}

/** % đã nhân 100 từ máy chủ → "12,3%" (digits = 0: "12%"); null → "—". */
export function fmtPct(v, digits = 1) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return (digits === 1 ? NUM1.format(v) : NUM0.format(v)) + '%';
}

/** Tăng trưởng % (cur so prev), một số lẻ; prev = 0 → null. */
export function calcGrowth(cur, prev) {
    const p = Number(prev) || 0;
    if (!p) return null;
    return Math.round(((Number(cur) || 0) - p) / Math.abs(p) * 1000) / 10;
}

export function growthClass(v) { return v === null || v === undefined ? 'kd-text-muted' : (v >= 0 ? 'kd-ls-up' : 'kd-ls-down'); }

export function growthText(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return (v >= 0 ? '▲ ' : '▼ ') + NUM1.format(Math.abs(v)) + '%';
}

/** "2025-11-01" → "01/11/2025" (short = true → "01/11"). Cắt chuỗi, không qua Date: múi giờ của máy không làm lệch ngày. */
export function fmtDate(s, short = false) {
    if (!s) return '—';
    const [y, m, d] = String(s).slice(0, 10).split('-');
    return short ? `${d}/${m}` : `${d}/${m}/${y}`;
}
