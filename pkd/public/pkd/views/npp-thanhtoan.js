// Chính sách thanh toán NPP — DANH SÁCH CẢNH BÁO cho kế toán xử lý.
// Nguồn: pkd.api.npp_payment.get_npp_payment(nam, thang). Chọn kỳ (năm/tháng);
// hàng màu theo mức độ (cắt thưởng = đỏ, phạt 50% = cam, ân hạn = vàng nhạt).

import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, formatDate, escapeHtml } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';
import * as api from '../lib/api.js';
import { keepFields } from '../lib/kept.js';
import { some } from '../components/aging.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { pagedTable } from '../components/data-table.js';

// Màu badge theo level trả từ server (semantic — không dùng màu mùa).
const LEVEL_BADGE = { danger: 'kd-badge-danger', warning: 'kd-badge-warning', info: 'kd-badge', success: 'kd-badge-success' };
// Nền hàng nhấn theo tier (chỉ tier phạt/cắt để kế toán nhìn thấy ngay).
const TIER_ROWBG = {
    cut: 'background:rgba(239,68,68,.08);',
    penalty: 'background:rgba(249,115,22,.08);',
    grace: 'background:rgba(234,179,8,.07);',
};

export async function render({ container }) {
    const now = new Date();
    const yearOpts = [];
    for (let y = now.getFullYear(); y >= now.getFullYear() - 3; y--) yearOpts.push(y);
    const monthOpts = Array.from({ length: 12 }, (_, i) => i + 1);

    container.innerHTML = html`
        ${banner({ title: 'Thanh toán NPP', subtitle: 'Cảnh báo quá hạn & tác động thưởng — kế toán xử lý' })}
        <div class="kd-flex kd-items-center kd-justify-between" style="flex-wrap:wrap;gap:8px;">
            <h3 class="kd-font-bold">Kỳ thanh toán</h3>
            <div class="kd-filter-bar">
                <label>Tháng <select id="kd-tt-thang">
                    ${monthOpts.map((m) => `<option value="${m}"${m === now.getMonth() + 1 ? ' selected' : ''}>Tháng ${m}</option>`).join('')}
                </select></label>
                <label>Năm <select id="kd-tt-nam">
                    ${yearOpts.map((y) => `<option value="${y}"${y === now.getFullYear() ? ' selected' : ''}>${y}</option>`).join('')}
                </select></label>
            </div>
        </div>
        <div id="kd-tt-body" class="kd-mt-2"><div class="kd-skeleton" style="height:320px;"></div></div>
    `;
    keepFields('kd-tt-thang', 'kd-tt-nam');
    ['kd-tt-thang', 'kd-tt-nam'].forEach((id) => document.getElementById(id).addEventListener('change', load));
    await load();
}

let _seq = 0;
async function load() {
    const body = document.getElementById('kd-tt-body');
    if (!body) return;
    const seq = ++_seq, mine = () => seq === _seq && body.isConnected;   // chưa sang màn khác, chưa đổi kỳ lần nữa
    const [nam, thang] = ['kd-tt-nam', 'kd-tt-thang'].map((id) => Number(document.getElementById(id).value));
    body.innerHTML = '<div class="kd-skeleton" style="height:320px;"></div>';
    try {
        const d = await api.getNppPayment(nam, thang);
        if (!mine()) return;
        renderReport(body, d);
    } catch (err) {
        if (!mine()) return;
        showError(body, err, load, 'Không tải được danh sách');
    }
}

const PHASE_NOTE = {
    pending: 'Kỳ CHƯA tới ngày chốt — số còn nợ đến hạn là dự kiến, chưa tính quá hạn.',
    in_window: 'Đang trong cửa sổ thanh toán (chưa quá hạn) — theo dõi để nhắc NPP.',
    overdue: 'Đã qua hạn — các NPP còn nợ bên dưới bị tính ngày quá hạn & ảnh hưởng thưởng.',
};

