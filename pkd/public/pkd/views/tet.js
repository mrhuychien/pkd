// Tab "Tết" gồm 2 phần:
// 1) Kinh doanh Tết (port Grafana) — hàng Tết trong NĂM TÀI CHÍNH chứa mùng 1:
//    pkd.api.tet_business.get_tet_business → components/tet-business.js
// 2) Nhịp mùa theo mốc D-N — luỹ kế trong CỬA SỔ N ngày trước mùng 1 (so mùa công bằng khi
//    Tết nhảy tháng) + tích luỹ mọi loại hàng: pkd.api.tet.get_tet_dashboard

import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, formatDate, escapeHtml } from '../lib/format.js';
import { daysText } from '../lib/days.js';
import { routeHref } from '../lib/links.js';
import * as api from '../lib/api.js';
import { keepFields } from '../lib/kept.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { fillItemGroups } from '../components/item-groups.js';
import { emptyState } from '../components/empty-state.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { renderTetBusiness } from '../components/tet-business.js';
import { approx, customerName } from '../components/old-figures.js';

const charts = chartRegistry();      // phần nhịp D-N
const bizCharts = chartRegistry();   // phần Kinh doanh Tết
const WINDOWS = [30, 45, 60, 90, 120, 150, 180];
let _seq = 0;
let _bizSeq = 0;

export async function render({ container }) {
    container.innerHTML = html`
        ${banner({ title: '🧧 Kinh doanh Tết', subtitle: 'Doanh số hàng Tết theo kênh, khách, sản phẩm; nhịp bán so với các mùa trước' })}
        <div class="kd-card">
            <div class="kd-filter-bar">
                <label>Mùa <select id="kd-tet-year"><option value="">Mùa hiện hành</option></select></label>
                <label>Kênh <select id="kd-tet-channel">
                    <option value="">Tất cả</option><option value="npp">NPP</option><option value="mt">MT</option>
                    <option value="dulich">Du lịch</option><option value="showroom">Showroom</option><option value="khac">Khác</option>
                </select></label>
                <button class="kd-btn-sm" id="kd-tet-run" type="button"><i class="fas fa-rotate"></i> Làm mới</button>
            </div>
        </div>
        <div id="kd-tb-body" class="kd-mt-3"><div class="kd-skeleton" style="height:360px;"></div></div>

        <div class="kd-flex kd-items-center kd-justify-between kd-mt-3" style="flex-wrap:wrap;gap:8px;">
            <h3 class="kd-font-bold">📈 Nhịp bán mùa Tết</h3>
            <div class="kd-filter-bar">
                <label>Nhóm hàng <select id="kd-tet-ig" data-drives="#kd-tet-body"><option value="">Tất cả</option></select></label>
                <label>Cửa sổ <select id="kd-tet-window" data-drives="#kd-tet-body"><option value="">Mặc định</option></select></label>
            </div>
        </div>
        <div id="kd-tet-body" class="kd-mt-2"><div class="kd-skeleton" style="height:360px;"></div></div>
    `;
    keepFields('kd-tet-year', 'kd-tet-channel', 'kd-tet-ig', 'kd-tet-window');
    const loadAll = () => Promise.all([loadBusiness(), load()]);
    ['kd-tet-year', 'kd-tet-channel'].forEach((id) => document.getElementById(id).addEventListener('change', loadAll));
    ['kd-tet-ig', 'kd-tet-window'].forEach((id) => document.getElementById(id).addEventListener('change', load));
    document.getElementById('kd-tet-run').addEventListener('click', () => { fillItemGroups('kd-tet-ig'); loadAll(); });
    // Nút "Mở rộng cửa sổ" trong cảnh báo (delegation trên body — node sống suốt view).
    document.getElementById('kd-tet-body').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tet-window]');
        if (!b) return;
        const n = b.getAttribute('data-tet-window');
        pick('kd-tet-window', n, `${n} ngày`);
    });
    // Nút "Xem mùa Tết …" khi mùa đang xem chưa có hoá đơn hàng Tết nào.
    document.getElementById('kd-tb-body').addEventListener('click', (e) => {
        const y = e.target.closest('[data-tet-year]')?.getAttribute('data-tet-year');
        if (y) pick('kd-tet-year', y, `Tết ${y}`);
    });
    fillItemGroups('kd-tet-ig');
    await loadAll();
}

