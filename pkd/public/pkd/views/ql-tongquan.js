import { html } from '../lib/dom.js';
import { formatCurrency, formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { daysText } from '../lib/days.js';
import { forgetTable, keepFields } from '../lib/kept.js';
import { turn } from '../lib/turn.js';
import { percent } from '../lib/percent.js';
import { some } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { paged } from '../components/data-table.js';
import { qlNav, channelOf, CHANNEL_LABEL, CHANNEL_NOUN } from '../components/ql-nav.js';
import { salesMatrixHtml } from '../components/sales-matrix.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { nameAxis } from '../components/name-axis.js';
import { groupDonut } from '../components/group-donut.js';
import { renderGovernance } from '../components/governance.js';
import { oldMonthFooter, sourceNote } from '../components/old-figures.js';
import { dsoText, gridNote, growthNote, growthSubs } from '../components/ql-growth.js';

// ─── Tổng quan QUẢN LÝ KÊNH (port từ npp quan-ly.js, channel-aware ?k=) ─────
const charts = chartRegistry();
const govCharts = chartRegistry();   // panel giám sát — re-render riêng
let _rows = null;   // null = kênh này chưa tải xong
let _months = 0;    // kỳ của _rows
let _old = false;   // có số hệ thống cũ: số lớn hơn, giữ mỗi số trên một dòng
let _k = 'npp';

const RANK_BADGE = { A: 'success', B: 'primary', C: 'muted' };
const SEGMENT_BADGE = { 'Mới': 'primary', 'Tăng trưởng': 'success', 'Ổn định': 'muted', 'Suy giảm': 'warning', 'Ngủ đông': 'warning', 'Mất': 'danger', 'Chưa mua': 'muted' };

export async function render({ container, query }) {
    _k = channelOf(query);
    _rows = null;
    const noun = CHANNEL_NOUN[_k];
    container.innerHTML = html`
        ${banner({ title: `Quản lý kênh ${CHANNEL_LABEL[_k]}`, subtitle: `Phân tích doanh số & sức khỏe ${noun} toàn kênh` })}
        ${qlNav('ov', _k)}
        <div id="kd-ql-risk" class="kd-ql-dep"></div>
        <div class="kd-flex kd-justify-between kd-items-center">
            <h3 class="kd-font-bold">Tổng quan</h3>
            <select id="kd-ql-period" data-drives="#kd-ql-kpis, .kd-ql-dep" style="padding:8px 12px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);">
                <option value="1">Tháng này</option>
                <option value="3" selected>3 tháng</option>
                <option value="6">6 tháng</option>
                <option value="12">12 tháng</option>
            </select>
        </div>
        <div class="kd-kpi-grid" id="kd-ql-kpis">
            ${'<div class="kd-skeleton" style="height:92px;"></div>'.repeat(6)}
        </div>
        <div class="kd-card kd-mt-3 kd-ql-dep"><h3 class="kd-font-bold">Xu hướng doanh số &amp; sản lượng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-ql-trend"></canvas></div></div>
        <div class="kd-card kd-mt-3 kd-ql-dep"><h3 class="kd-font-bold">Cơ cấu nhóm hàng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-ql-group"></canvas></div></div>
        <div class="kd-card kd-mt-3 kd-ql-dep"><h3 class="kd-font-bold">Top 10 ${noun} theo doanh số</h3>
            <div class="kd-chart-wrap"><canvas id="kd-ql-top"></canvas></div></div>

        <div id="kd-ql-matrix" class="kd-mt-3"><div class="kd-skeleton" style="height:240px;"></div></div>

        <div class="kd-grid-2 kd-mt-3 kd-ql-dep">
            <div class="kd-card"><h3 class="kd-font-bold">Phân khúc vòng đời ${noun}</h3><div id="kd-ql-seg" class="kd-mt-2"></div></div>
            <div class="kd-card"><h3 class="kd-font-bold">Mức độ tập trung<span class="kd-ql-ky"></span></h3><div id="kd-ql-conc" class="kd-mt-2"></div></div>
        </div>

        <h3 class="kd-font-bold kd-mt-3">🩺 Giám sát &amp; sức khoẻ kênh</h3>
        <div id="kd-ql-gov" class="kd-mt-2"><div class="kd-skeleton" style="height:320px;"></div></div>

        <div class="kd-card kd-mt-3 kd-ql-dep">
            <h3 class="kd-font-bold">Danh sách ${noun}</h3>
            <p class="kd-text-sm kd-text-muted">Doanh số là của kỳ đang chọn<span class="kd-ql-ky"></span>. Hạng xếp theo doanh số bình quân một tháng của 12 tháng gần nhất, chọn kỳ nào cũng vậy.</p>
            <div class="kd-ql-filters kd-mt-3">
                <input id="kd-ql-search" class="kd-dh-search" placeholder="Tìm ${noun}...">
                <select id="kd-ql-f-rank" data-drives="#kd-ql-table"><option value="">Mọi hạng</option><option value="A">Hạng A</option><option value="B">Hạng B</option><option value="C">Hạng C</option></select>
                <select id="kd-ql-f-seg" data-drives="#kd-ql-table"><option value="">Mọi phân khúc</option><option>Mới</option><option>Tăng trưởng</option><option>Ổn định</option><option>Suy giảm</option><option>Ngủ đông</option><option>Mất</option><option>Chưa mua</option></select>
            </div>
            <div id="kd-ql-table" class="kd-mt-3"><div class="kd-skeleton" style="height:240px;"></div></div>
        </div>
    `;

    keepFields('kd-ql-period', 'kd-ql-search', 'kd-ql-f-rank', 'kd-ql-f-seg');
    const period = document.getElementById('kd-ql-period'), load = () => loadData(Number(period.value));
    period.addEventListener('change', load);
    ['kd-ql-search', 'kd-ql-f-rank', 'kd-ql-f-seg'].forEach((id) =>
        document.getElementById(id).addEventListener('input', applyFilters));
    const here = document.getElementById('kd-ql-matrix');
    await load();
    if (!here.isConnected) return;   // đã đổi kênh hay sang màn khác
    loadMatrix();     // bảng DS theo tháng — theo năm tài chính, độc lập bộ lọc kỳ
    loadGovernance(); // panel giám sát — kênh cố định, độc lập bộ lọc kỳ
}

async function loadGovernance() {
    const body = document.getElementById('kd-ql-gov');
    if (!body) return;
    govCharts.destroy();   // destroy TRƯỚC khi đổi nội dung (chống leak khi đổi kênh)
    try {
        const d = await api.getGovernance(_k);
        // So IDENTITY (không chỉ tồn tại id): render mới tạo node #kd-ql-gov MỚI —
        // response cũ về muộn phải bỏ, không được vẽ đè lên node mới.
        if (document.getElementById('kd-ql-gov') !== body) return;
        await renderGovernance(body, d, govCharts, { source: false });
    } catch (err) {
        showError(body, err, loadGovernance, 'Không tải được bộ giám sát');
    }
}

async function loadMatrix() {
    const root = document.getElementById('kd-ql-matrix'), fresh = turn('kd-ql-matrix');
    if (!root) return;
    try {
        const d = await api.mgr.salesMatrix(_k);
        if (!fresh()) return;
        root.innerHTML = salesMatrixHtml(d, {
            showKpis: false, title: `Doanh số từng ${CHANNEL_NOUN[_k]} theo tháng`, showMeta: true, source: false,
            detailHref: (c) => `#/ql-khach?k=${_k}&c=${encodeURIComponent(c)}`, key: ['matrix', d.fiscal_year],
        });
    } catch (err) {
        if (fresh()) showError(root, err, loadMatrix, 'Không tải được bảng doanh số tháng');
    }
}

async function loadData(months) {
    const fresh = turn('kd-ql-kpis');
    // Các khối cùng lời gọi này: hỏng thì ẩn hết, số của kỳ trước không được nằm dưới tên kỳ mới.
    const others = (on) => document.querySelectorAll('.kd-ql-dep').forEach((e) => { e.hidden = !on; });
    try {
        const data = await api.mgr.overview(_k, months);
        if (!fresh()) return;
        others(true);
        _rows = data.customers || [];
        _months = data.months;
        _old = !!data.history;
        document.querySelectorAll('.kd-ql-ky').forEach((e) => { e.textContent = `, ${data.months === 1 ? 'tháng này' : `${data.months} tháng`}`; });
        renderKpis(data);
        renderRisk(data.risk || {});
        renderSeg(data.segments || {});
        renderConc(data.concentration || {});
        applyFilters();
        charts.destroy();
        const Chart = await loadChartLib();
        if (fresh()) renderCharts(Chart, data);
    } catch (err) {
        if (!fresh()) return;
        others(false);
        showError(document.getElementById('kd-ql-kpis'), err, () => loadData(months));
    }
}

function pct(v) {
    if (v === null || v === undefined) return '<span class="kd-text-muted">—</span>';
    const up = v >= 0;
    return `<span style="color:${up ? 'var(--kd-success)' : 'var(--kd-danger)'};font-weight:800;white-space:nowrap;">${up ? '▲' : '▼'} ${percent(Math.abs(v))}</span>`;
}

function renderRisk(r) {
    const root = document.getElementById('kd-ql-risk');
    if (!root) return;
    if (!(r.overdue > 0)) { root.innerHTML = ''; return; }
    root.innerHTML = html`
        <div class="kd-risk-bar">
            <span>🚨 <strong>Cảnh báo dòng tiền</strong></span>
            <span>Nợ quá hạn: <strong>${formatVNDShort(r.overdue || 0)}</strong></span>
            <span>Quá 90 ngày: <strong>${formatVNDShort(r.over_90 || 0)}</strong></span>
            <span>DSO: <strong>${dsoText(r.dso)}</strong></span>
        </div>`;
}

function renderKpis(d) {
    const t = d.totals || {};
    const g = d.growth || {};
    const h = d.history, ls = h && t.unlinked && t.unlinked.count ? t.unlinked : null;   // ls: khách cũ chưa nối, có trong tổng
    const note = h && 'prev' in g ? [growthNote(g, h), ls ? `Doanh số gồm cả ${formatNumber(ls.count)} khách của hệ thống cũ chưa nối với khách trên ERPNext: ${formatVNDShort(ls.revenue)}, không có ở “Danh sách ${CHANNEL_NOUN[_k]}”.` : ''].filter(Boolean).join(' ') : '';
    const noun = CHANNEL_NOUN[_k];
    const label = d.months === 1 ? 'tháng này, đến nay' : `${d.months} tháng, đến nay`;
    document.getElementById('kd-ql-kpis').innerHTML = html`
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Doanh số (${label})</div>
            <div class="kd-kpi-value">${formatVNDShort(t.revenue || 0)}</div>
            ${h ? growthSubs(g, h) : `<div class="kd-kpi-sub">${pct(g.growth_pct)} so kỳ trước · ${pct(g.yoy_pct)} so năm trước <span class="kd-text-muted">(cùng số ngày)</span></div>`}
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Ước cả tháng này</div>
            <div class="kd-kpi-value">${formatVNDShort(t.run_rate || 0)}</div>
            <div class="kd-kpi-sub">Nếu giữ nhịp bán từ đầu tháng tới nay</div>
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Sản lượng</div>
            <div class="kd-kpi-value">${formatNumber(t.qty || 0)} <span style="font-size:.8rem;font-weight:600;">thùng</span></div>
            <div class="kd-kpi-sub">${formatNumber(t.orders || 0)} đơn · TB/đơn ${formatVNDShort(t.aov || 0)}</div>${h?.partial ? '<div class="kd-kpi-sub">Chỉ tính hoá đơn trên ERPNext</div>' : ''}
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">${noun} có đơn trong ${t.active_days ?? 14} ngày</div>
            <div class="kd-kpi-value">${formatNumber(t.active || 0)}<span style="font-size:.8rem;font-weight:600;">/${formatNumber(t.npp_count || 0)}</span></div>
            <div class="kd-kpi-sub">😴 ${formatNumber(t.dormant || 0)} chưa đặt lại · 🆕 ${formatNumber(t.new || 0)} mới${t.back > 0 ? ` · 🔁 ${formatNumber(t.back)} quay lại` : ''}</div>
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Tổng công nợ</div>
            <div class="kd-kpi-value ${some(t.debt) ? 'danger' : ''}">${formatVNDShort(t.debt || 0)}</div>
            <div class="kd-kpi-sub">DSO ${dsoText(t.dso)} (12 tháng) · theo sổ cái</div>${some(t.advance) ? `
            <div class="kd-kpi-sub">Đã trừ ${formatVNDShort(t.advance)} khách trả trước</div>` : ''}${Math.round(t.closed_debt?.debt || 0) ? `
            <div class="kd-kpi-sub">Gồm ${formatVNDShort(t.closed_debt.debt)} của ${formatNumber(t.closed_debt.count)} ${noun} đã ngừng</div>` : ''}
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Cần trả</div>
            <div class="kd-kpi-value ${some(t.required_payment) ? 'warning' : ''}">${formatVNDShort(t.required_payment || 0)}</div>
            <div class="kd-kpi-sub">${d.policy === 'tet' ? 'Mùa Tết: nợ trừ 50% tiền hàng lấy từ 01/11' : 'Bằng số nợ quá hạn'}</div>
        </div>${gridNote(note)}
    `;
}

function renderCharts(Chart, d) {
    const m = d.monthly || [], h = d.history;   // tháng của hệ thống cũ: không có số thùng; tháng năm trước thiếu số: để trống
    const card = document.getElementById('kd-ql-trend').closest('.kd-card');
    card.querySelector('.kd-old-note')?.remove();
    card.insertAdjacentHTML('beforeend', sourceNote(h, `Số thùng chỉ tính hoá đơn trên ERPNext. Doanh số ở đây tính theo khách đang thuộc kênh; màn Kênh ${CHANNEL_LABEL[_k]} tính theo kênh lúc bán, nên hai tổng có thể lệch nhau.`));
    charts.add(new Chart(document.getElementById('kd-ql-trend'), {
        data: {
            labels: m.map((x) => x.month),
            datasets: [
                { type: 'bar',  label: 'Số thùng', data: m.map((x) => x.qty),     backgroundColor: 'rgba(16,185,129,0.45)', yAxisID: 'y1', order: 3 },
                { type: 'line', label: 'Doanh số', data: m.map((x) => x.revenue), borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.12)', tension: 0.3, fill: true, yAxisID: 'y', order: 1 },
                { type: 'line', label: 'Cùng kỳ năm trước', data: m.map((x) => (h ? x.revenue_ly : x.revenue_ly || 0)), borderColor: '#94a3b8', borderDash: [5, 5], tension: 0.3, fill: false, yAxisID: 'y', order: 2 },
            ],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => c.dataset.yAxisID === 'y' ? `${c.dataset.label}: ${formatCurrency(c.parsed.y)}` : `Thùng: ${formatNumber(c.parsed.y)}`, ...(h && { footer: oldMonthFooter(m) }) } } },
            scales: { y: { position: 'left', ticks: { callback: (v) => formatVNDShort(v) } }, y1: { position: 'right', grid: { drawOnChartArea: false }, ticks: { precision: 0, callback: (v) => formatNumber(v) } } },
        },
    }));

    groupDonut(Chart, charts, document.getElementById('kd-ql-group'), d.by_group || []);

    const top = [...(d.customers || [])].sort((a, b) => b.revenue - a.revenue).slice(0, 10);
    charts.add(new Chart(document.getElementById('kd-ql-top'), {
        type: 'bar',
        data: { labels: top.map((x) => x.customer_name), datasets: [{ label: 'Doanh số', data: top.map((x) => x.revenue), backgroundColor: '#3b82f6' }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => formatCurrency(c.parsed.x) } } }, scales: { x: { ticks: { callback: (v) => formatVNDShort(v) } }, y: nameAxis(document.getElementById('kd-ql-top'), top.length) } },
    }));
}

function applyFilters() {
    if (!_rows) return;   // danh sách kênh trước không được hiện dưới tên kênh này
    const q = (document.getElementById('kd-ql-search').value || '').toLowerCase().trim();
    const fRank = document.getElementById('kd-ql-f-rank').value;
    const fSeg = document.getElementById('kd-ql-f-seg').value;
    let rows = _rows.filter((r) =>
        (!q || (r.customer_name || '').toLowerCase().includes(q) || (r.customer || '').toLowerCase().includes(q)) &&
        (!fRank || r.rank === fRank) &&
        (!fSeg || r.segment === fSeg));
    rows = rows.sort((a, b) => b.revenue - a.revenue);
    renderTable(rows, ['customers', _months, q, fRank, fSeg]);
}

function renderTable(rows, key) {
    const root = document.getElementById('kd-ql-table');
    if (!root) return;
    const noun = CHANNEL_NOUN[_k];
    if (!rows.length) {
        forgetTable(key[0]);
        root.innerHTML = `<div class="kd-text-muted kd-text-center" style="padding:1rem;">Không có ${noun} phù hợp</div>`;
        return;
    }
    root.innerHTML = paged({
        rows,
        pageSize: 10,
        key,
        render: (slice) => html`
        <div style="overflow-x:auto;"><table class="kd-table${_old ? ' kd-old-tight' : ''}">
            <thead><tr>
                <th>${noun}</th><th>Tỉnh</th><th>Hạng</th>
                <th class="kd-text-end">Doanh số</th><th class="kd-text-end">Công nợ</th><th class="kd-text-end">Cần trả</th>
                <th>Phân khúc</th><th>Chu kỳ</th><th></th>
            </tr></thead>
            <tbody>
                ${slice.map((r) => html`<tr>
                    <td data-label="${noun}"><strong>${escapeHtml(r.customer_name)}</strong>${r.is_new ? ' <span class="kd-badge kd-badge-primary">Mới</span>' : ''}${r.is_back ? ' <span class="kd-badge kd-badge-primary kd-old-nb" title="Khách của hệ thống cũ, đã nghỉ mua rồi mua lại">Quay lại</span>' : ''}<div class="kd-text-sm kd-text-muted">${escapeHtml(r.customer)}</div></td>
                    <td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td>
                    <td data-label="Hạng"><span class="kd-badge kd-badge-${RANK_BADGE[r.rank] || 'muted'}">${r.rank || '—'}</span></td>
                    <td data-label="Doanh số" class="kd-text-end">${formatCurrency(r.revenue)}</td>
                    <td data-label="Công nợ" class="kd-text-end">${formatCurrency(r.debt)}</td>
                    <td data-label="Cần trả" class="kd-text-end" style="color:${r.required_payment > 0 ? 'var(--kd-warning)' : 'var(--kd-text-3)'};font-weight:700;">${formatCurrency(r.required_payment)}</td>
                    <td data-label="Phân khúc"><span class="kd-badge kd-badge-${SEGMENT_BADGE[r.segment] || 'muted'}">${escapeHtml(r.segment)}</span></td>
                    <td data-label="Chu kỳ">${cycleText(r)}</td>
                    <td><button class="kd-btn-primary kd-ql-view" data-c="${escapeHtml(r.customer)}" type="button" style="padding:6px 12px;font-size:.8rem;">Xem</button></td>
                </tr>`).join('')}
            </tbody>
        </table></div>`,
        onDraw: (el) => el.querySelectorAll('.kd-ql-view').forEach((b) =>
            b.addEventListener('click', () => { location.hash = `#/ql-khach?k=${_k}&c=` + encodeURIComponent(b.dataset.c); })),
    });
}

