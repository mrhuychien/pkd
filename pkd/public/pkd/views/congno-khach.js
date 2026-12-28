// Công nợ của một khách (#/congno/<mã>): nợ gồm những hoá đơn nào, quá hạn bao lâu, và sổ chi tiết đã mua / đã trả. Số ghi đủ chữ số.
// Sổ là một lời gọi riêng: hỏng, hay đang đổi kỳ, thì phần trên vẫn đứng yên.
//
// Chỗ đang xem {key, from, to, page: kỳ và trang của sổ, bills: thứ tự và trang của bảng hoá đơn, y: vị trí cuộn} nằm trong mục lịch sử của
// trang (history.state.kdDebtOne): Làm mới, hay sang màn khác rồi quay lại, thì về đúng chỗ cũ.

import { html, on } from '../lib/dom.js';
import { debounce, escapeHtml, formatCurrency, formatNumber } from '../lib/format.js';
import * as api from '../lib/api.js';
import { fmtDate } from '../lib/figures.js';
import { customerHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';
import { reload } from '../lib/router.js';
import { turn } from '../lib/turn.js';
import { some } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { BUCKETS, none, owes, plainClick, stat } from '../components/debt.js';
import { showError } from '../components/error-state.js';
import { sortTable } from '../components/sort-table.js';

const PERIODS = [['month', 'Tháng này'], ['d90', '90 ngày'], ['m12', '12 tháng'], ['all', 'Tất cả']];
const KINDS = { opening: 'Số dư đầu', invoice: 'Hoá đơn', return: 'Trả hàng', payment: 'Khách trả tiền', refund: 'Trả lại tiền khách', entry: 'Bút toán' };
const NAV = '<a class="kd-no-go" href="#/congno" data-all>← Tất cả khách</a>';
const NOT_FOUND = 'Không tìm thấy khách này.';   // câu của máy chủ (api/congno.py)

let root = null, url = '';   // khung của lượt mở trang này và đường dẫn của nó

const TITLE = document.title;   // tên tab trình duyệt của mọi màn khác
window.addEventListener('hashchange', () => { if (location.hash !== url) document.title = TITLE; });

const kept = () => history.state?.kdDebtOne;
function keep(more) {
    try { history.replaceState({ ...history.state, kdDebtOne: { ...kept(), ...more } }, ''); } catch { /* Safari: quá 100 lần trong 30 giây */ }
}
const keepY = () => { if (root?.isConnected && location.hash === url && !root.style.minHeight) keep({ y: window.scrollY }); };
window.addEventListener('scroll', debounce(keepY, 200), { passive: true });
document.addEventListener('click', keepY, true);   // vừa cuộn xong đã bấm Làm mới, bấm một mục của menu: chưa tới lượt cất ở trên

export async function render({ container, params }) {
    container.innerHTML = '<div id="kd-no-one"></div>';
    document.title = TITLE;
    root = container.firstElementChild;
    url = location.hash;
    const fresh = turn('kd-no-one'), y = kept()?.y || 0;   // mới mở: từ đầu trang, dù danh sách vừa rời đang cuộn ở giữa
    root.innerHTML = `<div class="kd-no-nav">${NAV}</div><div class="kd-skeleton" style="height:360px;"></div>`;
    // Đang tải thì trang ngắn, trình duyệt kéo về đầu: giữ sẵn chiều cao tới khi vẽ xong cả hai phần (settle).
    if (y) Object.assign(root.style, { minHeight: `${y + window.innerHeight}px`, overflowAnchor: 'none' });
    window.scrollTo({ top: y, behavior: 'instant' });
    on(root, 'click', '[data-all]', (e) => {
        // Mở từ danh sách (views/congno.js, open): lùi một bước là về đúng chỗ đang xem. Mở từ màn khác, thẻ khác: đi theo đường dẫn.
        if (!plainClick(e) || !history.state?.kdDebtBack) return;
        e.preventDefault();
        history.back();
    });
    let d;
    try {
        d = await api.debt.customer(params.id);
    } catch (err) {
        if (fresh()) { fail(root, err); url = ''; settle(root); }   // trang báo lỗi ngắn hẳn: đừng cất chỗ của nó (keepY)
        return;
    }
    if (!fresh()) return;
    document.title = `${d.profile.customer_name} · Công nợ`;   // mở vài khách ở vài tab vẫn phân biệt được
    root.innerHTML = body(d);
    ledger(root, d);
}

const settle = (el) => Object.assign(el.style, { minHeight: '', overflowAnchor: '' });

function fail(root, err) {
    if (err.status === 417 && err.message === NOT_FOUND) {   // thử lại cũng vậy
        root.innerHTML = html`<div class="kd-empty kd-error" role="alert"><div class="kd-empty-icon" aria-hidden="true">🔍</div>
            <div class="kd-empty-title">${escapeHtml(err.message)}</div><a class="kd-retry kd-no-go" href="#/congno" data-all>Về danh sách công nợ</a></div>`;
        return;
    }
    root.innerHTML = `<div class="kd-no-nav">${NAV}</div><div></div>`;
    showError(root.lastElementChild, err);
}

// ─── Công nợ và hoá đơn còn nợ ───────────────────────────────────────────────
function body(d) {
    const p = d.profile, ahead = some(-d.debt);
    const oldest = d.oldest_days ? `Trễ lâu nhất ${formatNumber(d.oldest_days)} ngày` : d.oldest_days === null ? 'Không rõ từ ngày nào' : '';
    const limit = d.credit_limit ? stat('Hạn mức', formatCurrency(d.credit_limit), `${d.over_limit ? 'Vượt hạn mức, đã' : 'Đã'} dùng ${percent(d.usage_pct, 0)}`,
        d.over_limit ? 'danger' : '') : stat('Hạn mức', '<span class="kd-text-muted">Chưa đặt</span>');
    const ages = [...BUCKETS, ...(some(d.unknown) ? [['unknown', 'Không rõ tuổi', '']] : [])];
    return html`<div class="kd-no-nav">${NAV}<a class="kd-no-go" href="${customerHref(p.customer)}">Hồ sơ khách</a></div>
        ${banner({ title: p.customer_name, accentText: p.channel_label,
            subtitle: [p.customer !== p.customer_name && p.customer, p.province !== 'Khác' && p.province, p.closed && 'đã ngừng'].filter(Boolean).join(' · ') })}
        <div class="kd-no-figures">
            ${stat(ahead ? 'Khách đang trả trước' : 'Tổng công nợ', formatCurrency(Math.abs(d.debt)))}
            ${stat('Quá hạn', formatCurrency(d.overdue), oldest, owes(d.overdue) ? 'danger' : '')}
            ${stat('Trong hạn', formatCurrency(d.current))}
            ${limit}
        </div>
        ${some(d.debt) ? html`<h3 class="kd-ls-title kd-no-title">Tuổi nợ theo số ngày quá hạn</h3>
        <div class="kd-no-figures kd-no-ages${ages.length > 5 ? ' kd-no-six' : ''}">${ages.map(([k, label, color]) => stat(label, some(d[k]) ? formatCurrency(d[k]) : none, '', some(d[k]) ? color : ''))}</div>` : ''}
        <section class="kd-card kd-no-card" id="kd-no-bills"><h3 class="kd-ls-title">Hoá đơn còn nợ</h3>${bills(d)}</section>
        <section class="kd-card kd-no-card"><h3 class="kd-ls-title">Sổ chi tiết công nợ</h3>
            <div class="kd-no-period">
                <div class="kd-no-chips" role="group" aria-label="Kỳ xem sổ">${PERIODS.map(([k, label]) => `<button type="button" class="kd-no-chip" data-period="${k}">${label}</button>`)}</div>
                <div class="kd-filter-bar"><label>Từ <input type="date" id="kd-no-from" max="9999-12-31"></label><label>Đến <input type="date" id="kd-no-to" max="9999-12-31"></label></div>
            </div>
            <p class="kd-ls-note" id="kd-no-hint" role="status"></p>
            <div id="kd-no-ledger"></div>
        </section>`;
}

function bills(d) {
    const rows = [...d.bills, ...(some(d.unknown) ? [{ owed: d.unknown }] : [])];
    const sum = rows.reduce((s, r) => s + r.owed, 0);
    const table = rows.length ? `<div class="kd-no-table kd-no-sheet" style="--kd-no-long:${longest([sum, ...rows.map((r) => r.total || 0)])}">${sortTable({
        columns: [
            { key: 'name', label: 'Số hoá đơn', align: 'left', firstDir: 'asc', sortValue: (r) => r.name || '', render: (r) => (r.name
                ? `<span class="kd-no-code">${escapeHtml(r.name)}</span> <span class="kd-ls-sub">${fmtDate(r.posting_date)}</span>` : 'Nợ không ứng với hoá đơn nào') },
            { key: 'owed', label: 'Còn nợ', render: (r) => `<b>${formatNumber(r.owed)}</b>` },
            // Nợ không có hoá đơn: đứng sau mọi tờ đã quá hạn, trước tờ còn hạn.
            { key: 'days', label: 'Quá hạn', sortValue: (r) => r.days ?? 0.5, render: (r) => lateness(r.days) },
            { key: 'due_date', label: 'Hạn trả', sortValue: (r) => r.due_date || '', render: (r) => (r.due_date
                ? `${fmtDate(r.due_date)}${r.assumed ? '<span class="kd-ls-sub">tạm tính</span>' : ''}` : none) },
            { key: 'total', label: 'Tổng tiền', render: (r) => (r.name ? formatNumber(r.total) : none) },
        ],
        rows, sortKey: 'days', ...kept()?.bills, scrollButtons: false, onChange: (st) => keep({ bills: st }),
        totalRow: { name: 'Cộng', owed: formatNumber(sum) },
    })}</div>` : '<p class="kd-ls-note">Không có hoá đơn nào còn nợ.</p>';
    // Khách trả trước: tiền chưa gắn trừ hết hoá đơn rồi vẫn dư, phần dư là số trả trước ở ô đầu trang.
    const ahead = Math.max(0, -d.debt), used = d.unmatched - ahead;
    const notes = [rows.some((r) => r.assumed) && 'Hạn trả ghi "tạm tính": hoá đơn không ghi hạn trả, tính 30 ngày từ ngày hoá đơn.',
        some(d.unknown) && 'Nợ không ứng với hoá đơn nào: ghi bằng bút toán, không biết có từ ngày nào, tính là quá hạn.'].filter(Boolean);
    return `${table}${notes.map((x) => `<p class="kd-ls-note">${x}</p>`).join('')}${owes(used) ? `<p class="kd-ls-note">Khách đã trả ${formatCurrency(d.unmatched)} (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào; đã trừ ${
        some(ahead) ? `${formatCurrency(used)} ` : ''}vào các hoá đơn cũ nhất${d.settled.count ? `, nhờ vậy ${formatNumber(d.settled.count)} hoá đơn cũ coi như đã trả xong` : ''}.</p>` : ''}`;
}

/** Số dài nhất trong bảng, tính cả dấu chấm: trên điện thoại cỡ chữ của bảng tính theo nó (shell.css, .kd-no-sheet). */
const longest = (values) => Math.max(...values.map((v) => formatNumber(v).length));

function lateness(days) {
    if (days === undefined) return 'không rõ';
    if (days > 0) return `<b class="kd-no-late">${formatNumber(days)} ngày</b>`;
    return days === 0 ? 'hạn hôm nay' : `còn ${formatNumber(-days)} ngày`;
}

// ─── Sổ chi tiết ─────────────────────────────────────────────────────────────
/** Ngày đầu của kỳ chọn sẵn, đếm từ ngày của máy chủ; '' = từ đầu. Tính theo UTC: múi giờ của máy không làm lệch ngày. */
function startOf(key, today) {
    const [y, m, d] = today.split('-').map(Number), iso = (...a) => new Date(Date.UTC(...a)).toISOString().slice(0, 10);
    return { month: iso(y, m - 1, 1), d90: iso(y, m - 1, d - 90), m12: iso(y - 1, m - 1, d) }[key] || '';
}

function ledger(root, d) {
    const [from, to] = ['#kd-no-from', '#kd-no-to'].map((x) => root.querySelector(x)), hint = root.querySelector('#kd-no-hint');
    const box = root.querySelector('#kd-no-ledger');

    let seen = '', changed = false;   // hai ngày của sổ đang hiện · người xem đã đổi kỳ, không còn là sổ tải cùng lúc với phần trên

    /** key: kỳ chọn sẵn, '' = hai ô ngày; page: trang của bảng. */
    function show(key, page = 0) {
        if (key) { from.value = startOf(key, d.as_of); to.value = ''; }
        hint.textContent = '';
        seen = `${from.value} ${to.value}`;
        root.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.period === key));
        keep({ key, from: from.value, to: to.value, page });
        load();
    }

    async function load() {
        const fresh = turn('kd-no-ledger');
        box.innerHTML = `<div class="kd-skeleton" style="height:${Math.max(box.offsetHeight, 200)}px;"></div>`;
        try {
            const l = await api.debt.ledger(d.profile.customer, from.value, to.value);
            if (!fresh()) return;
            // Từ lúc mở trang đã có chứng từ ghi thêm: vẽ lại cả trang, để phần trên và sổ không nói hai số nợ khác nhau.
            if (changed && !l.to_date && some(Math.abs(l.closing - d.debt))) { reload(); return; }
            box.innerHTML = sheet(l, turnTo);
        } catch (err) {
            if (!fresh()) return;
            showError(box, err, load);
        }
        settle(root);
    }

    /** Sang trang của sổ: đọc tiếp từ dòng đầu, dù bảng dài hơn màn hình. */
    function turnTo(page) {
        keep({ page });
        const top = box.querySelector('.kd-no-table').getBoundingClientRect().top - document.querySelector('.kd-header').offsetHeight - 8;
        if (top < 0) window.scrollBy({ top, behavior: 'instant' });
    }

    on(root, 'click', '[data-period]', (e, b) => { changed = true; show(b.dataset.period); });
    // Gõ bằng bàn phím thì mỗi phím đã ra một ngày khác (31/11: ngày 3 rồi ngày 31, năm 0002, 0020…): ngừng tay mới xem. Chọn trên lịch: xem ngay.
    let typed = 0, wait = 0;
    const later = (ms) => { clearTimeout(wait); wait = setTimeout(check, ms); };
    function check() {
        clearTimeout(wait);
        if (!root.isConnected || location.hash !== url) return;
        const [a, b] = [from.value, to.value];
        // badInput: ngày mới gõ một phần, hay không có thật (31/11). Ô khi đó không có giá trị, không phải là bỏ trống.
        hint.textContent = [from, to].some((x) => x.validity.badInput) ? 'Ngày chưa đủ hoặc không có thật. Sổ bên dưới vẫn là kỳ xem trước đó.'
            : [a, b].some((v) => v && (v < '1900' || v.length > 10)) ? 'Năm phải đủ bốn chữ số.' : a && b && a > b ? 'Từ ngày phải trước đến ngày.' : '';
        if (!hint.textContent && seen !== `${a} ${b}`) { changed = true; show(a || b ? '' : 'all'); }
    }
    [from, to].forEach((x) => {
        // Ngày không có thật thì ô vẫn "trống" như trước khi gõ, không có change: mỗi phím tự hẹn giờ xem lại.
        x.addEventListener('keydown', () => { typed = Date.now(); later(1000); });
        x.addEventListener('change', () => (Date.now() - typed < 1000 ? later(500) : check()));
        x.addEventListener('blur', check);
    });

    const at = { key: 'd90', ...kept() };
    if (!at.key) { from.value = at.from; to.value = at.to; }
    show(at.key, at.page);
}

