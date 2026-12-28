import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, escapeHtml } from '../lib/format.js';
import { customerHref } from '../lib/links.js';
import * as api from '../lib/api.js';
import { daysText, monthText } from '../lib/days.js';
import { percent } from '../lib/percent.js';
import { agingNote, some } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { emptyState } from '../components/empty-state.js';
import { showError } from '../components/error-state.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { lastYearLine, oldMonthFooter, sourceNote } from '../components/old-figures.js';
import { dsoText } from '../components/ql-growth.js';

const charts = chartRegistry();

const SEG_BADGE = {
    'Mới': 'kd-badge-primary', 'Tăng trưởng': 'kd-badge-success', 'Ổn định': 'kd-badge-muted',
    'Suy giảm': 'kd-badge-warning', 'Ngủ đông': 'kd-badge-warning', 'Mất': 'kd-badge-danger', 'Chưa mua': 'kd-badge-muted',
};

function custLink(r) {
    return `<a href="${customerHref(r.customer)}" style="color:var(--kd-primary);font-weight:600;">${escapeHtml(r.customer_name || r.customer)}</a>`;
}

function agingBar(b) {
    const parts = [
        ['Trong hạn', b.current, '#10b981'], ['1–30', b.d1_30, '#84cc16'],
        ['31–60', b.d31_60, '#f59e0b'], ['61–90', b.d61_90, '#f97316'], ['>90', b.d90p, '#ef4444'],
        ...(some(b.unknown) ? [['Không rõ tuổi', b.unknown, '#94a3b8']] : []),   // thiếu phần này thì thanh toàn màu xanh dù phần lớn nợ không biết tuổi
    ];
    const total = parts.reduce((s, p) => s + (p[1] || 0), 0) || 1;   // khác b.total: số đó đã trừ khách trả trước
    const bar = parts.map(([, v, c]) => `<span style="width:${((v || 0) / total * 100).toFixed(1)}%;background:${c};"></span>`).join('');
    const legend = parts.map(([l, v, c]) => `<div class="kd-flex kd-items-center" style="gap:6px;"><span style="width:10px;height:10px;border-radius:3px;background:${c};display:inline-block;"></span><span class="kd-text-sm">${l}: <b>${formatVNDShort(v || 0)}</b></span></div>`).join('');
    return `<div class="kd-aging-bar" style="display:flex;height:14px;border-radius:7px;overflow:hidden;">${bar}</div>
            <div class="kd-aging-list" style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px;">${legend}</div>${agingNote(b)}`;
}

export async function render({ container }) {
    container.innerHTML = html`
        ${banner({ title: 'Kênh NPP', subtitle: 'Sức khoẻ nhà phân phối: khách còn mua, vòng đời, tái đặt, công nợ' })}
        <a href="#/ql-ov?k=npp" class="kd-cta-block" id="kd-npp-qlk"><i class="fas fa-toolbox"></i><span>Quản lý kênh NPP (phân tích sâu)</span><i class="fas fa-chevron-right"></i></a>
        <div id="kd-npp-body"><div class="kd-skeleton" style="height:400px;"></div></div>
    `;
    // Tab mở TRƯỚC deploy chạy shell cũ (không có route /ql-* — nhận biết qua
    // PKD.build chưa tồn tại) → đổi sang full-load URL để nạp shell mới.
    if (!window.PKD?.build) {
        const a = container.querySelector('#kd-npp-qlk');
        if (a) a.href = `/kd?r=${Date.now()}#/ql-ov?k=npp`;
    }
    const body = document.getElementById('kd-npp-body');
    try {
        const d = await api.getNppDashboard();
        if (!body.isConnected) return;   // đã sang màn khác
        renderBody(d);
        await renderChart(d.series_12m || []);
    } catch (err) {
        showError(body, err);
    }
}