/** Chọn giá trị v, thêm lựa chọn đó nếu chưa có. */
function choose(sel, v, text) {
    if (![...sel.options].some((o) => o.value === String(v))) sel.add(new Option(text, v));
    sel.value = v;
}
/** Như trên, coi như người xem tự chọn: tải lại theo ô đó, và nhớ. */
function pick(id, v, text) {
    const sel = document.getElementById(id);
    choose(sel, v, text);
    sel.dispatchEvent(new Event('change'));
}

/** Đổ các lựa chọn một lần, giữ nguyên mục đang chọn (nút trong màn có thể đã chọn trước khi danh sách về). items: [[giá trị, chữ]]. */
function fillOnce(sel, items) {
    if (!sel || sel.dataset.filled) return;
    const now = sel.selectedOptions[0];
    sel.dataset.filled = '1';
    [...sel.options].slice(1).forEach((o) => o.remove());
    items.forEach(([v, text]) => sel.add(new Option(text, v)));
    choose(sel, now.value, now.textContent);
}

// Đổ lựa chọn Mùa + Cửa sổ theo dữ liệu server.
function syncSelects(d) {
    fillOnce(document.getElementById('kd-tet-year'), (d.season_years || []).slice().reverse().map((y) => [y, `Tết ${y}`]));
    const def = d.settings_window_days, wSel = document.getElementById('kd-tet-window');
    if (wSel) wSel.options[0].textContent = `Mặc định (${def} ngày)`;
    fillOnce(wSel, [...new Set([...WINDOWS, def])].sort((a, b) => a - b).map((n) => [n, `${n} ngày${n === def ? ' · mặc định' : ''}`]));
}

async function loadBusiness() {
    const body = document.getElementById('kd-tb-body');
    if (!body) return;
    const seq = ++_bizSeq, mine = () => seq === _bizSeq && body.isConnected;   // chưa sang màn khác, chưa đổi bộ lọc lần nữa
    const tet_year = document.getElementById('kd-tet-year').value || null;
    const channel = document.getElementById('kd-tet-channel').value || null;
    bizCharts.destroy();   // destroy TRƯỚC khi skeleton detach canvas
    body.innerHTML = '<div class="kd-skeleton" style="height:360px;"></div>';
    try {
        const d = await api.getTetBusiness({ tet_year, channel });
        if (!mine()) return;
        if (!d.available) { body.innerHTML = emptyState({ icon: '🧧', title: 'Chưa có mốc Tết', message: d.message || '' }); return; }
        await renderTetBusiness(body, d, bizCharts);
    } catch (err) {
        if (!mine()) return;
        showError(body, err, loadBusiness, 'Không tải được số liệu kinh doanh Tết');
    }
}

async function load() {
    const body = document.getElementById('kd-tet-body');
    if (!body) return;
    const seq = ++_seq, mine = () => seq === _seq && body.isConnected;
    const tet_year = document.getElementById('kd-tet-year').value || null;
    const channel = document.getElementById('kd-tet-channel').value || null;
    const item_group = document.getElementById('kd-tet-ig').value || null;
    const win = document.getElementById('kd-tet-window').value || null;
    charts.destroy();   // destroy TRƯỚC khi skeleton detach canvas
    body.innerHTML = '<div class="kd-skeleton" style="height:360px;"></div>';
    try {
        const d = await api.getTetDashboard({ tet_year, channel, item_group, window: win });
        if (!mine()) return;
        if (!d.available) { body.innerHTML = emptyState({ icon: '🧧', title: 'Chưa có mốc Tết', message: d.message || '' }); return; }
        syncSelects(d);
        renderBody(body, d);
        await renderChart(d);
    } catch (err) {
        if (!mine()) return;
        showError(body, err, load);
    }
}

