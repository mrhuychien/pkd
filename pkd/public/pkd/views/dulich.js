import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, escapeHtml } from '../lib/format.js';
import { customerHref } from '../lib/links.js';
import * as api from '../lib/api.js';
import { daysText, monthText } from '../lib/days.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { showError } from '../components/error-state.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { lastYearLine, oldMonthFooter, sourceNote } from '../components/old-figures.js';

const charts = chartRegistry();

export async function render({ container }) {
    container.innerHTML = html`
        ${banner({ title: 'Kênh Du lịch', subtitle: 'Khách mới, tỷ lệ quay lại, khách quen im ắng' })}
        <a href="#/ql-ov?k=dulich" class="kd-cta-block" id="kd-dl-qlk"><i class="fas fa-toolbox"></i><span>Quản lý kênh Du lịch (phân tích sâu)</span><i class="fas fa-chevron-right"></i></a>
        <div id="kd-dl-body"><div class="kd-skeleton" style="height:400px;"></div></div>
    `;
    // Shell cũ (tab mở trước deploy) không có route /ql-* → dùng full-load URL.
    if (!window.PKD?.build) {
        const a = container.querySelector('#kd-dl-qlk');
        if (a) a.href = `/kd?r=${Date.now()}#/ql-ov?k=dulich`;
    }
    const body = document.getElementById('kd-dl-body');
    try {
        const d = await api.getTourismDashboard();
        if (!body.isConnected) return;   // đã sang màn khác
        renderBody(d);
        await renderChart(d.series_12m || []);
    } catch (err) {
        showError(body, err);
    }
}

const custLink = (r) => `<a href="${customerHref(r.customer)}" class="kd-link">${escapeHtml(r.customer_name)}</a>`;

function renderBody(d) {
    const nc = d.new_customers || {}, back = d.returning_customers;
    const sor = d.second_order_rate;
    const territoryBlock = d.territory_clean
        ? `<div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Doanh số theo tỉnh/khu vực (12 tháng)</h3>
             ${pagedTable({
                 columns: [
                     { key: 'territory', label: 'Tỉnh/Khu vực', render: (r) => escapeHtml(r.territory) },
                     { key: 'amount', label: 'Doanh số', render: (r) => formatVNDShort(r.amount) },
                     { key: 'invoices', label: 'Số HĐ', render: (r) => formatNumber(r.invoices) },
                 ], rows: d.by_territory || [], key: ['territories'],
             })}${d.history?.territory_partial ? '<div class="kd-old-note">Chỉ gồm hoá đơn trên ERPNext: hệ thống cũ không ghi khu vực.</div>' : ''}</div>`
        : `<div class="kd-card kd-mt-3" style="border-left:4px solid var(--kd-warning);background:rgba(245,158,11,.06);">
             <b>⚠️ Dữ liệu tỉnh/khu vực chưa sạch</b>
             <div class="kd-text-sm">Nhiều hoá đơn để trống khu vực hoặc để mặc định. Cần chuẩn hoá tỉnh trước khi phân tích theo khu vực.</div></div>`;

    document.getElementById('kd-dl-body').innerHTML = html`
        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">Khách mới tháng này</div>
                <div class="kd-kpi-value">${formatNumber(nc.count || 0)}</div>
                <div class="kd-kpi-sub">Mua lần đầu trong tháng này</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Tỷ lệ mua lần thứ 2</div>
                <div class="kd-kpi-value">${percent(sor, 0)}</div>
                <div class="kd-kpi-sub">${sor == null ? 'Chưa có khách mới nào trong 180 ngày qua' : 'trong số khách mua lần đầu 180 ngày qua'}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Khách quen im ắng</div>
                <div class="kd-kpi-value ${(d.quiet_regulars || []).length ? 'warning' : ''}">${formatNumber((d.quiet_regulars || []).length)}</div>
                <div class="kd-kpi-sub">Đã mua từ 3 lần, nay quá nhịp mua</div></div>
        </div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Doanh số 12 tháng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-dl-12m"></canvas></div></div>

        ${territoryBlock}

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Khách quen im ắng</h3>
            <div class="kd-text-sm kd-text-muted kd-mb-2">Mấy hoá đơn cùng một ngày tính là một lần mua.</div>
            ${(d.quiet_regulars || []).length ? pagedTable({
                columns: [
                    { key: 'customer_name', label: 'Khách', render: (r) => `<a href="${customerHref(r.customer)}" style="color:var(--kd-primary);font-weight:600;">${escapeHtml(r.customer_name)}</a>` },
                    { key: 'days_since', label: 'Từ đơn cuối', render: (r) => `${formatNumber(r.days_since)} ngày` },
                    { key: 'avg_cycle', label: 'Nhịp TB', render: (r) => daysText(r.avg_cycle) },
                ], rows: d.quiet_regulars, key: ['quiet'],
            }) : '<div class="kd-text-sm kd-text-muted">Không có khách quen im ắng.</div>'}</div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Khách mới trong tháng (${nc.count || 0})</h3>
            ${(nc.list || []).length ? pagedTable({
                columns: [{ key: 'customer_name', label: 'Khách', render: (r) => `<a href="${customerHref(r.customer)}" style="color:var(--kd-primary);font-weight:600;">${escapeHtml(r.customer_name)}</a>` }],
                rows: nc.list, key: ['new'],
            }) : '<div class="kd-text-sm kd-text-muted">Chưa có khách mới tháng này.</div>'}</div>${back?.count ? `
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Khách cũ mua lại trong tháng (${back.count})</h3>
            ${pagedTable({ columns: [{ key: 'customer_name', label: 'Khách', render: custLink }], rows: back.list, key: ['back'] })}
            <div class="kd-old-note">Từng mua ở hệ thống cũ, nghỉ lâu rồi nay mua lại; không tính là khách mới.</div></div>` : ''}${sourceNote(d.history)}
    `;
}

async function renderChart(series) {
    const el = document.getElementById('kd-dl-12m');
    if (!el) return;
    if (!series.length) { el.parentElement.outerHTML = emptyState({ title: 'Chưa có dữ liệu', message: 'Kênh này chưa chọn nhóm khách. Nhờ quản trị chọn ở trang PKD Settings.' }); return; }
    const Chart = await loadChartLib(), ly = lastYearLine(series);
    charts.destroy();
    charts.add(new Chart(el, {
        type: 'line',
        data: { labels: series.map((s) => monthText(s.month)), datasets: [{ data: series.map((s) => s.amount), borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,.12)', fill: true, tension: 0.3, ...(ly && { label: 'Doanh số' }) }, ...(ly ? [ly] : [])] },
        options: { responsive: true, maintainAspectRatio: false, ...(ly && { interaction: { mode: 'index', intersect: false } }), plugins: { legend: ly ? { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } : { display: false }, tooltip: { callbacks: { label: (c) => `${ly ? `${c.dataset.label}: ` : ''}${formatVNDShort(c.parsed.y)}`, footer: oldMonthFooter(series) } } }, scales: { y: { ticks: { callback: (v) => formatVNDShort(v) } } } },
    }));
}
