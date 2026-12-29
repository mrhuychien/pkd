// Tab "Lịch sử bán hàng" (#/lichsu): doanh số các năm tài chính, số hệ thống cũ (theo tháng, đến hết tháng mốc) ghép hoá đơn
// trên ERPNext. Cùng số với màn #/lich-su ở app bc; chữ thì theo các màn khác của /kd ("ERPNext", nhãn "hệ thống cũ"). Năm tab —
// Tổng quan · Mùa Tết
// (pkd.api.history.get_overview), Khách hàng · Sản phẩm · Tỉnh thành (pkd.api.history.get_matrix) — và ô chọn kênh; tab + kênh
// nằm trên URL (#/lichsu?t=khach&k=npp) để chia sẻ link và để nút ↻ của khung tải lại đúng chỗ.
//
// Luật hiển thị: năm / mùa / tháng ĐANG CHẠY luôn ghi "(đến dd/mm)" và không bao giờ đem so với kỳ trọn; kỳ thiếu tháng cũng
// ghi rõ thiếu gì; "—" = không so được / không có số — cả số 0 của khách, mã cũ chưa nối ở năm đã sang ERPNext: họ có thể đang
// mua dưới một tên khác, chưa biết là 0. Tháng đầu năm tài chính, tháng đầu mùa Tết và tháng mốc đều lấy từ
// phản hồi của máy chủ, không viết cứng ở đây. Khách / mã cũ chưa nối có khoá "ls:…", đổi sau mỗi lần nạp: không bao giờ nằm
// trong đường dẫn hay thuộc tính nào của trang.

import * as api from '../lib/api.js';
import { debounce, escapeHtml, formatCurrency, formatNumber } from '../lib/format.js';
import { customerHref } from '../lib/links.js';
import { kept, remember } from '../lib/kept.js';
import { calcGrowth, fmtDate, fmtMoney, fmtPct, growthClass, growthText } from '../lib/figures.js';
import { norm } from '../lib/plain.js';
import { banner } from '../components/banner.js';
import { loadChartLib, chartRegistry, CH_COLORS } from '../components/chart.js';
import { sortTable } from '../components/sort-table.js';
import { showModal, closeModal, setModalCloseHandler } from '../components/modal.js';
import { emptyState } from '../components/empty-state.js';
import { showError } from '../components/error-state.js';
import { oldTagNote } from '../components/old-figures.js';

const CHANNELS = [['', 'Tất cả'], ['npp', 'NPP'], ['mt', 'MT'], ['dulich', 'Du lịch'], ['showroom', 'Showroom'], ['khac', 'Khác']];
const CH_LABEL = Object.fromEntries(CHANNELS.slice(1));
const KIND_COLOR = { tet: '#7c3aed', traditional: '#f59e0b', other: '#64748b' };   // như khối Kinh doanh Tết (tab Tết)
const TABS = [['tong-quan', 'Tổng quan'], ['tet', 'Mùa Tết'], ['khach', 'Khách hàng'], ['hang', 'Sản phẩm'], ['tinh', 'Tỉnh thành']];
const MONEY = [['sales', 'Bán ra'], ['net', 'Thực bán']];
/** Mã khách đang dùng; khách cũ chưa nối (khoá "ls:…") → ''. */
const liveId = (r) => (String(r.customer_id ?? '').startsWith('ls:') ? '' : r.customer_id);
// Ba bảng "× năm tài chính": of = tên dòng, id = mã tìm kèm tên, m = các số đo (số đầu là mặc định), one = từ đếm dòng.
const DIMS = {
    khach: { of: (r) => r.customer || liveId(r) || '(không rõ)', id: liveId, m: MONEY,
        col: 'Khách', one: 'khách', by: 'khách hàng', find: 'Tên hoặc mã khách' },
    hang: { of: (r) => r.item_name || r.item_code || '(không rõ)', id: (r) => r.item_code, m: [['qty', 'Hộp'], ...MONEY],
        col: 'Sản phẩm', one: 'mã', by: 'mã hàng', find: 'Tên hoặc mã hàng' },
    tinh: { of: (r) => r.province || 'Khác', id: () => '', m: MONEY,
        col: 'Tỉnh thành', one: 'tỉnh', by: 'tỉnh thành', find: 'Tên tỉnh' },
};
const KINDS = [['', 'Tất cả'], ['tet', 'Hàng Tết'], ['traditional', 'Truyền thống'], ['other', 'Khác']];
const WIDE = '(min-width: 768px)';    // từ bề rộng này biểu đồ là cột đứng; hẹp hơn là thanh ngang (đọc được nhãn mười năm)
const XWIDE = '(min-width: 992px)';   // từ bề rộng này bảng thêm các năm cũ hơn và cột Tổng
// Tỷ trọng tháng: MỘT màu xanh, nhạt → đậm (các bậc tối dần đều), không đổi theo mùa; 0 → 1 = 0% → tỷ trọng cao nhất trên lưới.
const RAMP = ['#eff6ff', '#c6dcfe', '#99c0fc', '#68a2f8', '#4183ee', '#2866d3', '#1f4da3', '#17326f'];
const FONT = 'Inter, sans-serif';
// Nơi nạp số, đặt mốc và công tắc "Dùng trong báo cáo": cổng Báo cáo của app bc, chỉ quản trị vào được.
const IMPORT_URL = '/bc#/nap-lich-su';
const importLink = (cls, text) => `<a class="${cls}" href="${IMPORT_URL}" target="_blank" rel="noopener">${text}</a>`;
// Vì sao chưa có số (meta.reason): [câu báo, câu thêm cho người không phải quản trị, câu thêm cho quản trị].
const REASONS = {
    chua_cai_bc: ['Hệ thống này chưa cài phần mềm Báo cáo (bc). Số của hệ thống cũ nạp ở đó.', 'Nhờ quản trị cài giúp.'],
    bc_cu: ['Phần mềm Báo cáo (bc) trên máy chủ là bản cũ, chưa có cổng cho Phòng Kinh doanh.', 'Nhờ quản trị cập nhật giúp.',
        'Cập nhật bc rồi khởi động lại máy chủ.'],
    chua_migrate: ['Phần mềm Báo cáo (bc) chưa cập nhật xong.', 'Nhờ quản trị cập nhật giúp.', 'Chạy bench migrate rồi khởi động lại máy chủ.'],
    chua_nap: ['Chưa nạp số bán hàng của hệ thống cũ. Nạp một lần ở cổng Báo cáo, xong là tab này và các báo cáo của Phòng Kinh doanh '
        + 'có số ngay.', 'Nhờ quản trị nạp giúp.'],
    chua_co_moc: ['Đã nạp số nhưng chưa đặt tháng mốc (tháng cuối cùng lấy số hệ thống cũ).', 'Nhờ quản trị đặt giúp.'],
    moc_som: ['Đã nạp số nhưng tháng mốc đang đặt trước mọi tháng có số.', 'Nhờ quản trị đặt lại giúp.'],   // chỉ có ở đây: 0 năm
};
const READ_ERROR = `Không đọc được số của hệ thống cũ. ${window.PKD_CONTEXT?.isAdmin ? 'Xem Error Log.' : 'Báo quản trị xem giúp.'}`;   // reason "loi"

const charts = chartRegistry();
let redraw = null;   // vẽ lại lượt mở màn hiện tại (từ phản hồi đã tải) khi bề rộng qua ngưỡng: xoay máy, kéo cửa sổ
[WIDE, XWIDE].forEach((mq) => matchMedia(mq).addEventListener?.('change', () => redraw?.()));   // ?.: Safari trước bản 14 chưa có
let lastUi = null;   // bộ lọc các bảng của lượt mở màn trước — chỉ dùng lại khi bấm ↻ (mở màn lại từ menu thì về mặc định, Quay lại thì có lib/kept.js)
let opens = 0;       // số thứ tự lượt mở màn: khung có thể gọi render hai lần liền nhau, chỉ lượt cuối được vẽ
let refreshes = 0;   // số lần bấm ↻ ở màn này chưa tới lượt vẽ: khung báo kd:refresh TRƯỚC khi gọi lại render
const onRoute = () => /^#\/lichsu(\?|$)/.test(location.hash);
window.addEventListener('kd:refresh', () => { if (onRoute()) refreshes++; });

