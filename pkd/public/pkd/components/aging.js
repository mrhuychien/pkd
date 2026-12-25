// Phần công nợ không nằm trong các ô tuổi nợ, không nằm trong danh sách hoá đơn còn nợ: nói ra để người xem khỏi cộng thấy lệch.
import { formatVNDShort } from '../lib/format.js';

/** Từ 1 ₫ trở lên (bỏ phần lẻ do cộng số thực). */
export const some = (v) => Math.round(v || 0) > 0;
/** Màu cảnh báo cho số tiền, số khách: chỉ khi có gì để báo, 0 ₫ thì chữ thường. */
export const tint = (v, color) => (some(v) ? `color:var(--kd-${color});` : '');
const note = (...lines) => (lines.some(Boolean) ? `<p class="kd-text-sm kd-text-muted kd-mt-2">${lines.filter(Boolean).join(' ')}</p>` : '');

/** Dưới bảng tuổi nợ. unknown: nợ không ứng với hoá đơn nào; advance: khách trả trước. overdue: màn có ghi số nợ quá hạn. */
export const agingNote = ({ unknown, advance } = {}, overdue = false) => note(
    some(unknown) && `Còn ${formatVNDShort(unknown)} nợ không ứng với hoá đơn nào nên không biết tuổi nợ${overdue ? ', được tính vào nợ quá hạn' : ''}.`,
    some(advance) && `Tổng nợ đã trừ ${formatVNDShort(advance)} khách trả trước.`);

/** Dưới danh sách hoá đơn còn nợ của một khách. amount: khách đã trả mà chưa gắn vào hoá đơn nào (phiếu thu, phiếu trả hàng, bút toán giảm nợ). */
export const unmatchedNote = (amount) => note(
    some(amount) && `Có ${formatVNDShort(amount)} khách đã trả (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào, nên các hoá đơn cộng lại lớn hơn tổng công nợ.`);