/** turnTo(trang): người xem sang trang của bảng. */
function sheet(l, turnTo) {
    const amount = (v) => (Math.round(v) ? formatNumber(v) : none), ends = l.to_date ? `Còn nợ đến ${fmtDate(l.to_date)}` : 'Còn nợ';
    const flow = [['', 'Dư đầu kỳ', l.opening], ['+', 'Tăng', l.debit], ['−', 'Giảm', l.credit], ['=', ends, l.closing]];
    const table = l.rows.length ? `<div class="kd-no-table kd-no-sheet" style="--kd-no-long:${longest(l.rows.flatMap((r) => [r.debit, r.credit, r.balance]))}">${sortTable({
        columns: [
            { key: 'date', label: 'Ngày', align: 'left', render: (r) => `${fmtDate(r.date)} <span class="kd-ls-sub">${KINDS[r.kind]}${
                r.voucher ? ` · ${escapeHtml(r.voucher)}` : ''}</span>` },
            { key: 'debit', label: 'Tăng', render: (r) => amount(r.debit) },
            { key: 'credit', label: 'Giảm', render: (r) => amount(r.credit) },
            { key: 'balance', label: 'Còn nợ', render: (r) => `<b>${formatNumber(r.balance)}</b>` },
        ].map((c) => ({ ...c, sortable: false })),
        rows: l.rows, scrollButtons: false, pageSize: 20, page: kept()?.page, onChange: ({ page }) => turnTo(page),
    })}</div>` : `<p class="kd-no-quiet">Không có phát sinh trong kỳ này${l.from_date && some(Math.abs(l.opening)) ? '. Bấm Tất cả để xem số dư từ đâu ra' : ''}</p>`;
    const more = l.more ? `<p class="kd-ls-note">Kỳ này có nhiều chứng từ: chỉ liệt kê ${formatNumber(l.rows.length)} chứng từ mới nhất, còn ${
        formatNumber(l.more.count)} chứng từ cũ hơn. Trước đó khách ${l.more.balance < 0 ? 'đang trả trước' : 'nợ'} ${formatCurrency(Math.abs(l.more.balance))}.</p>` : '';
    const ahead = [l.opening, l.closing, ...l.rows.map((r) => r.balance)].some((v) => some(-v));
    return html`<dl class="kd-no-flow">${flow.map(([op, label, v]) => `<div><dt>${op ? `<span>${op}</span> ` : ''}${label}</dt><dd>${formatCurrency(v)}</dd></div>`)}</dl>
        ${table}${more}${ahead ? '<p class="kd-ls-note">Còn nợ ghi số âm là khách đang trả trước.</p>' : ''}`;
}
