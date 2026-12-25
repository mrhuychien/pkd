// Số tiền người dùng gõ hoặc dán: "150.000.000", "150,000,000", "150 000 000", "150000000 đ", "150 tr", "1,5 tỷ" đều hiểu được.
// KHÔNG ĐOÁN: số có hai cách hiểu thì trả lý do để nơi gọi hỏi lại — coi là 0 hay lấy phần đọc được đều là ghi sai số.
// Không DOM. File riêng vì trang mở từ bản trước giữ format.js cũ: view mới đòi thêm tên ở đó thì màn không mở được.

import { formatNumber } from './format.js';

const UNIT = { k: 1e3, 'nghìn': 1e3, 'ngàn': 1e3, tr: 1e6, 'triệu': 1e6, trieu: 1e6, 'tỷ': 1e9, 'tỉ': 1e9, ty: 1e9, ti: 1e9 };
const MAX = 1e12;   // cột tiền của Frappe chứa tối đa 12 chữ số hàng đơn vị; máy chủ chặn cùng ngưỡng (utils.posted_money)
const NOT_MONEY = 'không phải số tiền', UNCLEAR = 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ (viết liền như 150000000 cũng được)';
const TWO = 'có hai cột số: chỉ chép cột khách và cột mục tiêu';

const squash = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();   // \s gồm cả dấu cách không ngắt của Excel

/** Phần chữ số → số | null: không chắc. unit: sau nó có "tr", "tỷ"…, khi đó phần lẻ mới có nghĩa. */
function digits(text, unit) {
    const s = text.replace(/^0+(?=\d)/, '');   // ô đang có số 0 mà gõ tiếp vào: "0150.000.000"
    if (/^\d+$/.test(s)) return Number(s);
    if (!unit && /,\d{4,}$/.test(s)) return null;   // "98000000,150000000": hai cột ngăn bằng dấu phẩy
    // Nhóm ba chữ số cùng một dấu ngăn, có thể kèm phần lẻ sau dấu còn lại. Không chắc: "1,250 tỷ" = 1,25 hay 1250 tỷ, "150.000,000" =
    // 150 nghìn hay 150 triệu gõ lẫn dấu. Nhóm đầu là 0 thì không phải hàng nghìn: "0,150 tỷ" = 150 triệu.
    const groups = /^[1-9]\d{0,2}([., ])\d{3}(?:\1\d{3})*(?:(?!\1)[.,](\d+))?$/.exec(s);
    if (groups) {
        const [, , cents = ''] = groups;
        if (cents.length === 3 || (unit && /^\d+,\d{3}$/.test(s))) return null;
        return Number(`${(cents ? s.slice(0, -cents.length - 1) : s).replace(/\D/g, '')}.${cents || 0}`);
    }
    // Một dấu lẻ: "1,5 tỷ", "150000000.00". Không có đơn vị thì chỉ nhận khi phần nguyên đã đủ dài để không thể là hàng nghìn thiếu số.
    const one = /^(\d+)[.,](\d+)$/.exec(s);
    return one && (unit || (one[1].length > 3 && one[2].length !== 3)) ? Number(`${one[1]}.${one[2]}`) : null;
}

