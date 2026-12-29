import { html } from '../lib/dom.js';
import { formatVNDShort, formatNumber, formatCurrency, escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import * as store from '../lib/store.js';
import { keepFields } from '../lib/kept.js';
import { readMoney } from '../lib/money.js';
import { written, show, typed } from '../lib/money-field.js';
import { percent } from '../lib/percent.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { showToast } from '../components/toast.js';
import { showModal, closeModal } from '../components/modal.js';
import { sourceNote } from '../components/old-figures.js';

const CH = [['npp', 'NPP'], ['mt', 'MT'], ['dulich', 'Du lịch']];
let _cells = {};       // (thang|kenh) -> cell (target + items, để sửa)
let _nam = null;
let _history = null;   // có số hệ thống cũ → mỗi ô kèm thực bán cả tháng đó năm trước
let _ly = {};          // (thang|kenh) -> thực bán cả tháng đó năm trước, null = tháng đó chưa xong / không đủ số

function cellKey(thang, kenh) { return `${thang}|${kenh}`; }

// Đèn semantic: xanh ≥ pace, vàng ≥ 80% pace, đỏ < 80% pace. pace 0 = tháng chưa tới: chưa có gì để chấm.
function lightClass(attain, pace) {
    if (attain === null || attain === undefined || !pace) return 'kd-cell-empty';
    if (attain >= pace) return 'kd-cell-green';
    if (attain >= pace * 0.8) return 'kd-cell-amber';
    return 'kd-cell-red';
}

export async function render({ container }) {
    const now = new Date().getFullYear();
    container.innerHTML = html`
        ${banner({ title: 'Chỉ tiêu', subtitle: 'Chỉ tiêu 12 tháng của từng kênh. Bấm vào ô để nhập' })}
        <div class="kd-card">
            <label class="kd-font-bold">Năm
                <select id="kd-tg-year" style="margin-left:8px;padding:6px 12px;border-radius:10px;border:1px solid var(--kd-border);font-weight:700;">
                    ${[now + 1, now, now - 1, now - 2].map((y) => `<option value="${y}"${y === now ? ' selected' : ''}>${y}</option>`).join('')}
                </select>
            </label>
        </div>
        <div class="kd-mt-3" id="kd-tg-grid"><div class="kd-skeleton" style="height:300px;"></div></div>
    `;

    keepFields('kd-tg-year');
    const year = document.getElementById('kd-tg-year');
    _nam = Number(year.value);
    year.addEventListener('change', () => { _nam = Number(year.value); load(); });
    api.cached.itemGroups().catch(() => {});   // tải sẵn cho hộp nhập; hỏng thì hộp nhập tự tải lại và báo
    await load();
}

async function load() {
    const grid = document.getElementById('kd-tg-grid'), nam = _nam;
    if (!grid) return;   // đã sang màn khác
    grid.innerHTML = '<div class="kd-skeleton" style="height:300px;"></div>';
    try {
        const [tg, att] = await Promise.all([api.getTargets(_nam), api.getTargetAttainment(_nam)]);
        if (nam !== _nam || !grid.isConnected) return;   // đổi năm nhanh → bỏ phản hồi cũ (nhãn "T12/2025" phải đúng năm)
        _history = att.history || null;
        _ly = {};
        _cells = {};
        (tg.cells || []).forEach((c) => { _cells[cellKey(c.thang, c.kenh)] = c; });
        const attMap = {};
        (att.matrix || []).forEach((m) => { attMap[cellKey(m.thang, m.kenh)] = m; _ly[cellKey(m.thang, m.kenh)] = m.ly ?? null; });
        renderGrid(attMap);
    } catch (err) {
        if (nam !== _nam) return;
        showError(grid, err, load);
    }
}

function renderGrid(attMap) {
    let rows = '';
    for (let thang = 1; thang <= 12; thang++) {
        let tds = '';
        const gap = (_history?.gap || []).includes(`${_nam}-${String(thang).padStart(2, '0')}`);   // không hệ thống nào đủ số tháng này
        CH.forEach(([key, label]) => {
            const a = attMap[cellKey(thang, key)] || {};
            const target = a.target, actual = a.actual || 0;
            const attain = gap ? null : a.attainment_pct, pace = a.pace_pct;
            const lc = lightClass(attain, pace), later = pace === 0 && !actual;
            const inner = target != null
                ? `<div>${formatVNDShort(target)}</div>
                   <div class="kd-text-sm kd-text-muted">Thực bán ${gap || later ? '—' : formatVNDShort(actual)}</div>
                   <span class="kd-cell-light ${lc}">${later ? 'chưa tới' : percent(attain, 0)}</span>`
                : `<span class="kd-cell-light kd-cell-empty">+ nhập</span>`;
            tds += `<td data-label="${label}" class="kd-matrix-cell${target == null ? '' : ' kd-goal'}" data-thang="${thang}" data-kenh="${key}">${inner}${a.ly == null ? '' : `<div class="kd-old-ly">T${thang}/${_nam - 1}: ${formatVNDShort(a.ly)}</div>`}</td>`;
        });
        rows += `<tr><td data-label="Tháng"><b>T${thang}</b></td>${tds}</tr>`;
    }
    document.getElementById('kd-tg-grid').innerHTML = `
        <div class="kd-card">
            <table class="kd-table">
                <thead><tr><th>Tháng</th>${CH.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>
                <tbody>${rows}</tbody>
            </table>${sourceNote(_history, `Dòng nhỏ trong mỗi ô: thực bán cả tháng đó của năm trước${
                Object.values(_ly).includes(null) ? ', để trống khi tháng đó chưa xong hoặc không hệ thống nào có đủ số' : ''}.`)}
        </div>`;
    document.querySelectorAll('.kd-matrix-cell').forEach((td) => {
        td.addEventListener('click', () => openEditor(Number(td.dataset.thang), td.dataset.kenh));
    });
}

function openEditor(thang, kenh) {
    const cell = _cells[cellKey(thang, kenh)] || { thang, kenh, chi_tieu_thang: null, items: [] };
    const label = CH.find(([k]) => k === kenh)?.[1] || kenh, nam = _nam;
    let goal = written(cell.chi_tieu_thang);   // chữ trong ô chỉ tiêu tháng, theo ý người gõ
    // Số lẻ nhập trên Desk: ô hiện số nguyên thì cộng cũng số nguyên. Dưới 1.000đ thì ô hiện cả phần lẻ (xem written).
    const items = (cell.items || []).map((it) => ({ ...it, chi_tieu: it.chi_tieu >= 1000 ? Math.round(it.chi_tieu) : it.chi_tieu || 0 }));
    const ly = _ly[cellKey(thang, kenh)];
    let lyGroups = null;   // {nhóm hàng: thực bán cả tháng đó năm trước}, về sau khi hộp đã mở

    let groups = [];       // danh mục nhóm hàng, về sau khi hộp đã mở

    const body = html`<fieldset id="kd-tg-form" style="border:0;margin:0;padding:0;min-width:0;">
        <div class="kd-font-bold kd-mb-2">${label} · Tháng ${thang}/${_nam}</div>
        <label class="kd-w-full">Chỉ tiêu tháng (VND)
            <input type="text" inputmode="decimal" autocomplete="off" id="kd-tg-total" class="kd-w-full" value="${goal}" placeholder="vd 900.000.000 hay 900 tr"
                   style="padding:10px;border-radius:10px;border:1px solid var(--kd-border);margin-top:4px;">
        </label>${_history ? `<div class="kd-text-sm kd-text-muted kd-mt-2" id="kd-tg-ly">Cùng tháng năm trước (T${thang}/${_nam - 1}): ${
            ly == null ? 'chưa có đủ số cả tháng' : `thực bán <b>${formatCurrency(ly)}</b>`}</div>` : ''}
        <div class="kd-mt-3 kd-flex kd-items-center kd-justify-between">
            <span class="kd-font-bold">Chi tiết theo nhóm hàng (tuỳ chọn)</span>
            <button type="button" id="kd-tg-additem" class="kd-btn-primary" style="padding:4px 10px;"><i class="fas fa-plus"></i> Thêm nhóm hàng</button>
        </div>
        <div id="kd-tg-items" class="kd-mt-2"></div>
        <div id="kd-tg-nogroups" class="kd-text-sm kd-text-muted"></div>
        <div id="kd-tg-warn" class="kd-text-sm" style="color:var(--kd-danger);font-weight:700;margin-top:6px;"></div>
    </fieldset>`;
    const footer = html`<button type="button" id="kd-tg-save" class="kd-btn-primary kd-w-full"><i class="fas fa-save"></i> Lưu</button>`;
    showModal({ title: 'Nhập chỉ tiêu', body, footer });

    const totalInput = document.getElementById('kd-tg-total');
    const itemsWrap = document.getElementById('kd-tg-items');
    const noGroups = document.getElementById('kd-tg-nogroups');
    const warn = document.getElementById('kd-tg-warn');
    const saveBtn = document.getElementById('kd-tg-save');
    const form = document.getElementById('kd-tg-form');
    const busy = (on) => { form.disabled = saveBtn.disabled = on; };   // đang lưu mà sửa tiếp thì hộp đóng, số vừa sửa mất

    function renderItems() {
        itemsWrap.innerHTML = items.map((it, i) => `
            <div class="kd-flex kd-items-center" style="gap:6px;margin-bottom:6px;">
                <select data-i="${i}" class="kd-tg-ig" style="flex:1;min-width:0;padding:8px;border-radius:8px;border:1px solid var(--kd-border);"></select>
                <input type="text" inputmode="decimal" autocomplete="off" data-i="${i}" class="kd-tg-amt" value="${escapeHtml(it.text ?? written(it.chi_tieu))}" placeholder="VND" style="width:120px;padding:8px;border-radius:8px;border:1px solid var(--kd-border);">
                <button type="button" data-i="${i}" class="kd-tg-del kd-icon-btn" style="flex:none;color:var(--kd-danger);"><i class="fas fa-trash"></i></button>
            </div>${ly == null ? '' : '<div class="kd-text-sm kd-text-muted kd-old-tg"></div>'}`).join('');
        fillGroups();
        itemsWrap.querySelectorAll('.kd-tg-ig').forEach((el) => el.addEventListener('change', (e) => { items[Number(e.target.dataset.i)].item_group = e.target.value; showLy(); validate(); }));
        itemsWrap.querySelectorAll('.kd-tg-amt').forEach((el) => onMoney(el, (text) => { Object.assign(items[Number(el.dataset.i)], { text, chi_tieu: readMoney(text).value }); }));
        itemsWrap.querySelectorAll('.kd-tg-del').forEach((el) => el.addEventListener('click', (e) => { items.splice(Number(e.currentTarget.dataset.i), 1); renderItems(); validate(); }));
        showLy();
        validate();
    }

    // Hai hàm dưới chỉ ghi vào các dòng có sẵn: vẽ lại cả danh sách thì ô đang gõ mất con trỏ.
    /** Nhóm đã lưu ở dòng nào thì luôn có trong ô chọn, kể cả khi danh mục chưa về. */
    function fillGroups() {
        const names = [...new Set([...groups, ...items.map((it) => it.item_group).filter(Boolean)])].map(escapeHtml);
        itemsWrap.querySelectorAll('.kd-tg-ig').forEach((sel, i) => {
            sel.innerHTML = `<option value="">— nhóm hàng —</option>${names.map((g) => `<option value="${g}">${g}</option>`).join('')}`;
            sel.value = items[i].item_group || '';
        });
    }

    function showLy() {
        itemsWrap.querySelectorAll('.kd-old-tg').forEach((el, i) => {
            const g = items[i].item_group;
            el.textContent = !lyGroups || !g ? '' : lyGroups[g] ? `năm trước ${formatCurrency(lyGroups[g])}` : 'năm trước không có doanh số ở đúng nhóm này';
        });
    }

    /** Ô tiền: đọc lại sau mỗi phím; rời ô thì viết lại số đã hiểu ("900 tr" → 900.000.000) cho người gõ đối chiếu. take: nhận chữ theo ý người gõ. */
    function onMoney(el, take) {
        show(el, el.value);
        el.addEventListener('input', (e) => { take(typed(el, e)); validate(); });
        el.addEventListener('change', () => {
            const { value } = readMoney(typed(el));
            if (value !== null) show(el, written(value));
            take(el.value);
            validate();
        });
    }

    /** Vì sao chưa lưu được | ''. Ô không đọc được số thì nói ra, không coi là 0. */
    function problem() {
        const total = readMoney(goal);
        if (total.value === null) return `Chỉ tiêu tháng: ${total.why}`;
        const bad = items.findIndex((it) => it.chi_tieu === null || (it.chi_tieu && !it.item_group));
        if (bad >= 0) return `Dòng ${bad + 1}: ${items[bad].chi_tieu ? 'chưa chọn nhóm hàng' : readMoney(items[bad].text).why}`;
        const sum = items.reduce((s, it) => s + (it.chi_tieu || 0), 0);
        return items.length && Math.round(sum) !== Math.round(total.value) ? `Tổng chi tiết ${formatNumber(sum)} ≠ chỉ tiêu tháng ${formatNumber(total.value)}` : '';
    }

    function validate() {
        warn.textContent = problem();
        saveBtn.disabled = !!warn.textContent; saveBtn.style.opacity = warn.textContent ? 0.5 : 1;
    }

    document.getElementById('kd-tg-additem').addEventListener('click', () => { items.push({ item_group: '', chi_tieu: 0 }); renderItems(); });
    onMoney(totalInput, (text) => { goal = text; });
    renderItems();
    api.cached.itemGroups().then((list) => { groups = list.map((g) => g.name); fillGroups(); }, (err) => {
        noGroups.textContent = `Chưa tải được danh mục nhóm hàng: ${err.message}`;
    });
    if (ly != null) {
        api.getTargetAttainment(_nam, thang).then((d) => {
            const row = (d.matrix || []).find((m) => m.kenh === kenh);
            lyGroups = Object.fromEntries((row?.by_item_group || []).map((g) => [g.item_group, g.ly]));
            showLy();
        }).catch(() => {});   // chỉ là số tham khảo: thiếu nó vẫn nhập chỉ tiêu được
    }

    saveBtn.addEventListener('click', async () => {
        const total = readMoney(goal).value;
        if (!total) { showToast('Nhập chỉ tiêu tháng', 'warning'); return; }
        const payload = {
            nam, thang, kenh,
            chi_tieu_thang: total,
            modified: cell.modified,   // người khác vừa sửa ô này thì máy chủ từ chối; máy chủ bản cũ không cho biết thì không gửi
            items: items.filter((it) => it.item_group).map((it) => ({ item_group: it.item_group, chi_tieu: it.chi_tieu || 0 })),
        };
        busy(true);
        try {
            const { modified } = await api.saveTarget(payload);
            store.invalidate('overview');   // Tổng quan giữ số 2 phút: về đó phải thấy chỉ tiêu vừa lưu
            if (nam === _nam) _cells[cellKey(thang, kenh)] = { ...cell, ...payload, modified };   // mở lại ô này trước khi lưới tải xong
            if (saveBtn.isConnected) closeModal();   // trong lúc lưu người dùng có thể đã mở hộp của ô khác: không đóng hộp đó
            showToast(`Đã lưu chỉ tiêu ${label} T${thang}/${nam}`, 'success');
            load();
        } catch (err) {
            busy(false);
            showToast(`Lỗi lưu chỉ tiêu ${label} T${thang}/${nam}: ${err.message}`, 'error', 8000);
            if (err.status === 417) load();   // máy chủ từ chối: có thể người khác vừa sửa, lưới phía sau hiện số mới
        }
    });
}
