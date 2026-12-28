import { html } from '../lib/dom.js';
import { formatCurrency, formatNumber, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { keepFields } from '../lib/kept.js';
import { readMoney, readPasted } from '../lib/money.js';
import { written, show, typed } from '../lib/money-field.js';
import { turn } from '../lib/turn.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { showToast } from '../components/toast.js';
import { emptyState } from '../components/empty-state.js';
import { paged } from '../components/data-table.js';
import { sourceNote } from '../components/old-figures.js';
import { qlNav, channelOf, CHANNEL_LABEL, CHANNEL_NOUN } from '../components/ql-nav.js';

// ─── Mục tiêu doanh số THEO KHÁCH (port từ npp quan-ly-target, channel-aware) ─
// Ghi vào Customer.custom_monthly_target (Custom Field của app npp). Nếu site
// chưa cài npp → server trả available:false, view chỉ hướng dẫn (#/chitieu là
// chỉ tiêu THEO KÊNH của pkd — hai tầng bổ trợ nhau).
let _k = 'npp';
let _months = 1;
let _pace = 0;
let _rows = [];                 // toàn bộ dòng (mọi trang); [] = chưa tải xong: chưa điền, dán, lưu được
let _totals = {};               // doanh số và số năm trước của cả bảng; mục tiêu thì cộng từ _rows
let _ly = null;                 // có số hệ thống cũ: {label "Cả T12/2025", note}, để đối chiếu khi đặt mục tiêu
let _saving = null;             // lượt ghi đang chạy (Promise)
const _pending = new Map();     // customer → bản nháp {text, value, why} chưa lưu — sống sót khi chuyển trang, đổi kỳ, lưu khách khác
const draft = (text) => ({ text, ...readMoney(text) });   // value null = chưa đọc được số: không lưu, không coi là 0
const amountDraft = (n) => draft(written(n));
const rowOf = (customer) => _rows.find((r) => r.customer === customer);
/** Câu dưới ô: vì sao chưa đọc được; số vừa gõ, dán đọc được mà quá nhỏ với một mục tiêu tháng thì nói rõ đang hiểu là bao nhiêu (chữ xám, vẫn lưu được). */
const remark = ({ value, why } = {}) => (value > 0 && value < 1e6
    ? `<span class="kd-text-muted">đang hiểu là ${formatNumber(value)} đồng; tính bằng nghìn hay triệu thì thêm "k", "tr"</span>` : escapeHtml(why || ''));

/** Tô màu % đạt theo nhịp kỳ vọng: ≥ nhịp = xanh, ≥80% nhịp = vàng, còn lại đỏ. */
function attBadge(pct) {
    if (pct === null || pct === undefined) return '<span class="kd-text-muted">— chưa đặt</span>';
    const ref = _pace || 100;
    const color = pct >= ref ? 'var(--kd-success)' : (pct >= ref * 0.8 ? 'var(--kd-warning)' : 'var(--kd-danger)');
    return `<strong style="color:${color};">${percent(pct, 0)}</strong>`;
}

const BTN = 'padding:8px 14px;font-size:.85rem;border:none;border-radius:10px;font-weight:700;cursor:pointer;';
const byId = (id) => document.getElementById(id);
/** Ba nút làm trên cả danh sách: chỉ mở khi danh sách của đúng kênh, đúng kỳ đã về. */
const lock = (on) => ['kd-tg2-fill', 'kd-tg2-saveall', 'kd-tg2-apply'].forEach((id) => { byId(id).disabled = on; byId(id).style.opacity = on ? 0.5 : 1; });

export async function render({ container, query }) {
    _k = channelOf(query);
    const noun = CHANNEL_NOUN[_k];
    container.innerHTML = html`
        ${banner({ title: 'Mục tiêu doanh số', subtitle: `% hoàn thành theo ${noun} · kênh ${CHANNEL_LABEL[_k]}` })}
        ${qlNav('tg', _k)}
        <div class="kd-flex kd-justify-between kd-items-center kd-flex-wrap" style="gap:10px;">
            <h3 class="kd-font-bold">Mục tiêu và thực tế</h3>
            <select id="kd-tg2-period" style="padding:8px 12px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);">
                <option value="1" selected>Tháng này</option><option value="3">3 tháng</option><option value="6">6 tháng</option><option value="12">12 tháng</option>
            </select>
        </div>
        <div class="kd-kpi-grid" id="kd-tg2-totals">
            <div class="kd-skeleton" style="height:90px;"></div><div class="kd-skeleton" style="height:90px;"></div><div class="kd-skeleton" style="height:90px;"></div>
        </div>
        <div class="kd-card kd-mt-3">
            <div class="kd-flex kd-justify-between kd-items-center kd-flex-wrap" style="gap:10px;">
                <p class="kd-text-sm kd-text-muted" style="margin:0;flex:1;min-width:220px;">Nhập <strong>mục tiêu doanh số/tháng</strong> cho từng ${noun}. % đạt = doanh số kỳ ÷ (mục tiêu tháng × số tháng), tô màu theo <strong>nhịp kỳ vọng</strong>. Gợi ý = doanh số bình quân 3 tháng đã hết gần nhất, cộng 10%; khách mới thì tính từ tháng mua đầu tiên. Chỉ tiêu tổng theo kênh nhập ở <a href="#/chitieu" class="kd-link">Chỉ tiêu</a>.</p>
                <div class="kd-flex" style="gap:8px;">
                    <button id="kd-tg2-fill" type="button" style="${BTN}background:var(--kd-surface-2);color:var(--kd-text);border:1px solid var(--kd-border);">✨ Điền gợi ý</button>
                    <button id="kd-tg2-saveall" type="button" style="${BTN}background:var(--kd-season-grad);color:#fff;">💾 Lưu tất cả</button>
                </div>
            </div>
            <details class="kd-mt-2" id="kd-tg2-bulk" style="font-size:.85rem;">
                <summary style="cursor:pointer;color:var(--kd-text-muted);">📋 Dán hàng loạt từ Excel/Sheets</summary>
                <p class="kd-text-sm kd-text-muted kd-mt-2" style="margin-bottom:6px;">Chép hai cột tên (hoặc mã) và mục tiêu từ Excel rồi dán vào đây. Gõ tay thì mỗi ${noun} một dòng: <code>tên, mục tiêu</code>. Viết <code>150.000.000</code>, <code>150 tr</code> hay <code>1,5 tỷ</code> đều được. Bấm "Áp dụng" để điền vào bảng (chưa lưu), kiểm tra rồi "Lưu tất cả".</p>
                <textarea id="kd-tg2-paste" rows="4" placeholder="NPP Hà Nội	150.000.000&#10;NPP Hải Phòng, 90 tr" style="width:100%;padding:8px;border:1px solid var(--kd-border);border-radius:8px;background:var(--kd-surface);color:var(--kd-text);font-family:monospace;font-size:.8rem;"></textarea>
                <button id="kd-tg2-apply" type="button" class="kd-mt-2" style="${BTN}background:var(--kd-surface-2);color:var(--kd-text);border:1px solid var(--kd-border);">Áp dụng vào bảng</button>
                <div id="kd-tg2-bad" class="kd-text-sm kd-mt-2" style="color:var(--kd-danger);overflow-wrap:anywhere;" aria-live="polite"></div>
            </details>
            <div id="kd-tg2-table" class="kd-mt-3"><div class="kd-skeleton" style="height:240px;"></div></div>
        </div>
    `;
    keepFields('kd-tg2-period');
    const period = byId('kd-tg2-period');
    period.addEventListener('change', () => load(Number(period.value)));
    byId('kd-tg2-fill').addEventListener('click', fillSuggestions);
    byId('kd-tg2-saveall').addEventListener('click', saveAll);
    byId('kd-tg2-apply').addEventListener('click', applyPaste);
    byId('kd-tg2-table').addEventListener('click', (e) => { if (_stray && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);
    _pending.clear();   // vào lại màn / đổi kênh: khách khác
    await load(Number(period.value));
}

async function load(months) {
    const fresh = turn('kd-tg2-totals'), table = byId('kd-tg2-table');
    // Gõ vào bảng sắp bị thay thì số bị cụt, bấm "Lưu" thì bảng mới vẫn hiện mục tiêu cũ. pointerEvents: điện thoại cũ chưa có inert.
    const wait = (on) => { table.inert = on; Object.assign(table.style, { pointerEvents: on ? 'none' : '', opacity: on ? 0.5 : '' }); };
    lock(true);
    wait(true);
    try {
        await _saving;   // đọc trước khi ghi xong thì bảng hiện lại mục tiêu cũ
        _rows.forEach((r) => { if (!isDraft(r)) _pending.delete(r.customer); });   // nháp trùng số đang lưu: giữ lại thì nó đè mục tiêu người khác vừa sửa
        _rows = [];
        _months = months;
        const d = await api.mgr.targets(_k, months);
        if (!fresh()) return;
        wait(false);
        if (d.available === false) {
            byId('kd-tg2-totals').innerHTML = '';
            table.innerHTML = emptyState({
                icon: '🧩', title: 'Chưa có mục tiêu theo khách',
                message: d.message || 'Mục tiêu từng khách nằm ở phần mềm NPP, hệ thống này chưa cài. Chỉ tiêu theo kênh vẫn đặt được ở màn Chỉ tiêu.',
            });
            return;
        }
        const h = d.history;
        _pace = d.expected_pace_pct || 0;
        _totals = d.totals || {};
        _ly = h?.ly_label ? { label: `Cả ${escapeHtml(h.ly_label)}`, note: sourceNote(h, lyNote(h, _totals.ly)) } : null;
        _rows = d.rows || [];
        byId('kd-tg2-totals').style.minHeight = '';
        drawTotals();
        drawTable();
        lock(false);
    } catch (err) {
        if (!fresh()) return;
        wait(false);
        byId('kd-tg2-totals').innerHTML = byId('kd-tg2-totals').style.minHeight = '';
        showError(table, err, () => load(months));
    }
}

function drawTotals() {
    // % hoàn thành chỉ tính khách ĐÃ đặt mục tiêu: chia doanh số cả kênh cho mục tiêu của vài khách thì ra số cao giả. Dòng nói điều đó lúc nào
    // cũng có: chỉ hiện khi cần thì lưu khách đầu tiên, khách cuối cùng xong là cả bảng bên dưới nhảy, cú bấm sang dòng kế bị trượt.
    const t = _totals, set = _rows.filter((r) => r.target > 0), sum = (k) => set.reduce((n, r) => n + (r[k] || 0), 0), target = sum('target');
    byId('kd-tg2-totals').innerHTML = html`
        <div class="kd-kpi-card"><div class="kd-kpi-label">Tổng mục tiêu</div><div class="kd-kpi-value">${formatVNDShort(target)}</div></div>
        <div class="kd-kpi-card"><div class="kd-kpi-label">Doanh số thực</div><div class="kd-kpi-value">${formatVNDShort(t.revenue || 0)}</div>${_ly ? `<div class="kd-kpi-sub">${_ly.label}: <span class="kd-old-nb">${t.ly == null ? '—' : formatVNDShort(t.ly)}</span></div>` : ''}</div>
        <div class="kd-kpi-card"><div class="kd-kpi-label">% hoàn thành</div><div class="kd-kpi-value">${percent(target ? sum('revenue') / target * 100 : null, 0)}</div><div class="kd-kpi-sub">Nhịp kỳ vọng ~${percent(_pace, 0)}</div>
            <div class="kd-kpi-sub" style="font-variant-numeric:tabular-nums;">Tính trên ${set.length}/${_rows.length} khách có mục tiêu</div></div>
    `;
}

/** Hai số tổng chưa gồm khách nào, hay vì sao năm trước chưa có số. */
function lyNote(h, ly) {
    const label = escapeHtml(h.ly_label), out = [];
    const missing = (what, u) => {
        if (u?.count) out.push(`${what} chưa gồm ${u.count} khách của hệ thống cũ chưa nối với khách trên ERPNext (${formatVNDShort(u.revenue)}).`);
    };
    missing('Doanh số kỳ này', h.unlinked);
    if (ly == null) out.push(`Chưa có số của ${label}: không hệ thống nào có đủ số.`);
    else missing(`Số của ${label}`, h.ly_unlinked);
    return out.join(' ');
}

/** Nháp khác số đang lưu. Chữ vẫn y như màn đã viết thì là số đang lưu, kể cả khi số đó quá nhỏ (150đ): coi là chữ chưa đọc được thì một dòng
 *  chưa đụng tới cũng chặn "Lưu tất cả". */
const isDraft = (r) => {
    const p = _pending.get(r.customer);
    return !!p && p.value !== (r.monthly_target || 0) && p.text !== written(r.monthly_target);
};
/** Cột % đạt: ô đang có số chưa lưu thì ghi "nháp" thay cho % của mục tiêu cũ. Ghi cạnh tên khách thì tên dài xuống dòng, ô đang gõ bị đẩy đi.
 *  Bọc nhãn thêm một lớp: trên điện thoại ô này là flex, để nhãn đứng riêng thì dòng cao lên, các khách bên dưới nhích theo. */
const pctOf = (r) => (isDraft(r) ? '<span><span class="kd-badge kd-badge-warning" style="display:inline;">nháp</span></span>' : attBadge(r.attainment_pct));

/** Câu nhắc, nêu tên n khách đầu: mục tiêu 150đ là "150.000.000" mà bản trước đọc dấu chấm thành dấu thập phân rồi lưu, % đạt vọt lên nên nằm
 *  tít trang cuối. */
function tinyNote(n = 5) {
    const tiny = _rows.filter((r) => r.monthly_target > 0 && r.monthly_target < 1000).map((r) => r.customer_name);
    return tiny.length ? `<p class="kd-text-sm" id="kd-tg2-tiny" style="color:var(--kd-danger);">⚠️ ${tiny.length} khách đang có mục tiêu dưới 1.000đ, nhiều khả năng do bản trước đọc nhầm số dán vào: ${
        escapeHtml(tiny.slice(0, n).join(', '))}${tiny.length > n ? '…' : ''}. Nhập lại rồi lưu.</p>` : '';
}

function drawTable() {
    const root = byId('kd-tg2-table'), noun = CHANNEL_NOUN[_k];
    if (!_rows.length) { root.innerHTML = `<div class="kd-text-center kd-text-muted" style="padding:1rem;">Không có ${noun}</div>`; return; }
    // Giá trị ô = bản nháp (_pending) nếu có, không thì giá trị server — nhờ vậy
    // chuyển trang không mất dữ liệu đang nhập; "Lưu tất cả" gom nháp MỌI trang.
    root.onmousedown = pressed;
    root.innerHTML = `<div id="kd-tg2-warn">${tinyNote()}</div>` + paged({
        rows: _rows,
        pageSize: 10,
        key: ['targets', _months],
        render: (slice) => html`
        <div style="overflow-x:auto;"><table class="kd-table${_ly ? ' kd-old-tight' : ''}">
            <thead><tr><th>${noun}</th><th>Tỉnh</th><th>Mục tiêu/tháng</th><th>Gợi ý</th><th class="kd-text-end">Doanh số kỳ</th><th class="kd-text-end" style="min-width:92px;">% đạt</th></tr></thead>
            <tbody>
                ${slice.map((r) => {
                    const p = _pending.get(r.customer);
                    return html`<tr>
                    <td data-label="${noun}"><strong>${escapeHtml(r.customer_name)}</strong></td>
                    <td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td>
                    <td data-label="Mục tiêu/tháng" class="kd-tg2-cell" style="white-space:nowrap;">
                        <input type="text" inputmode="decimal" autocomplete="off" placeholder="0" class="kd-tg2-input" data-c="${escapeHtml(r.customer)}" data-sug="${r.suggested || 0}" value="${escapeHtml(p ? p.text : written(r.monthly_target))}"
                               style="width:130px;padding:6px 8px;border:1px solid var(--kd-border);border-radius:8px;background:var(--kd-surface);color:var(--kd-text);">
                        <button class="kd-tg2-save" data-c="${escapeHtml(r.customer)}" type="button" style="padding:6px 10px;font-size:.8rem;border:none;border-radius:8px;background:var(--kd-season-grad);color:#fff;font-weight:700;cursor:pointer;">Lưu</button>
                        <div class="kd-tg2-why kd-text-sm" style="color:var(--kd-danger);white-space:normal;">${remark(p)}</div>
                    </td>
                    <td data-label="Gợi ý" style="white-space:nowrap;">
                        ${r.suggested ? html`<span class="kd-text-muted">${formatVNDShort(r.suggested)}</span> <a href="javascript:void(0)" class="kd-tg2-use kd-link kd-text-sm" data-c="${escapeHtml(r.customer)}">dùng</a>` : '<span class="kd-text-muted">—</span>'}
                    </td>
                    <td data-label="Doanh số" class="kd-text-end">${_ly ? `<span class="kd-old-cell">${formatCurrency(r.revenue)}<span class="kd-old-pair">${_ly.label}: ${
                        r.ly == null ? '—' : formatVNDShort(r.ly)}</span></span>` : formatCurrency(r.revenue)}</td>
                    <td data-label="% đạt" class="kd-text-end kd-tg2-pct">${pctOf(r)}</td>
                </tr>`;
                }).join('')}
            </tbody>
        </table></div>`,
        onDraw: (el) => {
            el.querySelectorAll('.kd-tg2-input').forEach((inp) => {
                show(inp, inp.value);
                inp.addEventListener('input', (e) => { _pending.set(inp.dataset.c, draft(typed(inp, e))); tell(inp); paint(rowOf(inp.dataset.c)); });
                inp.addEventListener('change', () => settle(inp));   // rời ô: viết lại số đã hiểu ("150 tr" → 150.000.000) cho người gõ đối chiếu
            });
            el.querySelectorAll('.kd-tg2-save').forEach((b) => b.addEventListener('click', () => saveTarget(b.dataset.c)));
            el.querySelectorAll('.kd-tg2-use').forEach((b) => b.addEventListener('click', () => {
                const inp = inputOf(b.dataset.c);
                if (inp) { show(inp, written(Number(inp.dataset.sug))); settle(inp); inp.focus(); }
            }));
        },
    }) + (_ly ? _ly.note : '');
}

/** Ô nhập của một khách; không có gì khi khách ở trang khác của bảng, hay đã rời màn. */
const inputOf = (customer) => byId('kd-tg2-table')?.querySelector(`.kd-tg2-input[data-c="${CSS.escape(customer)}"]`);
const tell = (inp, d) => { inp.parentElement.querySelector('.kd-tg2-why').innerHTML = remark(d); };

// Gõ xong ô này rồi bấm nút của dòng dưới: trình duyệt báo "rời ô" ngay lúc nhấn xuống, câu lý do hiện ra lúc đó đẩy cái
// nút đi và cú bấm trượt. Nên đang nhấn chuột trong bảng thì chờ nhả ra mới vẽ (chạm tay cũng có mousedown, mouseup). Bấm đúp thì câu đó
// hiện ra giữa hai cú, cú sau rơi vào dòng khác: bỏ cú sau, số gõ tiếp vẫn vào ô đã bấm.
let _press = null;
let _first = null;    // cú nhấn đầu; nút sang trang vẽ lại sau mỗi cú (isConnected) nên bấm nhanh hai lần vẫn sang hai trang
let _stray = false;   // cú đang nhấn là cú sau của bấm đúp, mà thứ bấm ở cú đầu đã bị đẩy đi
function pressed(e) {
    // Hai cú liền nhau, gần như cùng một chỗ trên trang (vừa cuộn trang là chỗ khác). detail: trình duyệt tự đếm số lần bấm; Safari trên iPhone,
    // iPad không đếm lần chạm nên xét thêm lúc bấm.
    const again = _first && Math.hypot(e.pageX - _first.pageX, e.pageY - _first.pageY) < 25 && (e.detail > 1 || e.timeStamp - _first.timeStamp < 500);
    // Thứ đã bấm còn nằm đúng chỗ thì cú này nhắm vào thứ bên cạnh: chạm trượt vào mép ô rồi chạm lại nút "Lưu".
    _stray = !!again && _first.target.isConnected && document.elementFromPoint(_first.clientX, _first.clientY) !== _first.target;
    if (_stray) {
        e.preventDefault();
        if (_first.target === document.activeElement) _first.target.select?.();   // bấm đúp vào ô là để bôi đen cả số
    } else _first = e;
    const up = new Promise((ok) => { document.addEventListener('mouseup', ok, { once: true, capture: true }); setTimeout(ok, 1000); });
    const now = _press = up.then(() => new Promise((ok) => setTimeout(ok))).then(() => { if (_press === now) _press = null; });
}
const afterPress = (draw) => { if (_press) _press.then(draw); else draw(); };

/** Chốt chữ trong ô thành bản nháp: đọc được thì viết lại theo kiểu 150.000.000, không thì ghi lý do dưới ô. */
function settle(inp) {
    const d = draft(typed(inp));
    if (d.value !== null) show(inp, written(d.value));
    d.text = inp.value;
    _pending.set(inp.dataset.c, d);
    afterPress(() => { tell(inp, d); paint(rowOf(inp.dataset.c)); });
    return d;
}

/** Ghi lại cột % đạt của một dòng đang hiện, không đụng ô nhập. */
function paint(r) {
    const row = r && inputOf(r.customer)?.closest('tr');
    if (row) row.querySelector('.kd-tg2-pct').innerHTML = pctOf(r);
}

/** Điền gợi ý của máy chủ vào MỌI dòng chưa có mục tiêu — TẤT CẢ các trang. Dòng không có gợi ý (chưa mua trọn tháng nào) thì để nguyên. */
function fillSuggestions() {
    let n = 0, left = 0;
    _rows.forEach((r) => {
        const cur = _pending.has(r.customer) ? _pending.get(r.customer).value : (r.monthly_target || 0);
        if (cur !== 0) return;
        if ((r.suggested || 0) > 0) { _pending.set(r.customer, amountDraft(r.suggested)); n++; } else left++;
    });
    if (n) drawTable();   // vẽ lại để thấy giá trị + badge nháp
    const rest = left ? `Còn ${left} khách chưa có mục tiêu mà cũng không có gợi ý, nhập tay.` : '';
    if (n) showToast(`Đã điền gợi ý cho ${n} khách (mọi trang) — kiểm tra rồi "Lưu tất cả". ${rest}`.trim(), 'info', rest ? 6000 : undefined);
    else showToast(rest || 'Không còn ô trống nào có gợi ý để điền', 'info');
}

/** Lưu mọi bản nháp khác giá trị server (gom từ TẤT CẢ các trang). Còn ô chưa đọc được số thì chưa lưu gì cả. */
async function saveAll() {
    if (busy()) return;
    const changed = [], unread = [];
    _rows.filter(isDraft).forEach((r) => {
        const { value } = _pending.get(r.customer);
        if (value === null) unread.push(r); else changed.push({ customer: r.customer, amount: value });
    });
    if (unread.length) {
        showToast(`Chưa lưu: ${unread.length} ô chưa đọc được số (${unread.slice(0, 3).map((r) => r.customer_name).join(', ')}${unread.length > 3 ? '…' : ''})`, 'warning', 6000);
        return;
    }
    if (!changed.length) { showToast('Không có thay đổi để lưu', 'info'); return; }
    await save(changed, api.mgr.setTargetsBulk);
}

/** Mỗi lúc một lượt ghi: hai lượt chồng nhau thì không biết lượt nào tới máy chủ sau. */
function busy() {
    if (_saving) showToast('Đang lưu lượt trước, chờ một chút rồi bấm lại', 'info');
    return !!_saving;
}

/** Ghi [{customer, amount}] rồi báo. */
async function save(list, send) {
    const nameOf = Object.fromEntries(_rows.map((r) => [r.customer, r.customer_name]));
    const goal = (l) => `mục tiêu ${l.length === 1 ? `của ${nameOf[l[0].customer]}` : `${l.length} khách`}`;
    let end;
    _saving = new Promise((ok) => { end = ok; });
    try {
        const gone = (await send(list)).missing || [], done = list.filter((x) => !gone.includes(x.customer)), set = done.filter((x) => x.amount), off = done.filter((x) => !x.amount);
        applySaved(done);
        const say = [set.length && `lưu ${goal(set)}`, off.length && `bỏ ${goal(off)}`].filter(Boolean).join(', ');
        showToast(`${say ? `Đã ${say}` : 'Chưa lưu được'}${gone.length ? `, ${gone.length} khách không còn trên hệ thống` : ''}`, gone.length ? 'warning' : 'success');
    } catch (err) {
        showToast(`Lỗi lưu: ${err.message}`, 'error');
    }
    _saving = null;
    end();
}

/** Ghi xong thì sửa ngay trên danh sách đang có. Tải lại rồi vẽ lại cả bảng thì ô đang gõ mất con trỏ, số bị cụt, bảng về trang 1. */
function applySaved(done) {
    done.forEach(({ customer, amount }) => {
        if (_pending.get(customer)?.value === amount) _pending.delete(customer);
        const r = rowOf(customer);
        if (!r) return;   // bảng đang tải lại
        r.monthly_target = amount;
        r.target = amount * _months;
        r.attainment_pct = r.target ? (r.revenue || 0) / r.target * 100 : null;
        paint(r);
    });
    const warn = byId('kd-tg2-warn');
    if (!warn) return;   // đã rời màn, hay sang kênh khác
    // Bảng nhích lên hay xuống thì cú bấm sang dòng kế bị trượt: thẻ tổng và câu nhắc giữ nguyên chiều cao tới lần tải sau, thiếu chỗ thì bớt tên.
    const totals = byId('kd-tg2-totals'), height = (el) => el.getBoundingClientRect().height, was = [totals, warn].map(height);
    drawTotals();
    warn.innerHTML = tinyNote();
    for (let n = 4; n >= 0 && height(warn) > was[1] + 1; n--) warn.innerHTML = tinyNote(n);
    [totals, warn].forEach((el, i) => { el.style.minHeight = `${was[i]}px`; });
}

/** Dán từ Excel/Sheets — khớp trên TOÀN BỘ danh sách. Dòng không chắc thì liệt kê kèm lý do, không điền. */
function applyPaste() {
    const text = byId('kd-tg2-paste').value || '';
    if (!text.trim()) { showToast('Chưa có dữ liệu để dán', 'info'); return; }
    const { hits, bad } = readPasted(text, _rows);
    hits.forEach(({ amount }, customer) => _pending.set(customer, amountDraft(amount)));
    if (hits.size) drawTable();
    byId('kd-tg2-bad').innerHTML = bad.length ? `<b>${bad.length} dòng chưa điền (ô của các khách đó giữ nguyên số đang có):</b><ul style="margin:4px 0 0;padding-left:18px;">${
        bad.slice(0, 20).map((b) => `<li>Dòng ${b.line} “${escapeHtml(b.text)}”: ${escapeHtml(b.why)}</li>`).join('')}</ul>${bad.length > 20 ? `và ${bad.length - 20} dòng nữa` : ''}` : '';
    showToast(`Đã điền ${hits.size} khách vào bảng${bad.length ? `, ${bad.length} dòng chưa điền được` : ''}${hits.size ? ' — kiểm tra rồi "Lưu tất cả"' : ''}`,
        !hits.size ? 'error' : bad.length ? 'warning' : 'success');
}

async function saveTarget(customer) {
    if (busy()) return;
    const d = settle(inputOf(customer));
    if (d.value === null) { showToast(`Chưa lưu: ${d.why}`, 'warning'); return; }
    if (!isDraft(rowOf(customer))) { showToast('Không có thay đổi để lưu', 'info'); return; }
    await save([{ customer, amount: d.value }], ([x]) => api.mgr.setTarget(x.customer, x.amount));
}