/** Cột Chu kỳ: nhịp mua, rồi lần mua gần nhất cách đây bao lâu. ⏰ = đã quá nhịp. */
function cycleText(r) {
    const n = r.days_since, ago = n == null ? '' : n === 0 ? 'đặt hôm nay' : `${formatNumber(n)} ngày chưa đặt`;
    return [r.last_old ? `mua ${escapeHtml(r.last_old)} (hệ thống cũ)` : r.avg_cycle ? daysText(r.avg_cycle) : '', ago].filter(Boolean).join(' · ') + (r.overdue_reorder ? ' ⏰' : '') || '—';
}

function renderSeg(seg) {
    const root = document.getElementById('kd-ql-seg');
    if (!root) return;
    const order = ['Mới', 'Tăng trưởng', 'Ổn định', 'Suy giảm', 'Ngủ đông', 'Mất', 'Chưa mua'];
    root.innerHTML = order.map((k) => `<div class="kd-flex kd-justify-between" style="padding:6px 0;border-bottom:1px solid var(--kd-border);">
        <span class="kd-badge kd-badge-${SEGMENT_BADGE[k] || 'muted'}">${k}</span><strong>${(seg && seg[k]) || 0}</strong></div>`).join('');
}

function renderConc(c) {
    const root = document.getElementById('kd-ql-conc');
    if (!root) return;
    c = c || {};
    const noun = CHANNEL_NOUN[_k];
    root.innerHTML = `
        <div class="kd-flex kd-justify-between" style="padding:6px 0;border-bottom:1px solid var(--kd-border);"><span>Top 5 ${noun} đóng góp</span><strong>${percent(c.top5_pct || 0, 0)}</strong></div>
        <div class="kd-flex kd-justify-between" style="padding:6px 0;border-bottom:1px solid var(--kd-border);"><span>Top 10 ${noun} đóng góp</span><strong>${percent(c.top10_pct || 0, 0)}</strong></div>
        <div class="kd-flex kd-justify-between" style="padding:6px 0;"><span>Số ${noun} tạo 80% doanh số</span><strong>${c.npp_for_80 || 0}</strong></div>`;
}