/** → { value, why }: value = số đồng, nguyên (ô trống = 0) | null khi không đọc chắc được, why = lý do. */
export function readMoney(text) {
    const s = squash(text);
    if (!s) return { value: 0, why: '' };
    if (/^[-–—−(]/.test(s)) return { value: null, why: 'số âm' };
    const body = s.replace(/^(?:vnđ|vnd|₫)\s*/, '').replace(/\s*(?:vnđ|vnd|đồng|dong|đ|₫)\.?$/, '');
    const [, num, unit] = /^(.*?)\s*(k|nghìn|ngàn|tr|triệu|trieu|tỷ|tỉ|ty|ti)?\.?$/.exec(body);
    if (!/^\d[\d., ]*$/.test(num)) return { value: null, why: NOT_MONEY };
    const n = digits(num, !!unit);
    if (n === null) return { value: null, why: UNCLEAR };
    const value = Math.round(n * (UNIT[unit] || 1));
    if (value > 0 && value < 1000) return { value: null, why: 'số quá nhỏ: ghi đủ số đồng, hoặc thêm "tr", "tỷ"' };
    return value < MAX ? { value, why: '' } : { value: null, why: 'số quá lớn' };
}

/** Ô này là số, dù đọc được hay không: "912345678", "0", "150.5". */
const numeric = (cell) => !!cell && readMoney(cell).why !== NOT_MONEY;
const unquote = (cell) => (/^".*"$/.test(cell.trim()) ? cell.trim().slice(1, -1).replace(/""/g, '"') : cell).trim();   // ô có dấu nháy chép từ Excel

/** Dán "khách <tab | phẩy | dấu cách> số tiền", mỗi dòng một khách. rows: các khách đang có [{customer: mã, customer_name}].
 *  → { hits: Map(mã khách → { amount, line }), bad: [{ line, text, why }] }: dòng nào không chắc thì nằm ở bad, không điền thay. */
export function readPasted(text, rows) {
    const byCode = new Map(), byName = new Map(), hits = new Map(), bad = [];
    rows.forEach((r) => {
        byCode.set(squash(r.customer), [r.customer]);
        const name = squash(r.customer_name);
        if (name) byName.set(name, [...(byName.get(name) || []), r.customer]);
    });
    const find = (s) => byCode.get(squash(s)) || byName.get(squash(s)) || [];

    const lines = text.split(/\r?\n/);
    // Ô trống ở cuối mọi dòng là cột chép thừa; chỉ trống ở vài dòng thì những dòng đó chưa có số tiền.
    const spare = Math.min(...lines.filter((l) => l.trim() && l.includes('\t')).map((l) => (/\s*$/.exec(l)[0].match(/\t/g) || []).length));

    /** Một dòng → { who: các khách khớp, amount: chữ của số tiền } | { why }. */
    function split(line) {
        const cells = line.split('\t').map(unquote);
        if (cells.length > 1) {   // nhiều cột: ô cuối là số tiền; mã, tên nằm ở ô nào phía trước cũng được
            const last = Math.max(1, cells.length - 1 - spare), before = cells.slice(0, last), hit = before.map(find), found = hit.filter((x) => x.length);
            const who = found.length ? found.reduce((x, y) => x.filter((c) => y.includes(c))) : find(before.join(' '));
            if (!who.length) return { why: found.length ? 'dòng này có tên của hai khách khác nhau' : 'không có khách nào tên hay mã này trong bảng' };
            // "tên | tháng trước | mục tiêu": không biết cột nào là mục tiêu.
            const two = cells[last] && found.length && before.slice(hit.lastIndexOf(found[found.length - 1]) + 1).some(numeric);
            return two ? { why: TWO } : { who, amount: cells[last] };
        }
        // Một cột: tên có thể có dấu phẩy, dấu cách, chữ số; số tiền cũng vậy → thử từng chỗ ngắt, chỉ nhận khi đúng một chỗ hợp lệ.
        const s = cells[0], cuts = [];
        for (const m of s.matchAll(/\s*[,;:|=]\s*|\s+/g)) {
            const who = find(s.slice(0, m.index).replace(/[\s,;:|=]+$/, ''));
            if (who.length) cuts.push({ who, amount: s.slice(m.index).replace(/^[\s,;:|=]*(?:[-–—]\s+)?/, '') });
        }
        const good = cuts.filter((c) => c.amount && readMoney(c.amount).value !== null);
        if (good.length > 1) return { why: 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu tab' };
        const cut = good[0] || cuts[cuts.length - 1];
        if (!good.length && cut?.amount.split(/[,;|]/).filter((x) => readMoney(x).value >= 1000).length > 1) return { why: TWO };
        return cut || { why: find(s).length ? 'không có số tiền' : 'không có khách nào tên hay mã này trong bảng' };
    }

    lines.forEach((raw, i) => {
        if (!raw.trim()) return;
        const line = i + 1, miss = (why) => bad.push({ line, text: sample(raw), why }), got = split(raw);
        if (got.why) return miss(got.why);
        if (got.who.length > 1) return miss(`có ${got.who.length} khách cùng tên này: dùng mã khách (${got.who.slice(0, 3).join(', ')})`);
        const { value, why } = readMoney(got.amount), [customer] = got.who, before = hits.get(customer);
        if (!got.amount) return miss('không có số tiền');
        if (value === null) return miss(why);
        if (!value) return miss('số 0: muốn bỏ mục tiêu thì sửa ngay trong bảng');
        if (before && before.amount !== value) return miss(`khách này đã có ở dòng ${before.line} với số ${formatNumber(before.amount)}`);
        if (!before) hits.set(customer, { amount: value, line });
    });
    return { hits, bad };
}

const sample = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };
