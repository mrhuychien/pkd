import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, escapeHtml } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import * as api from '../lib/api.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { emptyState } from '../components/empty-state.js';
import { pagedTable } from '../components/data-table.js';

const STATUS_BADGE = { 'Đang chạy': 'kd-badge-success', 'Nháp': 'kd-badge-muted', 'Kết thúc': 'kd-badge-warning' };

function pctBadge(v) {
    if (v == null) return '<span class="kd-text-muted">—</span>';
    const up = v >= 0;
    return `<span style="color:${up ? 'var(--kd-success)' : 'var(--kd-danger)'};font-weight:700;white-space:nowrap;">${up ? '▲' : '▼'} ${percent(Math.abs(v))}</span>`;
}

export async function render({ container }) {
    container.innerHTML = html`
        ${banner({ title: 'Trưng bày', subtitle: 'Tiến độ và ngân sách các chương trình trưng bày' })}
        <div id="kd-tb-body"><div class="kd-skeleton" style="height:300px;"></div></div>
    `;
    const body = document.getElementById('kd-tb-body');
    let d;
    try {
        d = await api.getDisplaySummary();
    } catch (err) {
        showError(body, err);
        return;
    }
    if (!body.isConnected) return;   // đã sang màn khác
    if (!d.available) {
        body.innerHTML = emptyState({ icon: '🧩', title: 'Chưa có dữ liệu trưng bày', message: 'Hệ thống này chưa cài phần mềm trưng bày (Salep). Nhờ quản trị cài giúp.' });
        return;
    }
    if (d.authorized_salep === false) {
        body.innerHTML = emptyState({ icon: '🔒', title: 'Tài khoản chưa được xem phần trưng bày', message: 'Nhờ quản trị cấp thêm vai trò "Channel Manager".' });
        return;
    }

    const programCards = (d.programs || []).map((p) => {
        const prog = p.progress_pct != null ? Math.min(100, p.progress_pct) : 0;
        return `
        <div class="kd-card kd-mb-2">
            <div class="kd-flex kd-items-center kd-justify-between">
                <b>${escapeHtml(p.program_name || p.program)}</b>
                <span class="kd-badge ${STATUS_BADGE[p.status] || 'kd-badge-muted'}">${escapeHtml(p.status || '')}</span>
            </div>
            <div class="kd-text-sm kd-text-muted kd-mt-2">Đã duyệt ${formatNumber(p.approved)}/${formatNumber(p.target_points)} điểm · ${percent(p.progress_pct, 0)}</div>
            <div class="kd-progress kd-mt-2"><span style="width:${prog}%;"></span></div>
            <div class="kd-text-sm kd-mt-2">Ngân sách: dùng <b>${formatVNDShort(p.budget_used)}</b> / ${formatVNDShort(p.budget)} · còn <b>${formatVNDShort(p.budget_remaining)}</b></div>
        </div>`;
    }).join('') || '<div class="kd-text-sm kd-text-muted">Chưa có chương trình.</div>';

    body.innerHTML = html`
        <div class="kd-mt-3">${programCards}</div>
        <div class="kd-card kd-mt-3">
            <h3 class="kd-font-bold kd-mb-2">Top NPP trưng bày <span class="kd-text-sm kd-text-muted">(doanh số: tham khảo)</span></h3>
            ${pagedTable({
                columns: [
                    { key: 'customer_name', label: 'NPP', render: (r) => `<a href="${routeHref(r.route)}" style="color:var(--kd-primary);font-weight:600;">${escapeHtml(r.customer_name)}</a>` },
                    { key: 'approved', label: 'Lượt duyệt', render: (r) => formatNumber(r.approved) },
                    { key: 'revenue_mtd', label: 'Doanh số tháng này (tham khảo)', render: (r) => formatVNDShort(r.revenue_mtd) },
                    { key: 'growth_pct', label: 'So tháng trước', render: (r) => pctBadge(r.growth_pct) },
                ], rows: d.rank_npp || [], key: ['npp'],
            })}
            <div class="kd-text-sm kd-text-muted kd-mt-2">${escapeHtml(d.note || '')}</div>
        </div>
        <div class="kd-card kd-mt-3">
            <h3 class="kd-font-bold kd-mb-2">Top NVBH</h3>
            ${pagedTable({
                columns: [
                    { key: 'full_name', label: 'NVBH', render: (r) => escapeHtml(r.full_name) },
                    { key: 'approved', label: 'Lượt duyệt', render: (r) => formatNumber(r.approved) },
                ], rows: d.rank_staff || [], key: ['staff'],
            })}
        </div>
    `;
}
