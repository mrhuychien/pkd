import { html } from '../lib/dom.js';
import { formatCurrency, formatDate, formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { forgetTable, keepFields, kept, remember } from '../lib/kept.js';
import { turn } from '../lib/turn.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { paged } from '../components/data-table.js';
import { qlNav, channelOf, CHANNEL_LABEL, CHANNEL_NOUN } from '../components/ql-nav.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { nameAxis } from '../components/name-axis.js';
import { growthCell, oldItemTag, sourceNote } from '../components/old-figures.js';
import { moverLine, oldItemHint, prevLabel, prevNote } from '../components/ql-growth.js';

// ─── Phân tích SẢN PHẨM theo kênh (port từ npp quan-ly-sanpham, KHÔNG margin) ─
const charts = chartRegistry();
let _k = 'npp', _groups = [], _months, _upMode, _skuSort;
let _top = null, _movers = null;   // null = kênh này chưa tải xong
// Có số hệ thống cũ: _h = history; _mixed = kỳ này hoặc kỳ trước có tháng của hệ thống cũ; _cmp = cặp kỳ đem so | null (chưa so được)
let _h = null, _mixed = false, _cmp = null;

export async function render({ container, query }) {
    _k = channelOf(query);
    _top = _movers = _h = _cmp = null;   // bảng của kênh trước không được hiện dưới tên kênh này
    _upMode = kept('up-mode') || 'abs';
    _skuSort = kept('sku-sort') || { key: 'revenue', dir: -1 };
    const noun = CHANNEL_NOUN[_k];
    container.innerHTML = html`
        ${banner({ title: 'Phân tích sản phẩm', subtitle: `Kênh ${CHANNEL_LABEL[_k]}` })}
        ${qlNav('sp', _k)}
        <div class="kd-flex kd-justify-between kd-items-center">
            <h3 class="kd-font-bold">Sản phẩm</h3>
            <select id="kd-sp-period" data-drives="#kd-sp-top, #kd-sp-up, #kd-sp-down, #kd-sp-hint, #kd-sp-new, #kd-sp-coverage, #kd-sp-groups, #kd-sp-skutable, #kd-sp-depth, #kd-sp-ws-list" style="padding:8px 12px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);">
                <option value="3" selected>3 tháng</option><option value="6">6 tháng</option><option value="12">12 tháng</option>
            </select>
        </div>
        <div id="kd-sp-err"></div>
        <div id="kd-sp-main">
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Top 10 sản phẩm (doanh số)</h3>
            <div class="kd-chart-wrap"><canvas id="kd-sp-top"></canvas></div></div>
        <div class="kd-grid-2 kd-mt-3">
            <div class="kd-card">
                <div class="kd-flex kd-justify-between kd-items-center kd-card-head">
                    <h3 class="kd-font-bold">📈 Tăng mạnh (top 10)</h3>
                    <div class="kd-flex" style="gap:4px;flex:none;">
                        <button type="button" class="kd-sp-upmode" data-mode="abs" style="padding:4px 10px;font-size:.75rem;border:1px solid var(--kd-border);border-radius:8px;cursor:pointer;">Giá trị</button>
                        <button type="button" class="kd-sp-upmode" data-mode="pct" style="padding:4px 10px;font-size:.75rem;border:1px solid var(--kd-border);border-radius:8px;cursor:pointer;">%</button>
                    </div>
                </div>
                <div id="kd-sp-up" class="kd-mt-2"></div>
            </div>
            <div class="kd-card"><h3 class="kd-font-bold">📉 Giảm mạnh (top 10 theo giá trị)</h3><div id="kd-sp-down" class="kd-mt-2"></div></div>
        </div><div id="kd-sp-hint"></div>
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">🆕 Mã hàng mới phát sinh (kỳ trước chưa bán)</h3><div id="kd-sp-new" class="kd-mt-2"></div></div>
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Mã hàng chưa phủ hết ${noun} (cơ hội phân phối)</h3><div id="kd-sp-coverage" class="kd-mt-2"></div></div>
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Độ phủ nhóm hàng</h3><div id="kd-sp-groups" class="kd-mt-2"></div></div>
        <div class="kd-card kd-mt-3">
            <div class="kd-flex kd-justify-between kd-items-center kd-card-head">
                <h3 class="kd-font-bold">Bảng SKU đầy đủ</h3>
                <input id="kd-sp-skusearch" class="kd-dh-search" placeholder="Tìm SKU..." style="max-width:200px;">
            </div>
            <div id="kd-sp-skutable" class="kd-mt-2"></div>
        </div>
        <div class="kd-card kd-mt-3">
            <div class="kd-flex kd-justify-between kd-items-center kd-card-head">
                <h3 class="kd-font-bold">SKU bán chậm / chết</h3>
                <select id="kd-sp-slowdays" data-drives="#kd-sp-slow" style="padding:8px 10px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);">
                    <option value="60" selected>60 ngày</option><option value="90">90 ngày</option>
                </select>
            </div>
            <div id="kd-sp-slow" class="kd-mt-2"></div>
        </div>
        <div class="kd-card kd-mt-3"><h3 class="kd-font-bold">Chiều sâu danh mục (SKU/${noun})</h3><div id="kd-sp-depth" class="kd-mt-2"></div></div>
        <div class="kd-card kd-mt-3">
            <div class="kd-flex kd-justify-between kd-items-center kd-card-head">
                <h3 class="kd-font-bold">Cơ hội bán thêm (${noun} chưa mua nhóm)</h3>
                <select id="kd-sp-ws" data-drives="#kd-sp-ws-list" style="padding:8px 10px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);"></select>
            </div>
            <div id="kd-sp-ws-list" class="kd-mt-3"></div>
        </div>
        </div>
    `;
    keepFields('kd-sp-period', 'kd-sp-ws', 'kd-sp-skusearch', 'kd-sp-slowdays');
    const period = document.getElementById('kd-sp-period'), load = () => loadData(Number(period.value));
    period.addEventListener('change', () => { remember('coverage', undefined); load(); });
    document.getElementById('kd-sp-ws').addEventListener('change', loadWhiteSpace);
    document.getElementById('kd-sp-skusearch').addEventListener('input', renderSkuTable);
    document.getElementById('kd-sp-slowdays').addEventListener('change', loadSlow);
    document.querySelectorAll('.kd-sp-upmode').forEach((b) => b.addEventListener('click', () => {
        _upMode = b.dataset.mode;
        remember('up-mode', _upMode);
        paintUpMode();
        if (_movers) renderMovers(_movers);
    }));
    paintUpMode();
    await load();
}

function paintUpMode() {
    document.querySelectorAll('.kd-sp-upmode').forEach((b) => {
        const on = b.dataset.mode === _upMode;
        b.setAttribute('aria-pressed', on);
        b.style.background = on ? 'var(--kd-season-grad)' : 'var(--kd-surface)';
        b.style.color = on ? '#fff' : 'var(--kd-text)';
    });
}

async function loadData(months) {
    _months = months;
    const fresh = turn('kd-sp-groups'), box = document.getElementById('kd-sp-err'), main = document.getElementById('kd-sp-main');
    try {
        const d = await api.mgr.products(_k, months);
        if (!fresh()) return;
        box.innerHTML = '';
        main.hidden = false;
        _groups = d.groups || [];
        _h = d.history || null;
        _cmp = (_h && d.compare) || null;
        _mixed = !!_h && (!!_cmp || (d.top || []).some((r) => 'compare' in r));
        renderOldNote();
        renderMovers(d.movers || {});
        renderCoverage(d.coverage || [], _groups.some((g) => g.buyers > 0));
        renderGroups(_groups);
        _top = d.top || [];
        renderSkuTable();
        loadSlow();
        loadDepth();
        const sel = document.getElementById('kd-sp-ws'), chosen = sel.value;
        sel.innerHTML = _groups.filter((g) => g.buyers !== null).map((g) => `<option value="${escapeHtml(g.item_group)}">${escapeHtml(g.item_group)}</option>`).join('');
        if ([...sel.options].some((o) => o.value === chosen)) sel.value = chosen;   // đổi kỳ thì vẫn xem nhóm đang chọn
        loadWhiteSpace();
        charts.destroy();
        const Chart = await loadChartLib();
        if (fresh()) renderTop(Chart, _top);
    } catch (err) {
        if (!fresh()) return;
        document.getElementById('kd-sp-old')?.remove();
        main.hidden = true;   // số của kỳ trước không được nằm dưới tên kỳ mới
        showError(box, err, () => loadData(months));
    }
}

/** Dưới ô chọn kỳ: đem kỳ nào so với kỳ nào, số lấy từ đâu. */
function renderOldNote() {
    document.getElementById('kd-sp-old')?.remove();
    if (!_h) return;
    document.getElementById('kd-sp-new').previousElementSibling.textContent = '🆕 Mã mới với kênh này (khách đang thuộc kênh chưa từng mua)';
    if (_mixed) document.getElementById('kd-sp-period').parentElement.insertAdjacentHTML('afterend', `<div id="kd-sp-old"><div class="kd-old-note">${prevNote(_cmp)}</div>${sourceNote(_h)}</div>`);
}
/** Kỳ đang xem có tháng của hệ thống cũ mà bảng chỉ đếm được hoá đơn: nói ngay tại bảng đó. */
const erpOnly = (pre, post) => (_h?.partial ? `${pre}chỉ tính hoá đơn trên ERPNext, sau ${escapeHtml(_h.label)}${post}` : '');

function renderTop(Chart, top) {
    const t = top.slice(0, 10);
    charts.add(new Chart(document.getElementById('kd-sp-top'), {
        type: 'bar',
        data: { labels: t.map((x) => x.item_name), datasets: [{ label: 'Doanh số', data: t.map((x) => x.revenue), backgroundColor: '#3b82f6' }] },
        options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => formatCurrency(c.parsed.x) } } }, scales: { x: { ticks: { callback: (v) => formatVNDShort(v) } }, y: nameAxis(document.getElementById('kd-sp-top'), t.length) } },
    }));
}

