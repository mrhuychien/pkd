// Khối "Kinh doanh Tết" (port từ Grafana) — nằm đầu tab Tết.
// Dữ liệu: pkd.api.tet_business.get_tet_business. Phạm vi = năm tài chính chứa mùng 1.

import { html } from '../lib/dom.js';
import { formatNumber, formatVNDShort, formatDate, escapeHtml } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import { percent } from '../lib/percent.js';
import { emptyState } from './empty-state.js';
import { pagedTable } from './data-table.js';
import { loadChartLib, CH_COLORS, TOP10, barValueLabels } from './chart.js';
import { nameAxis } from './name-axis.js';
import { customerName, gapMonths, insideOld, monthList, oldItemTag, oldTagNote, sourceNote } from './old-figures.js';

const REST_COLOR = '#cbd5e1';
const NGANH_COLORS = { 'Hàng Tết': '#7c3aed', 'Hàng truyền thống': '#f59e0b' };
const trieu = (v) => formatNumber(Math.round((v || 0) / 1e6) || 0);   // || 0: bỏ "-0"
const pct = (v, d = 2) => percent(v, d);
const dot = (c) => `<span class="kd-dd-dot" style="background:${c};"></span>`;
const link = (r, text) => `<a href="${routeHref(r.route)}" class="kd-link">${escapeHtml(text)}</a>`;
const shareOf = (v, total) => (total ? v / total * 100 : null);
const code = (p) => (p.old_only ? p.item_name : p.item_code);   // mã của hệ thống cũ không còn dùng: gọi bằng tên như ở Tổng quan
const count = (v) => (v == null ? '—' : formatNumber(v));   // null: có tháng ở hệ thống cũ nên không tách / không đếm được

/** Donut + danh sách giá trị bên cạnh (danh sách chính là chú giải). slices: [{label, value, color, share, href?}] */
function donutCard(id, title, slices, { note = '', fmt = formatNumber } = {}) {
    return html`<div class="kd-card"><h3 class="kd-font-bold">${title}</h3>
        ${slices.length ? html`<div class="kd-donut">
            <div class="kd-donut-chart"><canvas id="${id}"></canvas></div>
            <div class="kd-donut-list">${slices.map((s) => html`<div class="kd-donut-row">
                <span class="kd-donut-name">${dot(s.color)}${s.old ? customerName(s.label, null, true) : s.href ? link({ route: s.href }, s.label) : escapeHtml(s.label)}${s.sub ? ` <span class="kd-text-muted">${escapeHtml(s.sub)}</span>` : ''}${s.tag || ''}</span>
                <b>${fmt(s.value)}</b><span class="kd-text-muted">${pct(s.share, 1)}</span></div>`).join('')}</div>
        </div>` : emptyState({ icon: '📭', title: 'Chưa có số liệu hàng Tết' })}
        ${note ? `<div class="kd-text-sm kd-text-muted kd-mt-2">${note}</div>` : ''}</div>`;
}

const customerSlices = (t) => [
    ...(t.rows || []).map((r, i) => ({ label: r.label, value: r.net, color: TOP10[i], share: r.share_pct, href: r.route, old: !r.route })),
    ...(t.rest && t.rest.count ? [{ label: `Còn lại (${formatNumber(t.rest.count)} khách)`, value: t.rest.net, color: REST_COLOR, share: t.rest.share_pct }] : []),
];

function productSlices(products) {
    const rows = products.filter((p) => p.net > 0);
    const total = rows.reduce((s, p) => s + p.net, 0);
    const rest = rows.slice(10);
    const restNet = rest.reduce((s, p) => s + p.net, 0);
    return [
        ...rows.slice(0, 10).map((p, i) => ({ label: code(p), sub: p.old_only ? '' : p.item_name, tag: oldItemTag(p), value: p.net, color: TOP10[i], share: shareOf(p.net, total) })),
        ...(rest.length ? [{ label: `Còn lại (${formatNumber(rest.length)} mã)`, value: restNet, color: REST_COLOR, share: shareOf(restNet, total) }] : []),
    ];
}

function channelPanel(c) {
    const row = (label, k, f = trieu) => html`<tr><td>${label}</td><td>${f(c.tet[k])}</td><td>${f(c.normal[k])}</td></tr>`;
    return html`<div class="kd-mini-panel">
        <div class="kd-mini-head" style="background:${CH_COLORS[c.key] || '#64748b'};">${escapeHtml(c.label)}</div>
        <table class="kd-tet-ch"><thead><tr><th></th><th>Hàng Tết</th><th>Hàng thường</th></tr></thead><tbody>
            ${row('Bán ra', 'gross')}${row('Trả về', 'returns')}${row('Thực bán', 'net')}${row('Tỷ lệ trả', 'return_rate_pct', pct)}
        </tbody></table></div>`;
}