/** Phần nhịp bán đang hiện gì. */
const scope = (d) => [d.tet_year, d.channel, d.item_group, d.window_days];
/** Cửa sổ n ngày trước mùng 1 đã mở chưa. */
const opened = (d, n) => n >= (d.cards?.days_to_tet || 0);
const longest = (d) => Math.max(...WINDOWS, d.settings_window_days || 0);

/** Bán kính từng điểm: mùa ở hệ thống cũ chỉ có điểm lẻ (cuối tháng, mùng 1), hai bên trống → phải chấm mới thấy. */
const dots = (d, s) => s.points.map((p, i, a) => (d.history && s.coverage !== 'full' && p.cum != null
    && a[i - 1]?.cum == null && a[i + 1]?.cum == null ? 3 : 0));

function noticeHtml(d) {
    const out = [];
    const ws = formatDate(d.window_start);
    if (d.phase === 'before_window') {
        const n = longest(d), from = new Date(new Date(d.tet_date) - n * 86400000);
        out.push(`<div class="kd-tet-note kd-tet-note-warn">⏳ Hôm nay <b>chưa vào cửa sổ</b> tính mùa Tết ${d.tet_year}:
            cửa sổ ${d.window_days} ngày bắt đầu từ <b>${ws}</b> (còn ${formatNumber(d.cards.days_to_tet - d.window_days)} ngày) — nên số mùa này đang là 0.
            ${opened(d, n) ? 'Chọn <b>Cửa sổ</b> dài hơn để tính từ sớm hơn.' : n > d.window_days ? `Cửa sổ dài nhất, ${n} ngày, đến <b>${formatDate(from)}</b> mới mở.` : ''}</div>`);
    }
    const sb = d.sold_before_window;
    if (sb && sb.amount > 0) {
        const what = sb.scope === 'item_group' ? `nhóm <b>${escapeHtml(d.item_group)}</b>` : `<b>hàng Tết</b> (${(sb.groups || []).map(escapeHtml).join(', ')})`;
        const btn = sb.suggested_window > d.window_days && opened(d, sb.suggested_window)
            ? ` <button type="button" class="kd-btn-sm" data-tet-window="${sb.suggested_window}">Mở rộng cửa sổ lên ${sb.suggested_window} ngày</button>` : '';
        out.push(`<div class="kd-tet-note kd-tet-note-warn">⚠️ Đã bán <b>${sb.estimated ? approx(sb.amount) : formatVNDShort(sb.amount)}</b> ${what} từ <b>${formatDate(sb.first_date)}</b>
            — TRƯỚC cửa sổ (${ws}) nên <b>chưa được tính</b> vào mùa này.${btn}
            <div class="kd-text-sm kd-text-muted kd-mt-2">Muốn lần nào mở màn này cũng tính cả đầu mùa: nhờ quản trị tăng "Cửa sổ Tết" ở trang PKD Settings.</div></div>`);
    }
    const missing = (d.series || []).filter((s) => s.coverage === 'none').map((s) => s.year);
    const partial = (d.series || []).filter((s) => s.coverage === 'partial').map((s) => s.year);
    if (missing.length || partial.length) {
        out.push(`<div class="kd-tet-note">ℹ️ Hệ thống có dữ liệu đều từ <b>${formatDate(d.data_start)}</b>${d.history && !missing.length ? '.' : ''}
            ${missing.length ? ` → mùa ${missing.map((y) => 'Tết ' + y).join(', ')} <b>chưa có dữ liệu</b> (không vẽ, không đem so).` : ''}
            ${partial.length ? ` Mùa ${partial.map((y) => 'Tết ' + y).join(', ')} chỉ có <b>một phần</b> cửa sổ (nét đứt).` : ''}</div>`);
    }
    const monthly = (d.series || []).filter((s) => dots(d, s).includes(3)).map((s) => `Tết ${s.year}`);
    if (monthly.length) {
        out.push(`<div class="kd-tet-note">🕰 Mùa ${monthly.join(', ')} nằm ở hệ thống cũ, chỉ có số theo tháng: mỗi chấm trên biểu đồ là số ước luỹ kế đến cuối tháng hoặc đến mùng 1.</div>`);
    }
    return out.join('');
}

function renderBody(body, d) {
    const c = d.cards || {};
    const cov = d.coverage_npp;
    const mt = d.mt_status;
    // Mùa nằm ở hệ thống cũ: số tới một ngày giữa tháng là số ước → "≈", không phần trăm.
    const money = (v, est) => (est ? approx(v) : formatVNDShort(v));
    const early = d.phase === 'before_window', all = d.item_group ? ' (mọi hàng)' : '';   // hai khối đếm khách không theo ô Nhóm hàng
    const prevNote = c.prev_coverage === 'none'
        ? `mùa Tết ${c.prev_year} chưa có dữ liệu để so`
        : early ? 'chưa tới mốc để so với mùa trước'
        : (c.cur_estimated || c.prev_estimated) && c.cum_prev_same_offset != null
            ? `cùng mốc mùa trước ${money(c.cum_prev_same_offset, c.prev_estimated)}${c.prev_coverage === 'partial' ? ' (mùa trước thiếu số đầu cửa sổ)' : ''}`
        : (c.vs_prev_pct != null ? `${percent(c.vs_prev_pct, 0)} so cùng mốc mùa trước${c.prev_coverage === 'partial' ? ' (mùa trước thiếu dữ liệu đầu cửa sổ)' : ''}` : 'mùa trước chưa bán tới mốc này');
    const thieu = d.history && c.prev_coverage === 'partial' ? ' (thiếu số đầu cửa sổ)' : '';
    const offLbl = d.phase === 'before_window' ? 'chưa vào cửa sổ' : c.off_today ? 'đến hôm nay' : 'đến mùng 1';
    body.innerHTML = html`
        <div class="kd-text-sm kd-text-muted kd-mb-2">
            Mùa <b>Tết ${d.tet_year}</b> · mùng 1 <b>${formatDate(d.tet_date)}</b> · cửa sổ <b>${d.window_days} ngày</b>:
            ${formatDate(d.window_start)} → ${formatDate(d.tet_date)} · doanh số chưa VAT, ${d.channel ? 'theo kênh đã chọn' : 'toàn bộ hoá đơn'}, không gồm hoá đơn đầu kỳ
        </div>
        ${noticeHtml(d)}
        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">Còn đến Tết ${d.tet_year}</div>
                <div class="kd-kpi-value">${c.days_to_tet > 0 ? daysText(c.days_to_tet) : c.days_to_tet === 0 ? 'Hôm nay' : 'Đã qua'}</div>
                <div class="kd-kpi-sub">Mùng 1: ${formatDate(d.tet_date)}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Luỹ kế mùa này <span class="kd-text-muted">(${offLbl})</span></div>
                <div class="kd-kpi-value">${money(c.cum_current || 0, c.cur_estimated)}</div>
                <div class="kd-kpi-sub">${prevNote}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Ước cả mùa <span class="kd-text-muted">(thô)</span></div>
                <div class="kd-kpi-value">${c.est_full_season != null ? money(c.est_full_season, c.cur_estimated || c.prev_estimated) : '—'}</div>
                <div class="kd-kpi-sub">${c.prev_full_season != null ? `${d.history ? `Mùa trước${d.item_group ? '' : ' (mọi hàng)'}` : 'Mùa trước cả mùa'}: ${money(c.prev_full_season, c.prev_estimated)}${thieu}` : 'cần mùa trước có dữ liệu để ước'}</div></div>
            ${cov ? `<div class="kd-kpi-card"><div class="kd-kpi-label">NPP đã lên đơn${all}</div>
                <div class="kd-kpi-value">${formatNumber(cov.current)}</div>
                <div class="kd-kpi-sub">${c.prev_coverage === 'none' ? 'mùa trước chưa có dữ liệu' : early ? 'chưa vào cửa sổ'
                    : cov.prev_same_offset == null ? 'chưa so được tới cùng mốc: số cũ chỉ theo tháng' : `cùng mốc mùa trước: ${formatNumber(cov.prev_same_offset)}${thieu}`}</div></div>` : ''}
        </div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Doanh số luỹ kế theo số ngày trước mùng 1</h3>
            <div id="kd-tet-chart-box"><div class="kd-chart-wrap"><canvas id="kd-tet-chart"></canvas></div></div></div>

        ${accumHtml(d)}

        ${mt && early ? closedCard('Chuỗi MT trong cửa sổ Tết', d, 'bảng này ghi chuỗi nào đã đặt hàng, chuỗi nào chưa')
            : mt ? `<div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Chuỗi MT trong cửa sổ Tết${all} — đã đơn ${mt.ordered_count} · chưa ${mt.pending_count}</h3>
            <h4 class="kd-font-bold kd-text-sm kd-mt-2">Chưa có đơn (${mt.pending_count})</h4>
            ${(mt.pending || []).length ? pagedTable({
                columns: [{ key: 'customer_name', label: 'Chuỗi', render: (r) => `<a href="${routeHref(r.route)}" class="kd-link">${escapeHtml(r.customer_name)}</a>` }],
                rows: mt.pending, key: ['pending', ...scope(d)],
            }) : '<div class="kd-text-sm kd-text-muted">Mọi chuỗi đã có đơn ✓</div>'}</div>` : ''}
    `;
}

