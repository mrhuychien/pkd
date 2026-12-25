// Phần trăm: mọi màn viết một kiểu, dấu phẩy thập phân và dấu chấm hàng nghìn như số tiền ("12,3%", "1.250%"). Thuần, không đụng trang.

const kept = {};
const format = (digits, least) => kept[`${digits}/${least}`] || (kept[`${digits}/${least}`] = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: least, maximumFractionDigits: digits }));

/** v đã nhân 100 → "12,3%"; null → "—". digits: số chữ số lẻ; least: ít nhất bấy nhiêu ("0,75%", "1%" với digits 2, least 0). */
export function percent(v, digits = 1, least = digits) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return format(digits, least).format(v).replace(/^-(?=[0,]+$)/, '') + '%';   // "-0,0%" là 0
}
