import { html } from '../lib/dom.js';
import { formatCurrency, formatVNDShort, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { turn } from '../lib/turn.js';
import { banner } from '../components/banner.js';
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
let _rows = [];                 // toàn bộ dòng (mọi trang)
let _ly = null;                 // có số hệ thống cũ: {label "Cả T12/2025", note}, để đối chiếu khi đặt mục tiêu
const _pending = new Map();     // customer → giá trị đang nhập (chưa lưu) — sống sót khi chuyển trang

/** Tô màu % đạt theo nhịp kỳ vọng: ≥ nhịp = xanh, ≥80% nhịp = vàng, còn lại đỏ. */
function attBadge(pct) {
    if (pct === null || pct === undefined) return '<span class="kd-text-muted">— chưa đặt</span>';
    const ref = _pace || 100;
    const color = pct >= ref ? 'var(--kd-success)' : (pct >= ref * 0.8 ? 'var(--kd-warning)' : 'var(--kd-danger)');
    return `<strong style="color:${color};">${pct.toFixed(0)}%</strong>`;
}

const BTN = 'padding:8px 14px;font-size:.85rem;border:none;border-radius:10px;font-weight:700;cursor:pointer;';

export async function render({ container, query }) {
    _k = channelOf(query);
    const noun = CHANNEL_NOUN[_k];
    container.innerHTML = html`
        ${banner({ title: 'Mục tiêu doanh số', subtitle: `% hoàn thành theo ${noun} · kênh ${CHANNEL_LABEL[_k]}` })}
        ${qlNav('tg', _k)}
        <div class="kd-flex kd-justify-between kd-items-center kd-flex-wrap" style="gap:10px;">
            <h3 class="kd-font-bold">Mục tiêu vs Thực tế</h3>
            <select id="kd-tg2-period" style="padding:8px 12px;border-radius:10px;border:1px solid var(--kd-border);background:var(--kd-surface);font-weight:600;color:var(--kd-text);">
                <option value="1" selected>Tháng này</option><option value="3">3 tháng</option><option value="6">6 tháng</option><option value="12">12 tháng</option>
            </select>
        </div>
        <div class="kd-kpi-grid" id="kd-tg2-totals">
            <div class="kd-skeleton" style="height:90px;"></div><div class="kd-skeleton" style="height:90px;"></div><div class="kd-skeleton" style="height:90px;"></div>
        </div>
        <div class="kd-card kd-mt-3">
            <div class="kd-flex kd-justify-between kd-items-center kd-flex-wrap" style="gap:10px;">
                <p class="kd-text-sm kd-text-muted" style="margin:0;flex:1;min-width:220px;">Nhập <strong>mục tiêu doanh số/tháng</strong> cho từng ${noun}. % đạt = doanh số kỳ ÷ (mục tiêu tháng × số tháng), tô màu theo <strong>nhịp kỳ vọng</strong>. Chỉ tiêu tổng theo kênh nhập ở <a href="#/chitieu" class="kd-link">Chỉ tiêu</a>.</p>
                <div class="kd-flex" style="gap:8px;">
                    <button id="kd-tg2-fill" type="button" style="${BTN}background:var(--kd-surface-2);color:var(--kd-text);border:1px solid var(--kd-border);">✨ Điền gợi ý</button>
                    <button id="kd-tg2-saveall" type="button" style="${BTN}background:var(--kd-season-grad);color:#fff;">💾 Lưu tất cả</button>
                </div>
            </div>
            <details class="kd-mt-2" style="font-size:.85rem;">
                <summary style="cursor:pointer;color:var(--kd-text-muted);">📋 Dán hàng loạt từ Excel/Sheets</summary>
                <p class="kd-text-sm kd-text-muted kd-mt-2" style="margin-bottom:6px;">Mỗi dòng: <code>Tên (hoặc mã)</code> &lt;tab/phẩy&gt; <code>mục tiêu</code>. Bấm "Áp dụng" để điền vào bảng (chưa lưu), kiểm tra rồi "Lưu tất cả".</p>
                <textarea id="kd-tg2-paste" rows="4" placeholder="NPP Hà Nội	150000000&#10;NPP Hải Phòng, 90000000" style="width:100%;padding:8px;border:1px solid var(--kd-border);border-radius:8px;background:var(--kd-surface);color:var(--kd-text);font-family:monospace;font-size:.8rem;"></textarea>
                <button id="kd-tg2-apply" type="button" class="kd-mt-2" style="${BTN}background:var(--kd-surface-2);color:var(--kd-text);border:1px solid var(--kd-border);">Áp dụng vào bảng</button>
            </details>
            <div id="kd-tg2-table" class="kd-mt-3"><div class="kd-skeleton" style="height:240px;"></div></div>
        </div>
    `;
    document.getElementById('kd-tg2-period').addEventListener('change', (e) => load(parseInt(e.target.value, 10) || 1));
    document.getElementById('kd-tg2-fill').addEventListener('click', fillSuggestions);
    document.getElementById('kd-tg2-saveall').addEventListener('click', saveAll);
    document.getElementById('kd-tg2-apply').addEventListener('click', applyPaste);
    await load(1);
}

async function load(months) {
    _months = months;
    _pending.clear();   // dữ liệu server mới → bỏ nháp cũ
    const fresh = turn('kd-tg2-totals');
    try {
        const d = await api.mgr.targets(_k, months);
        if (!fresh()) return;
        if (d.available === false) {
            document.getElementById('kd-tg2-totals').innerHTML = '';
            document.getElementById('kd-tg2-table').innerHTML = emptyState({
                icon: '🧩', title: 'Chưa có field mục tiêu theo khách',
                message: d.message || 'Cần app npp (Customer.custom_monthly_target). Dùng #/chitieu cho chỉ tiêu kênh.',
            });
            return;
        }
        _pace = d.expected_pace_pct || 0;
        const t = d.totals || {}, h = d.history;
        _ly = h?.ly_label ? { label: `Cả ${escapeHtml(h.ly_label)}`, note: sourceNote(h, lyNote(h, t.ly)) } : null;
        document.getElementById('kd-tg2-totals').innerHTML = html`
            <div class="kd-kpi-card"><div class="kd-kpi-label">Tổng mục tiêu</div><div class="kd-kpi-value">${formatVNDShort(t.target || 0)}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Doanh số thực</div><div class="kd-kpi-value">${formatVNDShort(t.revenue || 0)}</div>${_ly ? `<div class="kd-kpi-sub">${_ly.label}: <span class="kd-old-nb">${t.ly == null ? '—' : formatVNDShort(t.ly)}</span></div>` : ''}</div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">% hoàn thành</div><div class="kd-kpi-value">${t.attainment_pct === null || t.attainment_pct === undefined ? '—' : t.attainment_pct.toFixed(0) + '%'}</div><div class="kd-kpi-sub">Nhịp kỳ vọng ~${_pace.toFixed(0)}%</div></div>
        `;
        renderTable(d.rows || []);
    } catch (err) {
        if (!fresh()) return;
        document.getElementById('kd-tg2-table').innerHTML =
            `<div class="kd-empty"><div class="kd-empty-icon">⚠️</div><div>${escapeHtml(err.message)}</div></div>`;
    }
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

function renderTable(rows) {
    _rows = rows || [];
    const root = document.getElementById('kd-tg2-table');
    const noun = CHANNEL_NOUN[_k];
    if (!_rows.length) { root.innerHTML = `<div class="kd-text-center kd-text-muted" style="padding:1rem;">Không có ${noun}</div>`; return; }
    // Giá trị ô = bản nháp (_pending) nếu có, không thì giá trị server — nhờ vậy
    // chuyển trang không mất dữ liệu đang nhập; "Lưu tất cả" gom nháp MỌI trang.
    root.innerHTML = paged({
        rows: _rows,
        pageSize: 10,
        render: (slice) => html`
        <div style="overflow-x:auto;"><table class="kd-table${_ly ? ' kd-old-tight' : ''}">
            <thead><tr><th>${noun}</th><th>Tỉnh</th><th>Mục tiêu/tháng</th><th>Gợi ý</th><th class="kd-text-end">Doanh số kỳ</th><th class="kd-text-end">% đạt</th></tr></thead>
            <tbody>
                ${slice.map((r) => {
                    const val = _pending.has(r.customer) ? _pending.get(r.customer) : (r.monthly_target || 0);
                    const dirty = _pending.has(r.customer) && Number(_pending.get(r.customer)) !== (r.monthly_target || 0);
                    return html`<tr>
                    <td data-label="${noun}"><strong>${escapeHtml(r.customer_name)}</strong>${dirty ? ' <span class="kd-badge kd-badge-warning">nháp</span>' : ''}</td>
                    <td data-label="Tỉnh">${escapeHtml(r.territory || '—')}</td>
                    <td data-label="Mục tiêu/tháng" style="white-space:nowrap;">
                        <input type="number" min="0" step="1000000" class="kd-tg2-input" data-c="${escapeHtml(r.customer)}" data-sug="${r.suggested || 0}" value="${val}"
                               style="width:130px;padding:6px 8px;border:1px solid var(--kd-border);border-radius:8px;background:var(--kd-surface);color:var(--kd-text);">
                        <button class="kd-tg2-save" data-c="${escapeHtml(r.customer)}" type="button" style="padding:6px 10px;font-size:.8rem;border:none;border-radius:8px;background:var(--kd-season-grad);color:#fff;font-weight:700;cursor:pointer;">Lưu</button>
                    </td>
                    <td data-label="Gợi ý" style="white-space:nowrap;">
                        ${r.suggested ? html`<span class="kd-text-muted">${formatVNDShort(r.suggested)}</span> <a href="javascript:void(0)" class="kd-tg2-use kd-link kd-text-sm" data-c="${escapeHtml(r.customer)}">dùng</a>` : '<span class="kd-text-muted">—</span>'}
                    </td>
                    <td data-label="Doanh số" class="kd-text-end">${_ly ? `<span class="kd-old-cell">${formatCurrency(r.revenue)}<span class="kd-old-pair">${_ly.label}: ${
                        r.ly == null ? '—' : formatVNDShort(r.ly)}</span></span>` : formatCurrency(r.revenue)}</td>
                    <td data-label="% đạt" class="kd-text-end">${attBadge(r.attainment_pct)}</td>
                </tr>`;
                }).join('')}
            </tbody>
        </table></div>`,
        onDraw: (el) => {
            el.querySelectorAll('.kd-tg2-input').forEach((inp) =>
                inp.addEventListener('input', () => _pending.set(inp.dataset.c, parseFloat(inp.value) || 0)));
            el.querySelectorAll('.kd-tg2-save').forEach((b) => b.addEventListener('click', () => saveTarget(b.dataset.c, el)));
            el.querySelectorAll('.kd-tg2-use').forEach((b) => b.addEventListener('click', () => {
                const inp = el.querySelector(`.kd-tg2-input[data-c="${CSS.escape(b.dataset.c)}"]`);
                if (inp) { inp.value = inp.dataset.sug || 0; _pending.set(b.dataset.c, parseFloat(inp.value) || 0); inp.focus(); }
            }));
        },
    }) + (_ly ? _ly.note : '');
}

/** Điền gợi ý (TB 3 tháng × 1.1) vào MỌI dòng chưa có mục tiêu — TẤT CẢ các trang. */
function fillSuggestions() {
    let n = 0;
    _rows.forEach((r) => {
        const cur = _pending.has(r.customer) ? Number(_pending.get(r.customer)) : (r.monthly_target || 0);
        if (cur <= 0 && (r.suggested || 0) > 0) { _pending.set(r.customer, r.suggested); n++; }
    });
    if (n) renderTable(_rows);   // vẽ lại để thấy giá trị + badge nháp
    showToast(n ? `Đã điền gợi ý cho ${n} khách (mọi trang) — kiểm tra rồi "Lưu tất cả"` : 'Tất cả đã có mục tiêu', n ? 'info' : 'success');
}

/** Lưu mọi bản nháp khác giá trị server (gom từ TẤT CẢ các trang). */
async function saveAll() {
    const changed = [];
    _rows.forEach((r) => {
        if (!_pending.has(r.customer)) return;
        const cur = Number(_pending.get(r.customer)) || 0;
        if (cur !== (r.monthly_target || 0)) changed.push({ customer: r.customer, amount: cur });
    });
    if (!changed.length) { showToast('Không có thay đổi để lưu', 'info'); return; }
    try {
        const r = await api.mgr.setTargetsBulk(changed);
        showToast(`Đã lưu ${r.updated} khách`, 'success');
        load(_months);
    } catch (err) {
        showToast('Lỗi lưu: ' + (err.message || ''), 'error');
    }
}

/** Dán từ Excel/Sheets: mỗi dòng "tên/mã <tab|,> số" — khớp trên TOÀN BỘ danh sách. */
function applyPaste() {
    const ta = document.getElementById('kd-tg2-paste');
    const text = (ta.value || '').trim();
    if (!text) { showToast('Chưa có dữ liệu để dán', 'info'); return; }
    const byCode = new Map(_rows.map((r) => [r.customer.toLowerCase(), r]));
    const byName = new Map(_rows.map((r) => [(r.customer_name || '').toLowerCase().trim(), r]));
    let ok = 0, miss = 0;
    for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const parts = line.split(/\t|,|;|\s{2,}/).map((s) => s.trim()).filter(Boolean);
        if (parts.length < 2) { miss++; continue; }
        const amount = parseFloat(parts[parts.length - 1].replace(/[^\d.-]/g, '')) || 0;
        const key = parts.slice(0, -1).join(' ').toLowerCase().trim();
        const row = byCode.get(key) || byName.get(key);
        if (row && amount > 0) { _pending.set(row.customer, amount); ok++; } else { miss++; }
    }
    if (ok) renderTable(_rows);
    showToast(`Đã áp dụng ${ok} dòng${miss ? `, ${miss} dòng không khớp` : ''} — kiểm tra rồi "Lưu tất cả"`, ok ? 'success' : 'error');
}

async function saveTarget(customer, root) {
    const input = root.querySelector(`.kd-tg2-input[data-c="${CSS.escape(customer)}"]`);
    const amount = input ? (parseFloat(input.value) || 0) : (Number(_pending.get(customer)) || 0);
    try {
        await api.mgr.setTarget(customer, amount);
        showToast('Đã lưu mục tiêu', 'success');
        load(_months);
    } catch (err) {
        showToast('Lỗi lưu: ' + (err.message || ''), 'error');
    }
}