function moverRow(x) {
    const up = (x.delta || 0) >= 0;
    const color = up ? 'var(--kd-success)' : 'var(--kd-danger)';
    const pctTxt = x.growth_pct == null ? (x.prev_revenue ? '' : 'mới') : (up ? '▲' : '▼') + percent(Math.abs(x.growth_pct), 0);
    return `<div class="kd-flex kd-justify-between kd-text-sm" style="padding:6px 0;border-bottom:1px solid var(--kd-border);gap:8px;">
        <span style="flex:1;min-width:0;overflow-wrap:anywhere;">${escapeHtml(x.item_name)}</span>
        <span style="color:${color};font-weight:700;white-space:nowrap;">${up ? '+' : ''}${formatVNDShort(x.delta)}${pctTxt ? ' · ' + pctTxt : ''}</span></div>`;
}

function moverRows(list) {
    const co = (k, x) => (_movers[k] || []).some((r) => r.item_code === x.item_code);
    if (!_h) return list.map(moverRow).join('');
    return list.map((x) => moverLine(x, _cmp && [x.revenue, x.prev_revenue], co('new', x) ? 'mới' : co('back', x) ? 'bán lại' : '')).join('');
}

function renderMovers(m) {
    _movers = m || {};
    const up = (_upMode === 'pct' ? _movers.up_pct : _movers.up_abs) || [];
    const down = _movers.down || [];
    const nw = _movers.new || [], back = _movers.back || [];
    const none = `<div class="kd-text-muted kd-text-sm">${_mixed && !_cmp ? 'Chưa so được với kỳ trước' : 'Không có'}</div>`;
    document.getElementById('kd-sp-up').innerHTML = up.length ? moverRows(up) : none;
    document.getElementById('kd-sp-down').innerHTML = down.length ? moverRows(down) : none;
    document.getElementById('kd-sp-hint').innerHTML = _h ? oldItemHint([...up, ...down]) : '';
    const nwEl = document.getElementById('kd-sp-new');
    if (nwEl) nwEl.innerHTML = nw.length
        ? nw.map((x) => `<span class="kd-badge kd-badge-primary" style="display:inline-block;margin:2px;">${escapeHtml(x.item_name)} · ${formatVNDShort(x.revenue)}</span>`).join('')
        : '<div class="kd-text-muted kd-text-sm">Không có mã mới.</div>';
    if (nwEl && back.length) nwEl.insertAdjacentHTML('beforeend', `<div class="kd-text-sm kd-font-bold kd-mt-2">🔁 Mã bán lại (kỳ trước không bán)</div>${
        back.map((x) => `<span class="kd-badge kd-badge-muted" style="display:inline-block;margin:2px;">${escapeHtml(x.item_name)} · ${formatVNDShort(x.revenue)} · lần trước ${escapeHtml(x.last)}</span>`).join('')}`);
}

