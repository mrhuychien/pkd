import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, formatDate, escapeHtml } from '../lib/format.js';
import { routeHref } from '../lib/links.js';
import * as api from '../lib/api.js';
import { percent } from '../lib/percent.js';
import { keepFields } from '../lib/kept.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { pagedTable } from '../components/data-table.js';
import { loadChartLib, chartRegistry, CH_COLORS, TOP10 } from '../components/chart.js';
import { nameAxis } from '../components/name-axis.js';
import { renderGovernance } from '../components/governance.js';
import { renderVnMap } from '../components/vn-map.js';
import { compareNote, customerName, gapMonths, growthBadge, growthCell, growthLabel, growthOf, insideOld, monthList, oldItemTag, oldTagNote, sourceNote } from '../components/old-figures.js';
import { dsoText } from '../components/ql-growth.js';
import { some } from '../components/aging.js';

const charts = chartRegistry();
const bcCharts = chartRegistry();   // chart của section Kinh doanh chung (re-render riêng)
const govCharts = chartRegistry();  // chart của section Giám sát (re-render riêng)


const trieu = (v) => formatNumber((v || 0) / 1e6);   // hiển thị triệu đồng như Grafana

// ▲/▼ có màu semantic (không dùng màu mùa).
function pctBadge(v) {
    if (v === null || v === undefined) return '<span class="kd-text-muted">—</span>';
    const up = v >= 0;
    // .kd-delta: trên nền stat tile màu, CSS cho kế thừa màu chữ của tile (xanh-trên-xanh
    // khó đọc); hướng vẫn mã hoá bằng ▲/▼ nên không mất nghĩa.
    return `<span class="kd-delta" style="color:${up ? 'var(--kd-success)' : 'var(--kd-danger)'};font-weight:800;white-space:nowrap;">${up ? '▲' : '▼'} ${percent(Math.abs(v))}</span>`;
}

// Đèn semantic đạt/nhịp: xanh ≥ pace, vàng ≥ 80% pace, đỏ < 80% pace.
function paceClass(attain, pace) {
    if (attain === null || attain === undefined || !pace) return '';
    if (attain >= pace) return 'kd-badge-success';
    if (attain >= pace * 0.8) return 'kd-badge-warning';
    return 'kd-badge-danger';
}

const cardSkeleton = () => html`<div class="kd-card kd-skeleton" style="height:92px;"></div>`;

export async function render({ container }) {
    const ctx = window.PKD_CONTEXT || {};
    const who = ctx.userFullName || ctx.userFirstName || 'Phòng Kinh doanh';
    const todayStr = formatDate(new Date());

    container.innerHTML = html`
        ${banner({ title: `Xin chào, ${who}`, subtitle: `Nhịp hôm nay · ${todayStr}` })}
        <div id="kd-ov-tet"></div>
        <div id="kd-ov-npptt"></div>

        <!-- ═══ Kinh doanh chung — báo cáo quản trị theo năm tài chính (khối ĐẦU trang) ═══ -->
        <div class="kd-flex kd-items-center kd-justify-between" style="flex-wrap:wrap;gap:8px;">
            <h3 class="kd-font-bold">📊 Kinh doanh chung — năm tài chính</h3>
            <div class="kd-filter-bar">
                <label>Năm TC <select id="kd-bc-fy" data-drives="#kd-bc-body"></select></label>
                <label>Kênh <select id="kd-bc-channel" data-drives="#kd-bc-body">
                    <option value="">Tất cả</option><option value="npp">NPP</option>
                    <option value="mt">MT</option><option value="dulich">Du lịch</option>
                    <option value="showroom">Showroom</option><option value="khac">Khác</option>
                </select></label>
            </div>
        </div>
        <div id="kd-bc-body" class="kd-mt-2"><div class="kd-skeleton" style="height:320px;"></div></div>

        <h3 class="kd-font-bold kd-mt-3">Nhịp hôm nay (từ đầu tháng)</h3>
        <div class="kd-kpi-grid" id="kd-ov-kpis">
            ${cardSkeleton()}${cardSkeleton()}${cardSkeleton()}${cardSkeleton()}
        </div>
        <div id="kd-ov-kenh">
            <h3 class="kd-font-bold kd-mt-3">Các kênh (từ đầu tháng)</h3>
            <div class="kd-dashboard-grid" id="kd-ov-channels">
                ${cardSkeleton()}${cardSkeleton()}${cardSkeleton()}
            </div>
        </div>
        <h3 class="kd-font-bold kd-mt-3">🔥 Hàng đợi hành động — hôm nay làm gì</h3>
        <div id="kd-ov-queues"><div class="kd-skeleton" style="height:160px;"></div></div>
        <div class="kd-card kd-mt-3" id="kd-ov-nhom">
            <h3 class="kd-font-bold">Cơ cấu nhóm hàng tháng này (thực bán)</h3>
            <div class="kd-chart-wrap"><canvas id="kd-ov-mix"></canvas></div>
            <div id="kd-ov-mix-note" class="kd-text-sm kd-text-muted kd-mt-2" hidden></div>
        </div>

        <!-- ═══ Giám sát & sức khoẻ kinh doanh (roster; 90N aligned + 12 tháng) ═══ -->
        <div class="kd-flex kd-items-center kd-justify-between kd-mt-3" style="flex-wrap:wrap;gap:8px;">
            <h3 class="kd-font-bold">🩺 Giám sát &amp; sức khoẻ kinh doanh</h3>
            <div class="kd-filter-bar">
                <label>Phạm vi <select id="kd-gov-channel" data-drives="#kd-gov-body">
                    <option value="">Toàn công ty</option><option value="npp">NPP</option>
                    <option value="mt">MT</option><option value="dulich">Du lịch</option>
                </select></label>
            </div>
        </div>
        <div id="kd-gov-body" class="kd-mt-2"><div class="kd-skeleton" style="height:320px;"></div></div>
    `;

    keepFields('kd-bc-fy', 'kd-bc-channel', 'kd-gov-channel');
    document.getElementById('kd-bc-channel').addEventListener('change', () => loadBusinessReport());
    document.getElementById('kd-bc-fy').addEventListener('change', () => loadBusinessReport());
    document.getElementById('kd-gov-channel').addEventListener('change', () => loadGovernance());
    loadBusinessReport();   // tải song song với overview
    loadGovernance();
    loadNppPaymentAlert();  // banner cảnh báo thanh toán NPP (kế toán)

    await Promise.all([loadOverview(), loadQueues()]);
}

