// Panel "Giám sát & sức khoẻ kinh doanh" — dùng chung Tổng quan (chọn kênh)
// và Quản lý kênh (kênh cố định). Dữ liệu: pkd.api.governance.get_governance →
// { meta, flow[12 tháng], health, movers{down,up}, concentration, debt, pace }.
// Attribution ROSTER (khách hiện thuộc kênh) — khác snapshot của Kinh doanh chung.

import { html } from '../lib/dom.js';
import { formatDate, formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';
import { pagedTable } from './data-table.js';
import { loadChartLib } from './chart.js';
import { agingNote, tint } from './aging.js';
import { oldMonthFooter, sourceNote } from './old-figures.js';

// Màu theo NGỮ NGHĨA cố định (palette đã validate): mua = xanh dương, mới =
// xanh lục, rời = đỏ, tỷ lệ trả = cam, tham chiếu = xám trung tính.
const C = { buyers: '#3b82f6', new: '#10b981', lost: '#ef4444', rate: '#f97316', spike: '#ef4444' };


function deltaBadge(v) {
    if (v === null || v === undefined) return '<span class="kd-text-muted">—</span>';
    const up = v >= 0;
    return `<span style="color:${up ? 'var(--kd-success)' : 'var(--kd-danger)'};font-weight:800;white-space:nowrap;">${up ? '▲' : '▼'} ${percent(Math.abs(v))}</span>`;
}

/** Lúc mới chuyển sang ERPNext (history.partial_90): 90 ngày liền trước có phần nằm ở hệ thống cũ nên không so được.
 *  90 ngày này mà cũng chạm hệ thống cũ thì nói luôn: các ô 90 ngày chỉ đếm hoá đơn trên ERPNext. */
function partialNote(d) {
    if (!d.history?.partial_90) return '';
    const from = new Date(`${d.meta.asof}T00:00:00`);
    from.setDate(from.getDate() - 89);
    const inside = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}` <= d.history.cutover;
    return `
        <div class="kd-text-sm kd-text-muted kd-mb-2">Chưa so được với 90 ngày trước: khoảng đó có phần nằm ở hệ thống cũ, chỉ có số theo tháng.${
            inside ? ` Số 90 ngày bên dưới cũng mới gồm phần sau ${escapeHtml(d.history.label)}, trên ERPNext.` : ''}</div>`;
}

function moverTable(rows, tone, emptyMessage, key) {
    return pagedTable({
        columns: [
            { key: 'customer_name', label: 'Khách', render: (r) =>
                `<a href="${routeHref(r.route)}" class="kd-link">${escapeHtml(r.customer_name)}</a>${r.is_new ? ' <span class="kd-badge kd-badge-success">Mới</span>' : ''}${
                    r.is_back ? ' <span class="kd-badge kd-badge-primary" title="Khách của hệ thống cũ, đã nghỉ mua rồi mua lại">Quay lại</span>' : ''}` },
            { key: 'prev90', label: '90 ngày trước', render: (r) => formatVNDShort(r.prev90) },
            { key: 'cur90', label: '90 ngày này', render: (r) => formatVNDShort(r.cur90) },
            { key: 'delta', label: 'Chênh', render: (r) =>
                `<span style="color:var(--kd-${tone});font-weight:700;">${formatVNDShort(r.delta)}</span>` },
            { key: 'pct', label: '%', render: (r) => deltaBadge(r.pct) },
        ],
        rows: rows || [],
        emptyMessage, key,
    });
}

/** source = false: màn đã có câu nguồn số ở khối khác, cuối khối này chỉ ghi phần riêng. */
export function governanceHtml(d, { source = true } = {}) {
    const h = d.health || {};
    const cc = d.concentration || {};
    const debt = d.debt || {};
    const meta = d.meta || {};
    const pace = d.pace || {};
    const noMover = d.history?.partial_90 ? 'Chưa so được với 90 ngày trước' : 'Không có biến động đáng kể';
    const unlinked = d.history?.unlinked || 0;
    const own = unlinked ? `${formatNumber(unlinked)} khách của hệ thống cũ chưa nối với khách trên ERPNext không tính vào mới / rời bỏ.` : '';

    const paceChips = (pace.channels || []).map((c) => {
        const att = c.attainment_pct;
        const cls = !c.target ? 'kd-badge' :
            c.below ? 'kd-badge kd-badge-danger' :
            (att != null && pace.pace_pct != null && att < pace.pace_pct) ? 'kd-badge kd-badge-warning' : 'kd-badge kd-badge-success';
        const txt = c.target ? `đạt ${percent(att, 0)} / nhịp ${percent(pace.pace_pct, 0)}` : 'chưa đặt chỉ tiêu';
        return `<span class="${cls}" style="font-size:12px;">${escapeHtml(c.label)}: ${txt}${c.below ? ' ⚠' : ''}</span>`;
    }).join(' ');

    return html`
        <div class="kd-text-sm kd-text-muted kd-mb-2">
            Phạm vi: <b>${escapeHtml(meta.label || '')}</b> · tính đến ${formatDate(meta.asof)} ·
            tính theo <b>khách hiện thuộc kênh</b> (có thể lệch nhẹ với "Kinh doanh chung", vốn theo nhóm khách ghi trên hoá đơn) ·
            doanh số chưa VAT · "rời bỏ" = quá ${meta.lost_days || 90} ngày không mua
        </div>${partialNote(d)}

        <div class="kd-stat-grid">
            <div class="kd-stat-tile"><div class="kd-stat-label">Khách mua 90 ngày</div>
                <div class="kd-stat-value">${formatNumber(h.active_90)}</div>
                <div class="kd-stat-sub">có hoá đơn trong 90 ngày qua</div></div>
            <div class="kd-stat-tile ${h.new_90 > 0 ? 'kd-stat-success' : ''}"><div class="kd-stat-label">Khách mới 90 ngày</div>
                <div class="kd-stat-value">${formatNumber(h.new_90)}</div>
                <div class="kd-stat-sub">đơn đầu tiên trong 90 ngày qua${h.back_90 ? ` · ${formatNumber(h.back_90)} khách cũ quay lại` : ''}</div></div>
            <div class="kd-stat-tile ${h.lost_90 > 0 ? 'kd-stat-danger' : ''}"><div class="kd-stat-label">Khách rời bỏ 90 ngày</div>
                <div class="kd-stat-value">${formatNumber(h.lost_90)}</div>
                <div class="kd-stat-sub">mới trừ rời bỏ: ${h.net_90 > 0 ? '+' : ''}${formatNumber(h.net_90)} khách</div></div>
            <div class="kd-stat-tile"><div class="kd-stat-label">Giữ chân 90 ngày</div>
                <div class="kd-stat-value">${percent(h.retention_pct)}</div>
                <div class="kd-stat-sub">khách của 90 ngày trước còn mua 90 ngày này</div></div>
            <div class="kd-stat-tile"><div class="kd-stat-label">Doanh số 90 ngày</div>
                <div class="kd-stat-value" style="font-size:20px;">${formatVNDShort(h.rev90)}</div>
                <div class="kd-stat-sub">${deltaBadge(h.growth90_pct)} so 90 ngày liền trước</div></div>
            <div class="kd-stat-tile"><div class="kd-stat-label">Doanh số / khách mua</div>
                <div class="kd-stat-value" style="font-size:20px;">${h.rev_per_active != null ? formatVNDShort(h.rev_per_active) : '—'}</div>
                <div class="kd-stat-sub">bình quân 90 ngày</div></div>
            <div class="kd-stat-tile ${debt.dso != null && debt.dso > 60 ? 'kd-stat-warning' : ''}"><div class="kd-stat-label">DSO</div>
                <div class="kd-stat-value">${debt.dso != null ? formatNumber(debt.dso) : '—'}</div>
                <div class="kd-stat-sub">số ngày thu tiền bình quân (nợ ÷ doanh số một ngày, 12 tháng)</div></div>
            <div class="kd-stat-tile ${debt.overdue_pct >= 50 ? 'kd-stat-danger' : debt.overdue_pct > 0 ? 'kd-stat-warning' : ''}"><div class="kd-stat-label">Nợ quá hạn</div>
                <div class="kd-stat-value">${percent(debt.overdue_pct, 0)}</div>
                <div class="kd-stat-sub">${formatVNDShort(debt.overdue)} / ${formatVNDShort(debt.owed ?? debt.balance)}</div></div>
        </div>

        ${(pace.channels || []).length ? `
        <div class="kd-card kd-mt-2">
            <div class="kd-text-sm"><b>Nhịp đạt chỉ tiêu tháng này</b> (thực bán ÷ chỉ tiêu; dưới nhịp &gt;5 điểm % = cảnh báo sớm):</div>
            <div class="kd-mt-2" style="display:flex;flex-wrap:wrap;gap:8px;">${paceChips}</div>
        </div>` : ''}

        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">Biến động tập khách theo tháng</h3>
            <div class="kd-chart-wrap"><canvas id="kd-gov-flow"></canvas></div>
            <div class="kd-text-sm kd-text-muted kd-mt-2">"Rời bỏ" chốt tại tháng mua CUỐI của khách — vài tháng gần nhất
                chưa đủ ${meta.lost_days || 90} ngày im lặng nên chưa thể có khách rời (không phải bằng 0 thật).</div>
        </div>

        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">Tỷ lệ trả về theo tháng (%)</h3>
            <div class="kd-chart-wrap"><canvas id="kd-gov-ret"></canvas></div>
            <div class="kd-text-sm kd-text-muted kd-mt-2">Điểm đỏ = tháng đột biến (vượt 1,5× trung bình 12 tháng và ≥ 2%).</div>
        </div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold kd-mb-2">🔻 Giảm sút mạnh nhất (90 ngày này so 90 ngày trước)</h3>
                ${moverTable((d.movers || {}).down, 'danger', noMover, ['movers-down', meta.channel])}</div>
            <div class="kd-card"><h3 class="kd-font-bold kd-mb-2">🔺 Tăng trưởng mạnh nhất</h3>
                ${moverTable((d.movers || {}).up, 'success', noMover, ['movers-up', meta.channel])}</div>
        </div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">Mức độ tập trung (12 tháng)</h3>
                <div class="kd-gov-row"><span>Top 5 khách chiếm</span><b>${percent(cc.top5_pct)}</b></div>
                <div class="kd-gov-row"><span>Top 10 khách chiếm</span><b>${percent(cc.top10_pct)}</b></div>
                <div class="kd-gov-row"><span>Số khách tạo 80% doanh số</span><b>${formatNumber(cc.n_for_80)}</b></div>
                <div class="kd-gov-row"><span>Tổng khách có doanh số 12 tháng</span><b>${formatNumber(cc.buyers_12m)}</b></div>
                <div class="kd-text-sm kd-text-muted kd-mt-2">Tập trung càng cao → rủi ro phụ thuộc càng lớn.</div>
            </div>
            <div class="kd-card"><h3 class="kd-font-bold">Tín hiệu công nợ (theo sổ cái)</h3>
                <div class="kd-gov-row"><span>Tổng công nợ</span><b>${formatVNDShort(debt.balance)}</b></div>
                <div class="kd-gov-row"><span>Quá hạn</span><b style="${tint(debt.overdue, 'warning')}">${formatVNDShort(debt.overdue)}</b></div>
                <div class="kd-gov-row"><span>Quá hạn &gt;90 ngày</span><b style="${tint(debt.over_90, 'danger')}">${formatVNDShort(debt.over_90)}</b></div>
                <div class="kd-gov-row"><span>Còn nợ nhưng đã ngừng mua</span>
                    <b style="${tint(debt.no_buy_count, 'danger')}">${formatNumber(debt.no_buy_count)} khách · ${formatVNDShort(debt.no_buy_amount)}</b></div>
                <div class="kd-text-sm kd-text-muted kd-mt-2">"Ngừng mua" = quá ${meta.dormant_days || 30} ngày không có hoá đơn — nợ của nhóm này khó đòi dần theo thời gian.</div>${agingNote({ advance: debt.owed - debt.balance })}
            </div>
        </div>${source ? sourceNote(d.history, own) : own && `<div class="kd-old-note">${own}</div>`}
    `;
}

function renderCharts(Chart, registry, d, root) {
    const flow = d.flow || [];
    const labels = flow.map((f) => f.month);

    // Tra canvas TRONG root (2 view cùng dùng id kd-gov-* — tra global sẽ vớ
    // nhầm canvas của render mới khi response cũ về muộn → "Canvas already in use").
    const el1 = root.querySelector('#kd-gov-flow');
    if (el1) registry.add(new Chart(el1, {
        type: 'bar',
        data: { labels, datasets: [
            { label: 'Khách mua', data: flow.map((f) => f.buyers), backgroundColor: C.buyers, borderRadius: 3 },
            { label: 'Mới', data: flow.map((f) => f.new), backgroundColor: C.new, borderRadius: 3 },
            { label: 'Rời bỏ', data: flow.map((f) => f.lost), backgroundColor: C.lost, borderRadius: 3 },
        ] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                ...(d.history ? { tooltip: { callbacks: { footer: oldMonthFooter(flow) } } } : {}) },
            scales: { y: { ticks: { callback: (v) => formatNumber(v), precision: 0 } } } },
    }));

    const el2 = root.querySelector('#kd-gov-ret');
    if (el2) registry.add(new Chart(el2, {
        type: 'line',
        data: { labels, datasets: [{
            label: 'Tỷ lệ trả (%)',
            data: flow.map((f) => f.return_rate_pct),
            borderColor: C.rate, backgroundColor: C.rate, tension: 0.3, spanGaps: true,
            pointRadius: flow.map((f) => (f.return_spike ? 6 : 3)),
            pointBackgroundColor: flow.map((f) => (f.return_spike ? C.spike : C.rate)),
        }] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false },
                tooltip: { callbacks: { label: (c) => `Tỷ lệ trả: ${percent(c.parsed.y)}${flow[c.dataIndex]?.return_spike ? ' ⚠ đột biến' : ''}`,
                    ...(d.history ? { footer: oldMonthFooter(flow) } : {}) } } },
            scales: { y: { ticks: { callback: (v) => percent(v, 1, 0) } } } },
    }));
}

/** Vẽ toàn bộ panel vào `body`. Caller giữ 1 chartRegistry riêng và
 *  gọi registry.destroy() TRƯỚC khi đổi nội dung body (chống leak). */
export async function renderGovernance(body, d, registry, opts) {
    body.innerHTML = governanceHtml(d, opts);
    const drawn = body.firstElementChild;
    const Chart = await loadChartLib();
    if (!drawn?.isConnected) return;   // caller đã vẽ lượt khác vào body, hay đã sang màn khác, trong lúc chờ thư viện
    renderCharts(Chart, registry, d, body);
}