/** sold: kỳ này có khách mua hàng trên ERPNext. Không ai mua gì thì bảng trống không có nghĩa là đã phủ hết. */
function renderCoverage(cov, sold) {
    const root = document.getElementById('kd-sp-coverage');
    if (!root) return;
    const noun = CHANNEL_NOUN[_k], opened = kept('coverage');
    if (!cov.length) { forgetTable('coverage'); root.innerHTML = `<div class="kd-text-muted">${sold ? `Mọi SKU đã phủ toàn bộ ${noun} 🎉` : _h?.partial ? 'Kỳ này kênh chưa có hoá đơn trên ERPNext nên chưa tính được độ phủ.' : 'Kỳ này kênh chưa bán mã nào.'}</div>`; return; }
    root.innerHTML = `<p class="kd-text-sm kd-text-muted">Sắp theo độ phủ thấp nhất — ưu tiên đẩy phân phối${erpOnly(' (', ')')}:</p>` + paged({
        rows: cov,
        pageSize: 10,
        key: ['coverage', _months],
        render: (slice) => `<div style="overflow-x:auto;"><table class="kd-table kd-mt-2">
        <thead><tr><th>SKU</th><th class="kd-text-end">Độ phủ</th><th class="kd-text-end">Thiếu</th><th class="kd-text-end">DS kỳ</th><th></th></tr></thead>
        <tbody>${slice.map((r) => `<tr>
            <td data-label="SKU">${escapeHtml(r.item_name)}</td>
            <td data-label="Độ phủ" class="kd-text-end">${r.buyers}/${r.total_npp} (${percent(r.coverage_pct || 0, 0)})</td>
            <td data-label="Thiếu" class="kd-text-end"><strong style="color:var(--kd-warning);">${r.missing}</strong></td>
            <td data-label="DS kỳ" class="kd-text-end">${formatCurrency(r.revenue)}</td>
            <td><a href="javascript:void(0)" class="kd-link kd-text-sm kd-sp-cov-drill" data-code="${escapeHtml(r.item_code)}" data-name="${escapeHtml(r.item_name)}">${noun} thiếu →</a></td>
        </tr>`).join('')}</tbody></table></div>`,
        onDraw: (el) => el.querySelectorAll('.kd-sp-cov-drill').forEach((a) =>
            a.addEventListener('click', () => drillCoverage(a.dataset.code, a.dataset.name))),
    }) + '<div id="kd-sp-cov-detail" class="kd-mt-2"></div>';
    if (opened) drillCoverage(...opened);
}

