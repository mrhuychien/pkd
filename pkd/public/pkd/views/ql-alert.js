import { html } from '../lib/dom.js';
import { formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { turn } from '../lib/turn.js';
import { some, tint } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { paged } from '../components/data-table.js';
import { qlNav, channelOf, CHANNEL_LABEL, CHANNEL_NOUN } from '../components/ql-nav.js';

// ─── Cần xử lý theo kênh (port từ npp quan-ly-alert) ─────────────────────────
let _k = 'npp';

const SEG_BADGE = { 'Mới': 'primary', 'Tăng trưởng': 'success', 'Ổn định': 'muted', 'Suy giảm': 'warning', 'Ngủ đông': 'warning', 'Mất': 'danger', 'Chưa mua': 'muted' };
const ACTION_BADGE = { 'Gọi thu nợ': 'danger', 'Chào tái đặt / thăm': 'warning', 'Tìm hiểu & đẩy KM': 'warning', 'Nhắc tái đặt': 'primary', 'Theo dõi': 'muted' };

function healthBar(h) {
    const color = h >= 70 ? 'var(--kd-success)' : (h >= 40 ? 'var(--kd-warning)' : 'var(--kd-danger)');
    return `<div style="display:flex;align-items:center;gap:6px;">
        <div style="flex:1;height:8px;background:var(--kd-surface-2);border-radius:4px;overflow:hidden;min-width:48px;">
            <div style="width:${h}%;height:100%;background:${color};"></div></div>
        <strong style="color:${color};font-size:.8rem;">${h}</strong></div>`;
}

export async function render({ container, query }) {
    _k = channelOf(query);
    const noun = CHANNEL_NOUN[_k];
    container.innerHTML = html`
        ${banner({ title: 'Cần xử lý', subtitle: `${noun} kênh ${CHANNEL_LABEL[_k]} ưu tiên theo GIÁ TRỊ RỦI RO` })}
        ${qlNav('al', _k)}
        <div id="kd-ac-body"><div class="kd-skeleton" style="height:280px;"></div></div>
    `;
    const fresh = turn('kd-ac-body');
    try {
        const d = await api.mgr.actionCenter(_k);
        if (!fresh()) return;
        renderRows(d.rows || [], d.history?.stopped || 0);
    } catch (err) {
        if (fresh()) showError(document.getElementById('kd-ac-body'), err);
    }
}

/** stopped: khách ngừng mua từ trước khi dùng ERPNext, không có hoá đơn nào nên không xếp được vào bảng này. */
function renderRows(rows, stopped) {
    const root = document.getElementById('kd-ac-body');
    const noun = CHANNEL_NOUN[_k];
    const more = stopped ? `<div class="kd-old-note">Chưa gồm ${stopped} ${noun} ngừng mua từ trước khi dùng ERPNext: xem ở <a href="#/ql-ov?k=${_k}" class="kd-link">Tổng quan, “Danh sách ${noun}”</a>.</div>` : '';
    if (!rows.length) {
        root.innerHTML = `<div class="kd-empty"><div class="kd-empty-icon">✅</div><div class="kd-empty-title">Không có ${noun} cần xử lý</div><div class="kd-text-sm">${more ? '' : 'Kênh đang khỏe.'}</div>${more}</div>`;
        return;
    }
    const totalRisk = rows.reduce((s, r) => s + (r.risk_value || 0), 0);
    root.innerHTML = html`
        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">${noun} cần xử lý</div><div class="kd-kpi-value">${rows.length}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Tổng giá trị rủi ro</div><div class="kd-kpi-value ${some(totalRisk) ? 'danger' : ''}">${formatVNDShort(totalRisk)}</div><div class="kd-kpi-sub">Nợ quá hạn, cộng một tháng doanh số (bình quân 12 tháng) của khách suy giảm, ngủ đông, mất</div></div>
        </div>
        <div class="kd-card kd-mt-3">
            <p class="kd-text-sm kd-text-muted">Sắp theo <strong>giá trị rủi ro</strong> (không theo số lượng) — xử lý từ trên xuống.</p>${more}
            ${paged({
                rows,
                pageSize: 10,
                key: ['alerts'],
                render: (slice) => html`<div style="overflow-x:auto;"><table class="kd-table kd-mt-2">
                <thead><tr><th>${noun}</th><th>Tỉnh</th><th>Phân khúc</th><th>Sức khỏe</th><th class="kd-text-end">Giá trị rủi ro</th><th>Hành động</th><th></th></tr></thead>
                <tbody>
                    ${slice.map((r) => html`<tr>
                        <td data-label="${noun}"><strong>${escapeHtml(r.customer_name)}</strong>${r.overdue > 0 ? ` <span class="kd-text-sm kd-text-muted" style="white-space:nowrap;">(nợ quá hạn ${formatVNDShort(r.overdue)})</span>` : ''}</td>
                        <td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td>
                        <td data-label="Phân khúc"><span class="kd-badge kd-badge-${SEG_BADGE[r.segment] || 'muted'}">${r.closed ? 'đã ngừng' : escapeHtml(r.segment)}</span></td>
                        <td data-label="Sức khỏe" style="min-width:120px;">${healthBar(r.health)}</td>
                        <td data-label="Giá trị rủi ro" class="kd-text-end"><strong style="${tint(r.risk_value, 'danger')}">${formatVNDShort(r.risk_value)}</strong></td>
                        <td data-label="Hành động"><span class="kd-badge kd-badge-${ACTION_BADGE[r.action] || 'muted'}">${escapeHtml(r.action)}</span></td>
                        <td><a href="#/ql-khach?k=${_k}&c=${encodeURIComponent(r.customer)}" class="kd-text-sm kd-link">Mở</a></td>
                    </tr>`).join('')}
                </tbody>
            </table></div>`,
            })}
        </div>
    `;
}