async function loadOverview() {
    const root = document.getElementById('kd-ov-kpis');
    // Ba khối cùng một lời gọi: hỏng thì khối đầu báo lỗi, hai khối kia ẩn cả tiêu đề, tải lại được thì hiện ra.
    const others = (on) => ['kd-ov-kenh', 'kd-ov-nhom'].forEach((id) => { document.getElementById(id).hidden = !on; });
    try {
        const ov = await api.cached.overview();
        if (!root.isConnected) return;   // đã sang màn khác
        others(true);
        renderTetBanner(ov.tet);
        renderKpis(ov);
        renderChannels(ov);
        await renderMix(ov.mix_item_group || [], ov.mix_rest);
    } catch (err) {
        if (!root.isConnected) return;
        others(false);
        showError(root, err, loadOverview);
    }
}

async function loadQueues() {
    const root = document.getElementById('kd-ov-queues');
    try {
        const { queues } = await api.getActionQueues();
        if (root.isConnected) renderQueues(queues || []);
    } catch (err) {
        showError(root, err, loadQueues, 'Không tải được hàng đợi hành động');
    }
}

function renderTetBanner(tet) {
    const root = document.getElementById('kd-ov-tet');
    if (!root || !tet || !tet.in_window) { if (root) root.innerHTML = ''; return; }
    root.innerHTML = html`
        <a href="#/tet" class="kd-card kd-mb-2" style="display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--kd-text);border-left:4px solid var(--kd-warning);">
            <span style="font-size:1.6rem;">🧧</span>
            <span><b>Mùa Tết ${tet.tet_year}</b> — ${tet.days_to_tet ? `còn ${formatNumber(tet.days_to_tet)} ngày` : 'hôm nay mùng 1'}. Xem theo dõi Tết →</span>
        </a>`;
}

/** Ô "% Đạt chỉ tiêu" lấy số nào chia cho số nào. Máy chủ bản cũ không gửi target_net thì chỉ ghi chỉ tiêu. */
function targetSubs(t) {
    if (!t.target) return '<div class="kd-kpi-sub">Chưa đặt chỉ tiêu tháng này</div>';
    if (t.target_net == null) return `<div class="kd-kpi-sub">Chỉ tiêu tháng ${formatVNDShort(t.target)}</div>`;
    const part = Math.abs(t.target_net - (t.net_mtd || 0)) >= 1;   // còn kênh có hàng bán mà chưa giao chỉ tiêu
    return `<div class="kd-kpi-sub">Thực bán ${formatVNDShort(t.target_net)} / chỉ tiêu ${formatVNDShort(t.target)}</div>${part ? `
            <div class="kd-kpi-sub">Chỉ tính kênh có chỉ tiêu: ${escapeHtml(t.target_channels.join(', '))}</div>` : ''}`;
}

function renderKpis(ov) {
    const t = ov.total || {};
    const p = ov.period || {};
    const ag = ov.aging_total || {};
    const over30 = (ag.d31_60 || 0) + (ag.d61_90 || 0) + (ag.d90p || 0);
    const attain = t.attainment_pct, pace = p.pace_pct;
    const lm = t.ly_month;   // tháng này năm trước nằm ở hệ thống cũ: chỉ có số cả tháng, không có "cùng số ngày"
    document.getElementById('kd-ov-kpis').innerHTML = html`
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Bán ra từ đầu tháng (toàn phòng)</div>
            <div class="kd-kpi-value">${formatVNDShort(t.mtd || 0)}</div>
            <div class="kd-kpi-sub">${pctBadge(t.growth_pct)} so tháng trước${lm && t.yoy_pct == null ? '' : ` · ${pctBadge(t.yoy_pct)} so năm trước`} <span class="kd-text-muted">(${
                ov.history && t.prev_mtd == null ? 'tháng trước không có số theo ngày' : 'cùng số ngày'})</span></div>${
                lm && lm.reached_pct != null ? `
            <div class="kd-kpi-sub">Bằng ${percent(lm.reached_pct)} cả tháng ${escapeHtml(lm.label)} <span class="kd-old-nb">(${formatVNDShort(lm.gross)})</span></div>` : ''}
            <div class="kd-kpi-sub">Trả về ${formatVNDShort(t.returns_mtd || 0)} · Thực bán <b>${formatVNDShort(t.net_mtd != null ? t.net_mtd : (t.mtd || 0))}</b></div>
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Ước cả tháng này</div>
            <div class="kd-kpi-value">${formatVNDShort(t.run_rate || 0)}</div>
            <div class="kd-kpi-sub">Nhịp kỳ vọng ${percent(pace, 0)} · ${formatNumber(t.invoices || 0)} HĐ · ${formatNumber(t.buyers || 0)} KH</div>
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">% Đạt chỉ tiêu</div>
            <div class="kd-kpi-value">${percent(attain, 0)} <span class="kd-badge ${paceClass(attain, pace)}">nhịp ${percent(pace, 0)}</span></div>
            ${targetSubs(t)}
        </div>
        <div class="kd-kpi-card">
            <div class="kd-kpi-label">Nợ quá 30 ngày</div>
            <div class="kd-kpi-value ${some(over30) ? 'danger' : ''}">${formatVNDShort(over30)}</div>
            <div class="kd-kpi-sub">Tổng nợ ${formatVNDShort(ag.total || 0)} · DSO ${dsoText(ag.dso)}</div>${some(ag.unknown) ? `
            <div class="kd-kpi-sub">Chưa kể ${formatVNDShort(ag.unknown)} không rõ tuổi nợ</div>` : ''}
            <a class="kd-link kd-no-more" href="#/congno">Xem từng khách</a>
        </div>
    `;
}

function renderChannels(ov) {
    const root = document.getElementById('kd-ov-channels');
    const chs = ov.channels || [];
    const pace = ov.period?.pace_pct;
    if (!chs.length) { root.innerHTML = ''; return; }
    // Kênh phụ (showroom/khac) KHÔNG có trang riêng → card tĩnh, không chevron.
    const HAS_VIEW = new Set(['npp', 'mt', 'dulich']);
    root.innerHTML = chs.map((c) => {
        const attain = c.attainment_pct;
        const linked = HAS_VIEW.has(c.key);
        const inner = html`
            <div class="kd-dash-info">
                <div class="kd-dash-label">${escapeHtml(c.label)}</div>
                <div class="kd-dash-value">${formatVNDShort(c.mtd || 0)}</div>
                <div class="kd-dash-sub">${pctBadge(c.growth_pct)} · ${formatNumber(c.boxes_mtd || 0)} thùng</div>${c.ly_month?.reached_pct != null ? `
                <div class="kd-dash-sub">bằng ${percent(c.ly_month.reached_pct)} cả ${escapeHtml(c.ly_month.label)}</div>` : ''}${attain != null || linked ? `
                <div class="kd-dash-sub"><span class="kd-badge ${paceClass(attain, pace)}">${attain != null ? `đạt ${percent(attain, 0)}` : 'chưa đặt chỉ tiêu'}</span></div>` : ''}
            </div>`;
        return linked
            ? html`<a href="#/${c.key}" class="kd-card kd-dash-card">${inner}<i class="fas fa-chevron-right kd-dash-chev"></i></a>`
            : html`<div class="kd-card kd-dash-card">${inner}</div>`;
    }).join('');
}