// ─── Chữ và số ───────────────────────────────────────────────────────────────
const dash = '<span class="kd-text-muted">—</span>';
const has = (v) => v !== null && v !== undefined;
const money = (v) => `<span title="${formatCurrency(v)}">${fmtMoney(v)}</span>`;
const grow = (v) => `<span class="${growthClass(v)}">${growthText(v)}</span>`;
/** Chữ nhỏ dưới một con số / một nhãn; nhiều vế thì mỗi vế một dòng: "đến 15/12," / "thiếu T5". */
function sub(...parts) {
    const text = parts.filter(Boolean).map((x) => escapeHtml(x));
    return text.length ? `<span class="kd-ls-sub">${text.join(', <br>')}</span>` : '';
}
// Chữ thường → HTML, cụm số không bao giờ gãy dòng ở giữa: "2025–26", "(đến 15/12)", "24,6 tr", "(05–06/2026)"; dấu "·" dính
// với cụm đứng trước nó (dòng dưới không mở đầu bằng dấu ngăn).
const NUMERIC = /(\([^()\d]{0,12}\d[^()]{0,16}\)|\d[\d.,/]*(?:–\d[\d/]*)?(?:%|k\b| (?:tỷ|tr)(?!\p{L}))?)/u;
const flow = (text) => String(text).replace(/ · /g, '\u00a0· ').split(NUMERIC)
    .map((s, i) => (i % 2 ? `<span class="kd-ls-nb">${escapeHtml(s)}</span>` : escapeHtml(s))).join('');
const dm = (iso) => fmtDate(iso, true);                              // "15/12"
const monthYear = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;     // "2026-04" → "04/2026"
const tMonth = (ym) => `T${Number(ym.slice(5, 7))}`;                 // "2025-12" → "T12"
/** Tên các tháng (đã xếp tăng dần); từ ba tháng liền nhau thì ghi gộp: "T3, T4" · "T5–T10" · "T11, T3–T6". */
function tMonths(yms) {
    const runs = [];
    yms.forEach((ym) => {
        const run = runs[runs.length - 1];
        if (run && shiftYm(run[run.length - 1], 1) === ym) run.push(ym); else runs.push([ym]);
    });
    return runs.map((r) => (r.length > 2 ? `${tMonth(r[0])}–${tMonth(r[r.length - 1])}` : r.map(tMonth).join(', '))).join(', ');
}
const shortFy = (label) => String(label).replace(/^\d\d(\d\d–)/, '$1');   // "2025–26" → "25–26"; "2025" giữ nguyên

function shiftYm(ym, n) {
    const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`;
}

/** Tháng ym có ĐỦ số không: tháng hở (meta.gap — sau mốc mà ERPNext chưa bán đều) và tháng trước tháng đầu số cũ được dùng
 *  có thể vẫn mang vài hoá đơn lẻ trên ERPNext, không phải số của cả tháng. */
const isFull = (ov, ym) => ym >= ov.meta.first && !ov.meta.gap.includes(ym);

/** Tháng đầu lấy số của ERPNext: ngay sau mốc, hoặc sau tháng hở cuối cùng; null khi nó chưa có tháng nào đủ số. */
function liveFrom(ov) {
    const { cutover, gap, today } = ov.meta, ym = shiftYm(gap.length ? gap[gap.length - 1] : cutover, 1);
    return ym <= today.slice(0, 7) ? ym : null;
}

/** Vì sao một năm TC chưa trọn, mỗi lý do một vế: "đến 15/12" (đang chạy) hoặc "từ 01/2023" (số cũ bắt đầu giữa năm), rồi
 *  "thiếu T5" / "thiếu 2 tháng" (tháng hở của năm đó); trọn → []. year: dòng năm của get_overview hoặc của get_matrix (bản này
 *  không có ngày đầu / cuối năm). */
function yearMarks(ov, year) {
    if (year.complete) return [];
    const { first, gap, today } = ov.meta, y = ov.years.find((x) => x.fy === year.fy);
    const holes = y ? gap.filter((ym) => ym >= y.start.slice(0, 7) && ym <= y.end) : [];
    const marks = [
        year.running ? `đến ${dm(today)}` : (y && y.start.slice(0, 7) < first ? `từ ${monthYear(first)}` : ''),
        holes.length > 1 ? `thiếu ${holes.length} tháng` : (holes.length ? `thiếu ${tMonth(holes[0])}` : ''),
    ].filter(Boolean);
    return marks.length ? marks : ['chưa đủ tháng'];
}

/** Vì sao một mùa Tết chưa trọn, như yearMarks: "đến 15/01" · "từ 01/2023", rồi "thiếu T11, T12" (tháng hở của mùa đó);
 *  trọn → []. Mùa đã qua chỉ vì một lý do: "thiếu T11, T12" hoặc "chỉ có T1", bên nào ít tháng hơn thì ghi. */
function seasonMarks(ov, s) {
    if (s.complete) return [];
    const { first, gap, today, season_start_month: start } = ov.meta, all = [];
    let ym = `${s.tet_year - 1}-${String(start).padStart(2, '0')}`;
    for (; ym <= s.tet_date.slice(0, 7); ym = shiftYm(ym, 1)) all.push(ym);
    const holes = all.filter((x) => gap.includes(x)), missing = holes.length ? [`thiếu ${tMonths(holes)}`] : [];
    if (s.running) return [`đến ${dm(today)}`, ...missing];
    if (holes.length && all[0] < first) return [`từ ${monthYear(first)}`, ...missing];
    const have = all.filter((x) => isFull(ov, x)), lack = all.filter((x) => !isFull(ov, x));
    return [lack.length <= have.length ? `thiếu ${lack.map(tMonth).join(', ')}` : `chỉ có ${have.map(tMonth).join(', ')}`];
}

/** Năm year nằm trọn ở hệ thống cũ. Dòng cũ chưa nối (old_only): số của năm khác không đủ để đem so, năm trống là chưa biết. */
const inOld = (ov, year) => (ov.years.find((x) => x.fy === year.fy)?.end || '').slice(0, 7) <= ov.meta.cutover;
const unknown = (ov, year, r, i) => !!r.old_only && !(r.sales[i] || r.net[i] || r.qty?.[i]) && !inOld(ov, year);

/** Các lý do trong ngoặc, sau tên năm / mùa: " (đến 15/12)", " (đến 15/12, thiếu 4 tháng)" — chỉ gãy dòng giữa hai vế. */
const inParens = (marks) => (marks.length > 1 ? ` (${marks.map((x) => x.replace(/ /g, '\u00a0')).join(', ')})`
    : marks.length ? ` (${marks[0]})` : '');

/** "2026–27 (đến 15/12)"; năm trọn chỉ có tên. */
const yearName = (ov, y) => y.label + inParens(yearMarks(ov, y));

/** Năm TC trọn mới nhất (null khi chưa có năm nào trọn). */
const lastFull = (years) => years.filter((y) => y.complete).pop() || null;

function yearCell(ov, y) {
    return `<b>${escapeHtml(y.label)}</b>${sub(...yearMarks(ov, y))}`;
}

/** Bảng ngắn theo thời gian (đã xếp mới nhất trước): tiêu đề không có nút sắp xếp, đỡ chật trên điện thoại. */
const fixed = (columns) => columns.map((c) => ({ ...c, sortable: false }));

function card(id, title, side, inner) {
    return `<div class="kd-card" id="${id}"><div class="kd-ls-head"><h3 class="kd-ls-title">${title}</h3>
        ${side ? `<div class="kd-ls-side">${side}</div>` : ''}</div>${inner}</div>`;
}

/** Thẻ số: nhãn, con số lớn, các dòng phụ [nhãn, HTML đã dựng]. */
function stat({ label, icon, value, rows }) {
    return `<div class="kd-kpi-card kd-ls-stat"><div class="kd-kpi-label"><span>${icon}</span>${escapeHtml(label)}</div>
        <div class="kd-kpi-value">${value}</div>
        <div class="kd-ls-stat-rows">${rows.map(([l, v]) => `<div class="kd-ls-stat-row"><span>${escapeHtml(l)}</span><b>${v}</b></div>`).join('')}</div>
    </div>`;
}

const ofChannel = (k) => (k ? ` — kênh ${CH_LABEL[k]}` : '');

// ─── Biểu đồ bán ra từng năm tài chính (chồng theo kênh / theo nhóm hàng) ────
/** Khung biểu đồ + dòng cơ cấu của MỘT năm (thay chú giải: màu nào là gì, bao nhiêu tiền, bao nhiêu phần) + ghi chú năm nhạt.
 *  Dòng cơ cấu mở đầu bằng năm trọn mới nhất; bấm một cột / thanh thì đổi sang năm đó. */
function yearChartHtml(ov, id, what, series) {
    const tint = ov.years.filter((y) => !y.complete).map((y) => yearName(ov, y));
    const lines = Math.max(...ov.years.map((y) => yearMarks(ov, y).length + 1));   // nhãn ba dòng thì thanh ngang giãn ra
    const h = matchMedia(WIDE).matches ? 300 : ov.years.length * (lines > 2 ? 50 : 40) + 34;
    return `<div class="kd-chart-wrap" id="${id}-box" style="height:${h}px">
            <canvas id="${id}" role="img" aria-label="Biểu đồ ${escapeHtml(what)}"></canvas></div>
        <div id="${id}-mix" aria-live="polite"></div>
        <div class="kd-ls-note" id="${id}-note">${tint.length ? flow(`Màu nhạt: năm chưa đủ 12 tháng — ${tint.join(' · ')}.`) : ''}${
            series.length > 1 ? ' Bấm vào một năm trên biểu đồ để xem cơ cấu của năm đó.' : ''}</div>`;
}

function mixHtml(ov, series, i) {
    const y = ov.years[i], total = series.reduce((s, x) => s + x.data[i], 0);
    return `<div class="kd-ls-legend kd-ls-mix">
        <b>${flow(`Năm ${yearName(ov, y)}: ${fmtMoney(total)}`)}</b>
        ${series.map((x) => `<span><i style="background:${x.color}"></i>${escapeHtml(x.label)} <b>${fmtMoney(x.data[i])}</b>${
            total > 0 ? ` · ${share(x.data[i] / total * 100)}` : ''}</span>`).join('')}</div>`;
}

/** Tỷ trọng tròn số nguyên; khác 0 mà chưa tới 1% thì ghi rõ thay vì "0%". */
function share(v) {
    if (!isFinite(v)) return '—';
    return v > 0 && v < 1 ? 'dưới 1%' : fmtPct(v, 0);
}

/** series: [{label, color, data: [bán ra từng năm, thẳng hàng với ov.years]}]. root: khung chứa biểu đồ; live(): khung này còn
 *  trên màn không. */
async function drawYears(root, ov, id, series, live) {
    const mix = root.querySelector(`#${id}-mix`);
    const n = ov.years.length, split = series.length > 1;
    const full = lastFull(ov.years);
    let picked = full ? ov.years.indexOf(full) : n - 1;
    const paintMix = () => { if (split && mix) mix.innerHTML = mixHtml(ov, series, picked); };
    paintMix();   // chú giải + số có ngay cả khi thư viện biểu đồ chưa về / không về
    const Chart = await loadChartLib();
    const el = root.querySelector(`#${id}`);
    if (!live() || !el) return;
    const wide = matchMedia(WIDE).matches;
    const at = (i) => (wide ? i : n - 1 - i);   // thanh ngang: năm mới nhất trên cùng, như các bảng
    const years = ov.years.map((_y, i) => ov.years[at(i)]);
    const totals = years.map((_y, i) => series.reduce((s, x) => s + x.data[at(i)], 0));
    const val = wide ? 'y' : 'x', cat = wide ? 'x' : 'y';
    // Khe trắng 1px giữa các đoạn chồng; đoạn mỏng hơn 6px thì bỏ khe, không thì viền trắng che mất cả đoạn (năm mới chạy).
    const gap = (c) => {
        const scale = c.chart.scales[val];
        return split && scale && Math.abs(scale.getPixelForValue(c.raw || 0) - scale.getPixelForValue(0)) >= 6 ? 1 : 0;
    };
    const total = {
        id: 'lsTotal',
        afterDatasetsDraw(c) {
            const bars = c.getDatasetMeta(0).data, scale = c.scales[val], ctx = c.ctx;
            ctx.save();
            ctx.textAlign = wide ? 'center' : 'left';
            ctx.textBaseline = wide ? 'bottom' : 'middle';
            totals.forEach((t, i) => {
                if (!bars[i]) return;
                const on = split && at(i) === picked, end = scale.getPixelForValue(Math.max(0, t));
                ctx.font = `${on ? 800 : 600} 11.5px ${FONT}`;
                ctx.fillStyle = on ? '#0f172a' : '#475569';
                ctx.fillText(fmtMoney(t), wide ? bars[i].x : end + 6, wide ? end - 5 : bars[i].y);
            });
            ctx.restore();
        },
    };
    charts.add(new Chart(el, {
        type: 'bar',
        data: {
            labels: years.map((y) => [y.label, ...yearMarks(ov, y)]),   // mỗi phần một dòng
            datasets: series.map((x) => ({
                label: x.label, data: years.map((_y, i) => x.data[at(i)]), stack: 's',
                backgroundColor: years.map((y) => (y.complete ? x.color : `${x.color}59`)),
                borderColor: '#ffffff', borderWidth: gap, borderSkipped: false, borderRadius: split ? 0 : 4,
                maxBarThickness: wide ? 64 : 24,
            })),
        },
        options: {
            indexAxis: cat, maintainAspectRatio: false, animation: false, layout: { padding: wide ? { top: 20 } : { right: 58 } },
            interaction: { mode: 'index', axis: cat, intersect: false },
            onClick: (_e, els, c) => {
                if (!split || !els.length) return;
                picked = at(els[0].index);
                paintMix();
                c.update('none');
            },
            plugins: { legend: { display: false }, tooltip: {
                titleFont: { family: FONT }, bodyFont: { family: FONT }, footerFont: { family: FONT },
                filter: (it) => !!it.raw,
                callbacks: {
                    title: (items) => { const y = years[items[0]?.dataIndex]; return y ? `Năm ${yearName(ov, y)}` : ''; },
                    label: (c) => `${c.dataset.label}: ${fmtMoney(c.raw)}`,
                    footer: (items) => (split && items.length ? `Tổng: ${fmtMoney(totals[items[0].dataIndex])}` : ''),
                } } },
            scales: {
                [cat]: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, color: '#475569', font: { family: FONT, size: 11 } } },
                [val]: { stacked: true, beginAtZero: true, suggestedMax: 1000000, border: { display: false }, grid: { color: '#e2e8f0', drawBorder: false },
                    ticks: { maxTicksLimit: wide ? 6 : 4, color: '#475569', font: { family: FONT, size: 10.5 }, callback: (v) => fmtMoney(v) } },
            },
        },
        plugins: [total],
    }));
}

