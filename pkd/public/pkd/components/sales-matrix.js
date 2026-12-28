// Bảng doanh số khách × tháng (năm tài chính) — port từ npp components/sales-matrix.
// Dữ liệu: pkd.api.manager.sales_matrix → { months:[{key,label}], rows:[{customer,
//   customer_name, monthly:{key:val}, total}], totals:{grand_total, monthly},
//   fiscal_year, fy_start, meta{noun} }. Có số hệ thống cũ: thêm history, fiscal_years (mới → cũ), compare và rows[] / totals.compare
//   [năm nay, năm trước]; rows[].old_only = khách của hệ thống cũ chưa nối với khách trên ERPNext.

import { html } from '../lib/dom.js';
import { formatCurrency, formatVNDShort, formatDate, escapeHtml } from '../lib/format.js';
import { customerHref } from '../lib/links.js';
import { paged } from './data-table.js';
import { compareNote, customerName, gapMonths, growthCell, growthLabel, insideOld, monthSpan, oldTagNote, sourceNote } from './old-figures.js';

const STK = 'position:sticky;left:0;z-index:1;min-width:170px;';

function cell(v, dl) {
    return v ? `<td${dl} class="kd-text-end" title="${formatCurrency(v)}">${formatVNDShort(v)}</td>`
             : `<td${dl} class="kd-text-end kd-text-muted">—</td>`;
}

/**
 * @param d               kết quả sales_matrix
 * @param opts.showKpis   2 thẻ KPI phía trên — mặc định true
 * @param opts.title      tiêu đề h3 trong thẻ bảng
 * @param opts.showMeta   dòng meta gọn trong thẻ — mặc định false
 * @param opts.detailHref (customer) => href mở chi tiết
 * @param opts.period     bảng không theo năm tài chính: tên khoảng thời gian, vd "12 tháng gần nhất"
 * @param opts.source     false: màn đã có câu nguồn số ở khối khác, dưới bảng chỉ ghi phần riêng của bảng
 * @param opts.key        như key của paged()
 */
