import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, formatDate, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { daysText, monthText } from '../lib/days.js';
import { percent } from '../lib/percent.js';
import { agingNote, some, unmatchedNote } from '../components/aging.js';
import { debtHref } from '../components/debt.js';
import { showError } from '../components/error-state.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { lastYearLine, oldMonthFooter, sourceNote, yearsBlock } from '../components/old-figures.js';

const charts = chartRegistry();
const CH_LABEL = { npp: 'NPP', mt: 'MT', dulich: 'Du lịch' };
const SEG_BADGE = {
    'Mới': 'kd-badge-primary', 'Tăng trưởng': 'kd-badge-success', 'Ổn định': 'kd-badge-muted',
    'Suy giảm': 'kd-badge-warning', 'Ngủ đông': 'kd-badge-warning', 'Mất': 'kd-badge-danger', 'Chưa mua': 'kd-badge-muted',
};

export async function render({ container, params }) {
    const customer = params?.id;
    container.innerHTML = '<div class="kd-skeleton" style="height:400px;"></div>';
    const here = container.firstElementChild;   // còn trên trang = chưa sang khách khác, màn khác
    if (!customer) { container.innerHTML = '<div class="kd-empty"><div class="kd-empty-icon">❓</div><div class="kd-empty-title">Thiếu mã khách</div></div>'; return; }
    let d;
    try {
        d = await api.getCustomerDetail(customer);
        if (!here.isConnected) return;
    } catch (err) {
        if (here.isConnected) showError(container, err);
        return;
    }
    renderBody(container, d);
    await renderChart(d.series_12m || []);
}

