// Bảng số nhiều cột (bản của app bc, components/data-table.js): cuộn ngang trong khung, cột đầu dính trái, bấm tiêu đề để sắp
// xếp, phân trang, dòng tổng, bấm một dòng. Khác components/data-table.js của kd ở chỗ điện thoại vẫn là BẢNG (không đổi thành
// thẻ): dùng khi phải so các cột số với nhau. Trả CHUỖI HTML; trạng thái giữ trong sổ, sự kiện bắt ở document (gắn một lần).
// Lọc / tìm làm TRƯỚC khi đưa rows vào; đổi bộ lọc → gọi sortTable() mới (về trang 1).

import { escapeHtml, formatNumber } from '../lib/format.js';
import { forgetTable, keptTable } from '../lib/kept.js';
import { emptyState } from './empty-state.js';

const REG = new Map();
let seq = 0;

/**
 * @param {Array<{key,label,render?,sortable?,sortValue?,align?,firstDir?}>} opts.columns  ô không có giá trị xếp như số nhỏ nhất;
 *        firstDir: chiều của lần bấm tiêu đề đầu tiên, mặc định 'desc'
 * @param {Array<object>} opts.rows
 * @param {number}   [opts.pageSize=10]
 * @param {string}   [opts.sortKey]   sắp xếp ban đầu
 * @param {'asc'|'desc'} [opts.sortDir='desc']
 * @param {number}   [opts.page=0]    trang mở đầu; bảng nay ngắn hơn thì là trang cuối
 * @param {function} [opts.onChange]  ({page, sortKey, sortDir}) => void, sau mỗi lần người xem sắp xếp hay sang trang
 * @param {Array}    [opts.key]       [tên bảng, không trùng trong màn; ...bảng đang hiện gì: năm, kênh, chữ tìm]: Quay lại, Làm mới, tải lại trang thì vẫn ở
 *        trang đang xem, sắp theo cột đang sắp (lib/kept.js), hơn cả ba mục trên; hiện thứ khác thì bắt đầu mới
 * @param {object}   [opts.totalRow]  dòng tổng {key: HTML đã dựng sẵn} — tính trên MỌI dòng, đứng cuối mỗi trang
 * @param {function} [opts.onRowClick] (row, event) => void; dòng chỉ mang số thứ tự, không mang mã nào trong thuộc tính
 * @param {boolean}  [opts.scrollButtons=true]
 */
export function sortTable(opts) {
    const { rows = [], emptyMessage = 'Không có dữ liệu' } = opts;
    if (!rows.length) {
        if (opts.key) forgetTable(opts.key[0]);
        return emptyState({ icon: '📭', title: emptyMessage });
    }
    const kept = opts.key && keptTable(opts.key), was = kept?.was;
    const first = was && opts.columns.some((c) => c.key === was.sortKey) ? was : opts;   // màn hình nay hẹp hơn thì có cột không còn
    const id = 'st' + (++seq);
    if (REG.size > 100) REG.delete(oldestGone() ?? REG.keys().next().value);
    const st = {
        columns: opts.columns, base: rows.slice(), rows: rows.slice(), pageSize: opts.pageSize || 10, page: first.page || 0,
        sortKey: first.sortKey || null, sortDir: first.sortDir || 'desc',
        totalRow: opts.totalRow || null, onRowClick: opts.onRowClick || null, onChange: opts.onChange || null, save: kept?.save,
        scrollButtons: opts.scrollButtons !== false,
    };
    st.page = Math.min(st.page, Math.ceil(rows.length / st.pageSize) - 1);
    REG.set(id, st);
    applySort(st);
    return `<div class="kd-ls-table-wrap" data-st="${id}">${inner(id)}</div>`;
}

/** Bảng CŨ NHẤT đã rời trang. Sổ chỉ giữ ~100 bảng; một màn vẽ lại bảng khác rất nhiều lần (gõ ô tìm) không được làm bảng vẫn
 *  còn trên màn mất trạng thái — mất là nút phân trang / tiêu đề sắp xếp bấm không ăn. Mọi bảng đều còn trên trang → undefined
 *  (nơi gọi bỏ bảng cũ nhất). */
function oldestGone() {
    for (const id of REG.keys()) if (!document.querySelector(`[data-st="${id}"]`)) return id;
    return undefined;
}

function sortVal(col, row) {
    const v = col.sortValue ? col.sortValue(row) : row[col.key];
    return v === null || v === undefined ? -Infinity : v;
}

/** Luôn sắp từ thứ tự nhận vào: các dòng bằng nhau đứng như nhau dù trước đó đã sắp theo cột nào, nên dựng lại bảng thì vẫn y như cũ. */
function applySort(st) {
    const col = st.sortKey && st.columns.find((c) => c.key === st.sortKey);
    if (!col) return;
    const dir = st.sortDir === 'asc' ? 1 : -1;
    st.rows = st.base.slice().sort((a, b) => {
        const x = sortVal(col, a), y = sortVal(col, b);
        if (typeof x === 'string' || typeof y === 'string') return String(x).localeCompare(String(y), 'vi') * dir;
        return (x - y) * dir;
    });
}

const changed = ({ onChange, save, page, sortKey, sortDir }) => [save, onChange].forEach((f) => f?.({ page, sortKey, sortDir }));

const left = (c) => (c.align === 'left' ? 'kd-ls-left' : '');

function cell(col, row) {
    return col.render ? col.render(row) : escapeHtml(row[col.key] ?? '');
}

function inner(id) {
    const st = REG.get(id);
    const total = st.rows.length;
    const pages = Math.max(1, Math.ceil(total / st.pageSize));
    const start = st.page * st.pageSize;
    const slice = st.rows.slice(start, start + st.pageSize);
    const head = st.columns.map((c) => {
        const sortable = c.sortable !== false;
        const sorted = st.sortKey === c.key;
        const ico = sorted ? (st.sortDir === 'asc' ? '▲' : '▼') : (sortable ? '↕' : '');
        const label = `${escapeHtml(c.label)}${ico ? `<span class="kd-ls-sort-ico" aria-hidden="true">${ico}</span>` : ''}`;
        // Cả ô tiêu đề bấm được bằng chuột; nút bên trong để dùng được bằng bàn phím.
        return `<th class="${left(c)}${sortable ? ' kd-ls-sortable' : ''}${sorted ? ' kd-ls-sorted' : ''}"${
            sortable ? ` data-st-sort="${id}" data-key="${escapeHtml(c.key)}"` : ''}${
            sorted ? ` aria-sort="${st.sortDir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${
            sortable ? `<button type="button" class="kd-ls-sort">${label}</button>` : label}</th>`;
    }).join('');
    const body = slice.map((r, i) => `<tr${st.onRowClick ? ' class="kd-ls-clickable"' : ''} data-st-row="${id}" data-i="${start + i}">${
        st.columns.map((c) => `<td class="${left(c)}">${cell(c, r)}</td>`).join('')}</tr>`).join('');
    const totalRow = st.totalRow ? `<tr class="kd-ls-row-total">${
        st.columns.map((c) => `<td class="${left(c)}">${st.totalRow[c.key] ?? ''}</td>`).join('')}</tr>` : '';
    const scroll = st.scrollButtons ? `<div class="kd-ls-table-bar"><span>${formatNumber(total)} dòng</span>
        <button type="button" class="kd-btn-sm" data-st-scroll="${id}" data-dir="-1" aria-label="Cuộn trái">◀</button>
        <button type="button" class="kd-btn-sm" data-st-scroll="${id}" data-dir="1" aria-label="Cuộn phải">▶</button></div>` : '';
    const pager = pages > 1 ? `<div class="kd-pager">
        <button type="button" class="kd-pager-btn" data-st-page="${id}" data-dir="-1" ${st.page <= 0 ? 'disabled' : ''}>‹ Trước</button>
        <span class="kd-pager-info">Trang ${st.page + 1}/${pages} · ${formatNumber(total)} dòng</span>
        <button type="button" class="kd-pager-btn" data-st-page="${id}" data-dir="1" ${st.page >= pages - 1 ? 'disabled' : ''}>Sau ›</button></div>` : '';
    return `${scroll}<div class="kd-ls-scroll"><table class="kd-ls-table"><thead><tr>${head}</tr></thead>
        <tbody>${body}${totalRow}</tbody></table></div>${pager}`;
}

function redraw(id) {
    const el = document.querySelector(`[data-st="${id}"]`);
    if (!el) { REG.delete(id); return; }
    const x = el.querySelector('.kd-ls-scroll')?.scrollLeft || 0, focused = el.contains(document.activeElement) ? document.activeElement : null;
    const key = focused?.closest('[data-st-sort]')?.dataset.key, dir = focused?.dataset.stPage && focused.dataset.dir;
    el.innerHTML = inner(id);
    el.querySelector('.kd-ls-scroll').scrollLeft = x;
    // Vẽ lại làm mất tiêu điểm bàn phím: trả về đúng tiêu đề / nút trang vừa bấm (nút đã tắt ở trang đầu, cuối → nút kia).
    const pagers = [...el.querySelectorAll('[data-st-page]:not([disabled])')];
    const again = key ? [...el.querySelectorAll('[data-st-sort]')].find((th) => th.dataset.key === key)?.querySelector('button')
        : dir ? pagers.find((b) => b.dataset.dir === dir) || pagers[0] : null;
    again?.focus({ preventScroll: true });
}

/** Vừa kéo chuột bôi đen chữ trong dòng này (để chép một con số): không phải bấm vào dòng. Bấm hay Enter ở nút trong dòng thì vẫn là mở. */
function selecting(tr) {
    const s = window.getSelection();
    return !!s && !s.isCollapsed && tr.contains(s.anchorNode);
}

document.addEventListener('click', (e) => {
    const th = e.target.closest('[data-st-sort]');
    if (th) {
        const st = REG.get(th.dataset.stSort);
        if (!st) return;
        const key = th.dataset.key;
        st.sortDir = st.sortKey === key ? (st.sortDir === 'desc' ? 'asc' : 'desc') : st.columns.find((c) => c.key === key).firstDir || 'desc';
        st.sortKey = key;
        st.page = 0;
        applySort(st);
        redraw(th.dataset.stSort);
        changed(st);
        return;
    }
    const pg = e.target.closest('[data-st-page]');
    if (pg) {
        const st = REG.get(pg.dataset.stPage);
        if (!st) return;
        const pages = Math.max(1, Math.ceil(st.rows.length / st.pageSize));
        st.page = Math.min(Math.max(0, st.page + Number(pg.dataset.dir)), pages - 1);
        const pager = () => document.querySelector(`[data-st="${pg.dataset.stPage}"] .kd-pager`), before = pager().getBoundingClientRect().top;
        redraw(pg.dataset.stPage);
        // Trang sau dài hơn hay ngắn hơn thì hai nút vẫn nằm dưới ngón tay: bấm liền lần nữa không trúng một dòng, mở nhầm người khác.
        window.scrollBy({ top: pager().getBoundingClientRect().top - before, behavior: 'instant' });
        changed(st);
        return;
    }
    const sc = e.target.closest('[data-st-scroll]');
    if (sc) {
        const box = document.querySelector(`[data-st="${sc.dataset.stScroll}"] .kd-ls-scroll`);
        if (box) box.scrollBy({ left: Number(sc.dataset.dir) * box.clientWidth * 0.7, behavior: 'smooth' });
        return;
    }
    const tr = e.target.closest('[data-st-row]');
    if (tr && !e.target.closest('a') && (e.target.closest('button') || !selecting(tr))) {
        const st = REG.get(tr.dataset.stRow);
        if (st?.onRowClick) st.onRowClick(st.rows[Number(tr.dataset.i)], e);
    }
});