export function salesMatrixHtml(d, opts = {}) {
    const showKpis = opts.showKpis !== false;
    const noun = (d.meta && d.meta.noun) || 'KH';
    // detailHref === null → hàng không phải link (vd siêu thị theo địa chỉ giao).
    const detailHref = opts.detailHref === null ? null
        : (opts.detailHref || customerHref);
    const months = d.months || [];
    const rows = d.rows || [];
    const t = d.totals || {};
    const colT = t.monthly || {};
    if (!rows.length) {
        return '<div class="kd-empty"><div class="kd-empty-icon">📭</div><div class="kd-empty-title">Chưa có dữ liệu doanh số</div></div>';
    }
    const h = d.history, cmp = h && d.compare, done = !!h && d.fiscal_year !== d.fiscal_years[0];   // done: năm đã xong
    const sumLabel = opts.period ? 'Tổng' : done ? 'Cả năm' : 'Từ đầu năm', growLabel = growthLabel(cmp);
    const dl = (label) => (h ? ` data-label="${escapeHtml(label)}"` : '');   // điện thoại đổi bảng thành thẻ: số nào cũng cần nhãn
    const gap = h ? gapMonths(h).length : 0, brief = opts.source === false;
    const note = cmp || !gap || brief ? compareNote(cmp, h) : '';   // thiếu số: sourceNote đã nói
    const loose = h ? rows.filter((r) => r.old_only).length : 0, hint = loose ? oldTagNote() : '';
    const people = `${rows.length - loose} ${escapeHtml(noun)}${loose ? ` + ${loose} của hệ thống cũ` : ''}`;
    const notes = `${note ? `<div class="kd-old-note">${escapeHtml(note).replace(/T\d+(?:\/\d{4})?–T\d+\/\d{4}/g, '<span class="kd-old-nb">$&</span>')}</div>` : ''}${!h || !(h.cur || h.prev || gap) ? '' : !brief ? sourceNote(h, hint) : hint && `<div class="kd-old-note">${hint}</div>`}`;
    const lost = h ? gapMonths(h, 'cur') : [];   // tháng không hệ thống nào đủ số: tổng là "—", không phải 0
    // Khách cũ chưa nối, năm có tháng trên ERPNext: chưa biết họ mua bao nhiêu (có thể dưới tên khác), cũng không phải 0.
    const unknown = (r) => r.old_only && !r.total && months[months.length - 1].key > h.cutover;
    const monthHead = months.map((m) => `<th class="kd-text-end" style="white-space:nowrap;">${escapeHtml(m.label)}</th>`).join('');

    const kpis = showKpis ? html`
        <div class="kd-kpi-grid">
            <div class="kd-kpi-card"><div class="kd-kpi-label">Năm tài chính</div>
                <div class="kd-kpi-value" style="font-size:1.15rem;">${escapeHtml(String(d.fiscal_year || ''))}</div>
                <div class="kd-kpi-sub">${done ? monthSpan(months[0].key, months[months.length - 1].key) : `Từ ${d.fy_start ? formatDate(d.fy_start) : ''} đến nay`}</div></div>
            <div class="kd-kpi-card"><div class="kd-kpi-label">Tổng doanh số kênh (${done ? 'cả năm' : 'từ đầu năm'})</div>
                <div class="kd-kpi-value">${formatVNDShort(t.grand_total || 0)}</div>
                <div class="kd-kpi-sub">${people}</div></div>
        </div>` : '';
    const title = opts.title ? `<h3 class="kd-font-bold">${escapeHtml(opts.title)}</h3>` : '';
    const meta = opts.showMeta ? `<div class="kd-text-sm kd-text-muted" style="margin:.25rem 0 .5rem;">${opts.period ? escapeHtml(opts.period) : `Năm tài chính ${escapeHtml(String(d.fiscal_year || ''))}${d.fy_start ? ' · từ ' + formatDate(d.fy_start) + ' đến nay' : ''}`} · Tổng ${formatVNDShort(t.grand_total || 0)} · ${people}</div>` : '';

    // Bảng phân trang 10 dòng/trang; dòng "Tổng cộng" luôn là tổng TOÀN BỘ.
    const tableHtml = paged({
        rows,
        pageSize: 10,
        key: opts.key,
        render: (slice, start) => html`
            <div${h ? ' class="kd-old-matrix"' : ''} style="overflow-x:auto;">
            <table class="kd-table">
                <thead><tr>
                    <th style="${STK}background:var(--kd-surface-2);z-index:2;">#  ${escapeHtml(noun)}</th>
                    ${monthHead}
                    <th class="kd-text-end" style="white-space:nowrap;">${sumLabel}</th>${cmp ? `<th class="kd-text-end" style="white-space:nowrap;">${escapeHtml(growLabel).replace(' (', '<br>(')}</th>` : ''}
                </tr></thead>
                <tbody>
                    ${slice.map((r, i) => html`<tr>
                        <td${dl(noun)} style="${STK}background:var(--kd-surface);">
                            <strong style="color:var(--kd-text-muted);">${start + i + 1}.</strong>
                            ${r.old_only ? customerName(r.customer_name, null, true) : detailHref ? `<a href="${detailHref(r.customer)}" class="kd-link">${escapeHtml(r.customer_name)}</a>` : `<strong>${escapeHtml(r.customer_name)}</strong>`}</td>
                        ${months.map((m) => cell(r.monthly[m.key] || 0, dl(m.label))).join('')}
                        <td${dl(sumLabel)} class="kd-text-end">${unknown(r) ? '—' : `<strong title="${formatCurrency(r.total)}">${formatVNDShort(r.total)}</strong>`}</td>${
                            cmp ? `<td${dl(growLabel)} class="kd-text-end">${growthCell(r.compare, { oldOnly: r.old_only && !insideOld(cmp, h) })}</td>` : ''}
                    </tr>`).join('')}
                </tbody>
                <tfoot><tr style="border-top:2px solid var(--kd-border);font-weight:800;">
                    <td style="${STK}background:var(--kd-surface-2);">Tổng cộng (toàn bộ)</td>
                    ${months.map((m) => (!colT[m.key] && lost.includes(m.key) ? cell(0, dl(m.label)) : `<td${dl(m.label)} class="kd-text-end" title="${formatCurrency(colT[m.key] || 0)}">${formatVNDShort(colT[m.key] || 0)}</td>`)).join('')}
                    <td${dl(sumLabel)} class="kd-text-end"><strong title="${formatCurrency(t.grand_total || 0)}">${formatVNDShort(t.grand_total || 0)}</strong></td>${
                        cmp ? `<td${dl(growLabel)} class="kd-text-end">${growthCell(t.compare)}</td>` : ''}
                </tr></tfoot>
            </table>
            </div>`,
    });

    return html`
        ${kpis}
        <div class="kd-card ${showKpis ? 'kd-mt-3' : ''}">
            ${title}${meta}
            ${tableHtml}
            <p class="kd-text-sm kd-text-muted kd-mt-2">Doanh số = tổng hoá đơn (đã loại HĐ đầu kỳ). Chạm vào ô để xem số đầy đủ; bấm tên để mở chi tiết.</p>${notes}
        </div>
    `;
}
