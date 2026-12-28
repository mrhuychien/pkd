import { html } from '../lib/dom.js';
import { formatDate, formatVNDShort, formatNumber, escapeHtml, todayISO } from '../lib/format.js';
import * as api from '../lib/api.js';
import { keepFields, kept, remember } from '../lib/kept.js';
import { turn } from '../lib/turn.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { fillItemGroups } from '../components/item-groups.js';
import { showToast } from '../components/toast.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry } from '../components/chart.js';
import { nameAxis } from '../components/name-axis.js';

const charts = chartRegistry();

const DIMENSIONS = [
    ['channel', 'Kênh'], ['customer', 'Khách hàng'], ['item_group', 'Nhóm hàng'],
    ['item', 'Mặt hàng'], ['month', 'Tháng'], ['territory', 'Tỉnh/Khu vực'],
    ['outlet', 'Siêu thị (MT)'],
];
const CHANNELS = [['', 'Tất cả'], ['npp', 'NPP'], ['mt', 'MT'], ['dulich', 'Du lịch']];
const PRESETS = [['mtd', 'Tháng này'], ['prev', 'Tháng trước'], ['qtd', 'Quý này'], ['ytd', 'Năm nay'], ['custom', 'Tuỳ chọn']];
const IDLE = '<div class="kd-text-sm kd-text-muted">Chọn bộ lọc rồi bấm "Chạy".</div>';
const FIELDS = ['dim', 'preset', 'from', 'to', 'channel', 'ig', 'measure', 'compare'];   // id là kd-ex-…
let _ran = null;   // bộ lọc của bảng đang hiện, dạng JSON

function presetRange(preset) {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const iso = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
    if (preset === 'mtd') return [iso(new Date(y, m, 1)), todayISO()];
    if (preset === 'prev') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    if (preset === 'qtd') return [iso(new Date(y, Math.floor(m / 3) * 3, 1)), todayISO()];
    if (preset === 'ytd') return [iso(new Date(y, 0, 1)), todayISO()];
    return null;
}

export async function render({ container }) {
    container.innerHTML = html`
        ${banner({ title: 'Khám phá', subtitle: 'Bóc tách doanh số/sản lượng theo nhiều chiều' })}
        <div class="kd-card">
            <div class="kd-filter-bar" id="kd-ex-filters">
                <label>Chiều
                    <select id="kd-ex-dim">${DIMENSIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
                </label>
                <label>Kỳ
                    <select id="kd-ex-preset">${PRESETS.map(([v, l]) => `<option value="${v}"${v === 'mtd' ? ' selected' : ''}>${l}</option>`).join('')}</select>
                </label>
                <label id="kd-ex-from-wrap" hidden>Từ <input type="date" id="kd-ex-from"></label>
                <label id="kd-ex-to-wrap" hidden>Đến <input type="date" id="kd-ex-to"></label>
                <label>Kênh
                    <select id="kd-ex-channel">${CHANNELS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
                </label>
                <label>Nhóm hàng
                    <select id="kd-ex-ig"><option value="">Tất cả</option></select>
                </label>
                <label>Đo
                    <select id="kd-ex-measure"><option value="amount">Tiền</option><option value="boxes">Thùng</option></select>
                </label>
                <label>So sánh
                    <select id="kd-ex-compare"><option value="">Không</option><option value="prev">Kỳ trước</option><option value="yoy">Cùng kỳ năm trước</option></select>
                </label>
                <button class="kd-btn-primary" id="kd-ex-run" type="button"><i class="fas fa-play"></i> Chạy</button>
                <button class="kd-btn-primary" id="kd-ex-csv" type="button" style="background:var(--kd-success);"><i class="fas fa-download"></i> CSV</button>
            </div>
        </div>
        <div class="kd-text-sm kd-mt-2" id="kd-ex-stale" hidden>Bộ lọc đã đổi, số bên dưới vẫn là của lần chạy trước. Bấm "Chạy" để tính lại.</div>
        <div class="kd-card kd-mt-3" id="kd-ex-chart-card" hidden>
            <h3 class="kd-font-bold">Top 15</h3>
            <div class="kd-chart-wrap"><canvas id="kd-ex-chart"></canvas></div>
        </div>
        <div class="kd-mt-3" id="kd-ex-result">${IDLE}</div>
    `;

    _ran = null;
    keepFields(...FIELDS.map((k) => `kd-ex-${k}`));
    fillItemGroups('kd-ex-ig');
    const [preset, from, to] = ['preset', 'from', 'to'].map((k) => document.getElementById(`kd-ex-${k}`)), custom = () => preset.value === 'custom';
    const showDates = () => ['from', 'to'].forEach((k) => { document.getElementById(`kd-ex-${k}-wrap`).hidden = !custom(); });
    showDates();
    preset.addEventListener('change', () => {
        showDates();
        if (!custom() || from.value) return;
        [[from, presetRange('mtd')[0]], [to, todayISO()]].forEach(([e, day]) => { e.value = day; e.dispatchEvent(new Event('change')); });
    });

    document.getElementById('kd-ex-filters').addEventListener('change', markStale);
    document.getElementById('kd-ex-run').addEventListener('click', () => { fillItemGroups('kd-ex-ig'); runQuery(); });
    document.getElementById('kd-ex-csv').addEventListener('click', () => downloadCsv());
    runQuery(kept('ran'));  // mở mới: chạy lần đầu với mặc định; Quay lại: đúng lần chạy đang xem, dù bộ lọc đã đổi mà chưa bấm "Chạy"
}

/** Các ô của bộ lọc đang để thế nào: {dim, preset…}. */
const form = () => Object.fromEntries(FIELDS.map((k) => [k, document.getElementById(`kd-ex-${k}`).value]));

function readFilters({ dim, preset, from, to, channel, ig, measure, compare } = form()) {
    const range = presetRange(preset) || [from, to];
    return { dimension: dim, date_from: range[0], date_to: range[1], channel: dim === 'outlet' ? 'mt' : channel || null,   // outlet bắt buộc kênh MT
        item_group: ig || null, measure, compare: compare || null };
}

/** Bộ lọc trên màn khác bộ lọc của bảng đang hiện: làm mờ bảng và nói ra, kẻo đọc số của kênh cũ dưới tên kênh vừa chọn. */
function markStale() {
    const stale = _ran !== null && _ran !== JSON.stringify(readFilters());
    document.getElementById('kd-ex-stale').hidden = !stale;
    ['kd-ex-chart-card', 'kd-ex-result'].forEach((id) => { document.getElementById(id).style.opacity = stale ? 0.4 : ''; });
}

/** Bộ lọc dùng được | null (đã báo lý do). */
function filtersOrWarn(v) {
    const f = readFilters(v);
    const why = !f.date_from || !f.date_to ? 'Chọn khoảng ngày' : f.date_from > f.date_to ? 'Khoảng ngày bị ngược: ngày bắt đầu sau ngày kết thúc' : '';
    if (why) showToast(why, 'warning');
    return why ? null : f;
}

async function runQuery(v = form()) {
    const f = filtersOrWarn(v), result = document.getElementById('kd-ex-result');
    if (!f) {
        if (_ran === null) result.innerHTML = IDLE;   // bấm "Thử lại" lúc bộ lọc sai: khung chờ của nút không được ở lại
        return;
    }
    _ran = JSON.stringify(f);
    remember('ran', v);
    markStale();
    const fresh = turn('kd-ex-result');
    result.innerHTML = '<div class="kd-skeleton" style="height:200px;"></div>';
    try {
        const data = await api.getRevenueBreakdown({ ...f, fmt: 'json', limit: 500 });
        if (!fresh()) return;   // đã bấm Chạy với bộ lọc khác, hay đã sang màn khác
        renderTable(data, f);
        await renderChart(data, fresh);
    } catch (err) {
        if (!fresh()) return;
        _ran = null;   // không còn số nào của lần chạy trước để mà nói "đã đổi bộ lọc"
        markStale();
        showError(result, err, () => runQuery());
        document.getElementById('kd-ex-chart-card').hidden = true;
    }
}

function fmtValue(measure, v) {
    return measure === 'boxes' ? `${formatNumber(v)} thùng` : formatVNDShort(v);
}

/** Hoá đơn trên ERPNext không đủ số của một trong hai kỳ (phần trước nằm ở hệ thống cũ, chỉ có theo tháng): nói ngay trên bảng. */
function oldNote({ history: h, compare } = {}) {
    if (!h || !(h.partial || h.prev_partial)) return '';
    const kept = `số đến hết ${escapeHtml(h.label)} nằm ở hệ thống cũ`;
    return `<div class="kd-old-note kd-mb-2">${h.partial ? `Bảng chỉ tính hoá đơn trên ERPNext, chưa đủ cả kỳ này (${kept}), nên thấp hơn thực tế${compare ? ' và chưa so được' : ''}.`
        : `Chưa so được: hoá đơn trên ERPNext chưa đủ cả kỳ so sánh (${kept}).`} Số đủ theo tháng xem ở <a href="#/lichsu" class="kd-link">Lịch sử bán hàng</a>.</div>`;
}