function renderBody(d) {
    const cov = d.coverage || {};
    const par = d.pareto || {};
    const sku = d.sku_mix || {};
    const debt = d.debt || {}, owed = debt.buckets?.total || 0, min = sku.min_groups ?? 3, days = sku.days ?? 90;
    const buyers = sku.buyers ?? cov.active ?? 0;   // tỷ lệ đủ nhóm hàng tính trên những NPP này, không phải cả kênh
    const erpOnly = (tag, cls) => (d.history?.partial ? `<${tag} class="${cls}">Chỉ tính hoá đơn trên ERPNext</${tag}>` : '');   // 90 ngày qua còn tháng của hệ thống cũ
    const segChips = (d.segments || []).map((s) =>
        `<span class="kd-badge ${SEG_BADGE[s.segment] || 'kd-badge-muted'}">${escapeHtml(s.segment)}: ${s.count}</span>`).join(' ');

    document.getElementById('kd-npp-body').innerHTML = html`
        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">NPP còn mua hàng</div>
                <div class="kd-kpi-value">${formatNumber(cov.active || 0)}<span style="font-size:.8rem;">/${formatNumber(cov.total || 0)}</span></div>
                <div class="kd-kpi-sub">${percent(cov.pct, 0)} có mua trong ${cov.days ?? 90} ngày qua · tháng này: ${formatNumber(cov.bought_mtd || 0)}</div>${erpOnly('div', 'kd-kpi-sub')}</div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">5 NPP lớn nhất chiếm</div>
                <div class="kd-kpi-value">${percent(par.top5_pct, 0)}</div>
                <div class="kd-kpi-sub">doanh số 12 tháng · 10 NPP lớn nhất ${percent(par.top10_pct, 0)} · ${par.npp_for_80 ?? '—'} NPP tạo 80%</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Mua từ ${min} nhóm hàng trở lên</div>
                <div class="kd-kpi-value">${percent(sku.du_nhom_pct, 0)}</div>
                <div class="kd-kpi-sub">${buyers ? `Trong ${formatNumber(buyers)} NPP có mua ${days} ngày qua · ${formatNumber(sku.short ?? (sku.thieu || []).length)} NPP chưa đủ`
                    : `Chưa NPP nào mua trong ${days} ngày qua`}</div>${erpOnly('div', 'kd-kpi-sub')}</div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Tổng nợ NPP</div>
                <div class="kd-kpi-value ${some(owed) ? 'danger' : ''}">${formatVNDShort(owed)}</div>
                <div class="kd-kpi-sub">DSO ${dsoText(debt.dso)}${some(debt.buckets?.advance) ? ` · đã trừ ${formatVNDShort(debt.buckets.advance)} khách trả trước` : ''}</div>
                <a class="kd-link kd-no-more" href="#/congno?kenh=npp">Xem từng khách</a></div>
        </div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Doanh số 12 tháng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-npp-12m"></canvas></div></div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Phân khúc vòng đời</h3>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">${segChips || '<span class="kd-text-muted">—</span>'}</div></div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Biến động phân khúc (so đầu tháng)</h3>
            ${(d.segment_changes || []).length ? pagedTable({
                columns: [
                    { key: 'customer_name', label: 'Khách', render: custLink },
                    { key: 'change', label: 'Chuyển', render: (r) => `<span class="kd-badge ${r.drop > 0 ? 'kd-badge-danger' : 'kd-badge-success'}">${escapeHtml(r.from)} → ${escapeHtml(r.to)}</span>` },
                ], rows: d.segment_changes, key: ['segments'],
            }) : '<div class="kd-text-sm kd-text-muted">Không có biến động.</div>'}</div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Quá nhịp tái đặt</h3>
            ${renderCustTable(['reorder'], d.overdue_reorder, [
                { key: 'days_since', label: 'Ngày từ đơn cuối', render: (r) => `${formatNumber(r.days_since)} ngày` },
                { key: 'avg_cycle', label: 'Nhịp TB', render: (r) => daysText(r.avg_cycle) },
            ])}</div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Mua chưa đủ ${min} nhóm hàng trong ${days} ngày</h3>
            ${renderCustTable(['few-groups'], sku.thieu, [{ key: 'groups_bought', label: 'Số nhóm', render: (r) => formatNumber(r.groups_bought) }])}${erpOnly('div', 'kd-old-note')}</div>

        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold kd-mb-2">Công nợ theo tuổi nợ</h3>
            ${agingBar(debt.buckets || {})}
            <div class="kd-mt-3">${pagedTable({
                columns: [
                    { key: 'customer_name', label: 'Khách', render: custLink },
                    { key: 'outstanding', label: 'Nợ', render: (r) => formatVNDShort(r.outstanding) },
                    { key: 'oldest_days', label: 'Nợ lâu nhất', render: (r) => (r.oldest_days == null ? 'không rõ' : r.oldest_days > 0 ? `quá hạn ${formatNumber(r.oldest_days)} ngày` : 'trong hạn') },
                ], rows: debt.top || [], key: ['debt'],
            })}</div></div>${sourceNote(d.history, d.history?.unlinked
                ? `Biểu đồ 12 tháng và ô 5 NPP lớn nhất có cả ${formatNumber(d.history.unlinked)} khách của hệ thống cũ chưa nối với khách trên ERPNext.` : '')}
    `;
}

function renderCustTable(key, rows, extraCols) {
    if (!rows || !rows.length) return '<div class="kd-text-sm kd-text-muted">Không có mục.</div>';
    return pagedTable({
        columns: [{ key: 'customer_name', label: 'Khách', render: custLink }, ...extraCols],
        rows, key,
    });
}

async function renderChart(series) {
    const el = document.getElementById('kd-npp-12m');
    if (!el) return;
    if (!series.length) { el.parentElement.outerHTML = emptyState({ title: 'Chưa có dữ liệu', message: 'Kênh này chưa chọn nhóm khách. Nhờ quản trị chọn ở trang PKD Settings.' }); return; }
    const Chart = await loadChartLib(), ly = lastYearLine(series, { order: -1 });
    charts.destroy();
    charts.add(new Chart(el, {
        type: 'bar',
        data: { labels: series.map((s) => monthText(s.month)), datasets: [{ data: series.map((s) => s.amount), backgroundColor: '#3b82f6', borderRadius: 4, ...(ly && { label: 'Doanh số' }) }, ...(ly ? [ly] : [])] },
        options: { responsive: true, maintainAspectRatio: false, ...(ly && { interaction: { mode: 'index', intersect: false } }), plugins: { legend: ly ? { position: 'bottom', reverse: true, labels: { boxWidth: 12, font: { size: 11 } } } : { display: false }, tooltip: { itemSort: (a, b) => a.datasetIndex - b.datasetIndex, callbacks: { label: (c) => `${ly ? `${c.dataset.label}: ` : ''}${formatVNDShort(c.parsed.y)}`, footer: oldMonthFooter(series) } } }, scales: { y: { ticks: { callback: (v) => formatVNDShort(v) } } } },
    }));
}