// ─── Tổng quan ───────────────────────────────────────────────────────────────
function kpisHtml(ov) {
    const { years, seasons, months, meta } = ov;
    const toDay = `đến ${dm(meta.today)}`;
    // Năm trọn mới nhất; năm đang chạy là một dòng riêng, không so với năm trọn.
    const full = years.filter((y) => y.complete), y1 = full[full.length - 1], y0 = full[0];
    const run = years.find((y) => y.running);
    const before = y1 && years.find((y) => y.fy === y1.fy - 1);
    const year = stat({
        label: 'Năm trọn gần nhất', icon: '💰', value: y1 ? money(y1.sales) : '—',
        rows: [
            ...(y1 ? [['Bán ra năm', escapeHtml(y1.label)], [before ? `So ${before.label}` : 'Tăng trưởng', grow(y1.growth_pct)]]
                : [['Chưa có năm nào đủ 12 tháng', '']]),
            ...(run ? [[shortFy(run.label) + inParens(yearMarks(ov, run)), money(run.sales)]] : []),
        ],
    });
    const done = seasons.filter((s) => s.complete), s1 = done[done.length - 1], sRun = seasons.find((s) => s.running);
    const s0 = s1 && has(s1.growth_pct) && done[done.length - 2];
    const season = stat({
        label: 'Mùa Tết gần nhất', icon: '🧧', value: s1 ? money(s1.sales) : '—',
        rows: [
            ...(s1 ? [['Bán ra hàng Tết', String(s1.tet_year)], [`So ${s1.tet_year - 1}`, grow(s1.growth_pct)]]
                : [['Chưa có mùa nào trọn', '']]),
            // Tết rơi vào tháng 1 thì mùa ngắn hơn một tháng: phần trăm ở trên không phải của hai mùa dài bằng nhau.
            ...(s0 && s0.months.length !== s1.months.length
                ? [['Mùa dài', `${s1.months.length} tháng (${s0.tet_year}: ${s0.months.length})`]] : []),
            ...(sRun ? [[sRun.tet_year + inParens(seasonMarks(ov, sRun)), money(sRun.sales)]] : []),
        ],
    });
    // Tăng trưởng kép giữa năm trọn ĐẦU và năm trọn CUỐI: (cuối / đầu)^(1 / số năm) − 1.
    const n = y1 && y0 ? y1.fy - y0.fy : 0;
    const avg = n > 0 && y0.sales > 0 && y1.sales > 0 ? Math.round(((y1.sales / y0.sales) ** (1 / n) - 1) * 1000) / 10 : null;
    const pace = stat({
        label: 'Tăng trưởng bình quân/năm', icon: '📈', value: has(avg) ? grow(avg) : '—',
        rows: n > 0 ? [[`Bán ra ${y0.label}`, money(y0.sales)], [`Bán ra ${y1.label}`, money(y1.sales)]]
            : [['Cần ít nhất hai năm đủ 12 tháng', '']],
    });
    const top = months.reduce((a, m) => (m.sales > (a?.sales || 0) ? m : a), null);
    const topFy = top && years.find((y) => y.fy === top.fy);
    const peak = stat({
        label: 'Tháng cao nhất', icon: '🏆', value: top ? money(top.sales) : '—',
        rows: top ? [['Bán ra tháng', monthYear(top.period) + (top.partial ? ` (${toDay})` : '')],
            ['Thuộc năm', escapeHtml(topFy?.label || '')]] : [],
    });
    return `<div class="kd-ls-kpis" id="kd-ls-kpi">${year}${season}${pace}${peak}</div>`;
}

function yearTableHtml(ov) {
    return sortTable({
        pageSize: 20, rows: ov.years.slice().reverse(),
        columns: fixed([
            { key: 'fy', label: 'Năm TC', align: 'left', render: (y) => yearCell(ov, y) },
            { key: 'sales', label: 'Bán ra', render: (y) => money(y.sales) },
            { key: 'returns', label: 'Trả về', render: (y) => money(y.returns) },
            { key: 'net', label: 'Thực bán', render: (y) => money(y.net) },
            { key: 'return_rate', label: 'Tỷ lệ trả', render: (y) => (has(y.return_rate) ? fmtPct(y.return_rate) : dash) },
            { key: 'growth_pct', label: 'Tăng trưởng\n(bán\u00a0ra)', render: (y) => grow(y.growth_pct) },
        ]),
    });
}

/** Màu của bậc t ∈ [0, 1] trên thang RAMP (nội suy thẳng giữa hai bậc kề). */
function rampColor(t) {
    const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x));
    const rgb = (h) => [1, 3, 5].map((p) => parseInt(h.slice(p, p + 2), 16));
    const a = rgb(RAMP[i]), b = rgb(RAMP[i + 1]);
    return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * (x - i))).join(',')})`;
}

/** Số của từng ô lưới tháng: {m, y, pct} — pct chỉ tính cho năm trọn (năm chưa trọn thì "cả năm" chưa có để chia). */
function heatCells(ov) {
    const year = new Map(ov.years.map((y) => [y.fy, y]));
    return new Map(ov.months.map((m) => {
        const y = year.get(m.fy);
        return [m.period, { m, y, pct: y.complete ? (y.sales > 0 ? m.sales / y.sales * 100 : 0) : null }];
    }));
}

function heatLine(ov, c) {
    const moc = c.m.partial ? ` (đến ${dm(ov.meta.today)})` : (isFull(ov, c.m.period) ? '' : ' (vài hoá đơn lẻ)');
    return `${tMonth(c.m.period)}${moc} · năm ${yearName(ov, c.y)}: ${has(c.pct) ? `${share(c.pct)} · ${fmtMoney(c.m.sales)}`
        : `${fmtMoney(c.m.sales)} · năm chưa trọn nên chưa tính tỷ trọng`}`;
}

/** Ô mở đầu: tháng cao nhất của năm trọn mới nhất (chưa có năm trọn: tháng cao nhất). */
function heatStart(ov, cells) {
    const full = lastFull(ov.years);
    return [...cells.values()].filter((c) => !full || c.y.fy === full.fy).reduce((a, c) => (!a || c.m.sales > a.m.sales ? c : a), null);
}

function heatHtml(ov, cells) {
    const max = Math.max(0, ...[...cells.values()].map((c) => c.pct || 0));
    const first = ov.meta.fy_start_month, pick = heatStart(ov, cells);
    const cols = Array.from({ length: 12 }, (_x, i) => (first - 1 + i) % 12 + 1);
    const cell = (y, i) => {
        const c = cells.get(shiftYm(y.start.slice(0, 7), i));
        if (!c) return '<td></td>';
        const on = c === pick;
        const look = has(c.pct) ? `style="background:${rampColor(max ? c.pct / max : 0)}"` : '';
        return `<td><button type="button" class="kd-ls-cell${has(c.pct) ? '' : ' kd-ls-cell-part'}" data-ls-cell="${c.m.period}" ${look}
            tabindex="${on ? 0 : -1}" aria-pressed="${on}" aria-label="${escapeHtml(`Tháng ${monthYear(c.m.period)}, năm ${yearName(ov, y)}: `
            + (has(c.pct) ? `${share(c.pct)} bán ra cả năm, ${fmtMoney(c.m.sales)}` : `${fmtMoney(c.m.sales)}, chưa tính tỷ trọng`))}"></button></td>`;
    };
    const rows = ov.years.slice().reverse().map((y) => `<tr><th scope="row">${escapeHtml(shortFy(y.label))}</th>${
        cols.map((_m, i) => cell(y, i)).join('')}</tr>`).join('');
    const list = [...cells.values()], part = list.some((c) => !has(c.pct)), scale = list.some((c) => has(c.pct));
    return `<table class="kd-ls-heat"><thead><tr><th scope="col">Năm</th>${cols.map((m) => `<th scope="col">T${m}</th>`).join('')}</tr></thead>
            <tbody>${rows}</tbody></table>
        <div class="kd-ls-heat-line" id="kd-ls-heat-line" aria-live="polite">${pick ? flow(heatLine(ov, pick)) : ''}</div>
        <div class="kd-ls-legend kd-ls-heat-key">
            ${scale ? `<span class="kd-ls-scale">Nhạt = ít (0%) <i style="background:linear-gradient(90deg, ${RAMP.join(', ')})"></i>
                đậm = nhiều (${share(max)})</span>` : ''}
            ${part ? '<span><i class="kd-ls-cell-part"></i>Năm chưa trọn: chỉ có số tiền</span>' : ''}
        </div>
        <div class="kd-ls-note">Bấm vào một ô để xem tháng, năm, tỷ trọng và số tiền. Ô trống: chưa có số.</div>`;
}

/** Bấm một ô → dòng dưới lưới ghi tháng · năm · tỷ trọng · số tiền (không thông tin nào chỉ hiện khi rê chuột). Bàn phím:
 *  cả lưới là một điểm dừng Tab, bốn phím mũi tên đi từng ô (bỏ qua ô chưa có số). */