/** Bảng này là số của kỳ nào, kênh nào, so với những ngày nào. */
function scopeLine({ period, compare_period: before } = {}, f) {
    const days = (r) => (r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} – ${formatDate(r.to)}`);
    const parts = [period && days(period), f.channel ? `kênh ${CHANNELS.find(([v]) => v === f.channel)[1]}` : 'mọi kênh',
        f.item_group ? `nhóm hàng ${escapeHtml(f.item_group)}` : 'mọi nhóm hàng', before && `so với ${days(before)}`];
    return `<p class="kd-text-sm kd-text-muted kd-mb-2">${parts.filter(Boolean).join(' · ')}</p>`;
}

/** Tổng của mọi dòng, kể cả các dòng không hiện hết. */
function totalLine({ total, prev_total: prev, measure } = {}) {
    if (total == null) return '';
    return `<p class="kd-text-sm kd-mb-2">Tổng: <b>${fmtValue(measure, total)}</b>${prev == null ? '' : ` · kỳ so sánh: <b>${fmtValue(measure, prev)}</b>`}</p>`;
}

function renderTable(data, f) {
    const rows = data.rows || [];
    const measure = data.meta?.measure || 'amount', all = data.meta?.count ?? rows.length;
    const hasCompare = rows.length && rows[0].prev_value !== undefined;
    const columns = [
        { key: 'label', label: data.meta?.dimension_label || 'Nhãn', render: (r) => escapeHtml(r.label ?? '(trống)') },
        { key: 'value', label: measure === 'boxes' ? 'Thùng' : 'Doanh số', render: (r) => fmtValue(measure, r.value) },
    ];
    if (hasCompare) {
        columns.push({ key: 'prev_value', label: 'Kỳ so sánh', render: (r) => (r.prev_value === null ? '—' : fmtValue(measure, r.prev_value || 0)) });
        columns.push({
            key: 'growth_pct', label: 'Tăng trưởng', render: (r) => {
                const g = r.growth_pct;
                if (g === null || g === undefined) return '<span class="kd-text-muted">—</span>';
                const up = g >= 0;
                return `<span style="color:${up ? 'var(--kd-success)' : 'var(--kd-danger)'};font-weight:700;white-space:nowrap;">${up ? '▲' : '▼'} ${percent(Math.abs(g))}</span>`;
            },
        });
    }
    document.getElementById('kd-ex-result').innerHTML =
        `<div class="kd-card"><h3 class="kd-font-bold kd-mb-2">Kết quả (${all > rows.length ? `${formatNumber(rows.length)} dòng đầu trong ${formatNumber(all)}, tải CSV để có đủ` : formatNumber(all)})</h3>${
            scopeLine(data.meta, f)}${oldNote(data.meta)}${rows.length ? totalLine(data.meta) : ''}${pagedTable({ columns, rows, key: ['result', f] })}</div>`;
}

async function renderChart(data, fresh) {
    const rows = (data.rows || []).filter((r) => r.value).slice(0, 15);   // dòng chỉ có ở kỳ so sánh: không có gì để vẽ
    const card = document.getElementById('kd-ex-chart-card');
    if (!rows.length) { card.hidden = true; return; }
    card.hidden = false;
    const measure = data.meta?.measure || 'amount';
    const Chart = await loadChartLib();
    if (!fresh()) return;
    charts.destroy();
    charts.add(new Chart(document.getElementById('kd-ex-chart'), {
        type: 'bar',
        data: {
            labels: rows.map((r) => r.label ?? '(trống)'),
            datasets: [{ data: rows.map((r) => r.value || 0), backgroundColor: '#3b82f6', borderRadius: 4 }],
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => fmtValue(measure, c.parsed.x) } } },
            scales: { x: { ticks: { callback: (v) => formatVNDShort(v) } }, y: nameAxis(document.getElementById('kd-ex-chart'), rows.length) },
        },
    }));
}

async function downloadCsv() {
    const f = filtersOrWarn();
    if (!f) return;
    if (_ran !== JSON.stringify(f)) runQuery();   // tệp tải về và bảng trên màn phải là một
    try {
        const res = await api.getRevenueBreakdown({ ...f, fmt: 'csv', limit: 2000 });
        const blob = new Blob(['﻿' + (res.csv || '')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = res.filename || 'pkd_export.csv';
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
        showToast('Đã tải CSV', 'success');
    } catch (err) {
        showToast('Lỗi tải CSV: ' + err.message, 'error');
    }
}
