// Số tiền người dùng gõ hoặc dán: "150.000.000", "150,000,000", "150 000 000", "150000000 đ", "150 tr", "1,5 tỷ" đều hiểu được.
// KHÔNG ĐOÁN: số có hai cách hiểu thì trả lý do để nơi gọi hỏi lại — coi là 0 hay lấy phần đọc được đều là ghi sai số.
// Không DOM. Cùng luật với lib/money.js của app npp (/npp): hai app ghi chung Customer.custom_monthly_target, sửa luật thì sửa cả hai.
// File riêng vì trang mở từ bản trước giữ format.js cũ: view mới đòi thêm tên ở đó thì màn không mở được.

import { formatNumber } from './format.js';

const UNIT = { k: 1e3, 'nghìn': 1e3, 'ngàn': 1e3, tr: 1e6, 'triệu': 1e6, trieu: 1e6, 'tỷ': 1e9, 'tỉ': 1e9, ty: 1e9, ti: 1e9 };
const MAX = 1e12;   // cột tiền của Frappe chứa tối đa 12 chữ số hàng đơn vị; máy chủ chặn cùng ngưỡng (utils.posted_money)
const NOT_MONEY = 'không đọc được số tiền (viết như 150.000.000, 150 tr, 1,5 tỷ)', NO_MONEY = 'không có số tiền';
const UNCLEAR = 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ (viết liền như 150000000 cũng được)';
const NOBODY = 'không có khách nào tên hay mã này trong bảng', JUST = 'chỉ chép cột khách và cột mục tiêu', TWO = `có hai cột số: ${JUST}`;

const squash = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();   // \s gồm cả dấu cách không ngắt của Excel
/** Dấu thanh dời về cuối tiếng: "hoà" và "hòa", "thuỷ" và "thủy" là một, tuỳ bộ gõ. key: chữ đã qua squash. */
const tone = (key) => key.normalize('NFD').replace(/([\u0300\u0301\u0303\u0309\u0323])([a-z\u0302\u0306\u031b]+)/g, '$2$1');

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
    const sign = /^[-–—−(]\s*(?:vnđ|vnd|đ|₫)?\s*(\d?)/.exec(s);
    if (sign) return { value: null, why: sign[1] ? 'số âm' : /\d/.test(s) ? NOT_MONEY : NO_MONEY };   // " -   ₫" là số 0 ở cột kiểu kế toán của Excel
    const body = s.replace(/^(?:vnđ|vnd|₫)\s*/, '').replace(/\s*(?:vnđ|vnd|đồng|dong|đ|₫)\.?$/, '');
    const [, num, unit] = /^(.*?)\s*(k|nghìn|ngàn|tr|triệu|trieu|tỷ|tỉ|ty|ti)?\.?$/.exec(body);
    if (!/^\d[\d., ]*$/.test(num)) return { value: null, why: NOT_MONEY };
    const n = digits(num, !!unit);
    if (n === null) return { value: null, why: UNCLEAR };
    const value = Math.round(n * (UNIT[unit] || 1));
    if (value > 0 && value < 1000) return { value: null, why: 'số quá nhỏ: ghi đủ số đồng, hoặc thêm "tr", "tỷ"' };
    return value < MAX ? { value, why: '' } : { value: null, why: 'số quá lớn' };
}

/** Ô này là của một cột số, dù đọc được hay không: "0", "150.5", "-", "#N/A", "########", "1,5E+08", "1 tỷ 200 triệu", "150.000.000/tháng".
 *  Không kể "12 Trần Phú", "20%". */
const NUMBER = new RegExp(`^[-–—−(#]|^[\\d., ]+(?:e\\+|(?:${Object.keys(UNIT).join('|')})(?!\\p{L}))|^(?:[., ]?\\d){6}`, 'u');
const numeric = (cell) => !!cell && (readMoney(cell).why !== NOT_MONEY || NUMBER.test(squash(cell)));
const unquote = (cell) => (/^".*"$/.test(cell.trim()) ? cell.trim().slice(1, -1).replace(/""/g, '"') : cell).trim();   // ô có dấu nháy chép từ Excel

/** Dán "khách <tab | phẩy | dấu cách> số tiền", mỗi dòng một khách. rows: các khách đang có [{customer: mã, customer_name}].
 *  → { hits: Map(mã khách → { amount, line }), bad: [{ line, text, why }] }: dòng nào không chắc thì nằm ở bad, không điền thay. */