function customerTable(t, d) {
    const n = (v) => formatNumber(v || 0);
    // Khách cũ chưa nối: mùa đang xem ở ERPNext thì chưa biết họ mua bao nhiêu (có thể dưới tên khác), không phải 0.
    const cur = (r, text) => (r.old_only && !d.history.cur ? '—' : text);
    const prev = (v) => (d.history && d.prev?.coverage === 'none' ? '—' : n(v));   // không hệ thống nào có số mùa trước
    const y = d.tet_year;
    return html`<div class="kd-card kd-mt-2${d.history ? ' kd-old-fit' : ''}"><h3 class="kd-font-bold kd-mb-2">Tình hình nhập hàng Tết — ${escapeHtml(t.label)}</h3>
        ${pagedTable({
            columns: [
                { key: 'customer_name', label: 'Khách hàng', render: (r) => (r.customer ? customerName(r.customer_name, r.route, r.old_only) : 'TỔNG') },
                { key: 'prev_net', label: 'Năm trước', num: true, render: (r) => prev(r.prev_net) },
                { key: 'prev_target', label: `Năm trước +${percent(d.target_growth_pct, 1, 0)}`, num: true, render: (r) => prev(r.prev_target) },
                { key: 'prev_gross', label: 'Tổng nhập năm trước', num: true, render: (r) => prev(r.prev_gross) },
                { key: 'net', label: `Năm nay (Tết${d.history ? '\u00a0' : ' '}${y})`, num: true, render: (r) => cur(r, `<b>${n(r.net)}</b>`) },
                { key: 'gross', label: 'Tổng nhập', num: true, render: (r) => cur(r, n(r.gross)) },
                { key: 'returns', label: 'Tổng trả', num: true, render: (r) => cur(r, r.returns ? `<span style="color:var(--kd-danger);">${n(-r.returns)}</span>` : '0') },
                { key: 'return_rate_pct', label: '% trả', num: true, render: (r) => pct(r.return_rate_pct) },
                { key: 'attain_pct', label: '% đạt mục tiêu', num: true, render: (r) => pct(r.attain_pct, 0) },
            ],
            rows: t.rows, foot: t.total, emptyMessage: 'Chưa có khách nhập hàng Tết', key: [`tet-${t.label}`, y, d.channel],
        })}</div>`;
}