/** Khối chỉ có số từ khi vào cửa sổ, xem trước ngày đó. */
const closedCard = (title, d, what) => `<div class="kd-card kd-mt-3"><h3 class="kd-font-bold">${title}</h3>
    <div class="kd-text-sm kd-text-muted">Cửa sổ mở ngày ${formatDate(d.window_start)}; từ hôm đó ${what}.</div></div>`;

// Tích luỹ MỌI loại hàng trong cửa sổ, từng khách, so cùng số ngày trước mùng 1 của mùa trước.
function accumHtml(d) {
    const a = d.accum;
    if (!a) return '';
    if (d.phase === 'before_window') {
        return closedCard(`Tích luỹ doanh số Tết — ${escapeHtml(a.label)} (tất cả loại hàng)`, d, 'bảng này cộng doanh số từng khách, so cùng mốc mùa trước');
    }
    const grow = (v) => (v == null ? '—' : `<b style="color:var(--kd-${v >= 0 ? 'success' : 'danger'});">${v >= 0 ? '▲' : '▼'} ${percent(Math.abs(v), 0)}</b>`);
    const money = (v, est) => (est && v ? approx(v) : formatNumber(v));
    const why = a.cur_estimated || a.prev_estimated ? ` (hệ thống cũ chỉ có số theo tháng nên ${a.cur_estimated && a.prev_estimated ? 'hai cột' : a.prev_estimated ? 'cột năm trước' : 'cột năm nay'} là số ước${
        { none: ', năm trước chưa có dữ liệu', partial: ', năm trước còn thiếu số đầu cửa sổ' }[a.prev_coverage] || ''}, không tính tăng trưởng)`
        : !['full', 'month'].includes(a.prev_coverage) ? ' (năm trước chưa đủ dữ liệu nên không tính tăng trưởng)' : '';
    return html`<div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Tích luỹ doanh số Tết — ${escapeHtml(a.label)} (tất cả loại hàng)</h3>
        <div class="kd-text-sm kd-text-muted kd-mb-2">Thực bán từ ${formatDate(a.from)} đến ${formatDate(a.to)}${a.prev_from ? ` · năm trước cùng mốc: ${formatDate(a.prev_from)} → ${formatDate(a.prev_to)}` : ''}${why}</div>
        ${pagedTable({
            columns: [
                { key: 'customer_name', label: 'Khách hàng', render: (r) => (r.customer ? customerName(r.customer_name, r.route, r.old_only) : 'TỔNG') },
                { key: 'cur', label: `Năm nay${a.cur_estimated ? ' (ước)' : ''}`, num: true, render: (r) => (r.old_only && !a.cur_estimated ? '—' : `<b>${money(r.cur, a.cur_estimated)}</b>`) },
                { key: 'prev', label: `Năm trước${a.prev_estimated ? ' (ước)' : ''}`, num: true, render: (r) => (d.history && a.prev_coverage === 'none' ? '—' : money(r.prev, a.prev_estimated)) },
                ...(a.cur_estimated || a.prev_estimated ? [] : [{ key: 'growth_pct', label: 'Tăng trưởng', num: true, render: (r) => grow(r.growth_pct) }]),
            ],
            rows: a.rows, foot: a.total, emptyMessage: 'Chưa có doanh số trong cửa sổ', key: ['accumulated', ...scope(d)],
        })}</div>`;
}

