// Câu chữ và ô số dùng chung của các màn có số hệ thống cũ. Payload có khoá `history` = máy chủ đã gộp số cũ vào; không có (chưa nạp,
// quản trị đã tắt, máy chủ bản trước) → mọi hàm ở đây trả '' hoặc null và màn vẽ y như chưa có tính năng này.
//
// Luật hiển thị, cùng luật với cổng /bc: hệ thống cũ chỉ có số theo THÁNG, nên tăng trưởng chỉ so các tháng đã trọn — nhãn "hết T11" —
// và hai số của cặp so luôn đứng ngay dưới phần trăm; số ước tính có dấu ≈, rút gọn, không tô màu tăng giảm; tháng không hệ thống nào có
// đủ số thì gọi tên và không tính tăng trưởng. Khách của hệ thống cũ chưa nối với khách trên ERPNext (old_only) không có trang riêng,
// không có phần trăm khi kỳ này đã sang ERPNext: có thể họ đang mua dưới một tên khác.

import { escapeHtml, formatNumber, formatVNDShort } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';

const MIN_BASE = 1e6;      // kỳ gốc dưới 1 triệu đồng: không tính % (cùng ngưỡng với máy chủ)
const DASH = '<span class="kd-text-muted">—</span>';

/** Tăng trưởng % của cặp [kỳ này, kỳ trước]; không so được → null. */
export function growthOf(two) {
    if (!two || Math.abs(two[1] || 0) < MIN_BASE) return null;
    return ((two[0] || 0) - two[1]) / Math.abs(two[1]) * 100;
}

/** "▲ 12.3%" có màu; null → "—". Trên ô số nền màu thì theo màu chữ của ô (.kd-delta). */
export function growthBadge(v) {
    if (v === null || v === undefined || isNaN(v)) return DASH;
    return `<span class="kd-delta kd-old-pct ${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '▲' : '▼'} ${percent(Math.abs(v))}</span>`;
}

/** Hai số của cặp so, dòng nhỏ: "92 tr / 1,6 tỷ". */
export const pairLine = (two) => (two ? `<span class="kd-old-pair">${formatVNDShort(two[0])} / ${formatVNDShort(two[1])}</span>` : '');

/** Ô tăng trưởng của bảng: phần trăm, dưới là cặp số đem so. oldOnly = khách / mã chưa nối mà kỳ này đã sang ERPNext: chỉ có cặp số,
 *  và số 0 của kỳ này là chưa biết: "— / 258 tr". */
export function growthCell(two, { oldOnly = false } = {}) {
    if (!two || (!two[0] && !two[1])) return DASH;
    const pct = !oldOnly ? growthBadge(growthOf(two)) : two[0] ? DASH : '';
    return `<span class="kd-old-cell">${pct}${pct ? pairLine(two) : `<span class="kd-old-pair">— / ${formatVNDShort(two[1])}</span>`}</span>`;
}

/** Kỳ này của cặp so nằm trọn trong hệ thống cũ: khách / mã chưa nối cũng là chính nó ở cả hai kỳ nên so được. */
export const insideOld = (compare, history) => !!compare && !!history && ym(compare.end) <= history.cutover;

/** Nhãn cột / nhãn ô: "Tăng trưởng (hết T11)"; hai kỳ so thẳng cả kỳ → "Tăng trưởng (cùng kỳ)" / "(cả năm)". */
export const growthLabel = (compare, name = 'Tăng trưởng') => (compare ? `${name} (${compare.label})` : name);

const ym = (s) => String(s).slice(0, 7);
const mon = (s) => `T${Number(ym(s).slice(5, 7))}`;
/** "2026-05-01", "2026-11-30" → "T5–T11/2026"; khác năm → "T11/2025–T1/2026"; một tháng → "T11/2026". */
export function monthSpan(start, end) {
    const [a, b] = [ym(start), ym(end)], y = (s) => s.slice(0, 4);
    if (a === b) return `${mon(a)}/${y(a)}`;
    return y(a) === y(b) ? `${mon(a)}–${mon(b)}/${y(b)}` : `${mon(a)}/${y(a)}–${mon(b)}/${y(b)}`;
}