async function drillCoverage(code, name) {
    const root = document.getElementById('kd-sp-cov-detail');
    if (!root) return;
    remember('coverage', [code, name]);
    const noun = CHANNEL_NOUN[_k];
    root.innerHTML = '<div class="kd-skeleton" style="height:80px;"></div>';
    const fresh = turn('kd-sp-cov-detail');
    try {
        const list = await api.mgr.skuWhiteSpace(_k, code, _months);
        if (!fresh()) return;
        root.innerHTML = !list.length
            ? `<div class="kd-text-muted">"${escapeHtml(name)}" đã phủ hết ${noun} có doanh số.</div>`
            : `<div class="kd-card" style="background:var(--kd-surface-2);"><strong>${escapeHtml(name)}</strong> — ${list.length} ${noun} chưa nhập:
                <table class="kd-table kd-mt-2"><thead><tr><th>${noun}</th><th class="kd-text-end">DS kỳ</th></tr></thead>
                <tbody>${list.map((r) => `<tr><td data-label="${noun}">${escapeHtml(r.customer_name)}</td><td data-label="DS" class="kd-text-end">${formatCurrency(r.revenue)}</td></tr>`).join('')}</tbody></table></div>`;
    } catch (err) { if (fresh()) showError(root, err, () => drillCoverage(code, name)); }
}

function renderGroups(groups) {
    const noun = CHANNEL_NOUN[_k];
    document.getElementById('kd-sp-groups').innerHTML = html`
        <table class="kd-table">
            <thead><tr><th>Nhóm hàng</th><th class="kd-text-end">Doanh số</th><th class="kd-text-end">Số thùng</th><th class="kd-text-end">Độ phủ ${noun}</th></tr></thead>
            <tbody>
                ${groups.map((g) => html`<tr>
                    <td data-label="Nhóm hàng">${escapeHtml(g.item_group)}</td>
                    <td data-label="Doanh số" class="kd-text-end">${formatCurrency(g.revenue)}</td>
                    <td data-label="Số thùng" class="kd-text-end">${g.qty === null ? '—' : formatNumber(g.qty)}</td>
                    <td data-label="Độ phủ" class="kd-text-end">${g.buyers === null ? '—' : `${g.buyers}/${g.total_npp} (${percent(g.coverage_pct || 0, 0)})`}</td>
                </tr>`).join('') || '<tr><td colspan="4" class="kd-text-center kd-text-muted">Không có dữ liệu</td></tr>'}
            </tbody>
        </table>${erpOnly('<p class="kd-text-sm kd-text-muted kd-mt-2">Số thùng và độ phủ ', '.</p>')}
    `;
}