function bindHeat(root, ov, cells) {
    const grid = root.querySelector('.kd-ls-heat'), line = root.querySelector('#kd-ls-heat-line');
    if (!grid) return;
    const pick = (btn) => {
        grid.querySelectorAll('.kd-ls-cell[aria-pressed="true"]').forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.tabIndex = -1; });
        btn.setAttribute('aria-pressed', 'true');
        btn.tabIndex = 0;
        line.innerHTML = flow(heatLine(ov, cells.get(btn.dataset.lsCell)));
    };
    grid.addEventListener('click', (e) => { const btn = e.target.closest('.kd-ls-cell'); if (btn) pick(btn); });
    grid.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
        const td = e.target.closest('td');
        if (!step || !td) return;
        e.preventDefault();
        const rows = grid.tBodies[0].rows;
        let r = td.parentElement.sectionRowIndex + step[0], c = td.cellIndex + step[1];
        while (rows[r]?.cells[c] && !rows[r].cells[c].querySelector('.kd-ls-cell')) { r += step[0]; c += step[1]; }
        const btn = rows[r]?.cells[c]?.querySelector('.kd-ls-cell');
        if (btn) { pick(btn); btn.focus(); }
    });
}

function channelSeries(ov, k) {
    if (!k && ov.years.every((y) => y.by_channel)) {
        return CHANNELS.slice(1).map(([key, label]) => ({ label, color: CH_COLORS[key], data: ov.years.map((y) => y.by_channel[key] || 0) }));
    }
    return [{ label: 'Bán ra', color: CH_COLORS[k] || CH_COLORS.npp, data: ov.years.map((y) => y.sales) }];
}

// ─── Mùa Tết ─────────────────────────────────────────────────────────────────
// Vị trí của một tháng trong mùa Tết năm Y, tính từ tháng 1 năm Y−1: T11 = 11, T12 = 12, T1 = 13, T2 = 14 — nên vị trí tháng
// đầu mùa chính là meta.season_start_month.
const seasonPos = (s, ym) => (Number(ym.slice(0, 4)) - s.tet_year + 1) * 12 + Number(ym.slice(5, 7));
const posName = (p) => `T${(p - 1) % 12 + 1}`;

/** Bảng mùa Tết. Cột "hết T…": mọi tháng của mùa trừ tháng cuối cùng (hết tháng cuối = cột Cả mùa). */
function seasonTableHtml(ov) {
    const { seasons, meta } = ov;
    const pos = [...new Set(seasons.flatMap((s) => s.months.map((m) => seasonPos(s, m.period))))].sort((a, b) => a - b);
    const start = meta.season_start_month, toDay = `đến ${dm(meta.today)}`, now = meta.today.slice(0, 7);
    const full = (s) => s.months.filter((m) => isFull(ov, m.period));
    const cum = (s, p) => {   // luỹ kế "hết T…" chỉ có nghĩa khi MỌI tháng từ đầu mùa tới tháng đó đủ số
        const den = full(s).filter((m) => seasonPos(s, m.period) <= p);
        return den.length === p - start + 1 ? den[den.length - 1] : null;
    };
    // Trả về hàng Tết đếm 12 tháng từ tháng đầu mùa: chưa hết 12 tháng thì số còn thay đổi; tháng nào không đủ số
    // (returns_gap; phản hồi còn trong cache của bản trước thì chưa có khoá này) thì tổng thiếu phần trả của tháng đó.
    const open = (s) => seasonPos(s, now) <= start + 11, holes = (s) => s.returns_gap || [];
    return sortTable({
        pageSize: 20, rows: seasons.slice().reverse(),
        columns: fixed([
            { key: 'tet_year', label: 'Tết', align: 'left', render: (s) => `<b>Tết ${s.tet_year}</b>${sub(fmtDate(s.tet_date))}` },
            ...pos.slice(0, -1).map((p) => ({
                key: `p${p}`, label: `hết ${posName(p)}`,
                render: (s) => { const m = cum(s, p); return m ? money(m.cum) + sub(m.period === now ? toDay : '') : dash; },
            })),
            { key: 'sales', label: 'Cả mùa', render: (s) => `<b>${money(s.sales)}</b>${sub(...seasonMarks(ov, s))}` },
            { key: 'returns', label: 'Trả về', render: (s) => money(s.returns)
                + sub(open(s) ? toDay : '', holes(s).length ? `thiếu ${tMonths(holes(s))}` : '') },
            // Mùa đang chạy (hàng trả về sau Tết), mùa thiếu tháng: tỷ lệ chưa có nghĩa; tổng trả về thiếu tháng: null.
            { key: 'return_rate', label: 'Tỷ lệ trả',
                render: (s) => (s.complete && has(s.return_rate) ? fmtPct(s.return_rate) + sub(open(s) ? toDay : '') : dash) },
            { key: 'growth_pct', label: 'Tăng trưởng\n(cả mùa)', render: (s) => grow(s.growth_pct) },
        ]),
    });
}

function seasonNote(ov) {
    const done = ov.seasons.filter((s) => s.complete);
    const from = posName(ov.meta.season_start_month);
    const uneven = new Set(done.map((s) => s.months.length)).size > 1;
    return `Mùa Tết = hàng Tết bán ra từ ${from} năm trước đến hết tháng có mùng 1 Tết. Trả về = hàng Tết khách trả trong
        12 tháng kể từ ${from}.${uneven ? ` Tết rơi vào tháng 1 thì mùa ngắn hơn một tháng, nên tăng trưởng giữa hai mùa
        có phần do số tháng khác nhau.` : ''}`;
}

function kindTableHtml(ov) {
    const kind = Object.fromEntries(ov.kinds.map((x) => [x.key, x]));
    const cot = (k, m, label, show) => ({ key: `${k}_${m}`, label, render: (r) => show(kind[k][m][r.i]) });
    return sortTable({
        pageSize: 20, rows: ov.years.map((y, i) => ({ y, i })).reverse(),
        columns: fixed([
            { key: 'fy', label: 'Năm TC', align: 'left', render: (r) => yearCell(ov, r.y) },
            cot('tet', 'qty', 'Hàng Tết\n(hộp)', formatNumber),
            cot('traditional', 'qty', 'Truyền thống\n(hộp)', formatNumber),
            cot('tet', 'sales', 'Hàng Tết\n(bán ra)', money),
            cot('traditional', 'sales', 'Truyền thống\n(bán ra)', money),
            cot('other', 'sales', 'Khác\n(bán ra)', money),
        ]),
    });
}

function kindSeries(ov) {
    return ov.kinds.map((x) => ({ label: x.label, color: KIND_COLOR[x.key] || CH_COLORS.khac, data: x.sales }));
}

// ─── Khách hàng · Sản phẩm · Tỉnh thành: từng dòng × năm tài chính ───────────
/** Chọn cột: main = năm trọn mới nhất (chưa có thì năm cuối), prev = năm liền trước, later = các năm sau main (năm đang chạy,
 *  năm thiếu tháng), older = các năm cũ hơn prev (chỉ màn rộng); from = năm đầu của công tắc "có phát sinh từ …" — phải gồm cả
 *  prev, năm gốc của cột tăng trưởng: thiếu nó thì khách đã ngừng mua biến khỏi số gốc và phần trăm của dòng Tổng cao hơn thật. Tất cả là vị trí
 *  trong meta.years. */
function yearCols(years) {
    const full = lastFull(years), main = full ? years.indexOf(full) : years.length - 1;
    const prev = main > 0 && years[main - 1].fy === years[main].fy - 1 ? main - 1 : null;
    const seen = new Set([main, prev]);
    return { main, prev, from: prev ?? main, compare: !!full && prev !== null && years[prev].complete,
        later: years.map((_y, i) => i).filter((i) => i > main),
        older: years.map((_y, i) => i).filter((i) => i < main && !seen.has(i)).reverse() };
}

const measureText = (m) => ({ qty: 'Số hộp', sales: 'Bán ra', net: 'Thực bán' }[m]);
const showOf = (m) => (m === 'qty' ? formatNumber : money);
const activeFrom = (r, i) => ['sales', 'net', 'qty'].some((m) => r[m]?.slice(i).some((v) => v));