// Nhãn giá trị mỗi item theo loại queue.
function itemValue(qid, it) {
    if (qid === 'no_31_60') return formatVNDShort(it.value);
    if (qid === 'rot_segment') return escapeHtml(it.metric);
    if (qid === 'thieu_sku') return escapeHtml(it.metric);
    if (qid === 'qua_nhip') return `${formatNumber(it.value)} ngày · ${escapeHtml(it.metric)}`;
    return `${formatNumber(it.value)} ${escapeHtml(it.metric)}`;
}

function renderQueues(queues) {
    const root = document.getElementById('kd-ov-queues');
    if (!queues.length) { root.innerHTML = ''; return; }
    root.innerHTML = queues.map((q) => {
        const preview = (q.items || []).slice(0, 5);
        const rows = preview.map((it) => html`
            <a class="kd-queue-row" href="${routeHref(it.route)}">
                <span class="kd-queue-name">${escapeHtml(it.customer_name || it.customer)}</span>
                <span class="kd-queue-val">${itemValue(q.id, it)}</span>
            </a>`).join('');
        const badgeClass = q.count > 0 ? 'kd-badge-danger' : 'kd-badge-muted';
        const more = q.count > 5 ? `<div class="kd-queue-more kd-text-sm kd-text-muted">+ ${q.count - 5} mục nữa</div>` : '';
        const body = q.count > 0 ? rows + more
            : '<div class="kd-text-sm kd-text-muted" style="padding:8px 0;">Không có mục cần xử lý ✓</div>';
        return html`
        <div class="kd-card kd-mb-2">
            <div class="kd-flex kd-items-center kd-justify-between">
                <h4 class="kd-font-bold">${escapeHtml(q.label)}</h4>
                <span class="kd-badge ${badgeClass}">${q.count}</span>
            </div>
            <div class="kd-queue-list kd-mt-2">${body}</div>${q.erp_only ? `
            <div class="kd-old-note">Chỉ tính hoá đơn trên ERPNext, sau ${escapeHtml(q.erp_only)}.</div>` : ''}
        </div>`;
    }).join('');
}

/** rest: nhóm không vẽ được vì biểu đồ tròn không có phần âm, {count, amount ≤ 0} | null. */
async function renderMix(mix, rest) {
    const el = document.getElementById('kd-ov-mix'), note = document.getElementById('kd-ov-mix-note');
    if (!el) return;
    note.hidden = !some(-rest?.amount);
    note.textContent = note.hidden ? '' : `Không vẽ ${formatNumber(rest.count)} nhóm hàng còn lại: trả về nhiều hơn bán ra, cộng lại ${formatVNDShort(rest.amount)}.`;
    if (!mix.length) {
        el.closest('.kd-chart-wrap').innerHTML = '<div class="kd-text-sm kd-text-muted" style="padding:20px;text-align:center;">Chưa có dữ liệu nhóm hàng trong kỳ.</div>';
        return;
    }
    const Chart = await loadChartLib();
    charts.destroy();
    const palette = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#64748b', '#94a3b8'];
    charts.add(new Chart(el, {
        type: 'doughnut',
        data: {
            labels: mix.map((m) => m.item_group || '(trống)'),
            datasets: [{ data: mix.map((m) => m.amount || 0), backgroundColor: palette.slice(0, mix.length), borderWidth: 0 }],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                tooltip: { callbacks: { label: (c) => `${c.label}: ${formatVNDShort(c.parsed)}` } },
            },
        },
    }));
}

// ═══════════════════════════════════════════════════════════════════════
// KINH DOANH CHUNG — báo cáo quản trị theo năm tài chính (port từ Grafana)
// Bán ra / Trả về / Thực bán / Tỷ lệ trả; theo tháng, theo kênh,
// ngành hàng, top khách, top sản phẩm. Đơn vị hiển thị: TRIỆU đồng.
// ═══════════════════════════════════════════════════════════════════════

let _bcSeq = 0;   // sequence token — response về trễ (đổi filter nhanh) bị bỏ, không đè bản mới

async function loadBusinessReport() {
    const body = document.getElementById('kd-bc-body');
    if (!body) return;
    const seq = ++_bcSeq, mine = () => seq === _bcSeq && body.isConnected;   // chưa sang màn khác, chưa có lượt tải mới hơn
    const fySel = document.getElementById('kd-bc-fy');
    const chSel = document.getElementById('kd-bc-channel');
    bcCharts.destroy();   // destroy TRƯỚC khi skeleton detach canvas — tránh leak cả nhánh lỗi
    body.innerHTML = '<div class="kd-skeleton" style="height:320px;"></div>';
    try {
        // Bản đồ tỉnh tải SONG SONG; lỗi riêng của nó không đánh sập cả section.
        const provPromise = api.getProvinceSales(fySel.value || null, chSel.value || null)
            .catch((err) => ({ __err: err }));
        const d = await api.getBusinessReport(fySel.value || null, chSel.value || null);
        if (!mine()) return;
        // Đổ options năm TC (1 lần, giữ lựa chọn). Quay lại thì năm đang chọn đã được thêm tạm vào ô.
        if (fySel.options.length < 2) {
            fySel.innerHTML = (d.fiscal_years || []).map((y) =>
                `<option value="${escapeHtml(y)}"${y === d.fiscal_year ? ' selected' : ''}>${escapeHtml(y)}</option>`).join('');
        }
        renderBusinessReport(body, d);
        await renderBusinessCharts(d);
        const prov = await provPromise;
        if (!mine()) return;
        await renderProvinceBlock(prov);
    } catch (err) {
        if (!mine()) return;
        showError(body, err, loadBusinessReport, 'Không tải được báo cáo');
    }
}

// ═══ Giám sát & sức khoẻ (component dùng chung) ═══
let _govSeq = 0;
async function loadGovernance() {
    const body = document.getElementById('kd-gov-body');
    if (!body) return;
    const seq = ++_govSeq, mine = () => seq === _govSeq && body.isConnected;
    const sel = document.getElementById('kd-gov-channel');
    govCharts.destroy();   // destroy TRƯỚC khi skeleton detach canvas
    body.innerHTML = '<div class="kd-skeleton" style="height:320px;"></div>';
    try {
        const d = await api.getGovernance(sel.value || null);
        if (!mine()) return;
        await renderGovernance(body, d, govCharts);
    } catch (err) {
        if (!mine()) return;
        showError(body, err, loadGovernance, 'Không tải được bộ giám sát');
    }
}

// Banner cảnh báo thanh toán NPP kỳ hiện tại — chỉ hiện khi có NPP cần xử lý.
async function loadNppPaymentAlert() {
    const root = document.getElementById('kd-ov-npptt');
    if (!root) return;
    try {
        const d = await api.getNppPayment(null, null);
        const s = d.summary || {};
        const bad = (s.n_cut || 0) + (s.n_penalty || 0) + (s.n_overdue || 0);
        if (!bad) { root.innerHTML = ''; return; }
        root.innerHTML = html`
            <a href="#/npp-tt" class="kd-card kd-mb-2" style="display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--kd-text);border-left:4px solid var(--kd-danger);">
                <span style="font-size:1.6rem;">💳</span>
                <span><b>${formatNumber(s.n_overdue || 0)} NPP quá hạn thanh toán</b>${s.n_cut ? ` · ${formatNumber(s.n_cut)} bị cắt thưởng` : ''}${s.n_penalty ? ` · ${formatNumber(s.n_penalty)} bị phạt 50%` : ''}.
                    Thưởng bị cắt/giảm <b>${formatVNDShort(s.total_thuong_mat || 0)}</b> — kế toán xử lý →</span>
            </a>`;
    } catch { root.innerHTML = ''; }   // lỗi phụ không phá trang chủ
}

function bcRate(v) { return percent(v, 2); }

// Mã chỉ còn ở hệ thống cũ hiện bằng TÊN hàng: mã đó có thể là khoá nội bộ.
const spTen = (r) => (r.old_only ? r.item_name : r.item_code);
const spMau = (i) => `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${TOP10[i]};margin-right:6px;"></span>`;

// YoY so FY trước — |prev| để an toàn khi net âm. Baseline < 1 triệu đ coi như
// KHÔNG có năm trước (site mới nhập liệu) → trả null, tránh "▲ 1.298.640%" vô nghĩa.
function bcYoy(cur, prev) {
    if (!prev || Math.abs(prev) < 1e6) return null;
    return ((cur || 0) - prev) / Math.abs(prev) * 100;
}
// Hiển thị giá trị năm trước: baseline vô nghĩa → "—" (không in "-1" gây bối rối).
const pvTrieu = (v) => (v != null && Math.abs(v) >= 1e6 ? trieu(v) : '—');

// ── Có số hệ thống cũ (d.history): phần trăm chỉ lấy từ cặp so d.compare; năm trước (d.prev) là số CẢ năm, chỉ để tham khảo ──
/** Hai số của cặp so, cùng đơn vị (triệu) và cùng dấu với con số ngay trên nó. */
const trieuPair = (two) => (two ? `<span class="kd-old-pair">${trieu(two[0])} / ${trieu(two[1])}</span>` : '');
/** Dòng dưới bốn ô lớn: {gross, returns, net, rate}. */
function oldTileSubs(d) {
    const c = d.compare, pv = d.prev.totals, thieu = gapMonths(d.history, 'prev').length;
    const hut = c ? '' : monthList(gapMonths(d.history, 'cur'));   // năm đang xem thiếu số: nói ngay dưới con số lớn
    // Cả năm so cả năm: số năm trước đã nằm trong cặp so, không nhắc lại.
    const caNam = (v) => (!v || (c && c.label === 'cả năm') ? '' : `<div>${thieu ? 'năm trước' : 'cả năm trước'} ${v}${thieu ? ` (thiếu ${thieu} tháng)` : ''}</div>`);
    const lon = (v) => (Math.abs(v || 0) >= 1e6 ? trieu(v) : '');
    const tang = (k) => `${c ? `${growthBadge(growthOf(c.totals[k]))} (${c.label})${trieuPair(c.totals[k])}`
        : hut ? `<b>thiếu số ${hut}</b>` : `${growthBadge(null)} so với năm trước`}${caNam(lon(pv[k]))}`;
    const tyLe = (i) => bcRate(c.totals.gross[i] ? -c.totals.returns[i] / c.totals.gross[i] * 100 : null);
    const cap = (a, b) => `${c.label}: <span class="kd-old-nb">${a} / ${b}</span>`;
    return {
        gross: tang('gross'), net: tang('net'),
        returns: (c ? cap(...c.totals.returns.map(trieu)) : hut ? `<b>thiếu số ${hut}</b>` : '') + caNam(lon(pv.returns)),
        rate: (c ? cap(tyLe(0), tyLe(1)) : hut ? `<b>thiếu số ${hut}</b>` : '') + caNam(pv.return_rate_pct == null ? '' : bcRate(pv.return_rate_pct)),
    };
}

const lien = (s) => s.replace(/\((.+)\)/, (m) => m.replace(/ /g, '\u00a0'));   // "(hết T11)" không gãy đôi khi xuống dòng
/** Danh sách [tên (HTML), thực bán, cặp so] dưới biểu đồ, thêm cột tăng trưởng. */
const oldList = (rows, name, compare) => `<div class="kd-old-list"><div class="kd-old-list-head"><span>${name}</span><span>Thực bán</span><span>${lien(growthLabel(compare))}</span></div>${
    rows.map(([label, net, two, oldOnly]) => `<div><span>${label}</span><b>${formatVNDShort(net)}</b>${growthCell(two, { oldOnly })}</div>`).join('')}</div>`;

/** Khách trong top 20 của năm trước mà năm nay ở ngoài: hai cột cùng các tháng của cặp so. Điện thoại: ba dòng một trang, để phần
 *  "Nhịp hôm nay" và "Hàng đợi hành động" bên dưới không bị đẩy xa. */
function refCustomers(d) {
    const rows = d.ref_customers || [];
    if (!rows.length) return '';
    // Khách cũ chưa nối: từ khi chuyển sang ERPNext, số 0 là chưa biết chứ không phải nghỉ mua.
    const chuaRo = (r) => r.old_only && !r.compare[0] && !insideOld(d.compare, d.history);
    const chua = d.compare.label === 'cả năm' ? 'không' : 'chưa';
    const ten = (r) => String(r.customer_name || '').trim().toLowerCase();
    const top = new Set((d.top_customers || []).filter((r) => !r.old_only).map(ten));
    const trung = (r) => (r.old_only && top.has(ten(r)) ? '<div class="kd-text-sm kd-text-muted">trùng tên một khách trong top 20, chưa nối</div>' : '');
    return `

        <div class="kd-card kd-mt-2"><h4 class="kd-font-bold kd-text-sm kd-mb-2">Khách lớn của năm trước ${chua} vào top 20 năm nay</h4>${pagedTable({
        columns: [
            { key: 'customer_name', label: 'Khách', render: (r) => customerName(r.customer_name, r.route, r.old_only) + trung(r) },
            { key: 'prev', label: lien(`Năm trước (${d.compare.label})`), render: (r) => formatVNDShort(r.compare[1]) },
            { key: 'cur', label: lien(`Năm nay (${d.compare.label})`), render: (r) => (chuaRo(r) ? '<span class="kd-text-muted">—</span>'
                : r.compare[0] ? formatVNDShort(r.compare[0]) : `<b class="kd-old-pct down">${chua} mua</b>`) },
        ], rows, pageSize: matchMedia('(max-width: 767px)').matches ? 3 : 10, key: ['ref-customers', d.fiscal_year, d.channel],
    })}${rows.some(chuaRo) ? `<div class="kd-old-note">${oldTagNote()}</div>` : ''}</div>`;
}

const later = (d, key) => Boolean(d.asof && key > d.asof.slice(0, 7));   // tháng chưa tới

function renderBusinessReport(body, d) {
    const t = d.totals || {};
    // Không có số hệ thống cũ, năm đang chạy: năm trước chỉ tính tới cùng ngày này, đem cả năm ra so thì ô nào cũng "giảm".
    const same = (d.prev || {}).same_days, ly = same || d.prev || {}, lyName = same ? 'cùng kỳ năm trước' : 'năm trước';
    const pv = ly.totals || {};
    const prevLabel = ((d.prev || {}).fiscal_year || 'cùng kỳ 12 tháng trước') + (same ? `, tới ${formatDate(same.end)}` : '');
    const filtered = d.channel ? ` · kênh ${escapeHtml(document.querySelector(`#kd-bc-channel option[value="${d.channel}"]`)?.textContent || d.channel)}` : '';

    const old = d.history ? oldTileSubs(d) : null, note = compareNote(d.compare, d.history);
    const thieu = gapMonths(d.history, 'cur');   // tháng không hệ thống nào có đủ số: "—", không phải 0
    const lostFirst = thieu.includes((d.months || [])[0]?.key) && !d.months[0].gross && !d.months[0].returns;   // thiếu ngay từ tháng đầu năm
    const thieuTruoc = gapMonths(d.history, 'prev'), pm0 = ((d.prev || {}).months || [])[0];
    const noPrevLine = thieuTruoc.includes(pm0?.key) && !pm0.gross && !pm0.returns;   // năm trước thiếu từ tháng đầu: không có đường luỹ kế
    const [y, m, day] = (d.asof || '').split('-').map(Number), running = day < new Date(y, m, 0).getDate() && !thieu.length
        && (d.months || []).find((x) => x.key === d.asof.slice(0, 7));   // tháng đang chạy: đường năm nay mới có vài ngày, đường năm trước là cả tháng

    const monthTiles = (key, cls0) => (d.months || []).map((m) => {
        const v = m[key] || 0;
        const cls = v ? cls0 : 'muted', why = v ? '' : later(d, m.key) ? 'Chưa tới tháng này' : thieu.includes(m.key) ? 'Không hệ thống nào có đủ số tháng này' : '';
        return `<div class="kd-month-tile ${cls}" title="${why || formatVNDShort(v)}">
            <div class="kd-month-label">${escapeHtml(m.label)}</div>
            <div class="kd-month-value">${why ? '—' : trieu(v)}</div></div>`;
    }).join('');

    const pvCh = ly.channels_net || {};
    const miniPanels = (d.channels || []).map((c) => `
        <div class="kd-mini-panel">
            <div class="kd-mini-head" style="background:${CH_COLORS[c.key] || '#64748b'};">${escapeHtml(c.label)}</div>
            <div class="kd-mini-row"><span>Bán ra</span><span>${trieu(c.gross)}</span></div>
            <div class="kd-mini-row"><span>Trả về</span><span${c.returns ? ' style="color:var(--kd-danger);"' : ''}>${trieu(c.returns)}</span></div>
            <div class="kd-mini-row"><span>Thực bán</span><span>${trieu(c.net)}</span></div>
            <div class="kd-mini-row"><span>Tỷ lệ trả</span><span${c.return_rate_pct ? ` style="color:var(--kd-${c.return_rate_pct >= 10 ? 'danger' : 'warning'});"` : ''}>${bcRate(c.return_rate_pct)}</span></div>
            ${d.history ? `<div class="kd-mini-row kd-old-mini"><span>${d.compare && d.compare.label !== 'cả năm' ? 'So cùng kỳ' : 'So năm trước'}${
                d.compare && d.compare.label !== 'cùng kỳ' ? lien(` (${d.compare.label})`) : ''}</span>${growthBadge(growthOf(d.compare?.channels_net[c.key]))}${trieuPair(d.compare?.channels_net[c.key])}</div>`
                : `<div class="kd-mini-row"><span>${same ? 'So cùng kỳ' : 'So năm trước'}</span><span>${pctBadge(bcYoy(c.net, pvCh[c.key]))}</span></div>`}
        </div>`).join('');

    body.innerHTML = html`
        <div class="kd-text-sm kd-text-muted kd-mb-2">Năm tài chính ${escapeHtml(d.fiscal_year)} (${formatDate(d.period.start)} → ${formatDate(d.period.end)})${filtered} · đơn vị: triệu đồng · <b>doanh số CHƯA VAT</b> · trả về = hoá đơn trả hàng · so sánh với ${escapeHtml(prevLabel)}</div>${note ? `
        <div class="kd-text-sm kd-text-muted kd-mb-2">${note}</div>` : ''}

        <div class="kd-stat-grid">
            <div class="kd-stat-tile kd-stat-success"><div class="kd-stat-label">Doanh số bán ra</div>
                <div class="kd-stat-value" title="${formatVNDShort(t.gross)}">${trieu(t.gross)}</div>
                <div class="kd-stat-sub">${old ? old.gross : `${pctBadge(bcYoy(t.gross, pv.gross))} so với ${lyName}`}</div></div>
            <div class="kd-stat-tile kd-stat-danger"><div class="kd-stat-label">Doanh số trả về</div>
                <div class="kd-stat-value" title="${formatVNDShort(t.returns)}">${trieu(t.returns)}</div>
                <div class="kd-stat-sub">${old ? old.returns : `${lyName}: ${pvTrieu(pv.returns)}`}</div></div>
            <div class="kd-stat-tile kd-stat-success"><div class="kd-stat-label">Doanh số thực bán</div>
                <div class="kd-stat-value" title="${formatVNDShort(t.net)}">${trieu(t.net)}</div>
                <div class="kd-stat-sub">${old ? old.net : `${pctBadge(bcYoy(t.net, pv.net))} so với ${lyName} (${pvTrieu(pv.net)})`}</div></div>
            <div class="kd-stat-tile kd-stat-warning"><div class="kd-stat-label">Tỷ lệ trả (%)</div>
                <div class="kd-stat-value">${bcRate(t.return_rate_pct)}</div>
                <div class="kd-stat-sub">${old ? old.rate : `${lyName}: ${bcRate(pv.return_rate_pct)}`}</div></div>
        </div>

        <div class="kd-card kd-mt-2"><h4 class="kd-font-bold kd-text-sm kd-mb-2">Doanh số bán ra theo tháng</h4>
            <div class="kd-month-grid">${monthTiles('gross', 'success')}</div></div>
        <div class="kd-card kd-mt-2"><h4 class="kd-font-bold kd-text-sm kd-mb-2">Doanh số trả về theo tháng</h4>
            <div class="kd-month-grid">${monthTiles('returns', 'danger')}</div></div>

        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">Bán ra & trả về theo tháng (triệu đ)</h3>
            <div class="kd-chart-wrap"><canvas id="kd-bc-inout"></canvas></div></div>

        <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">Luỹ kế thực bán — năm nay và năm trước (triệu đ)</h3>
            ${lostFirst ? `<div class="kd-text-sm kd-text-muted">Chưa tính được luỹ kế của năm này: thiếu số ${monthList(thieu)}.</div>` : `
            <div class="kd-chart-wrap"><canvas id="kd-bc-cum"></canvas></div>
            <div class="kd-text-sm kd-text-muted kd-mt-2">${noPrevLine ? `Không vẽ năm trước: thiếu số ${monthList(thieuTruoc)}.`
                : `So cùng tháng của hai năm tài chính, cộng dồn từ ${escapeHtml((d.months || [])[0]?.label || 'tháng đầu năm')}. Khoảng cách hai đường là mức tăng/giảm tích luỹ${
                    running ? `, trừ ${escapeHtml(running.label)}: tháng này mới có ${day} ngày, đường năm trước là cả tháng` : ''}.${
                    gapMonths(d.history).length ? ' Năm có tháng thiếu số thì đường luỹ kế dừng trước tháng đó.' : ''}`}</div>`}</div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">Tỷ trọng theo ngành hàng (thực bán)</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-nganh"></canvas></div>
                <div class="kd-text-sm kd-mt-2">${d.compare ? oldList(d.nganh_hang.map((n) => [escapeHtml(n.label), n.net, n.compare]), 'Ngành hàng', d.compare) : (d.nganh_hang || []).map((n) =>
                    `<div class="kd-flex kd-justify-between" style="padding:3px 0;"><span>${escapeHtml(n.label)}</span><b>${formatVNDShort(n.net)}</b></div>`).join('')}</div>
            </div>
            <div class="kd-card"><h3 class="kd-font-bold">Tỷ trọng các kênh (thực bán, ${thieu.length ? `thiếu ${monthList(thieu)}` : 'cả năm'})</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-kenh"></canvas></div>
                <div class="kd-text-sm kd-mt-2">${(d.channels || []).map((c) =>
                    `<div class="kd-flex kd-justify-between" style="padding:3px 0;"><span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${CH_COLORS[c.key]};margin-right:6px;"></span>${escapeHtml(c.label)}</span><b>${formatVNDShort(c.net)}</b></div>`).join('')}</div>
            </div>
        </div>

        <h4 class="kd-font-bold kd-text-sm kd-mt-2 kd-mb-2">Kết quả theo kênh (triệu đ · luôn đủ các kênh, không theo bộ lọc)</h4>
        <div class="kd-mini-grid">${miniPanels}</div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">🗺 Bản đồ doanh số toàn quốc</h3>
                <div id="kd-bc-map" class="kd-mt-2"><div class="kd-skeleton" style="height:380px;"></div></div>
                <div id="kd-bc-map-note" class="kd-text-sm kd-text-muted kd-mt-2"></div></div>
            <div class="kd-card"><h3 class="kd-font-bold kd-mb-2">Doanh số theo tỉnh <span class="kd-text-muted kd-text-sm">(34 tỉnh sau sáp nhập)</span></h3>
                <div id="kd-bc-prov"><div class="kd-skeleton" style="height:240px;"></div></div></div>
        </div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">Bán ra các kênh theo tháng</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-ch-gross"></canvas></div></div>
            <div class="kd-card"><h3 class="kd-font-bold">Trả về các kênh theo tháng</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-ch-returns"></canvas></div></div>
        </div>

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">Top khách hàng (thực bán)</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-topkh"></canvas></div></div>
            <div class="kd-card"><h3 class="kd-font-bold kd-mb-2">Chi tiết top 20 khách</h3>
                ${pagedTable({
                    columns: [
                        { key: 'customer_name', label: 'Khách', render: (r) => customerName(r.customer_name, r.route, r.old_only) },
                        { key: 'net', label: 'Thực bán', render: (r) => formatVNDShort(r.net) },
                        { key: 'share_pct', label: '%', render: (r) => percent(r.share_pct) },
                        ...(d.compare ? [{ key: 'compare', label: lien(growthLabel(d.compare)), render: (r) => growthCell(r.compare, { oldOnly: r.old_only && !insideOld(d.compare, d.history) }) }] : []),
                    ], rows: d.top_customers || [], key: ['top-customers', d.fiscal_year, d.channel],
                })}</div>
        </div>${refCustomers(d)}

        <div class="kd-grid-2 kd-mt-2">
            <div class="kd-card"><h3 class="kd-font-bold">Tỷ trọng doanh số theo sản phẩm TOP 10</h3>
                <div class="kd-chart-wrap"><canvas id="kd-bc-topsp"></canvas></div>
                <div class="kd-text-sm kd-mt-2">${d.compare ? oldList(d.top_products_revenue.map((p, i) => [spMau(i) + escapeHtml(spTen(p)) + oldItemTag(p), p.net, p.compare, p.old_only && !insideOld(d.compare, d.history)]), 'Mã hàng', d.compare)
                    : (d.top_products_revenue || []).map((p, i) =>
                    `<div class="kd-flex kd-justify-between" style="padding:2px 0;"><span>${spMau(i)}${escapeHtml(spTen(p))}${oldItemTag(p)}</span><b>${formatVNDShort(p.net)}</b></div>`).join('')}</div>
            </div>
            <div>
                <div class="kd-card"><h3 class="kd-font-bold">10 SP bán số lượng nhiều nhất${d.qty_unit ? ` (${escapeHtml(d.qty_unit)})` : ''}</h3>
                    <div class="kd-chart-wrap"><canvas id="kd-bc-spqty"></canvas></div></div>
                <div class="kd-card kd-mt-2"><h3 class="kd-font-bold">10 SP đóng góp doanh thu lớn nhất (triệu đ)</h3>
                    <div class="kd-chart-wrap"><canvas id="kd-bc-sprev"></canvas></div></div>
            </div>
        </div>${sourceNote(d.history)}
    `;
}

// ═══ Bản đồ doanh số theo tỉnh (nguồn: pkd.api.geo.get_province_sales) ═══
async function renderProvinceBlock(p) {
    const mapEl = document.getElementById('kd-bc-map');
    const tblEl = document.getElementById('kd-bc-prov');
    const noteEl = document.getElementById('kd-bc-map-note');
    if (!mapEl || !tblEl) return;
    if (p && p.__err) {
        tblEl.innerHTML = '';
        showError(mapEl, p.__err, loadBusinessReport, 'Không tải được doanh số theo tỉnh');
        return;
    }
    const rows = p.provinces || [];
    tblEl.innerHTML = pagedTable({
        columns: [
            { key: 'province', label: 'Tỉnh/TP', render: (r) => escapeHtml(r.province) },
            { key: 'net', label: 'Thực bán', render: (r) => formatVNDShort(r.net) },
            { key: 'share_pct', label: '%', render: (r) => percent(r.share_pct) },
            { key: 'buyers', label: 'Khách', render: (r) => (r.buyers == null ? '—' : formatNumber(r.buyers)) },
            ...(p.compare ? [{ key: 'compare', label: lien(growthLabel(p.compare)), render: (r) => growthCell(r.compare) }] : []),
        ], rows,
        emptyMessage: 'Chưa có doanh số trong kỳ', key: ['provinces', p.fiscal_year, p.channel],
    }) + (rows.some((r) => r.buyers === null) ? '<div class="kd-text-sm kd-text-muted kd-mt-2">Số khách chỉ đếm được khi cả năm nằm trên ERPNext.</div>' : '');
    const srcLabel = p.source === 'customer'
        ? 'tỉnh trong hồ sơ khách (hoá đơn trên ERPNext chưa có cột tỉnh)' : 'cột tỉnh trên hoá đơn';
    // Số hệ thống cũ gộp theo tỉnh đã ghi ở khách trong file cũ, không theo cột tỉnh của hoá đơn.
    const h = p.history, allOld = h?.cur && p.period.end.slice(0, 7) <= h.cutover;
    const source = allOld ? 'tỉnh ghi ở khách trong hệ thống cũ' : `${srcLabel}${h?.cur ? '; phần của hệ thống cũ theo tỉnh ghi ở khách' : ''}`;
    const cu = (p.unmatched || []).find((u) => u.raw === '(số hệ thống cũ, không rõ tỉnh)');   // không phải lỗi nhập trên ERPNext
    const um = (p.unmatched || []).filter((u) => u !== cu);
    const umNet = um.reduce((s, u) => s + (u.net || 0), 0);
    noteEl.innerHTML = `Nguồn tỉnh: ${source} · doanh số chưa VAT · gộp theo <b>34 tỉnh/TP sau sáp nhập 07/2025</b> (ranh giới hiển thị là 63 tỉnh cũ, các phần cùng tỉnh mới tô cùng màu).`
        + (um.length ? `<br>⚠ ${um.length} giá trị tỉnh không nhận diện được (${formatVNDShort(umNet)}): ${um.slice(0, 5).map((u) => escapeHtml(u.raw)).join(', ')}${um.length > 5 ? '…' : ''} — chuẩn hoá lại dữ liệu nhập.` : '')
        + (cu ? `<br>${formatVNDShort(cu.net)} của hệ thống cũ không ghi tỉnh.` : '');
    try {
        await renderVnMap(mapEl, rows);
    } catch (err) {
        mapEl.innerHTML = `<div class="kd-text-muted kd-text-sm">Không vẽ được bản đồ: ${escapeHtml(err.message)}</div>`;
    }
}

async function renderBusinessCharts(d) {
    const Chart = await loadChartLib();
    bcCharts.destroy();
    const M = (v) => Math.round((v || 0) / 1e6) || 0;   // || 0: bỏ "-0"
    // Để trống tháng thiếu số và tháng chưa tới, để đường luỹ kế dừng ở tháng này chứ không chạy ngang tới cuối năm.
    const thieu = gapMonths(d.history);
    const blank = (m, v) => !v && (thieu.includes(m.key) || later(d, m.key)), Mt = (m, v) => (blank(m, v) ? null : M(v));
    const labels = (d.months || []).map((m) => m.label);
    const money = (ctx) => `${ctx.dataset.label}: ${formatVNDShort(ctx.parsed.y * 1e6)}`;
    const commonBar = {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } }, tooltip: { callbacks: { label: money } } },
        scales: { y: { ticks: { callback: (v) => formatNumber(v) } } },
    };

    // Chuỗi FY trước align theo THỨ TỰ tháng (index) — độ dài có thể lệch (FY 13 bucket).
    const prevMonths = ((d.prev || {}).months) || [];
    const prevLabel = (d.prev || {}).fiscal_year || 'năm trước';
    const prevNet = labels.map((_, i) =>
        prevMonths[i] ? Mt(prevMonths[i], (prevMonths[i].gross || 0) + (prevMonths[i].returns || 0)) : null);

    // 1) Bán ra (dương) & trả về (âm) theo tháng — 1 trục y chung + nét đứt xám
    //    "thực bán năm trước" làm mốc so sánh (màu trung tính, không tranh chấp).
    const el1 = document.getElementById('kd-bc-inout');
    if (el1) bcCharts.add(new Chart(el1, {
        type: 'bar',
        data: { labels, datasets: [
            { label: 'Bán ra', data: (d.months || []).map((m) => Mt(m, m.gross)), backgroundColor: '#10b981', borderRadius: 4, order: 2 },
            { label: 'Trả về', data: (d.months || []).map((m) => Mt(m, m.returns)), backgroundColor: '#ef4444', borderRadius: 4, order: 2 },
            { type: 'line', label: `Thực bán ${prevLabel}`, data: prevNet, borderColor: '#94a3b8',
              backgroundColor: 'transparent', borderDash: [6, 4], pointRadius: 2, tension: 0.25, spanGaps: true, order: 1 },
        ] },
        options: commonBar,
    }));

    // 1b) Luỹ kế thực bán năm nay vs năm trước (2 đường, cùng index tháng).
    //     Luỹ kế chỉ có nghĩa khi mọi tháng tính từ đầu năm đều đủ số: gặp tháng thiếu số hay chưa tới thì đường dừng ở đó.
    //     Cộng số đồng rồi mới làm tròn, để điểm cuối bằng ô Thực bán.
    const cum = (months) => { let s = 0; return months.map((m) => { const v = (m.gross || 0) + (m.returns || 0); s = s == null || blank(m, v) ? null : s + v; return s == null ? null : M(s); }); };
    const cumCur = cum(d.months || []);
    const cumPrevAll = cum(prevMonths);
    const cumPrev = labels.map((_, i) => (cumPrevAll[i] != null ? cumPrevAll[i] : null));
    const elc = document.getElementById('kd-bc-cum');
    if (elc) bcCharts.add(new Chart(elc, {
        type: 'line',
        data: { labels, datasets: [
            { label: `Luỹ kế ${d.fiscal_year}`, data: cumCur, borderColor: '#3b82f6',
              backgroundColor: 'rgba(59,130,246,.08)', fill: true, tension: 0.25, pointRadius: 2 },
            ...(d.history && cumPrev.every((v) => v == null) ? [] : [{ label: `Luỹ kế ${prevLabel}`, data: cumPrev, borderColor: '#94a3b8',
              backgroundColor: 'transparent', borderDash: [6, 4], tension: 0.25, pointRadius: 2, spanGaps: true }]),
        ] },
        options: commonBar,
    }));

    // 2) Donut ngành hàng (2 lát; ngành bị trả nhiều hơn bán thì không có lát, bảng cạnh ghi số âm).
    const el2 = document.getElementById('kd-bc-nganh');
    if (el2) bcCharts.add(new Chart(el2, {
        type: 'doughnut',
        data: { labels: (d.nganh_hang || []).map((n) => n.label),
            datasets: [{ data: (d.nganh_hang || []).map((n) => Math.max(0, n.net || 0)), backgroundColor: ['#f59e0b', '#10b981'], borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                tooltip: { callbacks: { label: (c) => { const n = (d.nganh_hang || [])[c.dataIndex]; return `${c.label}: ${formatVNDShort(n ? n.net : c.parsed)}`; } } } } },
    }));

    // 3) Donut tỷ trọng kênh (net) — màu theo thực thể kênh.
    const el3 = document.getElementById('kd-bc-kenh');
    if (el3) bcCharts.add(new Chart(el3, {
        type: 'doughnut',
        data: { labels: (d.channels || []).map((c) => c.label),
            datasets: [{ data: (d.channels || []).map((c) => Math.max(0, c.net || 0)),
                backgroundColor: (d.channels || []).map((c) => CH_COLORS[c.key] || '#64748b'), borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                tooltip: { callbacks: { label: (c) => `${c.label}: ${formatVNDShort(c.parsed)}` } } } },
    }));

    // 4+5) Grouped bar bán ra / trả về các kênh theo tháng — cùng map màu kênh.
    const cm = d.channel_months || {};
    const chDatasets = (src) => (d.channels || []).map((c) => ({
        label: c.label,
        data: ((src || {})[c.key] || []).map((v, i) => (d.months[i] ? Mt(d.months[i], v) : M(v))),
        backgroundColor: CH_COLORS[c.key] || '#64748b',
        borderRadius: 3,
    }));
    const el4 = document.getElementById('kd-bc-ch-gross');
    if (el4) bcCharts.add(new Chart(el4, { type: 'bar', data: { labels: cm.labels || labels, datasets: chDatasets(cm.gross) }, options: commonBar }));
    const el5 = document.getElementById('kd-bc-ch-returns');
    if (el5) bcCharts.add(new Chart(el5, { type: 'bar', data: { labels: cm.labels || labels, datasets: chDatasets(cm.returns) }, options: commonBar }));

    // 6) Donut top 10 khách (bảng 20 khách bên cạnh là secondary encoding).
    const kh = (d.top_customers || []).slice(0, 10);
    const el6 = document.getElementById('kd-bc-topkh');
    if (el6) bcCharts.add(new Chart(el6, {
        type: 'doughnut',
        data: { labels: kh.map((r) => r.customer_name),
            datasets: [{ data: kh.map((r) => Math.max(0, r.net || 0)), backgroundColor: TOP10, borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } },
                tooltip: { callbacks: { label: (c) => `${c.label}: ${formatVNDShort(c.parsed)}` } } } },
    }));

    // 7) Donut top 10 sản phẩm theo doanh thu.
    const sp = d.top_products_revenue || [];
    const el7 = document.getElementById('kd-bc-topsp');
    if (el7) bcCharts.add(new Chart(el7, {
        type: 'doughnut',
        data: { labels: sp.map(spTen),
            datasets: [{ data: sp.map((r) => Math.max(0, r.net || 0)), backgroundColor: TOP10, borderWidth: 2, borderColor: '#fff' }] },
        options: { responsive: true, maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } },
                tooltip: { callbacks: { label: (c) => `${sp[c.dataIndex]?.item_name || c.label}: ${formatVNDShort(c.parsed)}` } } } },
    }));

    // 8+9) Bar ngang top SP: số lượng + doanh thu (1 series → không cần legend).
    const hbar = (el, rows, fmt) => ({
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: fmt } } },
        scales: { x: { ticks: { callback: (v) => formatNumber(v) } }, y: nameAxis(el, rows.length) },
    });
    const q = d.top_products_qty || [];
    const el8 = document.getElementById('kd-bc-spqty');
    if (el8) bcCharts.add(new Chart(el8, {
        type: 'bar',
        data: { labels: q.map(spTen), datasets: [{ data: q.map((r) => r.qty || 0), backgroundColor: '#10b981', borderRadius: 4 }] },
        options: hbar(el8, q, (c) => `${q[c.dataIndex]?.item_name || ''}: ${formatNumber(c.parsed.x)}`),
    }));
    const el9 = document.getElementById('kd-bc-sprev');
    if (el9) bcCharts.add(new Chart(el9, {
        type: 'bar',
        data: { labels: sp.map((r) => r.item_name), datasets: [{ data: sp.map((r) => M(r.net)), backgroundColor: '#10b981', borderRadius: 4 }] },
        options: hbar(el9, sp, (c) => formatVNDShort(c.parsed.x * 1e6)),
    }));
}