const nextMonth = (s) => { const [y, m] = s.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
/** ["2026-03", "2026-04", "2026-09"] → "T3–T4/2026, T9/2026". */
export function monthList(months) {
    const runs = [];
    [...new Set(months || [])].sort().forEach((m) => {
        const last = runs[runs.length - 1];
        if (last && nextMonth(last[1]) === m) last[1] = m; else runs.push([m, m]);
    });
    return runs.map(([a, b]) => monthSpan(a, b)).join(', ');
}

/** Nhãn "hệ thống cũ" nghĩa là gì, một câu cho mọi màn. who: 'khách' | 'chuỗi' | 'mã'. */
export const oldTagNote = (who = 'khách') => (who === 'mã'
    ? 'Nhãn “hệ thống cũ”: mã chưa nối với mã trên ERPNext, có thể vẫn đang bán dưới mã khác.'
    : `Nhãn “hệ thống cũ”: ${who} chưa nối với khách trên ERPNext, có thể vẫn đang mua dưới tên khác.`);

/** Các tháng thiếu số nêu trong history (mảng, hoặc {cur, prev}). */
export function gapMonths(history, side = null) {
    const g = history?.gap;
    if (!g) return [];
    return Array.isArray(g) ? g : side ? (g[side] || []) : [...(g.cur || []), ...(g.prev || [])];
}

/** Vì sao phần trăm không tính từ con số lớn bên cạnh, hay vì sao chưa có. Hai kỳ so thẳng được → ''. compare: pair_meta | null. */
export function compareNote(compare, history) {
    if (!history) return '';
    if (compare) {
        return compare.closed ? `Tăng trưởng chỉ so các tháng đã trọn: ${monthSpan(compare.start, compare.end)} với ${
            monthSpan(compare.prev_start, compare.prev_end)}; dưới phần trăm là hai số đó.` : '';
    }
    const gap = gapMonths(history);
    return gap.length ? `Chưa tính tăng trưởng: thiếu số ${monthList(gap)}.`
        : 'Chưa tính tăng trưởng: chưa có tháng nào trọn để so với năm trước.';
}

/** Dòng nguồn số ở cuối một khối. extra: câu thêm của riêng màn (HTML đã thoát ký tự). */
export function sourceNote(history, extra = '') {
    if (!history) return '';
    const gap = monthList(gapMonths(history));
    return `<div class="kd-old-note">🕰 Số đến hết ${escapeHtml(history.label)} lấy từ <a href="#/lichsu" class="kd-link">hệ thống cũ</a>, sau đó là hoá đơn trên ERPNext.${
        gap ? ` <b>Thiếu số ${gap}</b>: không hệ thống nào có đủ, nên kỳ có tháng đó thấp hơn thực tế và không tính tăng trưởng.` : ''}${extra ? ` ${extra}` : ''}</div>`;
}

/** Số ước tính: "≈ 1,2 tỷ", không màu. */
export const approx = (v) => (v == null ? DASH : `<span title="Số ước tính: hệ thống cũ chỉ có số theo tháng">≈&nbsp;${formatVNDShort(v)}</span>`);

/** Tên khách trong bảng: có trang thì là link; khách của hệ thống cũ chưa nối thì là chữ + nhãn. href KHÔNG có dấu # ở đầu. */
export function customerName(name, route, oldOnly = false) {
    const text = escapeHtml(name || '');
    if (oldOnly || !route) return `<span>${text}</span>${oldOnly ? ' <span class="kd-badge kd-badge-muted kd-old-tag" title="Khách của hệ thống cũ, chưa nối với khách trên ERPNext">hệ thống cũ</span>' : ''}`;
    return `<a href="${routeHref(route)}" class="kd-link">${text}</a>`;
}

/** Mã hàng chỉ còn trong hệ thống cũ. */
export const oldItemTag = (r) => (r?.old_only ? ' <span class="kd-badge kd-badge-muted kd-old-tag" title="Mã của hệ thống cũ, chưa nối với mã trên ERPNext">hệ thống cũ</span>' : '');

/** Đường "cùng kỳ năm trước" cho biểu đồ 12 tháng. rows: [{ly | revenue_ly}]; không tháng nào có số → null. scale: chia đơn vị của trục. */
export function lastYearLine(rows, { key = 'ly', scale = 1, ...more } = {}) {
    if (!(rows || []).some((r) => r[key] != null)) return null;
    return { type: 'line', label: 'Cùng kỳ năm trước', data: rows.map((r) => (r[key] == null ? null : r[key] / scale)),
        borderColor: '#94a3b8', backgroundColor: 'transparent', borderDash: [6, 4], borderWidth: 2, pointRadius: 2, tension: 0.25, spanGaps: false, ...more };
}

/** Dòng cuối của chú giải (Chart.js tooltip.callbacks.footer): tháng đang trỏ lấy số từ hệ thống cũ. */
export const oldMonthFooter = (rows) => (items) => (rows?.[items[0]?.dataIndex]?.old ? 'Số của hệ thống cũ' : '');

/** Khối "Thực bán từng năm" của một khách: years [{label, net, running, gap, since, pct}] mới → cũ. Không có năm nào → ''. */
export function yearsBlock(years, history) {
    if (!history || !(years || []).length) return '';
    const top = Math.max(1, ...years.map((y) => Math.abs(y.net || 0)));
    const note = !history.linked ? 'Chưa có số cũ (khách mới, hoặc tên cũ chưa nối).'
        : history.first ? `Mua ở hệ thống cũ từ ${escapeHtml(history.first)} đến ${escapeHtml(history.last)}.` : 'Hệ thống cũ không ghi lần mua nào của khách này.';
    return `<div class="kd-old-years">${years.map((y) => `
        <div class="kd-old-year">
            <span class="kd-old-year-label">${escapeHtml(y.label)}</span>
            <span class="kd-old-year-bar"><i style="width:${Math.max(0, (y.net || 0) / top * 100).toFixed(1)}%;"></i></span>
            <b class="kd-old-year-net" title="${formatNumber(y.net)} ₫">${formatVNDShort(y.net)}</b>
            <span class="kd-old-year-pct">${y.running || y.gap ? `<span class="kd-text-muted">${y.running ? 'đang chạy' : y.since ? `từ ${escapeHtml(y.since)}` : 'thiếu số'}</span>` : growthBadge(y.pct)}</span>
        </div>`).join('')}</div>
        <div class="kd-text-sm kd-text-muted kd-mt-2">Năm tài chính${years.some((y) => y.pct != null) ? '; % so với năm liền trước' : ''}. ${note}</div>`;
}