export function readPasted(text, rows) {
    const byCode = new Map(), byName = new Map(), byTone = new Map(), hits = new Map(), bad = [];
    const add = (map, key, code) => { const old = map.get(key) || []; if (key && !old.includes(code)) map.set(key, [...old, code]); };
    rows.forEach((r) => [[byCode, r.customer], [byName, r.customer_name]].forEach(([map, s]) => { add(map, squash(s), r.customer); add(byTone, tone(squash(s)), r.customer); }));
    const find = (s) => { const key = squash(s); return byCode.get(key) || byName.get(key) || byTone.get(tone(key)) || []; };

    /** Các ô của một dòng → { who: các khách khớp, amount: chữ của số tiền, at: cột có tên hay mã } | { why }. */
    function split(cells) {
        if (cells.length > 1) {   // nhiều cột: ô cuối là số tiền; mã, tên nằm ở ô nào phía trước cũng được
            const amount = cells[cells.length - 1], front = cells.slice(0, -1), hit = front.map(find), found = hit.filter((x) => x.length);
            const who = found.length ? found.reduce((x, y) => x.filter((c) => y.includes(c))) : find(front.join(' '));
            return who.length ? { who, amount, at: hit.lastIndexOf(found[found.length - 1]) } : { why: found.length ? 'dòng này có tên của hai khách khác nhau' : NOBODY };
        }
        // Một cột: tên có thể có dấu phẩy, dấu cách, chữ số; số tiền cũng vậy → thử từng chỗ ngắt, chỉ nhận khi đúng một chỗ hợp lệ.
        const [s] = cells, cuts = [];
        for (const m of s.matchAll(/\s*[,;:|=]\s*|\s+/g)) {
            const who = find(s.slice(0, m.index));
            if (who.length) cuts.push({ who, blank: !m[0].trim(), amount: s.slice(m.index + m[0].length).replace(/^[-–—]\s+/, '') });
        }
        const good = cuts.filter((c) => c.amount && readMoney(c.amount).value !== null), last = cuts[cuts.length - 1];
        // "Đại lý X 2 150 tr" mà bảng chỉ có "Đại lý X": số 2 là của tên, không phải 2.150 tr.
        if (good.length > 1 || (good.length && good[0].blank && /^\d{1,3}\s+[1-9]/.test(good[0].amount))) return { why: 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu hai chấm' };
        if (good.length) return good[0];
        if (!last) return { why: find(s).length ? NO_MONEY : NOBODY };
        const sums = (by) => last.amount.split(by).filter((x) => readMoney(x).value >= 1000).length;
        if (sums(/[,;|]/) > 1 || sums(/\s+/) > 1) return { why: TWO };
        return readMoney(/^[^,;:|=].*(?:[:;|=]|,\s)(.*)/.exec(last.amount)?.[1]).value ? { why: NOBODY } : last;   // "Đại lý X 2: 150 tr": số thì rõ, cái chưa có là tên
    }

    const lines = text.split(/\r?\n/).map((raw, i) => ({ line: i + 1, text: sample(raw), cells: raw.split('\t').map(unquote) })).filter((l) => l.text);
    // Giữa cột tên và cột cuối còn cột số khác thì không biết cột nào là mục tiêu. Một dòng cho thấy vậy là đủ cho cả bảng dán: ở dòng để trống
    // mục tiêu hay ghi "chờ duyệt", số cuối dòng là của cột kia. Khách không có trong bảng cũng tính, miễn ô đó rõ là số tiền (dòng đầu bảng có thể đánh số cột).
    const name = {}, two = {};   // theo số ô của dòng: cột tên; dòng đầu tiên có hai cột số
    lines.forEach((l) => { const n = l.cells.length; Object.assign(l, split(l.cells)); name[n] = Math.max(name[n] ?? -1, l.at ?? -1); });
    lines.forEach((l) => {
        const n = l.cells.length, at = l.who ? l.at : name[n], more = at >= 0 ? l.cells.slice(at + 1, -1).filter(numeric).map(readMoney) : [];
        l.two = more.length > 0;
        if (more.some(({ value, why }) => (l.who ? why !== NO_MONEY : value >= 1000))) two[n] = two[n] || l.line;   // dấu "-" có thể là ô tỉnh bỏ trống
    });
    lines.forEach((l) => {
        const miss = (why) => bad.push({ line: l.line, text: l.text, why });
        if (l.why) return miss(l.why);
        if (l.who.length > 1) return miss(`có ${l.who.length} khách cùng tên này: dùng mã khách (${l.who.slice(0, 3).join(', ')})`);
        if (!l.amount) return miss(l.two ? `cột cuối đang trống: ${JUST}` : NO_MONEY);
        if (l.two) return miss(numeric(l.amount) ? TWO : `cột cuối không phải số tiền: ${JUST}`);
        if (two[l.cells.length]) return miss(`có hai cột số (xem dòng ${two[l.cells.length]}): ${JUST}`);
        const { value, why } = readMoney(l.amount), [customer] = l.who, before = hits.get(customer);
        if (value === null) return miss(why);
        if (!value) return miss('số 0: muốn bỏ mục tiêu thì sửa ngay trong bảng');
        if (before && before.amount !== value) return miss(`khách này đã có ở dòng ${before.line} với số ${formatNumber(before.amount)}`);
        if (!before) hits.set(customer, { amount: value, line: l.line });
    });
    return { hits, bad };
}

const sample = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };
