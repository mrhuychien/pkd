// Tab "Công nợ" (#/congno): mọi khách còn số dư trên sổ cái, nhóm theo kênh; bấm một khách thì mở views/congno-khach.js.
//
// Kênh đang chọn nằm trên đường dẫn (#/congno?kenh=npp). Lọc, chữ đang tìm, thứ tự và trang của từng bảng, vị trí cuộn nằm trong chính
// mục lịch sử của màn (history.state.kdDebt): lùi về bằng nút nào cũng đúng chỗ cũ, kể cả khi điện thoại đã tự tải lại trang; mở từ menu
// là một mục mới nên mọi thứ về mặc định.

import { html, on } from '../lib/dom.js';
import { debounce, escapeHtml, formatCurrency, formatNumber, formatVNDShort } from '../lib/format.js';
import * as api from '../lib/api.js';
import { fmtDate } from '../lib/figures.js';
import { percent } from '../lib/percent.js';
import { norm } from '../lib/plain.js';
import { turn } from '../lib/turn.js';
import { some } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { CH_COLORS } from '../components/chart.js';
import { BUCKETS, closedTag, debtHref, none, owes, plainClick, stat } from '../components/debt.js';
import { emptyState } from '../components/empty-state.js';
import { showError } from '../components/error-state.js';
import { sortTable } from '../components/sort-table.js';

const FILTERS = [
    ['all', 'Tất cả', () => true], ['late', 'Quá hạn', (r) => owes(r.overdue)],
    ['advance', 'Trả trước', (r) => r.debt < 0], ['over', 'Vượt hạn mức', (r) => r.over_limit],
];
const HOW = [
    'Công nợ là số dư của khách trên sổ cái, gồm cả khách đã ngừng.',
    'Tiền khách trả được trừ vào hoá đơn cũ nhất trước.',
    'Hoá đơn không ghi hạn trả thì tính 30 ngày từ ngày hoá đơn.',
    'Nợ không ứng với hoá đơn nào (ghi bằng bút toán) tính là quá hạn.',
];

let root = null, url = '';   // khung của lượt mở màn này và đường dẫn của nó
let data = null, channel = '', place = null;   // phản hồi của máy chủ · kênh đang chọn, '' = tất cả · chỗ đang xem {filter, q, tables, y}

export async function render({ container, query }) {
    const kept = { filter: 'all', q: '', tables: {}, y: 0, ...history.state?.kdDebt };
    root = null;
    container.innerHTML = html`<div class="kd-no-top">${banner({ title: 'Công nợ', subtitle: 'Theo sổ cái' })}</div>
        <div id="kd-no-body"><div class="kd-skeleton" style="height:360px;"></div></div>`;
    const fresh = turn('kd-no-body'), body = document.getElementById('kd-no-body');
    let d;
    try {
        d = await api.cached.debtList();
    } catch (err) {
        if (fresh()) showError(body, err);
        return;
    }
    if (!fresh()) return;
    root = body; url = location.hash; data = d; place = kept;
    channel = d.channels.some((c) => c.key === query.kenh) ? query.kenh : '';
    if (!filters().some(([k]) => k === place.filter)) place.filter = 'all';
    container.querySelector('.kd-view-banner-subtitle').textContent = `Theo sổ cái · tính đến ${fmtDate(d.as_of)}`;
    drawFrame();
    draw();
    window.scrollTo({ top: place.y, behavior: 'instant' });
}

// ─── Chỗ đang xem ────────────────────────────────────────────────────────────
/** Cất chỗ đang xem vào mục lịch sử của màn. Đã sang màn khác thì thôi: mục hiện tại không còn là của màn này. */
function keep(to = url) {
    if (!root?.isConnected || location.hash !== url) return;
    place.y = window.scrollY;
    try { history.replaceState({ ...history.state, kdDebt: place }, '', to); } catch { /* Safari: quá 100 lần trong 30 giây */ }
    url = location.hash;
}
const keepSoon = debounce(() => keep(), 200);
window.addEventListener('scroll', keepSoon, { passive: true });

/** Mở trang một khách. kdDebtBack nằm trên mục vừa mở: nút "Tất cả khách" ở đó chỉ việc lùi một bước là về đúng danh sách này. */
function open(href) {
    keep();
    location.hash = href;
    history.replaceState({ kdDebtBack: true }, '');
}

// ─── Khung ───────────────────────────────────────────────────────────────────
const filters = () => FILTERS.filter(([k]) => k !== 'over' || data.totals.over_limit);
const hashOf = (key) => `#/congno${key ? `?kenh=${key}` : ''}`;
const inChannel = () => data.rows.filter((r) => !channel || r.channel === channel);

function drawFrame() {
    root.innerHTML = html`
        <div class="kd-ql-nav kd-no-channels">${[{ key: '', label: 'Tất cả' }, ...data.channels].map((c) =>
            `<a href="${hashOf(c.key)}" data-channel="${c.key}">${escapeHtml(c.label)}</a>`)}</div>
        <div class="kd-kpi-grid kd-no-stats" id="kd-no-stats"></div>
        <div class="kd-filter-bar kd-no-tools">
            <div class="kd-no-chips" role="group" aria-label="Lọc khách">${filters().map(([k, label]) =>
                `<button type="button" class="kd-no-chip" data-filter="${k}">${label} <b></b></button>`)}</div>
            <label class="kd-no-search"><input type="search" id="kd-no-q" placeholder="Tìm tên, mã khách, tỉnh" aria-label="Tìm khách theo tên, mã khách, tỉnh"
                autocomplete="off" value="${escapeHtml(place.q)}"></label>
        </div>
        <div id="kd-no-list"></div>
        <ul class="kd-no-how">${HOW.map((x) => `<li>${x}</li>`)}</ul>`;
    on(root, 'click', '[data-channel]', (e, a) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        channel = a.dataset.channel;
        draw();
        keep(hashOf(channel));
    });
    on(root, 'click', '[data-filter]', (e, b) => { place.filter = b.dataset.filter; narrowed(); });
    root.querySelector('#kd-no-q').addEventListener('input', (e) => { place.q = e.target.value; narrowed(); });
    on(root, 'click', '.kd-no-name', (e, a) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        open(a.getAttribute('href'));
    });
}

/** Lọc hay chữ tìm vừa đổi: các bảng về trang đầu, giữ thứ tự đang sắp xếp. */
function narrowed() {
    Object.values(place.tables).forEach((t) => { t.page = 0; });
    draw();
    keepSoon();
}
// ─── Số và danh sách của kênh đang chọn ──────────────────────────────────────
const money = (v) => `<span title="${formatCurrency(v)}">${formatVNDShort(v)}</span>`;
const cell = (v) => (some(v) ? money(v) : none);
const late = (v) => (owes(v) ? `<b class="kd-no-late">${money(v)}</b>` : cell(v));
/** Phần quá hạn trong số khách đang nợ, chưa trừ khách trả trước. */
const latePct = (t) => percent(t.debt + t.advance > 0 ? t.overdue / (t.debt + t.advance) * 100 : 0, 0);
const province = (r) => (r.province === 'Khác' ? '' : r.province);

function draw() {
    root.querySelectorAll('[data-channel]').forEach((a) => a.classList.toggle('kd-active', a.dataset.channel === channel));
    const listed = inChannel().filter((r) => !r.small);
    root.querySelectorAll('[data-filter]').forEach((b) => {
        b.setAttribute('aria-pressed', b.dataset.filter === place.filter);
        b.querySelector('b').textContent = formatNumber(listed.filter(FILTERS.find(([k]) => k === b.dataset.filter)[2]).length);
    });
    root.querySelector('#kd-no-stats').innerHTML = stats(listed.filter((r) => r.debt < 0).length);
    root.querySelector('#kd-no-list').innerHTML = data.channels.filter((c) => !channel || c.key === channel).map(card).join('')
        || emptyState({ icon: '🔍', title: 'Không có khách nào khớp' });
}

function stats(ahead) {
    const t = channel ? data.channels.find((c) => c.key === channel).totals : data.totals;
    return [
        stat('Tổng công nợ', money(t.debt), some(t.advance) ? 'Đã trừ khách trả trước' : `${formatNumber(t.owing)} khách nợ`),
        stat('Nợ quá hạn', money(t.overdue), t.late ? `${latePct(t)} số nợ · ${formatNumber(t.late)} khách` : 'Không có khách nào', owes(t.overdue) ? 'danger' : ''),
        stat('Trong hạn', money(t.current), 'Chưa đến hạn trả'),
        stat('Khách trả trước', money(t.advance), ahead ? `${formatNumber(ahead)} khách` : 'Không có khách nào'),
    ].join('');
}

/** Thẻ một kênh; '' khi đang lọc hay tìm mà kênh không có khách nào khớp. */
function card(c) {
    const q = norm(place.q), whole = !q && place.filter === 'all', pass = FILTERS.find(([k]) => k === place.filter)[2];
    const mine = data.rows.filter((r) => r.channel === c.key), small = mine.filter((r) => r.small).length;
    const rows = mine.filter((r) => !r.small && pass(r) && (!q || [r.customer_name, r.customer, province(r)].some((x) => norm(x).includes(q))));
    if (!rows.length && !whole) return '';
    const t = c.totals;
    return html`<section class="kd-card kd-no-card" data-card="${c.key}">
        <div class="kd-no-head"><h3 class="kd-ls-title"><i style="background:${CH_COLORS[c.key]}"></i>${escapeHtml(c.label)}</h3><b><small>Công nợ</small> ${money(t.debt)}</b>
            ${t.owing ? `<div>${t.late ? `${formatNumber(t.late)}/${formatNumber(t.owing)} khách nợ quá hạn ${late(t.overdue)} (${latePct(t)})`
                : `${formatNumber(t.owing)} khách nợ, không có nợ quá hạn`}</div>` : ''}</div>
        ${rows.length ? `<div class="kd-no-table">${table(c, rows, whole)}</div>` : small ? '' : '<p class="kd-ls-note">Không có công nợ</p>'}
        ${whole && small ? `<p class="kd-ls-note">Đã gồm ${formatNumber(small)} khách chỉ lệch dưới 1.000 ₫, không liệt kê.</p>` : ''}
    </section>`;
}

function columns(rows) {
    const name = { key: 'customer_name', label: 'Khách\nhàng', align: 'left', render: (r) =>
        `<a class="kd-link kd-no-name" href="${debtHref(r.customer)}">${escapeHtml(r.customer_name)}</a>${closedTag(r)}${
            province(r) ? `<span class="kd-ls-sub">${escapeHtml(province(r))}</span>` : ''}` };
    if (place.filter === 'advance') return [name, { key: 'advance', label: 'Trả trước', render: (r) => money(-r.debt), sortValue: (r) => -r.debt }];
    return [name,
        { key: 'debt', label: 'Công\nnợ', render: (r) => `${money(r.debt)}${r.debt < 0 ? '<span class="kd-ls-sub">trả trước</span>' : ''}` },
        { key: 'overdue', label: 'Quá\nhạn', render: (r) => late(r.overdue) },
        // Không biết tuổi thì đứng sau mọi khách quá hạn đã biết số ngày, trước khách còn trong hạn.
        { key: 'oldest_days', label: 'Lâu\nnhất', render: (r) => (r.oldest_days === null ? 'không rõ' : r.oldest_days ? `${formatNumber(r.oldest_days)} ngày` : none),
            sortValue: (r) => r.oldest_days ?? 0.5 },
        ...BUCKETS.map(([key, label]) => ({ key, label: label.replace(/ (?=\S+$)/, '\n'), render: (r) => cell(r[key]) })),
        ...(rows.some((r) => some(r.unknown)) ? [{ key: 'unknown', label: 'Không\nrõ tuổi', render: (r) => cell(r.unknown) }] : []),
        ...(rows.some((r) => r.credit_limit) ? [{ key: 'usage_pct', label: 'Hạn\nmức', render: (r) => (r.credit_limit
            ? `<span title="Hạn mức ${formatCurrency(r.credit_limit)}"${r.over_limit ? ' class="kd-no-late"' : ''}>${percent(r.usage_pct, 0)}</span>` : none) }] : []),
    ];
}

/** whole: không lọc, không tìm — dòng cộng lấy đúng tổng của kênh, gồm cả khách lệch tiền lẻ không liệt kê. */
function table(c, rows, whole) {
    const ahead = place.filter === 'advance', key = ahead ? `${c.key}:advance` : c.key;
    const sum = (k) => (whole ? c.totals[k] : rows.reduce((s, r) => s + r[k], 0));
    return sortTable({
        columns: columns(rows), rows, sortKey: ahead ? 'advance' : 'debt', ...place.tables[key], scrollButtons: false,
        totalRow: { customer_name: `Cộng ${formatNumber(rows.length)} khách`, debt: money(sum('debt')), advance: money(-sum('debt')), overdue: late(sum('overdue')),
            ...Object.fromEntries([...BUCKETS, ['unknown']].map(([k]) => [k, cell(sum(k))])) },
        onRowClick: (r, e) => (plainClick(e) ? open(debtHref(r.customer)) : window.open(debtHref(r.customer))),   // Ctrl + bấm: thẻ mới, như bấm vào tên
        onChange: (st) => { place.tables[key] = st; keep(); },
    });
}
