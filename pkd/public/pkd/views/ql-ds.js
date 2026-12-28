import { html } from '../lib/dom.js';
import { escapeHtml } from '../lib/format.js';
import * as api from '../lib/api.js';
import { kept, remember } from '../lib/kept.js';
import { banner } from '../components/banner.js';
import { showError } from '../components/error-state.js';
import { qlNav, channelOf, CHANNEL_LABEL, CHANNEL_NOUN } from '../components/ql-nav.js';
import { salesMatrixHtml } from '../components/sales-matrix.js';

let seq = 0;   // phản hồi của năm / kênh chọn trước về muộn thì bỏ

// ─── Bảng doanh số khách × tháng theo kênh (port từ npp quan-ly-doanhso) ─────
export async function render({ container, query }) {
    const k = channelOf(query);
    container.innerHTML = html`
        ${banner({ title: `Bảng doanh số ${CHANNEL_NOUN[k]}`, subtitle: `Kênh ${CHANNEL_LABEL[k]} — tổng từ đầu năm tài chính + chi tiết từng tháng` })}
        ${qlNav('ds', k)}
        <div id="kd-ds-body"><div class="kd-skeleton" style="height:320px;"></div></div>
    `;
    await load(document.getElementById('kd-ds-body'), k, kept('year'));
}

async function load(body, k, year) {
    const my = ++seq, fresh = () => my === seq && body.isConnected;
    let picker = body.querySelector('.kd-ql-filters');
    // Đổi năm: ô chọn đứng yên (giữ cả tiêu điểm bàn phím), chỉ thay phần dưới nó.
    const fill = (content) => {
        if (!picker) { body.innerHTML = content; return; }
        while (picker.nextSibling) picker.nextSibling.remove();
        picker.insertAdjacentHTML('afterend', content);
    };
    if (picker) fill('<div class="kd-skeleton" style="height:320px;"></div>');
    try {
        const d = await api.mgr.salesMatrix(k, year);
        if (!fresh()) return;
        if (picker && d.fiscal_year !== year) picker = null;   // số hệ thống cũ vừa bị tắt: bảng về năm hiện tại, ô chọn cũ không còn đúng
        fill((picker ? '' : yearPicker(d)) + salesMatrixHtml(d, {
            showKpis: true,
            detailHref: (c) => `#/ql-khach?k=${k}&c=${encodeURIComponent(c)}`,
            key: ['matrix', d.fiscal_year],
        }));
        if (!picker) body.querySelector('#kd-ds-year')?.addEventListener('change', (e) => { remember('year', e.target.value); load(body, k, e.target.value); });
    } catch (err) {
        if (!fresh()) return;
        fill('<div></div>');
        showError(body.lastElementChild, err, () => load(body, k, year));
    }
}

/** Ô chọn năm tài chính: có số hệ thống cũ thì xem lại được các năm trước. */
function yearPicker({ fiscal_years: years = [], fiscal_year: now }) {
    if (years.length < 2) return '';
    return `<div class="kd-ql-filters"><label for="kd-ds-year" class="kd-font-bold">Năm tài chính</label><select id="kd-ds-year">${
        years.map((y) => `<option value="${escapeHtml(y)}"${y === now ? ' selected' : ''}>${escapeHtml(y)}</option>`).join('')}</select></div>`;
}
