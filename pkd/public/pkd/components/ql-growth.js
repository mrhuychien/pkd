// So sánh trên các màn Quản lý kênh khi máy chủ đã gộp số hệ thống cũ. Một cặp kỳ c = {label, closed, start, end, prev_start, prev_end}
// (+ cur, prev, pct ở ô doanh số); null = chưa so được. ly_full = {label "T10–T12/2025", revenue, reached_pct}: cả các tháng đó năm trước.

import { escapeHtml, formatVNDShort } from '../lib/format.js';
import { percent } from '../lib/percent.js';
import { growthBadge, monthList, monthSpan, oldItemTag, oldTagNote, pairLine } from './old-figures.js';

const NO_PREV = 'Chưa so được với kỳ trước: kỳ đó thiếu số, hoặc chỉ có số cả tháng của hệ thống cũ.';
// So với kỳ LIỀN TRƯỚC thì không ghi "cùng kỳ": dễ đọc nhầm thành cùng kỳ năm trước.
const prevTag = (c) => (c.label === 'cùng kỳ' ? 'cùng số ngày' : c.label);
const span = (a, b) => `<span class="kd-old-nb">${monthSpan(a, b)}</span>`;
const closedText = (c, prevs) => `“${escapeHtml(c.label)}”: chỉ so các tháng đã trọn, ${span(c.start, c.end)} với ${prevs.map((p) => span(p.prev_start, p.prev_end)).join(' và ')}; hai số nhỏ là của hai kỳ đó.`;
// Kỳ 12 tháng: "kỳ trước" chính là năm trước, không ghi hai dòng giống nhau.
const twice = (g) => !!g.prev && !!g.ly && g.prev.prev_start === g.ly.prev_start && g.prev.prev_end === g.ly.prev_end;

/** Các dòng dưới ô Doanh số: phần trăm, nhãn kỳ, hai số đem so. g = {prev, ly, ly_full}. Kỳ này thiếu tháng: không ghi "bằng x% cả năm trước". */
export function growthSubs(g, history) {
    const line = (c, name, tag) => `<div class="kd-kpi-sub">${growthBadge(c?.pct)} so ${name}${
        c && (c.cur || c.prev) ? ` <span class="kd-old-nb">(${escapeHtml(tag)})</span> ${pairLine([c.cur, c.prev])}` : ''}</div>`;
    const full = g.ly_full?.reached_pct != null && !history.gap?.length ? g.ly_full : null;
    return `${twice(g) ? '' : line(g.prev, 'kỳ trước', g.prev && prevTag(g.prev))}${g.ly || !full ? line(g.ly, 'năm trước', g.ly?.label) : ''}${
        full ? `<div class="kd-kpi-sub">Bằng ${percent(full.reached_pct)} cả <span class="kd-old-nb">${escapeHtml(full.label)}</span> <span class="kd-old-nb">(${formatVNDShort(full.revenue)})</span></div>` : ''}`;
}

/** Một dòng dưới các ô số: "hết T11" là so những tháng nào, hay vì sao chưa so được. history.gap: các tháng của kỳ này không hệ thống nào đủ số. */
export function growthNote(g, history) {
    const closed = [g.prev, twice(g) ? null : g.ly].filter((c) => c?.closed), s = closed.length ? [closedText(closed[0], closed)] : [];
    if (history.gap?.length) s.push(`Kỳ này thiếu số ${monthList(history.gap)} nên thấp hơn thực tế, chưa so được với kỳ trước và năm trước.`);
    else {
        if (!g.prev) s.push(NO_PREV);
        if (!g.ly && !g.ly_full) s.push('Chưa so được với năm trước: không hệ thống nào có đủ số của kỳ đó.');
    }
    return s.join(' ');
}

/** Dòng chữ chạy hết chiều ngang lưới ô số. */
export const gridNote = (text) => (text ? `<div class="kd-old-note" style="grid-column:1/-1;margin-top:0;">${text}</div>` : '');

/** Bảng mã hàng so với kỳ liền trước: nhãn cột, và một dòng nói đem kỳ nào so với kỳ nào. */
export const prevLabel = (c) => `So kỳ trước (${prevTag(c)})`;
export const prevNote = (c) => (!c ? NO_PREV : c.closed ? closedText(c, [c]) : `Kỳ trước là ${span(c.prev_start, c.prev_end)}, tính cùng số ngày; hai số nhỏ là kỳ này / kỳ trước.`);

/** Dòng "mã đang tăng / giảm": tên, chênh lệch và phần trăm, dưới là hai số đem so (pair). mark: chữ thay phần trăm khi kỳ trước không bán. */
export function moverLine(x, pair, mark = '') {
    const up = x.delta >= 0, tail = x.growth_pct == null ? mark : `${up ? '▲' : '▼'}${percent(Math.abs(x.growth_pct), 0)}`;
    return `<div class="kd-old-mover kd-text-sm"><span>${escapeHtml(x.item_name)}</span>${oldItemTag(x)}<div><b class="kd-old-pct ${up ? 'up' : 'down'}">${
        up ? '+' : ''}${formatVNDShort(x.delta)}${tail ? ` · ${tail}` : ''}</b>${pairLine(pair)}</div></div>`;
}

/** Dưới các danh sách có mã của hệ thống cũ: nhãn đó nghĩa là gì (chưa chắc đã ngừng bán). */
export const oldItemHint = (rows) => (rows.some((x) => x.old_only) ? `<div class="kd-old-note">${oldTagNote('mã')}</div>` : '');

/** Số ngày thu tiền: "~14 ngày"; "—" khi chưa tính được (12 tháng qua không bán gì, có tháng thiếu số, hay khách trả trước nhiều hơn nợ). */
export const dsoText = (v) => (v == null ? '—' : `~${Math.round(v)} ngày`);