async function renderChart(d) {
    const el = document.getElementById('kd-tet-chart');
    if (!el) return;
    // Chỉ vẽ mùa CÓ dữ liệu (mùa "none" vẽ ra chỉ là đường 0 gây hiểu nhầm).
    const shown = (d.series || []).filter((s) => s.coverage !== 'none');
    const curHasPoint = shown.some((s) => s.is_current && s.points.some((p) => p.cum != null && p.cum > 0));
    if (!shown.length || (!curHasPoint && shown.every((s) => s.is_current))) {
        document.getElementById('kd-tet-chart-box').innerHTML = emptyState({ icon: '📉', title: 'Chưa có số liệu để vẽ',
            message: d.phase === 'before_window' ? `Mùa này chưa vào cửa sổ tính${opened(d, longest(d)) ? ' — chọn Cửa sổ dài hơn' : ''}.` : 'Chưa có hoá đơn nào trong cửa sổ đang chọn.' });
        return;
    }
    const Chart = await loadChartLib();
    if (!document.getElementById('kd-tet-chart')) return;   // đã re-render
    charts.destroy();
    const offsets = (d.series[0]?.points || []).map((p) => p.off);
    // Mùa cũ: xám đậm dần theo năm (trung tính, không tranh màu); mùa hiện hành: đỏ đậm.
    const PAST = ['#cbd5e1', '#94a3b8', '#64748b'];
    const past = shown.filter((s) => !s.is_current);
    const datasets = shown.map((s) => ({
        label: `Tết ${s.year}${s.coverage === 'partial' ? ' (thiếu đầu mùa)' : s.coverage === 'month' ? ' (số theo tháng)' : ''}`,
        data: s.points.map((p) => p.cum),
        borderColor: s.is_current ? '#dc2626' : PAST[PAST.length - past.length + past.indexOf(s)] || '#94a3b8',
        borderDash: s.coverage === 'partial' ? [6, 4] : [],
        backgroundColor: 'transparent',
        borderWidth: s.is_current ? 3 : 1.5,
        tension: 0.25, pointRadius: 0, spanGaps: false,
    })).map((x, i) => {
        const r = dots(d, shown[i]);   // điểm lẻ: chấm + nối thẳng qua khoảng trống
        return r.includes(3) ? { ...x, tension: 0, pointRadius: r, pointBackgroundColor: x.borderColor, spanGaps: true } : x;
    });
    charts.add(new Chart(el, {
        type: 'line',
        data: { labels: offsets.map((o) => (o ? -o : 'Mùng 1')), datasets },
        options: {
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                tooltip: { callbacks: { title: (items) => { const off = offsets[items[0]?.dataIndex]; return off ? `Trước mùng 1 Tết ${-off} ngày` : 'Mùng 1 Tết'; }, label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y == null ? '—' : (ctx.dataset.spanGaps ? '≈ ' : '') + formatVNDShort(ctx.parsed.y)}` } } },
            scales: { x: { title: { display: true, text: 'Số ngày trước mùng 1 Tết' } }, y: { ticks: { callback: (v) => formatVNDShort(v) } } },
        },
    }));
}