function matrixHtml(mt, dim, ui) {
    const d = DIMS[dim], years = mt.meta.years;
    const opts = (list, cur) => list.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('');
    return `<div class="kd-filter-bar kd-ls-tools">
            <label>Xem theo <select id="kd-ls-m">${opts(d.m, ui.m)}</select></label>
            ${dim === 'hang' ? `<label>Nhóm hàng <select id="kd-ls-kind">${opts(KINDS, ui.kind)}</select></label>` : ''}
            <label class="kd-ls-search">Tìm <input id="kd-ls-q" type="search" placeholder="${d.find}" autocomplete="off"
                value="${escapeHtml(ui.q)}"></label>
            <label class="kd-ls-switch"><input type="checkbox" class="kd-ls-toggle" id="kd-ls-recent"${ui.recent ? ' checked' : ''}>
                <span>${flow(`Chỉ ${d.one} có phát sinh từ năm ${years[yearCols(years).from].label}`)}</span></label>
        </div>
        <div id="kd-ls-table" data-dim="${dim}"></div>`;
}

/** Bảng + các dòng chú thích đứng ngay dưới bảng. rows: đã lọc kênh; ui: số đo, nhóm hàng, chữ tìm, công tắc. */
function matrixTable(ov, mt, dim, k, ui, rows) {
    const d = DIMS[dim], years = mt.meta.years, c = yearCols(years), show = showOf(ui.m);
    const q = norm(ui.q);
    const found = rows.filter((r) => (!ui.kind || dim !== 'hang' || r.kind === ui.kind) && (!q || r.ls_key.includes(q)));
    const list = ui.recent ? found.filter((r) => activeFrom(r, c.from)) : found;
    const hidden = found.length - list.length;
    const wide = matchMedia(XWIDE).matches;
    const head = (i) => {   // mỗi phần một dòng: "26–27" / "(đến 15/12," / "thiếu 4 tháng)"
        const marks = yearMarks(ov, years[i]);
        return shortFy(years[i].label) + (marks.length ? `\n(${marks.join(',\n')})` : '');
    };
    const col = (i) => ({ key: `y${years[i].fy}`, label: head(i), sortValue: (r) => r[ui.m][i],
        render: (r) => (unknown(ov, years[i], r, i) ? dash : show(r[ui.m][i])) });
    const delta = (r) => (c.compare && (!r.old_only || inOld(ov, years[c.main])) ? calcGrowth(r[ui.m][c.main], r[ui.m][c.prev]) : null);
    const sum = (r) => r[ui.m].reduce((a, v) => a + v, 0);
    const columns = [
        { key: 'name', label: d.col, align: 'left', sortValue: (r) => d.of(r),
            render: (r) => `<button type="button" class="kd-ls-name">${escapeHtml(d.of(r))}</button>${
                dim === 'hang' ? sub(r.item_code) : ''}${r.old_only ? ' <span class="kd-badge kd-badge-muted kd-ls-tag">hệ thống cũ</span>' : ''}` },
        col(c.main),
        ...(c.prev !== null ? [col(c.prev), { key: 'delta', label: `${shortFy(years[c.main].label)}\nso ${shortFy(years[c.prev].label)}`,
            sortValue: delta, render: (r) => grow(delta(r)) }] : []),
        ...c.later.map(col),
        ...(wide ? [...c.older.map(col), { key: 'all', label: 'Tổng', sortValue: sum, render: (r) => `<b>${show(sum(r))}</b>` }] : []),
    ];
    const all = { [ui.m]: years.map((_y, i) => list.reduce((a, r) => a + r[ui.m][i], 0)) };
    const totalRow = Object.fromEntries(columns.map((x) => [x.key, x.key === 'name' ? `Tổng ${formatNumber(list.length)} ${d.one}` : x.render(all)]));
    // Tháng đang chạy là tháng hở thì số chỉ đủ đến hết tháng meta.last.
    const until = isFull(ov, ov.meta.today.slice(0, 7)) ? fmtDate(ov.meta.today) : `hết ${monthYear(ov.meta.last)}`;
    const notes = [
        'Bấm vào một dòng để xem đủ các năm.',
        wide && `Tổng = cộng từ ${monthYear(ov.meta.first)} đến ${until}.`,
        ui.m === 'qty' && 'Số hộp đã trừ hộp khách trả.',
        list.some((r) => r.old_only) && oldTagNote(d.one),
        dim === 'khach' && k && 'Kênh ở bảng này là kênh hiện tại của khách nên tổng có thể khác tab Tổng quan (tính theo kênh lúc bán).',
        dim === 'hang' && 'Không gồm hàng đang ẩn và phần hệ thống cũ không ghi rõ mã nên tổng có thể thấp hơn tab Tổng quan.',
        dim === 'tinh' && list.some((r) => r.province === 'Khác') && '“Khác” = không xác định được tỉnh.',
    ].filter(Boolean).join(' ');
    const hiddenText = `Đang ẩn ${formatNumber(hidden)} ${d.one} không phát sinh từ năm ${years[c.from].label} đến nay `
        + `— dòng Tổng không gồm các ${d.one} này.`;
    return `${hidden ? `<div class="kd-ls-hidden" id="kd-ls-hidden">${flow(hiddenText)}</div>` : ''}
        ${sortTable({ columns, rows: list, pageSize: 15, sortKey: `y${years[c.main].fy}`, totalRow, key: [dim, k, ui.m, ui.kind, q, ui.recent],
            emptyMessage: hidden ? `Không có ${d.one} nào khớp — tắt công tắc để xem cả các năm trước` : `Không có ${d.one} nào khớp`,
            onRowClick: (r) => openRow(ov, mt, dim, ui.m, r) })}
        ${list.length ? `<div class="kd-ls-note" id="kd-ls-table-note">${flow(notes)}</div>` : ''}`;
}

/** Hộp của khung (components/modal.js) chưa có tên cho máy đọc màn hình, chưa nhận tiêu điểm bàn phím, chưa đóng bằng Esc và vẫn
 *  nằm đó khi sang màn khác. */
function openModal({ title, body, footer }) {
    const onKey = (e) => { if (e.key === 'Escape') closeModal(); };
    closeModal();   // hộp trước đóng bằng cách nào cũng gỡ hai sự kiện của nó
    const opener = document.activeElement;
    showModal({ title: escapeHtml(title), body, footer });
    document.getElementById('kd-modal-close')?.focus({ preventScroll: true });
    document.querySelector('#kd-modal-mount .kd-modal-content')?.setAttribute('aria-label', title);
    document.addEventListener('keydown', onKey);
    window.addEventListener('hashchange', closeModal);
    setModalCloseHandler(() => {
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('hashchange', closeModal);
        if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
}

/** Bấm một dòng → cả chuỗi năm của khách / mã / tỉnh đó, năm mới nhất trước. Số đang xem và tăng trưởng của nó đứng đầu, các số
 *  khác theo sau (điện thoại không phải cuộn ngang mới thấy). Tăng trưởng chỉ giữa hai năm trọn liền nhau. Khách đang dùng có
 *  thêm nút mở trang khách; khách cũ chưa nối (khoá "ls:…") thì không có trang nào để mở. */
function openRow(ov, mt, dim, m, r) {
    const d = DIMS[dim], years = mt.meta.years;
    const rows = years.map((y, i) => ({
        y, i, qty: r.qty ? r.qty[i] : null, sales: r.sales[i], returns: r.sales[i] - r.net[i], net: r.net[i],
        growth: i > 0 && y.complete && years[i - 1].complete && years[i - 1].fy === y.fy - 1 && (!r.old_only || inOld(ov, y))
            ? calcGrowth(r[m][i], r[m][i - 1]) : null,
    }));
    const label = { qty: 'Hộp', sales: 'Bán ra', returns: 'Trả về', net: 'Thực bán' };
    const others = Object.keys(label).filter((key) => key !== m && (key !== 'qty' || r.qty));
    const col = (key) => ({ key, label: label[key], render: (x) => (unknown(ov, x.y, r, x.i) ? dash : showOf(key)(x[key])) });
    const sum = (key) => showOf(key)(rows.reduce((a, x) => a + x[key], 0));
    const about = [
        ...(dim === 'khach' ? [`Kênh hiện tại: ${CH_LABEL[r.channel] || 'Khác'}`] : []),
        ...(dim === 'hang' ? [`Mã ${r.item_code}`, `Nhóm hàng: ${KINDS.find(([key]) => key && key === r.kind)?.[1] || 'Khác'}`] : []),
        ...(r.old_only ? [`hệ thống cũ: ${d.one} chưa nối với ${d.one} trên ERPNext`] : []),
    ];
    const page = dim === 'khach' && !r.old_only && liveId(r);
    openModal({
        title: d.of(r),
        footer: page ? `<a class="kd-btn-primary kd-ls-go" href="${customerHref(r.customer_id)}">Mở trang khách</a>` : '',
        body: `${about.length ? `<div class="kd-ls-about">${escapeHtml(about.join(' · '))}</div>` : ''}
            <div id="kd-ls-row-years">${sortTable({
                rows: rows.slice().reverse(), pageSize: 20, scrollButtons: false,
                columns: fixed([
                    { key: 'fy', label: 'Năm TC', align: 'left', render: (x) => yearCell(ov, x.y) },
                    col(m),
                    { key: 'growth', label: `Tăng trưởng\n(${measureText(m).toLowerCase().replace(' ', '\u00a0')})`, render: (x) => grow(x.growth) },
                    ...others.map(col),
                ]),
                totalRow: { fy: 'Tổng', ...Object.fromEntries([m, ...others].map((key) => [key, sum(key)])) },
            })}</div>`,
    });
}

// ─── Chân màn, cảnh báo ──────────────────────────────────────────────────────
/** Các tháng của phần số cũ không dùng: "06/2021", "05–06/2026" (cùng năm), "11/2009–06/2021". */
function spanText({ first: a, last: b }) {
    const from = a.slice(0, 4) === b.slice(0, 4) ? a.slice(5, 7) : monthYear(a);
    return a === b ? monthYear(a) : `${from}–${monthYear(b)}`;
}

/** Số lấy từ đâu, phần nào không cộng. Chỉ ở mục Tổng quan; mục nào cũng có dòng đầu màn nói tháng mốc. */
function footHtml(ov, k) {
    const { cutover, first, early, late } = ov.meta, live = liveFrom(ov), at = k ? ` của kênh ${CH_LABEL[k]}` : '';
    const both = ov.months.filter((m) => m.source === 'ghep').map((m) => monthYear(m.period));
    let out = `Bán ra, Trả về: trước VAT; Thực bán = Bán ra − Trả về. Đến hết ${monthYear(cutover)}: hệ thống cũ (theo tháng)`
        + `${live ? `; từ ${monthYear(live)}: hoá đơn trên ERPNext` : ''}.`;
    if (both.length) {
        out += ` ${both.length > 3 ? `${both.length} tháng` : `Tháng ${both.join(', ')}`} có hoá đơn ở cả hai hệ thống: cộng cả hai.`;
    }
    // Số cũ trước tháng hệ thống cũ bắt đầu bán đều (thường là dòng ghi sai ngày) và sau mốc: chỉ nói tới ở đây.
    const left = [early && `${fmtMoney(early.sales)} hệ thống cũ ghi trước ${monthYear(first)}`, late && `${fmtMoney(late.sales)}${
        early ? '' : ' hệ thống cũ'} ghi sau ${monthYear(cutover)} (${spanText(late)})`].filter(Boolean);
    if (left.length) out += ` Không cộng vào báo cáo: ${left.join('; ')}${at}.`;
    // Màn này xem được cả khi quản trị tắt "Dùng trong báo cáo": nói ra, không thì tưởng các báo cáo khác cũng đã có số cũ.
    const off = ov.meta.in_reports === false ? ` Số hệ thống cũ đang tắt trong các báo cáo khác${
        window.PKD_CONTEXT?.isAdmin ? ` (${importLink('kd-link', 'bật lại')})` : ''}.` : '';
    return `<div class="kd-ls-note kd-mt-3" id="kd-ls-foot">${flow(out)}${off}</div>`;
}

/** Tháng hở (meta.gap, một dải liền ngay sau mốc): báo ngay đầu màn. */
function gapHtml(ov) {
    const { gap, cutover } = ov.meta, n = gap.length;
    if (!n) return '';
    const list = n > 1 ? `${n} tháng ${monthYear(gap[0])} – ${monthYear(gap[n - 1])}` : `tháng ${monthYear(gap[0])}`;
    return `<div class="kd-ls-alert" id="kd-ls-gap">${flow(`Chưa đủ số của ${list}: số hệ thống cũ chỉ lấy đến hết ${monthYear(cutover)}, `
        + `ERPNext chưa có đủ hoá đơn của ${n > 1 ? 'các tháng' : 'tháng'} này.`)}</div>`;
}

function loadingHtml(tab) {
    const bars = (h, n) => `<div class="kd-card">${`<div class="kd-skeleton" style="height:${h}px;margin-bottom:10px"></div>`.repeat(n)}</div>`;
    if (tab !== TABS[0][0]) return bars(34, 9);
    return `<div class="kd-ls-kpis">${'<div class="kd-skeleton" style="height:118px"></div>'.repeat(4)}</div>${bars(26, 9)}`;
}

// ─── Màn ─────────────────────────────────────────────────────────────────────
export async function render({ container, query }) {
    if (!onRoute()) { refreshes = 0; return; }   // module về muộn, người dùng đã sang màn khác: khung vẫn gọi, đừng vẽ đè màn đó
    charts.destroy();
    const q = query || {}, open = ++opens;
    // Mở màn bằng nút ↻ → mọi lượt gọi của lượt mở này (cả tab mở sau đó) gửi refresh=1 để lấy số mới, bộ lọc các bảng giữ nguyên.
    const fresh = refreshes > 0;
    if (fresh) refreshes--;
    // Trạng thái của MỘT lượt mở màn: tab, kênh (cả hai trên URL; giá trị lạ thì bỏ qua), bộ lọc từng bảng, phản hồi đã tải.
    const state = {
        t: TABS.some(([key]) => key === q.t) ? q.t : TABS[0][0],
        k: CHANNELS.some(([key]) => key && key === q.k) ? q.k : '',
        ui: (fresh && lastUi) || Object.fromEntries(Object.keys(DIMS).map((dim) =>
            [dim, { m: DIMS[dim].m[0][0], kind: '', q: '', recent: true, ...kept(`filters-${dim}`) }])),
    };
    lastUi = state.ui;
    let seq = 0;   // lượt vẽ mới nhất: đổi tab / kênh nhanh thì phản hồi cũ về sau không đè màn mới

    container.innerHTML = `${banner({ title: 'Lịch sử bán hàng', subtitle: 'Doanh số các năm tài chính — hệ thống cũ và ERPNext' })}
        <div class="kd-filter-bar kd-ls-bar">
            <div class="kd-ls-tabs" role="tablist">${TABS.map(([key, label]) => `<button type="button" role="tab" class="kd-ls-tab${
                key === state.t ? ' kd-active' : ''}" data-tab="${key}" aria-selected="${key === state.t}">${label}</button>`).join('')}</div>
            <label class="kd-ls-channel">Kênh <select id="kd-ls-k">${CHANNELS.map(([key, label]) =>
                `<option value="${key}"${key === state.k ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        </div>
        <div id="kd-ls-body" role="tabpanel"></div>`;
    const bar = container.querySelector('.kd-ls-bar'), body = container.querySelector('#kd-ls-body');
    const alive = () => open === opens && body.isConnected;

    // Mỗi phản hồi tải một lần cho cả lượt mở màn (đổi tab qua lại không gọi lại); lỗi thì quên để lần bấm sau thử lại. Máy chủ
    // đọc hỏng số cũ thì trả reason "loi" chứ không báo lỗi → coi như lỗi.
    const cache = new Map();
    const once = (key, run) => {
        if (!cache.has(key)) {
            cache.set(key, run().then((r) => { if (r.meta.reason === 'loi') throw new Error(READ_ERROR); return r; })
                .catch((e) => { cache.delete(key); throw e; }));
        }
        return cache.get(key);
    };
    const refresh = fresh ? 1 : undefined;
    const overview = (k) => once(`tq|${k}`, () => api.history.overview(k, refresh));
    // Bảng khách tải MỘT lần không lọc, đổi kênh lọc tại chỗ theo kênh của dòng; dòng mã hàng / tỉnh không mang kênh → tải theo kênh.
    const matrix = (dim, k) => {
        const ch = dim === 'khach' ? '' : k;
        return once(`${dim}|${ch}`, () => api.history.matrix(dim, ch, refresh).then((mt) => {   // chữ để tìm dựng một lần: gõ
            const d = DIMS[dim];                                                                // tìm khỏi bỏ dấu lại từng dòng
            (mt.rows || []).forEach((r) => { r.ls_key = norm(`${d.of(r)} ${d.id(r)}`); });
            return mt;
        }));
    };

    function syncUrl() {
        if (!onRoute()) return;   // đã sang màn khác
        const qs = new URLSearchParams();
        if (state.t !== TABS[0][0]) qs.set('t', state.t);
        if (state.k) qs.set('k', state.k);
        const s = qs.toString();
        window.history.replaceState(window.history.state, '', `#/lichsu${s ? `?${s}` : ''}`);
    }

    /** Chưa có số: một khung theo lý do. Nạp file và đặt tháng mốc làm ở cổng Báo cáo → quản trị có nút mở thẳng. */
    function paintEmpty(reason) {
        const [message, ask, todo] = REASONS[reason] || [READ_ERROR, ''];
        const admin = !!window.PKD_CONTEXT?.isAdmin, button = admin && ['chua_nap', 'chua_co_moc', 'moc_som'].includes(reason);
        bar.hidden = true;
        body.innerHTML = `<div class="kd-card kd-ls-empty">${emptyState({ icon: '🗂️', title: 'Chưa có số liệu của hệ thống cũ', message })}
            ${admin ? todo ? `<div class="kd-text-sm">${todo}</div>` : '' : `<div class="kd-text-sm">${ask}</div>`}${button ? importLink('kd-btn-primary kd-ls-go', 'Nạp số hệ thống cũ') : ''}</div>`;
    }

    function paintOverview(ov, k, live) {
        const cells = heatCells(ov), series = channelSeries(ov, k);
        body.innerHTML = `${gapHtml(ov)}${kpisHtml(ov)}
            ${card('kd-ls-years', `Bán ra theo năm tài chính${ofChannel(k)}`, k ? '' : 'chia theo kênh',
                yearChartHtml(ov, 'kd-ls-year-chart', 'bán ra theo năm tài chính', series))}
            ${card('kd-ls-year-table', `Bán ra, trả về, thực bán từng năm${ofChannel(k)}`, '', yearTableHtml(ov))}
            ${card('kd-ls-heat-card', `Tỷ trọng bán ra từng tháng trong năm${ofChannel(k)}`, '', heatHtml(ov, cells))}
            ${footHtml(ov, k)}`;
        bindHeat(body, ov, cells);
        drawYears(body, ov, 'kd-ls-year-chart', series, live);
    }

    function paintTet(ov, k, live) {
        const series = kindSeries(ov);
        body.innerHTML = `${gapHtml(ov)}
            ${card('kd-ls-seasons', `Bán ra hàng Tết từng mùa${ofChannel(k)}`, '', ov.seasons.length
                ? `${seasonTableHtml(ov)}<div class="kd-ls-note">${seasonNote(ov)}</div>` : emptyState({ icon: '🧧', title: 'Chưa có mùa Tết nào có số' }))}
            ${card('kd-ls-kinds', `Bán ra theo nhóm hàng, từng năm tài chính${ofChannel(k)}`, '',
                yearChartHtml(ov, 'kd-ls-kind-chart', 'bán ra theo nhóm hàng', series))}
            ${card('kd-ls-boxes', `Số hộp và bán ra theo nhóm hàng${ofChannel(k)}`, '',
                `${kindTableHtml(ov)}<div class="kd-ls-note">Số hộp đã trừ hộp khách trả; bán ra chưa trừ hàng trả.</div>`)}`;
        drawYears(body, ov, 'kd-ls-kind-chart', series, live);
    }

    function paintMatrix(ov, mt, dim, k) {
        const d = DIMS[dim], ui = state.ui[dim];
        const rows = dim === 'khach' && k ? mt.rows.filter((r) => r.channel === k) : mt.rows;
        body.innerHTML = `${gapHtml(ov)}${card('kd-ls-matrix', '', '', matrixHtml(mt, dim, ui))}`;
        const paint = () => {
            body.querySelector('.kd-ls-title').textContent = `${measureText(ui.m)} theo ${d.by}, từng năm tài chính${ofChannel(k)}`;
            body.querySelector('#kd-ls-table').innerHTML = matrixTable(ov, mt, dim, k, ui, rows);
        };
        paint();
        const keep = (now) => remember(`filters-${dim}`, { ...ui, ...now }), change = (now) => { keep(now); Object.assign(ui, now); paint(); };
        body.querySelector('#kd-ls-m').addEventListener('change', (e) => change({ m: e.target.value }));
        body.querySelector('#kd-ls-kind')?.addEventListener('change', (e) => change({ kind: e.target.value }));
        body.querySelector('#kd-ls-recent').addEventListener('change', (e) => change({ recent: e.target.checked }));
        const search = body.querySelector('#kd-ls-q'), find = debounce(() => { if (search.isConnected) change({ q: search.value }); }, 150);
        search.addEventListener('input', () => { keep({ q: search.value }); find(); });   // gõ xong đi ngay thì vẫn nhớ
    }

    async function load() {
        const my = ++seq, { t, k } = state;
        const live = () => my === seq && alive();
        charts.destroy();
        body.setAttribute('aria-busy', 'true');
        delete body.dataset.view;
        // Khung xương chỉ hiện khi phải chờ mạng: phản hồi đã có sẵn thì vẽ luôn, không chớp.
        const wait = setTimeout(() => { if (live()) body.innerHTML = loadingHtml(t); }, 0);
        try {
            const [ov, mt] = await Promise.all([overview(k), DIMS[t] ? matrix(t, k) : null]);
            clearTimeout(wait);
            if (!live()) return;
            const none = [ov, mt].find((x) => x && !x.meta.available);   // chưa có số thì phản hồi chỉ có meta
            if (none || !ov.years.length) { paintEmpty(none ? none.meta.reason : 'moc_som'); return; }
            const from = liveFrom(ov);
            container.querySelector('.kd-view-banner-subtitle').textContent = `Doanh số các năm tài chính — hệ thống cũ đến hết ${
                monthYear(ov.meta.cutover)}${from ? `, ERPNext từ ${monthYear(from)}` : ''}`;
            if (t === 'tet') paintTet(ov, k, live);
            else if (mt) paintMatrix(ov, mt, t, k);
            else paintOverview(ov, k, live);
        } catch (err) {
            clearTimeout(wait);
            if (live()) {
                console.warn(err);
                body.innerHTML = '<div class="kd-card"></div>';
                showError(body.firstElementChild, err, load);
            }
        } finally {
            if (live()) { body.removeAttribute('aria-busy'); body.dataset.view = `${t}|${k}`; }
        }
    }

    bar.querySelector('.kd-ls-tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('.kd-ls-tab');
        if (!btn) return;
        bar.querySelectorAll('.kd-ls-tab').forEach((b) => { b.classList.toggle('kd-active', b === btn); b.setAttribute('aria-selected', b === btn); });
        state.t = btn.dataset.tab;
        syncUrl();
        load();
    });
    container.querySelector('#kd-ls-k').addEventListener('change', (e) => { state.k = e.target.value; syncUrl(); load(); });
    redraw = () => { if (alive()) load(); };
    await load();
}