function renderBody(container, d) {
    const p = d.profile || {};
    const cyc = d.cycle || {};
    const debt = d.debt || {};
    const rev12 = (d.series_12m || []).reduce((s, m) => s + (m.amount || 0), 0);
    const disp = d.display || {}, h = d.history, years = yearsBlock(d.years, h);
    const mixed = !!h && (d.series_12m || []).some((m) => m.old);   // 12 tháng này có tháng ở hệ thống cũ: không ghi từng siêu thị

    container.innerHTML = html`
        <section class="kd-view-banner">
            <div>
                <h2 class="kd-view-banner-title">${escapeHtml(p.customer_name || p.name)}</h2>
                <p class="kd-view-banner-subtitle">${escapeHtml(p.name)} · ${escapeHtml(p.territory || '—')}</p>
            </div>
        </section>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            <span class="kd-badge kd-badge-primary">Hạng ${escapeHtml(p.hang || '—')}</span>
            <span class="kd-badge ${SEG_BADGE[d.segment] || 'kd-badge-muted'}">${escapeHtml(d.segment || '—')}</span>
            <span class="kd-badge kd-badge-muted">${escapeHtml(CH_LABEL[p.channel] || p.channel || '—')}</span>
            ${cyc.qua_nhip ? '<span class="kd-badge kd-badge-danger">Quá nhịp tái đặt</span>' : ''}
        </div>

        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">Doanh số 12 tháng</div>
                <div class="kd-kpi-value">${formatVNDShort(rev12)}</div>
                <div class="kd-kpi-sub">TB tháng ${h && p.avg_monthly == null ? '—' : formatVNDShort(p.avg_monthly || 0)} · ${formatNumber(p.orders || 0)} đơn${h ? ' trên ERPNext' : ''}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Công nợ</div>
                <div class="kd-kpi-value ${some(debt.outstanding) ? 'danger' : ''}">${formatVNDShort(debt.outstanding || 0)}</div>
                <div class="kd-kpi-sub">${some(-debt.outstanding) ? 'Khách đang trả trước' : `Quá 90 ngày: ${formatVNDShort(debt.buckets?.d90p || 0)}${some(debt.buckets?.unknown) ? ` · không rõ tuổi nợ: ${formatVNDShort(debt.buckets.unknown)}` : ''}`}</div>
                <a class="kd-link kd-no-more" href="${debtHref(p.name)}">Chi tiết công nợ</a></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Nhịp tái đặt</div>
                <div class="kd-kpi-value">${cyc.avg_days != null ? daysText(cyc.avg_days) : '—'}</div>
                <div class="kd-kpi-sub">${!cyc.last_order && h?.last ? `Mua gần nhất ${escapeHtml(h.last)}, ở hệ thống cũ`
                    : `Đơn cuối: ${cyc.last_order ? formatDate(cyc.last_order) : '—'} (${cyc.days_since != null ? `${formatNumber(cyc.days_since)} ngày trước` : '—'})`}</div></div>
        </div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Doanh số 12 tháng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-kh-12m"></canvas></div></div>${years ? `

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Thực bán từng năm</h3>${years}</div>` : ''}

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Cơ cấu nhóm hàng (đã mua trong 12 tháng)</h3>
            ${(d.top_sku_mix || []).length ? pagedTable({
                columns: [
                    { key: 'item_group', label: 'Nhóm hàng', render: (r) => escapeHtml(r.item_group || '(trống)') },
                    { key: 'amount', label: 'Doanh số', render: (r) => formatVNDShort(r.amount) },
                    { key: 'pct', label: '%', render: (r) => percent(r.pct) },
                ], rows: [...d.top_sku_mix, ...(d.mix_rest?.count ? [{ item_group: `Khác (${d.mix_rest.count} nhóm)`, ...d.mix_rest }] : [])], key: ['groups'],
            }) : `<div class="kd-text-sm kd-text-muted">${h ? 'Không mua trong 12 tháng qua.' : 'Chưa có dữ liệu.'}</div>`}</div>

        ${p.channel === 'mt' && (d.outlets || []).length ? `
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">🏬 Siêu thị (${mixed ? `chỉ hoá đơn trên ERPNext, sau ${escapeHtml(h.label)}` : '12 tháng'})</h3>
            ${pagedTable({
                columns: [
                    { key: 'shipping_address_name', label: 'Siêu thị', render: (r) => escapeHtml(r.shipping_address_name) },
                    { key: 'amount', label: 'Doanh số', render: (r) => formatVNDShort(r.amount) },
                    { key: 'last_invoice', label: 'HĐ gần nhất', render: (r) => r.last_invoice ? formatDate(r.last_invoice) : '—' },
                ], rows: d.outlets, key: ['outlets'],
            })}</div>` : ''}

        ${disp.available && disp.authorized_salep ? `
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">🎁 Trưng bày</h3>
            <div class="kd-text-sm">Tham gia: <b>${formatNumber(disp.participations)}</b> · Đã duyệt: <b>${formatNumber(disp.approved)}</b> · Điểm: <b>${formatNumber(disp.distinct_points)}</b></div></div>` : ''}

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">20 hoá đơn gần nhất</h3>
            ${pagedTable({
                columns: [
                    { key: 'posting_date', label: 'Ngày', render: (r) => formatDate(r.posting_date) },
                    { key: 'name', label: 'Số HĐ', render: (r) => escapeHtml(r.name) },
                    { key: 'grand_total', label: 'Tổng', render: (r) => formatVNDShort(r.grand_total) },
                    { key: 'outstanding', label: 'Còn nợ', render: (r) => formatVNDShort(r.outstanding) },
                ], rows: d.invoices || [], key: ['invoices'], ...(h ? { emptyMessage: 'Chưa có hoá đơn trên ERPNext' } : {}),
            })}${agingNote({ unknown: debt.buckets?.unknown })}${(d.invoices || []).some((r) => some(r.outstanding)) ? unmatchedNote(debt.unmatched) : ''}</div>${sourceNote(h?.linked ? h : null)}
    `;
}

async function renderChart(series) {
    const el = document.getElementById('kd-kh-12m');
    if (!el || !series.length) return;
    // Năm trước toàn 0 = khách mới, hoặc mã cũ chưa nối: không vẽ đường số 0.
    const Chart = await loadChartLib(), ly = lastYearLine(series.some((s) => s.ly) ? series : [], { order: -1 });
    charts.destroy();
    charts.add(new Chart(el, {
        type: 'bar',
        data: { labels: series.map((s) => monthText(s.month)), datasets: [{ data: series.map((s) => s.amount), backgroundColor: '#3b82f6', borderRadius: 4, ...(ly && { label: 'Doanh số' }) }, ...(ly ? [ly] : [])] },
        options: { responsive: true, maintainAspectRatio: false, ...(ly && { interaction: { mode: 'index', intersect: false } }), plugins: { legend: ly ? { position: 'bottom', reverse: true, labels: { boxWidth: 12, font: { size: 11 } } } : { display: false }, tooltip: { itemSort: (a, b) => a.datasetIndex - b.datasetIndex, callbacks: { label: (c) => `${ly ? `${c.dataset.label}: ` : ''}${formatVNDShort(c.parsed.y)}`, footer: oldMonthFooter(series) } } }, scales: { y: { ticks: { callback: (v) => formatVNDShort(v) } } } },
    }));
}
