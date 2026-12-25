// Ô nhập số tiền: viết số ra ô và đọc lại chữ trong ô theo ý người gõ. Đọc chữ thành số thì ở lib/money.js.
// Cùng nội dung với lib/money-field.js của app npp (/npp): sửa thì sửa cả hai.
import { formatNumber } from './format.js';

/** Số viết trong ô. Không có số thì để trống: có sẵn số 0 mà con trỏ rơi vào trước nó thì 150000000 gõ vào thành 1.500.000.000.
 *  Dưới 1.000đ là số bản trước đọc nhầm dấu chấm ("1.500.000.000" thành 1,5): viết cả phần lẻ, có vậy thêm "tỷ" vào mới ra đúng số.
 *  Phần lẻ ba chữ số thì thêm số 0 ("1,1250"): để "1,125" thì chỉ bấm Lưu là thành 1.125đ. */
export const written = (n) => (!n ? '' : n < 1000 ? String(n).replace('.', ',').replace(/,\d{3}$/, '$&0') : formatNumber(n));

const _ours = new WeakMap();   // ô → chữ đang hiện, khi mọi dấu chấm trong đó đều do màn viết

/** Màn viết chữ vào ô. */
export function show(inp, text) {
    inp.value = text;
    _ours.set(inp, /^\d{1,3}(\.\d{3})*$/.test(text) ? text : '');
}

/** Chữ trong ô, để đưa vào readMoney; gọi ở mỗi sự kiện "input" (e). Ô hiện "100.000.000" do màn viết mà người dùng chỉ thêm hay xoá chữ số
 *  ("100.000.0000") thì dấu chấm không phải của người gõ: chỉ tính các chữ số, ra "1.000.000.000". Có gõ dấu hay chữ thì đúng như đã gõ. Các chữ
 *  số ra dưới 1 triệu cũng vậy: "00.000.000" lúc xoá chữ số đầu để gõ số khác không phải là 0. Dán cũng vậy, dù trùng vài chữ số với số đang có:
 *  "1.833333" (bảng tính bằng tỷ) dán đè lên "1.500.000.000" không phải là 1.833.333đ. */
export function typed(inp, e) {
    const old = _ours.get(inp) || '', text = inp.value, plain = text.replace(/\./g, '');
    let a = 0, b = 0;   // số ký tự còn nguyên ở đầu và ở cuối
    while (a < old.length && old[a] === text[a]) a++;
    while (b < Math.min(old.length, text.length) - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
    // Bàn phím điện thoại dán hộ thì trình duyệt báo là gõ, nhưng cả đoạn chữ vào một lúc, có dấu chấm trong đó.
    const pasted = /^insertFrom/.test(e?.inputType) || (e?.inputType === 'insertText' && /\D/.test(e.data));
    const ours = !!old && !pasted && /^\d*$/.test(text.slice(a, text.length - b));
    _ours.set(inp, ours ? text : '');
    return ours && /^[1-9]\d{6}/.test(plain) ? formatNumber(Number(plain)) : text;
}