function renderSkuTable() {
    const root = document.getElementById('kd-sp-skutable');
    if (!root || !_top) return;
    const q = (document.getElementById('kd-sp-skusearch')?.value || '').toLowerCase().trim();
    const { key, dir } = _skuSort;
    let rows = _top.filter((r) => !q || (r.item_name || '').toLowerCase().includes(q) || (!r.old_only && (r.item_code || '').toLowerCase().includes(q)));
    rows = rows.slice().sort((a, b) => {
        let av = a[key], bv = b[key];
        if (av === null || av === undefined) av = -Infinity;
        if (bv === null || bv === undefined) bv = -Infinity;
        return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
    });
    const hd = (k, label, end) => `<th class="${end ? 'kd-text-end' : ''}" data-sk="${k}" style="cursor:pointer;user-select:none;">${label}${key === k ? (dir < 0 ? ' ▼' : ' ▲') : ''}</th>`;
    const bindSort = (el) => el.querySelectorAll('th[data-sk]').forEach((th) => th.addEventListener('click', () => {
        const k = th.dataset.sk;
        _skuSort = { key: k, dir: key === k ? -dir : -1 };
        remember('sku-sort', _skuSort);
        renderSkuTable();
    }));
    root.innerHTML = paged({
        rows,
        pageSize: 10,
        key: ['skus', _months, q, key, dir],
        render: (slice) => `<div style="overflow-x:auto;"><table class="kd-table">
        <thead><tr>${hd('item_name', 'SKU')}<th>Nhóm</th>${hd('revenue', 'DS', 1)}${hd('qty', 'Thùng', 1)}${hd('growth_pct', _cmp ? escapeHtml(prevLabel(_cmp)) : '%Thay đổi', 1)}</tr></thead>
        <tbody>${slice.map((r) => `<tr>
            <td data-label="SKU">${escapeHtml(r.item_name)}${oldItemTag(r)}</td>
            <td data-label="Nhóm">${escapeHtml(r.item_group || (r.old_only ? '—' : ''))}</td>
            <td data-label="DS" class="kd-text-end">${formatCurrency(r.revenue)}</td>
            <td data-label="Thùng" class="kd-text-end">${r.qty === null ? '—' : formatNumber(r.qty)}</td>
            ${_cmp ? `<td data-label="${escapeHtml(prevLabel(_cmp))}" class="kd-text-end">${growthCell(r.compare, { oldOnly: r.old_only })}</td>` : `<td data-label="%Thay đổi" class="kd-text-end">${r.growth_pct == null ? '—' : (r.growth_pct >= 0 ? '▲' : '▼') + percent(Math.abs(r.growth_pct), 0)}</td>`}
        </tr>`).join('') || '<tr><td colspan="5" class="kd-text-center kd-text-muted">Không có SKU</td></tr>'}</tbody>
    </table></div>${erpOnly('<p class="kd-text-sm kd-text-muted kd-mt-2">Số thùng ', '.</p>')}`,
        onDraw: bindSort,
    });
}