function renderReport(body, d) {
    const p = d.policy || {};
    const s = d.summary || {};
    const rows = d.rows || [];

    const tiers = `1–${p.phat_tu - 1} ngày: ân hạn (giữ thưởng) · ${p.phat_tu}–${p.cat_tu - 1} ngày: phạt 50% · ≥${p.cat_tu} ngày: cắt thưởng`;

    body.innerHTML = html`
        <div class="kd-text-sm kd-text-muted kd-mb-2">
            Kỳ <b>tháng ${p.thang}/${p.nam}</b> · chốt đơn đến hạn ngày <b>${formatDate(p.chot)}</b> ·
            hạn thanh toán <b>${formatDate(p.deadline)}</b> · thưởng <b>${percent(p.thuong_pct || 0, 2, 0)}</b> doanh số ·
            tính đến ${formatDate(p.asof)}.<br>
            Quá hạn tính từ hạn thanh toán của kỳ: ${tiers}. ${escapeHtml(PHASE_NOTE[p.phase] || '')}
            <br>Doanh số thưởng = thực bán chưa VAT của tháng. Còn nợ đến hạn = cộng từng hoá đơn đến hạn còn nợ, gồm cả hoá đơn đầu kỳ, chưa trừ tiền khách đã trả mà chưa gắn vào hoá đơn nào.
        </div>

        <div class="kd-stat-grid">
            <div class="kd-stat-tile ${s.n_cut > 0 ? 'kd-stat-danger' : ''}"><div class="kd-stat-label">Cắt thưởng (từ ${p.cat_tu} ngày)</div>
                <div class="kd-stat-value">${formatNumber(s.n_cut)}</div>
                <div class="kd-stat-sub">NPP quá hạn nặng</div></div>
            <div class="kd-stat-tile ${s.n_penalty > 0 ? 'kd-stat-warning' : ''}"><div class="kd-stat-label">Phạt 50% (${p.phat_tu}–${p.cat_tu - 1} ngày)</div>
                <div class="kd-stat-value">${formatNumber(s.n_penalty)}</div>
                <div class="kd-stat-sub">NPP bị giảm nửa thưởng</div></div>
            <div class="kd-stat-tile"><div class="kd-stat-label">Còn nợ đến hạn</div>
                <div class="kd-stat-value" style="font-size:20px;">${formatVNDShort(s.total_phai_thu)}</div>
                <div class="kd-stat-sub">${formatNumber(s.n_overdue)} NPP đang quá hạn</div></div>
            <div class="kd-stat-tile ${some(s.total_thuong_mat) ? 'kd-stat-danger' : ''}"><div class="kd-stat-label">Thưởng bị cắt/giảm</div>
                <div class="kd-stat-value" style="font-size:20px;">${formatVNDShort(s.total_thuong_mat)}</div>
                <div class="kd-stat-sub">kế toán không chi khoản này</div></div>
        </div>

        <div class="kd-card kd-mt-2">
            <h3 class="kd-font-bold kd-mb-2">Danh sách NPP cần xử lý (${formatNumber(rows.length)})</h3>
            <div id="kd-tt-table"></div>
        </div>
    `;

    document.getElementById('kd-tt-table').innerHTML = pagedTable({
        columns: [
            { key: 'customer_name', label: 'NPP', render: (r) =>
                `<a href="${routeHref(r.route)}" class="kd-link">${escapeHtml(r.customer_name)}</a>${r.closed ? ' <span class="kd-badge kd-badge-muted">đã ngừng</span>' : ''}`
                + `<br><span class="kd-text-sm kd-text-muted">${escapeHtml(r.territory || '')}</span>` },
            { key: 'status_label', label: 'Trạng thái', render: (r) =>
                `<span class="kd-badge ${LEVEL_BADGE[r.level] || 'kd-badge'}" style="white-space:nowrap;">${escapeHtml(r.status_label)}</span>` },
            { key: 'days_overdue', label: 'Quá hạn kỳ này', render: (r) =>
                r.days_overdue > 0 ? `<b style="color:var(--kd-danger);">${formatNumber(r.days_overdue)} ngày</b>` : '—' },
            { key: 'phai_thu', label: 'Còn nợ đến hạn', render: (r) =>
                r.phai_thu > 0 ? `${formatVNDShort(r.phai_thu)}<br><span class="kd-text-sm kd-text-muted">${formatNumber(r.n_inv)} HĐ${r.oldest_due ? ` · cũ nhất đến hạn ${formatDate(r.oldest_due)}` : ''}</span>` : '—' },
            { key: 'doanh_so', label: 'Doanh số tháng', render: (r) => formatVNDShort(r.doanh_so) },
            { key: 'thuong_full', label: 'Thưởng', render: (r) =>
                `Đủ:&nbsp;${formatVNDShort(r.thuong_full)}<br>Còn:&nbsp;<b>${formatVNDShort(r.thuong_con)}</b>`
                + (r.thuong_mat > 0 ? `<br><span style="color:var(--kd-danger);">Mất&nbsp;${formatVNDShort(r.thuong_mat)}</span>` : '') },
        ],
        rows,
        rowStyle: (r) => TIER_ROWBG[r.tier] || '',
        emptyMessage: 'Không có NPP nào cần xử lý trong kỳ này 🎉', key: ['payments', p.nam, p.thang],
    });
}