export function tetBusinessHtml(d) {
    const t = d.totals || {};
    const p = d.period || {};
    const products = d.products || [];
    const topQty = products.filter((x) => x.qty > 0).slice().sort((a, b) => b.qty - a.qty).slice(0, 10);
    const channels = (d.channels || []).filter((c) => c.tet.gross || c.tet.returns || c.normal.gross || c.normal.returns);
    const range = `${formatDate(p.start)} → ${formatDate(p.end)}`;
    const scope = p.fiscal_year ? `năm tài chính ${escapeHtml(p.fiscal_year)} (${range})` : `mùa Tết ${d.tet_year} (${range})`;
    const ymKey = (s) => Number(s.slice(0, 7).replace('-', '')), thisMonth = d.asof ? ymKey(d.asof) : Infinity;   // tháng chưa tới: "—", không phải 0
    const gapCur = gapMonths(d.history, 'cur').map(ymKey), gapPrev = monthList(gapMonths(d.history, 'prev'));
    const prevNote = d.prev && d.prev.coverage !== 'full'
        ? `<div class="kd-tet-note">ℹ️ ${gapPrev ? `Mùa Tết ${d.prev.tet_year} thiếu số ${gapPrev} (không hệ thống nào có đủ)` : `Hệ thống chưa có đủ dữ liệu mùa Tết ${d.prev.tet_year}`}, nên các cột "Năm trước" chưa dùng để so sánh được và cột "% đạt mục tiêu" để trống.</div>` : '';
    // Màn toàn số 0 (đầu năm tài chính, kênh không bán hàng Tết): nói vì sao, mở được mùa trước nếu có số.
    const nothing = !t.gross && !t.returns && !gapCur.length ? `<div class="kd-tet-note">ℹ️ Chưa có hoá đơn hàng Tết nào${d.channel ? ' của kênh đã chọn' : ''} trong ${scope}.${
        d.prev && d.prev.coverage !== 'none' ? ` <button type="button" class="kd-btn-sm" data-tet-year="${d.prev.tet_year}">Xem mùa Tết ${d.prev.tet_year}</button>` : ''}</div>` : '';
    // Số hàng Tết CẢ năm trước (chỉ khi năm đó đủ số), cùng đơn vị triệu với số lớn ngay trên. Gọi tên năm tài chính: mùa bán hàng
    // Tết ngắn hơn, màn Lịch sử bán hàng có số riêng của mùa.
    const pv = d.prev?.totals;
    const before = (k) => (pv ? `<div>cả năm ${escapeHtml(d.prev.fiscal_year)}: ${k === 'return_rate_pct' ? pct(pv[k]) : trieu(pv[k])}</div>` : '');
    const oldRows = (d.customer_tables || []).some((c) => c.rows.some((r) => r.old_only));

    return html`
        <div class="kd-text-sm kd-text-muted kd-mb-2">
            Hàng Tết trong ${scope} · chưa VAT, đơn vị ô số &amp; biểu đồ cột: <b>triệu đồng</b>${d.channel ? ' · theo kênh đã chọn' : ''}
            ${(d.tet_item_groups || []).length ? ` · gồm nhóm hàng: ${d.tet_item_groups.map(escapeHtml).join(', ')}` : ''}
        </div>${nothing}
        <div class="kd-stat-grid">
            <div class="kd-stat-tile kd-stat-tet"><div class="kd-stat-label">Doanh số hàng Tết</div>
                <div class="kd-stat-value">${trieu(t.gross)}</div><div class="kd-stat-sub">bán ra${before('gross')}</div></div>
            <div class="kd-stat-tile kd-stat-danger"><div class="kd-stat-label">Doanh số trả lại</div>
                <div class="kd-stat-value">${trieu(t.returns)}</div><div class="kd-stat-sub">hàng Tết khách trả${before('returns')}</div></div>
            <div class="kd-stat-tile kd-stat-warning"><div class="kd-stat-label">Tỷ lệ trả về</div>
                <div class="kd-stat-value">${pct(t.return_rate_pct)}</div><div class="kd-stat-sub">trả lại ÷ bán ra${before('return_rate_pct')}</div></div>
            <div class="kd-stat-tile kd-stat-success"><div class="kd-stat-label">Doanh số thực</div>
                <div class="kd-stat-value">${trieu(t.net)}</div><div class="kd-stat-sub">bán ra − trả lại${before('net')}</div></div>
        </div>
        <div class="kd-month-grid kd-tet-months${d.history ? ' kd-old-months' : ''} kd-mt-2">${(d.months || []).map((m) => html`
            <div class="kd-month-tile ${m.net > 0 ? 'tet' : (m.net < 0 ? 'danger' : 'muted')}">
                <div class="kd-month-label">${escapeHtml(m.label)}</div><div class="kd-month-value">${!m.net && (m.key > thisMonth || gapCur.includes(m.key)) ? '—' : trieu(m.net)}</div></div>`).join('')}</div>

        <div class="kd-tet-split kd-mt-2">
            ${donutCard('kd-tb-kenh', 'Tỷ trọng doanh số Tết theo kênh', channelSlices(d))}
            <div class="kd-card"><h3 class="kd-font-bold">Doanh số nhập các kênh theo tháng</h3>
                <div class="kd-chart-wrap"><canvas id="kd-tb-in"></canvas></div></div>
        </div>

        <h4 class="kd-font-bold kd-text-sm kd-mt-3 kd-mb-2">Kết quả kinh doanh theo kênh — hàng Tết và hàng thường (${range})</h4>
        <div class="kd-tet-panels">${channels.map(channelPanel).join('')}</div>

        <div class="kd-tet-split kd-mt-2">
            ${donutCard('kd-tb-nganh', 'Tỷ trọng doanh số theo ngành hàng', nganhSlices(d))}
            <div class="kd-card"><h3 class="kd-font-bold">Doanh số trả các kênh theo tháng</h3>
                <div class="kd-chart-wrap"><canvas id="kd-tb-out"></canvas></div></div>
        </div>

        <div class="kd-grid-2 kd-mt-2">
            ${donutCard('kd-tb-topkh', '10 khách nhập hàng Tết nhiều nhất', customerSlices(d.top_customers || {}), { note: '% tính trên tổng doanh số Tết.' })}
            ${donutCard('kd-tb-topsp', '10 sản phẩm Tết doanh thu lớn nhất', productSlices(products), { note: '% tính trên tổng doanh số Tết.' })}
        </div>
        ${(d.top_by_channel || []).length ? html`<div class="kd-grid-2 kd-mt-2">${d.top_by_channel.map((c) =>
            donutCard(`kd-tb-top-${c.key}`, `10 khách Tết lớn nhất — kênh ${escapeHtml(c.label)}`, customerSlices(c), { note: `% tính trên doanh số Tết kênh ${escapeHtml(c.label)}.` })).join('')}</div>` : ''}

        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">10 sản phẩm Tết bán số lượng nhiều nhất</h3>
            ${topQty.length ? '<div class="kd-chart-wrap"><canvas id="kd-tb-qty"></canvas></div>' : emptyState({ icon: '📭', title: 'Chưa có số liệu hàng Tết' })}</div>
        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold kd-mb-2">Số lượng theo mã hàng Tết (${formatNumber(products.length)} mã)</h3>
            ${pagedTable({
                columns: [
                    { key: 'item_code', label: 'Mã', render: (r) => `<b>${escapeHtml(r.item_code)}</b>${oldItemTag(r)}` },
                    { key: 'item_name', label: 'Tên hàng' },
                    { key: 'uom', label: 'ĐVT' },
                    { key: 'qty_out', label: 'SL bán', num: true, render: (r) => count(r.qty_out) },
                    { key: 'qty_ret', label: 'SL trả', num: true, render: (r) => (r.qty_ret ? `<span style="color:var(--kd-danger);">${formatNumber(-r.qty_ret)}</span>` : count(r.qty_ret)) },
                    { key: 'qty', label: 'SL thực', num: true, render: (r) => `<b>${formatNumber(r.qty)}</b>` },
                    { key: 'net', label: 'Doanh số thực', num: true, render: (r) => formatNumber(r.net) },
                    { key: 'customers', label: 'Số khách', num: true, render: (r) => count(r.customers) },
                ],
                rows: products, emptyMessage: 'Chưa bán mã hàng Tết nào', key: ['tet-products', d.tet_year, d.channel],
            })}
            <div class="kd-text-sm kd-text-muted kd-mt-2">Số lượng quy về đơn vị tồn kho của từng mã.${
                products.some((r) => r.qty_out === null) ? ' Số cũ chưa tách bán / trả, chưa đếm khách theo mã.' : ''}</div></div>

        ${prevNote ? `<div class="kd-mt-3">${prevNote}</div>` : ''}
        ${(d.customer_tables || []).map((c) => customerTable(c, d)).join('')}

        ${d.outlets ? html`<div class="kd-card kd-mt-2"><h3 class="kd-font-bold kd-mb-2">Tình hình nhập hàng Tết theo từng điểm siêu thị (${formatNumber(d.outlets.length)} điểm)</h3>
            ${pagedTable({
                columns: [
                    { key: 'outlet', label: 'Điểm', render: (r) => `<b>${escapeHtml(r.outlet)}</b>` },
                    { key: 'customer_name', label: 'Chuỗi', render: (r) => link(r, r.customer_name) },
                    { key: 'gross', label: 'Tổng nhập', num: true, render: (r) => formatNumber(r.gross) },
                    { key: 'returns', label: 'Tổng trả', num: true, render: (r) => (r.returns ? `<span style="color:var(--kd-danger);">${formatNumber(-r.returns)}</span>` : '0') },
                    { key: 'net', label: 'Năm nay', num: true, render: (r) => `<b>${formatNumber(r.net)}</b>` },
                    { key: 'invoices', label: 'Số HĐ', num: true, render: (r) => formatNumber(r.invoices) },
                    { key: 'last_date', label: 'Nhập gần nhất', num: true, render: (r) => (r.last_date ? formatDate(r.last_date) : '—') },
                ],
                rows: d.outlets, emptyMessage: 'Chưa có điểm siêu thị nào nhập hàng Tết', key: ['tet-outlets', d.tet_year, d.channel],
            })}
            <div class="kd-text-sm kd-text-muted kd-mt-2">Điểm = địa chỉ giao hàng trên hoá đơn; hoá đơn thiếu địa chỉ gom vào dòng riêng.</div></div>` : ''}${
            sourceNote(d.history, !oldRows ? '' : insideOld(p, d.history) ? 'Nhãn “hệ thống cũ”: khách chưa nối với khách trên ERPNext.' : `${oldTagNote()} Không tính % đạt cho các khách này.`)}
    `;
}

function channelSlices(d) {
    const rows = (d.channels || []).filter((c) => c.tet.net > 0);
    const total = rows.reduce((s, c) => s + c.tet.net, 0);
    return rows.map((c) => ({ label: c.label, value: c.tet.net, color: CH_COLORS[c.key], share: shareOf(c.tet.net, total) }))
        .sort((a, b) => b.value - a.value);
}

function nganhSlices(d) {
    const rows = (d.nganh_hang || []).filter((n) => n.net > 0);
    const total = rows.reduce((s, n) => s + n.net, 0);
    return rows.map((n) => ({ label: n.label, value: n.net, color: NGANH_COLORS[n.label] || REST_COLOR, share: shareOf(n.net, total) }));
}

/** Vẽ cả khối vào `body`. Caller giữ registry riêng và destroy() trước khi thay nội dung. */
export async function renderTetBusiness(body, d, registry) {
    body.innerHTML = tetBusinessHtml(d);
    const drawn = body.firstElementChild;
    const Chart = await loadChartLib();
    if (!drawn?.isConnected) return;   // đã vẽ mùa / kênh khác vào body, hay đã sang màn khác, trong lúc chờ thư viện
    const at = (id) => body.querySelector(`#${id}`);

    const donut = (id, slices) => {
        const el = at(id);
        if (!el) return;
        registry.add(new Chart(el, {
            type: 'doughnut',
            data: { labels: slices.map((s) => s.label), datasets: [{ data: slices.map((s) => s.value), backgroundColor: slices.map((s) => s.color), borderWidth: 2, borderColor: '#fff' }] },
            options: { responsive: true, maintainAspectRatio: false, cutout: '58%',
                plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${formatVNDShort(c.parsed)} (${pct(slices[c.dataIndex].share, 1)})` } } } },
        }));
    };
    donut('kd-tb-kenh', channelSlices(d));
    donut('kd-tb-nganh', nganhSlices(d));
    donut('kd-tb-topkh', customerSlices(d.top_customers || {}));
    donut('kd-tb-topsp', productSlices(d.products || []));
    (d.top_by_channel || []).forEach((c) => donut(`kd-tb-top-${c.key}`, customerSlices(c)));

    // Cột theo tháng × kênh: chỉ tháng và kênh có số liệu.
    const cm = d.channel_months || { labels: [], gross: {}, returns: {} };
    const monthly = (id, src) => {
        const el = at(id);
        if (!el) return;
        const neg = src === cm.returns;
        const keep = cm.labels.map((_, i) => Object.values(src).some((a) => a[i]));
        const pick = (a) => a.filter((_, i) => keep[i]);
        const sets = (d.channels || []).filter((c) => (src[c.key] || []).some((v) => v)).map((c) => ({
            label: c.label, data: pick(src[c.key]).map((v) => v / 1e6), backgroundColor: CH_COLORS[c.key], borderRadius: 4, maxBarThickness: 90,
        }));
        if (!sets.length) { el.parentElement.outerHTML = emptyState({ icon: '📭', title: neg && d.totals?.gross ? 'Chưa có hàng Tết nào trả lại' : 'Chưa có số liệu hàng Tết' }); return; }
        registry.add(new Chart(el, {
            type: 'bar', data: { labels: pick(cm.labels), datasets: sets },
            options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                    tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${formatVNDShort(c.parsed.y * 1e6)}` } } },
                scales: { x: { grid: { display: false } }, y: { grace: '12%', ticks: { callback: (v) => formatNumber(v) }, ...(neg ? { max: 0 } : {}) } } },
            plugins: [barValueLabels((v) => formatNumber(Math.round(v)))],
        }));
    };
    monthly('kd-tb-in', cm.gross);
    monthly('kd-tb-out', cm.returns);

    const q = (d.products || []).filter((x) => x.qty > 0).slice().sort((a, b) => b.qty - a.qty).slice(0, 10);
    const elq = at('kd-tb-qty');
    if (elq) registry.add(new Chart(elq, {
        type: 'bar',
        data: { labels: q.map(code), datasets: [{ data: q.map((r) => r.qty), backgroundColor: '#7c3aed', borderRadius: 4, maxBarThickness: 26 }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { callbacks: { title: (i) => q[i[0].dataIndex].item_name, label: (c) => `${formatNumber(c.parsed.x)} ${q[c.dataIndex].uom}` } } },
            scales: { x: { ticks: { callback: (v) => formatNumber(v) } }, y: { ...nameAxis(elq, q.length), grid: { display: false } } } },
    }));
}