async function loadSlow() {
    const root = document.getElementById('kd-sp-slow');
    if (!root) return;
    const days = parseInt(document.getElementById('kd-sp-slowdays')?.value, 10) || 60;
    root.innerHTML = '<div class="kd-skeleton" style="height:120px;"></div>';
    const fresh = turn('kd-sp-slow');
    try {
        const list = await api.mgr.slowSkus(_k, days), r0 = list[0];
        if (!fresh()) return;
        // Bảng luôn xét 12 tháng tới hôm nay (= bán cuối + số ngày), không theo ô chọn kỳ: còn chạm tháng của hệ thống cũ thì nói rõ.
        const from = _h && r0 ? new Date(Date.parse(r0.last_sold) + (r0.days_since - 365) * 864e5).toISOString().slice(0, 7) : '';
        const note = from && from <= _h.cutover ? `<p class="kd-text-sm kd-text-muted kd-mt-2">Bảng này chỉ tính hoá đơn trên ERPNext, sau ${escapeHtml(_h.label)}; mã ngừng bán từ trước đó không có ở đây.</p>` : '';
        if (!list.length) forgetTable('slow');
        root.innerHTML = !list.length ? '<div class="kd-text-muted">Không có SKU chậm trong ngưỡng này.</div>' : paged({
            rows: list,
            pageSize: 10,
            key: ['slow', days],
            render: (slice) => `
            <table class="kd-table"><thead><tr><th>SKU</th><th>Bán cuối</th><th class="kd-text-end">Số ngày</th><th class="kd-text-end">Thùng (12 tháng)</th></tr></thead>
            <tbody>${slice.map((r) => `<tr><td data-label="SKU">${escapeHtml(r.item_name)}</td><td data-label="Bán cuối">${formatDate(r.last_sold)}</td><td data-label="Số ngày" class="kd-text-end">${r.days_since}</td><td data-label="Thùng" class="kd-text-end">${r.qty === null ? '—' : formatNumber(r.qty)}</td></tr>`).join('')}</tbody></table>`,
        }) + note;
    } catch (err) { if (fresh()) showError(root, err, loadSlow); }
}

async function loadDepth() {
    const root = document.getElementById('kd-sp-depth');
    if (!root) return;
    const noun = CHANNEL_NOUN[_k];
    root.innerHTML = '<div class="kd-skeleton" style="height:120px;"></div>';
    const fresh = turn('kd-sp-depth');
    try {
        const d = await api.mgr.catalogDepth(_k, _months);
        if (!fresh()) return;
        const rows = d.rows || [];
        if (!rows.length) forgetTable('depth');
        root.innerHTML = !rows.length ? '<div class="kd-text-muted">Chưa có dữ liệu.</div>' :
            `<p class="kd-text-sm kd-text-muted">⚠️ = danh mục mỏng (< ${d.thin} SKU) → nên chào thêm mã hàng.${erpOnly(' Bảng này ', '.')}</p>` + paged({
                rows,
                pageSize: 10,
                key: ['depth', _months],
                render: (slice) => `
            <table class="kd-table kd-mt-2"><thead><tr><th>${noun}</th><th>Tỉnh</th><th class="kd-text-end">Số SKU</th><th class="kd-text-end">Doanh số</th></tr></thead>
            <tbody>${slice.map((r) => `<tr><td data-label="${noun}">${r.thin ? '⚠️ ' : ''}${escapeHtml(r.customer_name)}</td><td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td><td data-label="Số SKU" class="kd-text-end">${r.sku_count}</td><td data-label="Doanh số" class="kd-text-end">${formatCurrency(r.revenue)}</td></tr>`).join('')}</tbody></table>`,
            });
    } catch (err) { if (fresh()) showError(root, err, loadDepth); }
}

async function loadWhiteSpace() {
    const group = document.getElementById('kd-sp-ws').value;
    const root = document.getElementById('kd-sp-ws-list');
    const noun = CHANNEL_NOUN[_k];
    const fresh = turn('kd-sp-ws-list');
    if (!group) { root.innerHTML = ''; return; }
    root.innerHTML = '<div class="kd-skeleton" style="height:120px;"></div>';
    try {
        const list = await api.mgr.whiteSpace(_k, group, _months);
        if (!fresh()) return;
        if (!list.length) { forgetTable('white-space'); root.innerHTML = `<div class="kd-text-muted">Tất cả ${noun} đang mua đều đã có "${escapeHtml(group)}".</div>`; return; }
        root.innerHTML = `<div class="kd-text-sm kd-text-muted">${list.length} ${noun} có doanh số nhưng CHƯA mua "${escapeHtml(group)}" → ưu tiên chào hàng${erpOnly(' (', ')')}:</div>` + paged({
            rows: list,
            pageSize: 10,
            key: ['white-space', _months, group],
            render: (slice) => html`
            <table class="kd-table kd-mt-2">
                <thead><tr><th>${noun}</th><th>Tỉnh</th><th class="kd-text-end">Doanh số kỳ</th></tr></thead>
                <tbody>
                    ${slice.map((r) => html`<tr>
                        <td data-label="${noun}">${escapeHtml(r.customer_name)}</td>
                        <td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td>
                        <td data-label="Doanh số" class="kd-text-end">${formatCurrency(r.revenue)}</td>
                    </tr>`).join('')}
                </tbody>
            </table>`,
        });
    } catch (err) {
        if (fresh()) showError(root, err, loadWhiteSpace);
    }
}
