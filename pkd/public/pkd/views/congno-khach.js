// Công nợ của một khách (#/congno/<mã>): nợ gồm những hoá đơn nào, quá hạn bao lâu, và sổ chi tiết đã mua / đã trả. Số ghi đủ chữ số.
// Sổ là một lời gọi riêng: hỏng, hay đang đổi kỳ, thì phần trên vẫn đứng yên.

import { html, on } from '../lib/dom.js';
import { escapeHtml, formatCurrency, formatNumber } from '../lib/format.js';
import * as api from '../lib/api.js';
import { fmtDate } from '../lib/figures.js';
import { customerHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';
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

export async function render({ container, params }) {
    container.innerHTML = '<div id="kd-no-one"></div>';
    const root = container.firstElementChild, fresh = turn('kd-no-one');
    root.innerHTML = `<div class="kd-no-nav">${NAV}</div><div class="kd-skeleton" style="height:360px;"></div>`;
    // Mới mở (chưa cất kỳ xem sổ nào): từ đầu trang, dù danh sách vừa rời đang cuộn ở giữa. Làm mới, quay lại: đứng yên chỗ đang xem.
    if (!history.state?.kdDebtPeriod) window.scrollTo({ top: 0, behavior: 'instant' });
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
        if (fresh()) fail(root, err);
        return;
    }
    if (!fresh()) return;
    root.innerHTML = body(d);
    ledger(root, d);
}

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
    const oldest = d.oldest_days ? `Lâu nhất ${formatNumber(d.oldest_days)} ngày` : d.oldest_days === null ? 'Không rõ từ ngày nào' : '';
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
        ${some(d.debt) ? html`<h3 class="kd-ls-title kd-no-title">Tuổi nợ</h3>
        <div class="kd-no-figures kd-no-ages">${ages.map(([k, label, color]) => stat(label, some(d[k]) ? formatCurrency(d[k]) : none, '', some(d[k]) ? color : ''))}</div>` : ''}
        <section class="kd-card kd-no-card" id="kd-no-bills"><h3 class="kd-ls-title">Hoá đơn còn nợ</h3>${bills(d)}</section>
        <section class="kd-card kd-no-card"><h3 class="kd-ls-title">Sổ chi tiết công nợ</h3>
            <div class="kd-no-period">
                <div class="kd-no-chips" role="group" aria-label="Kỳ xem sổ">${PERIODS.map(([k, label]) => `<button type="button" class="kd-no-chip" data-period="${k}">${label}</button>`)}</div>
                <div class="kd-filter-bar"><label>Từ <input type="date" id="kd-no-from"></label><label>Đến <input type="date" id="kd-no-to"></label></div>
            </div>
            <p class="kd-ls-note" id="kd-no-hint" role="status"></p>
            <div id="kd-no-ledger"></div>
        </section>`;
}

function bills(d) {
    const rows = [...d.bills, ...(some(d.unknown) ? [{ owed: d.unknown }] : [])];
    const table = rows.length ? `<div class="kd-no-table">${sortTable({
        columns: [
            { key: 'name', label: 'Số\nhoá đơn', align: 'left', sortValue: (r) => r.name || '', render: (r) => (r.name
                ? `${escapeHtml(r.name)}<span class="kd-ls-sub">${fmtDate(r.posting_date)}</span>` : 'Nợ không ứng với hoá đơn nào') },
            { key: 'owed', label: 'Còn\nnợ', render: (r) => `<b>${formatCurrency(r.owed)}</b>` },
            // Nợ không có hoá đơn: đứng sau mọi tờ đã quá hạn, trước tờ còn hạn.
            { key: 'days', label: 'Quá\nhạn', sortValue: (r) => r.days ?? 0.5, render: (r) => lateness(r.days) },
            { key: 'due_date', label: 'Hạn\ntrả', sortValue: (r) => r.due_date || '', render: (r) => (r.due_date
                ? `${fmtDate(r.due_date)}${r.assumed ? '<span class="kd-ls-sub">tạm tính</span>' : ''}` : none) },
            { key: 'total', label: 'Tổng\nhoá đơn', render: (r) => (r.name ? formatCurrency(r.total) : none) },
        ],
        rows, sortKey: 'days', scrollButtons: false,
        totalRow: { name: 'Cộng', owed: formatCurrency(rows.reduce((s, r) => s + r.owed, 0)) },
    })}</div>` : '<p class="kd-ls-note">Không có hoá đơn nào còn nợ.</p>';
    return `${table}${owes(d.unmatched) ? `<p class="kd-ls-note">Khách đã trả ${formatCurrency(d.unmatched)} (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào; đã trừ vào các hoá đơn cũ nhất${
        d.settled.count ? `, nhờ vậy ${formatNumber(d.settled.count)} hoá đơn cũ coi như đã trả xong` : ''}.</p>` : ''}`;
}

function lateness(days) {
    if (days === undefined) return 'không rõ';
    if (days > 0) return `<b class="kd-no-late">${formatNumber(days)} ngày</b>`;
    return days === 0 ? 'hôm nay' : `còn ${formatNumber(-days)} ngày`;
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

    /** key: kỳ chọn sẵn, '' = hai ô ngày. Kỳ đang xem nằm trên mục lịch sử: sang hồ sơ khách rồi quay lại, hay bấm Làm mới, không mất. */
    function show(key) {
        if (key) { from.value = startOf(key, d.as_of); to.value = ''; }
        hint.textContent = '';
        root.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.period === key));
        history.replaceState({ ...history.state, kdDebtPeriod: { key, from: from.value, to: to.value } }, '');
        load();
    }

    async function load() {
        const fresh = turn('kd-no-ledger');
        box.innerHTML = `<div class="kd-skeleton" style="height:${Math.max(box.offsetHeight, 200)}px;"></div>`;
        try {
            const l = await api.debt.ledger(d.profile.customer, from.value, to.value);
            if (fresh()) box.innerHTML = sheet(l);
        } catch (err) {
            if (fresh()) showError(box, err, load);
        }
    }

    on(root, 'click', '[data-period]', (e, b) => show(b.dataset.period));
    [from, to].forEach((x) => x.addEventListener('change', () => {
        if (from.validity.badInput || to.validity.badInput) return;   // mới xoá một phần ngày để gõ lại: ô chưa có giá trị, không phải bỏ trống
        const [a, b] = [from.value, to.value];
        // Gõ năm từng chữ số: "0002", "0020"… cũng là ngày hợp lệ của ô, chưa phải ngày người xem muốn.
        if ([a, b].some((v) => v && v < '1900')) hint.textContent = 'Năm chưa đủ bốn chữ số.';
        else if (a && b && a > b) hint.textContent = 'Từ ngày phải trước đến ngày.';
        else show(a || b ? '' : 'all');
    }));

    const kept = history.state?.kdDebtPeriod;
    if (kept && !kept.key) { from.value = kept.from; to.value = kept.to; }
    show(kept ? kept.key : 'd90');
}

function sheet(l) {
    const amount = (v) => (Math.round(v) ? formatNumber(v) : none), ends = l.to_date ? `Còn nợ đến ${fmtDate(l.to_date)}` : 'Còn nợ';
    const flow = [['', 'Dư đầu kỳ', l.opening], ['+', 'Tăng', l.debit], ['−', 'Giảm', l.credit], ['=', ends, l.closing]];
    // Số dài nhất trong bảng: trên điện thoại cỡ chữ tính theo nó (shell.css, .kd-no-sheet).
    const long = Math.max(...l.rows.map((r) => Math.max(...[r.debit, r.credit, r.balance].map((v) => formatNumber(v).length))));
    const table = l.rows.length ? `<div class="kd-no-table kd-no-sheet" style="--kd-no-long:${long}">${sortTable({
        columns: [
            { key: 'date', label: 'Ngày', align: 'left', render: (r) => `${fmtDate(r.date)} <span class="kd-ls-sub">${KINDS[r.kind]}${
                r.voucher ? ` · ${escapeHtml(r.voucher)}` : ''}</span>` },
            { key: 'debit', label: 'Tăng', render: (r) => amount(r.debit) },
            { key: 'credit', label: 'Giảm', render: (r) => amount(r.credit) },
            { key: 'balance', label: 'Còn nợ', render: (r) => `<b>${formatNumber(r.balance)}</b>` },
        ].map((c) => ({ ...c, sortable: false })),
        rows: l.rows, scrollButtons: false,
    })}</div>` : '<p class="kd-no-quiet">Không có phát sinh trong kỳ này</p>';
    const more = l.more ? `<p class="kd-ls-note">Kỳ này có nhiều chứng từ: chỉ liệt kê ${formatNumber(l.rows.length)} chứng từ mới nhất, còn ${
        formatNumber(l.more.count)} chứng từ cũ hơn. Trước đó khách ${l.more.balance < 0 ? 'đang trả trước' : 'nợ'} ${formatCurrency(Math.abs(l.more.balance))}.</p>` : '';
    const ahead = [l.opening, l.closing, ...l.rows.map((r) => r.balance)].some((v) => some(-v));
    return html`<dl class="kd-no-flow">${flow.map(([op, label, v]) => `<div><dt>${op ? `<span>${op}</span> ` : ''}${label}</dt><dd>${formatCurrency(v)}</dd></div>`)}</dl>
        ${table}${more}${ahead ? '<p class="kd-ls-note">Còn nợ ghi số âm là khách đang trả trước.</p>' : ''}`;
}
