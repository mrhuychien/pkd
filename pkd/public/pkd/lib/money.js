// Số tiền người dùng gõ hoặc dán: "150.000.000", "150,000,000", "150 000 000", "150000000 đ", "150 tr", "1,5 tỷ" đều hiểu được.
// KHÔNG ĐOÁN: số có hai cách hiểu thì trả lý do để nơi gọi hỏi lại — coi là 0 hay lấy phần đọc được đều là ghi sai số.
// Không DOM. Cùng luật với lib/money.js của app npp (/npp): hai app ghi chung Customer.custom_monthly_target, sửa luật thì sửa cả hai.
// File riêng vì trang mở từ bản trước giữ format.js cũ: view mới đòi thêm tên ở đó thì màn không mở được.

const UNIT = { k: 1e3, 'nghìn': 1e3, 'ngàn': 1e3, tr: 1e6, 'triệu': 1e6, trieu: 1e6, 'tỷ': 1e9, 'tỉ': 1e9, ty: 1e9, ti: 1e9 }, UNITS = Object.keys(UNIT).join('|');
const MAX = 1e12;   // cột tiền của Frappe chứa tối đa 12 chữ số hàng đơn vị; máy chủ chặn cùng ngưỡng (utils.posted_money)
const NOT_MONEY = 'không đọc được số tiền (viết như 150.000.000, 150 tr, 1,5 tỷ)', NO_MONEY = 'không có số tiền', PHONE = 'giống số điện thoại, không phải số tiền';
const UNCLEAR = 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ (viết liền như 150000000 cũng được)';
const NOBODY = 'không có khách nào tên hay mã này trong bảng', JUST = 'chỉ chép cột khách và cột mục tiêu', TWO = `có hai cột số: ${JUST}`, BLANK = `cột cuối đang trống: ${JUST}`;

const squash = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();   // \s gồm cả dấu cách không ngắt của Excel
/** Bỏ chỗ khác nhau do bộ gõ và do Word tự sửa: "hoà" và "hòa", "thuỷ" và "thủy" (dấu thanh dời về cuối tiếng), " - " và " – ", nháy thẳng và nháy cong. key: chữ đã qua squash. */
const loosen = (key) => key.replace(/[‐‑–—−]/g, '-').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")
    .normalize('NFD').replace(/([\u0300\u0301\u0303\u0309\u0323])([a-z\u0302\u0306\u031b]+)/g, '$2$1');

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
    // Một dấu lẻ: "1,5 tỷ", "150000000.00". Không có đơn vị mà sau dấu đúng ba chữ số thì có thể là hàng nghìn viết sót dấu: "150000.000".
    const one = /^(\d+)[.,](\d+)$/.exec(s);
    return one && (unit || one[2].length !== 3) ? Number(`${one[1]}.${one[2]}`) : null;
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
    if (/^0[2-9]\d{8,9}$/.test(num.replace(/\D/g, ''))) return { value: null, why: PHONE };
    const n = digits(num, !!unit);
    if (n === null) return { value: null, why: UNCLEAR };
    const exact = n * (UNIT[unit] || 1), value = Math.round(exact);
    if (exact > 0 && exact < 1000) return { value: null, why: 'số quá nhỏ: ghi đủ số đồng, hoặc thêm "tr", "tỷ"' };
    return value < MAX ? { value, why: '' } : { value: null, why: 'số quá lớn' };
}

/** Ô này là của một cột số, dù đọc được hay không: "0", "150.5", "-", "#N/A", "########", "1,5E+08", "1 tỷ 200 triệu", "150.000.000/tháng".
 *  Không kể "12 Trần Phú", "20%", số điện thoại. */
const NUMBER = new RegExp(`^[-–—−(#]|^[\\d., ]+(?:e\\+|(?:${UNITS})(?!\\p{L}))|^(?:[., ]?\\d){6}`, 'u');
function numeric(cell) {
    const { why } = readMoney(cell);
    return !!cell && why !== PHONE && (why !== NOT_MONEY || NUMBER.test(squash(cell)));
}

/** Các số tiền từ 1.000đ đứng riêng nhau trong chữ không có tab: "150.000.000 80.000.000", "150 triệu 80 triệu", "98000000;150000000". "1 tỷ 200 triệu" không phải hai số. */
const SUM = new RegExp(`(?:^|[ ,;:|=])((?:\\d+ ?t[ỷỉyi] ?(?=\\d{1,3} ?tr))?\\d[\\d.,]*(?: ?(?:${UNITS})(?!\\p{L}))?(?: ?(?:vnđ|vnd|đ|₫))?)(?=[ ;|]|$)`, 'gu');
function sums(s) {
    const [a, b] = [s.split(/[,;|]/), [...squash(s).matchAll(SUM)].map((m) => m[1])].map((list) => list.filter((x) => readMoney(x).value >= 1000));
    return a.length > b.length ? a : b;
}

/** Đơn vị ghi một lần ở tiêu đề, cho cả cột: "Mục tiêu 2026 triệu đồng", "MT (1.000đ)", "(tr/tháng)", "ĐVT: 1 triệu đồng". Không kể số tiền "150 triệu đồng". */
const PER = '(?:(?:1[.,]?)?000|nghìn|ngàn|triệu|tr|tỷ|tỉ)', DONG = '[. ]{0,2}(?:đồng|vnđ|vnd|đ)', ONE = `((?:1[.,]?000[.,]?000|(?:1 )?${PER}|k)(?:${DONG})?)`;
const SCALE = new RegExp(`(?:^|[^\\d.,\\s][.,]?\\s?|[.,]\\s|\\b20\\d\\d )(${PER}${DONG})(?!\\p{L})|\\( ?(?:x ?|vnđ |vnd )?${ONE} ?(?:/[^)]*)?\\)|(?:đvt|đv|đơn vị(?: tính)?) ?:? ?${ONE}(?!\\p{L})`, 'u');
/** Đầu dòng của danh sách: "1. khách X: 150tr", "2) …", "3/ …", "- …", "• …". */
const LIST = /^\s*(?:\(?\d{1,3}[.)](?!\d)|\d{1,3}\/(?=\s)|[-–—+*•·●▪])\s*/;

const unquote = (cell) => (/^".*"$/.test(cell.trim()) ? cell.trim().slice(1, -1).replace(/""/g, '"') : cell).trim();   // ô có dấu nháy chép từ Excel
const toCells = (raw) => raw.split('\t').map(unquote);
const sample = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };

/** Dán "khách <tab | phẩy | dấu cách> số tiền", mỗi dòng một khách. rows: các khách đang có [{customer: mã, customer_name}].
 *  → { hits: Map(mã khách → { amount, line }), bad: [{ line, text, why }] }: dòng nào không chắc thì nằm ở bad, không điền thay. */
export function readPasted(text, rows) {
    const exact = new Map(), loose = new Map(), hits = new Map(), bad = [];
    let longest = 0;   // độ dài của tên, mã dài nhất
    const add = (map, key, code) => { const old = map.get(key) || []; if (key && !old.includes(code)) map.set(key, [...old, code]); };
    rows.forEach((r) => [r.customer, r.customer_name].map(squash).forEach((key) => {
        add(exact, key, r.customer);
        add(loose, loosen(key), r.customer);
        longest = Math.max(longest, key.length);
    }));
    const find = (s) => exact.get(squash(s)) || loose.get(loosen(squash(s))) || [];   // chữ vừa là mã của khách này vừa là tên của khách kia thì ra cả hai

    /** Các ô của một dòng → { who: các khách khớp, amount: chữ của số tiền, … } | { why }.
     *  Nhiều ô thì thêm at: cột có tên hay mã, other: chữ ở các ô còn lại. Một ô thì thêm blank: tên và số chỉ cách nhau dấu cách, pair: dòng có hai số tiền. */
    function split(cells) {
        if (cells.length > 1) {   // nhiều cột: ô cuối là số tiền; mã, tên nằm ở ô nào phía trước cũng được
            const amount = cells[cells.length - 1], front = cells.slice(0, -1), hit = front.map(find), found = hit.filter((x) => x.length);
            const who = found.length ? found.reduce((x, y) => x.filter((c) => y.includes(c))) : find(front.join(' '));
            if (!who.length) return { why: found.length ? 'dòng này có tên của hai khách khác nhau' : NOBODY };
            const coded = found.length > 1 ? who.filter((c) => front.some((s) => squash(s) === squash(c))) : [];   // hai khách cùng tên "X", một khách có mã cũng là "X": dòng đủ mã và tên thì theo mã
            return { who: coded.length ? coded : who, amount, at: hit.lastIndexOf(found[found.length - 1]), other: front.filter((x, i) => x && !hit[i].length && !numeric(x)).map(squash).join(' ') };
        }
        // Một cột: tên có thể có dấu phẩy, dấu cách, chữ số; số tiền cũng vậy → thử từng chỗ ngắt, chỉ nhận khi đúng một chỗ hợp lệ.
        const [s, end = ''] = cells[0].split(/\s*([;,])$/), cuts = [];   // "khách X: 150 tr;" bỏ dấu cuối câu
        if (find(s).length) return { why: NO_MONEY };   // "Cửa hàng X 1368" là tên một khách: 1368 không phải số tiền của "Cửa hàng X"
        for (const m of s.matchAll(/\s*[,;:|=]\s*|\s+/g)) {
            const name = s.slice(0, m.index);
            if (squash(name).length > longest) break;
            const who = find(name);
            if (who.length) cuts.push({ who, name, blank: !m[0].trim(), open: !!end && m[0].trim() === end, amount: s.slice(m.index + m[0].length).replace(/^(?:[-–—]*[>→]|[-–—](?=\s))\s*/, '') });
        }
        const good = cuts.filter((c) => c.amount && readMoney(c.amount).value !== null), last = cuts[cuts.length - 1];
        // "Đại lý X 2 150 tr" mà bảng chỉ có "Đại lý X": số 2 là của tên, không phải 2.150 tr.
        if (good.length > 1 || (good.length && good[0].blank && /^\d{1,3}\s+[1-9]/.test(good[0].amount))) return { why: 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu hai chấm' };
        if (good.length) return good[0].open ? { why: BLANK, pair: true } : good[0];   // "khách X,98000000,": ngăn cột bằng dấu phẩy, ô cuối trống
        if (!last) return { why: NOBODY, pair: sums(s).filter((x) => !/^\d{4}$/.test(x.trim())).length > 1 };   // không kể năm: "Kế hoạch 2026 so với 2025"
        if (sums(last.amount).length > 1) return { why: TWO, pair: true };
        // Số tiền thì rõ mà trước nó còn chữ: khách có tên dài hơn, hay cột tỉnh. "1 tỷ 200 triệu" không phải vậy.
        const [, more, sum] = /^(.*?)[\s,;:|=]+((?:vnđ|vnd|₫)?\s*\d[\d., ]*\D{0,8})$/iu.exec(last.amount) || [];
        if (!readMoney(sum).value || readMoney(more).value !== null) return last;
        return { why: `không có khách nào tên “${sample(s.slice(0, -sum.length).replace(/[\s,;:|=]+$/, ''))}” trong bảng, chỉ có “${sample(last.name)}”` };
    }

    /** Đọc một dòng như đã viết; không nhận ra ai mà đầu dòng là số hay gạch của danh sách thì bỏ dấu đó rồi đọc lại. */
    function read(raw) {
        const cells = toCells(raw), got = { cells, ...split(cells) };
        if (got.why !== NOBODY || !LIST.test(raw)) return got;
        const bare = toCells(raw.replace(LIST, '')), again = { cells: bare, ...split(bare) };
        return again.why === NOBODY ? got : again;
    }

    const lines = text.split(/\r?\n/).map((raw, i) => ({ line: i + 1, raw, text: sample(raw) })).filter((l) => l.text);
    // Giữa cột tên và cột cuối còn cột số khác thì không biết cột nào là mục tiêu. Một dòng cho thấy vậy là đủ cho cả bảng dán: ở dòng để trống
    // mục tiêu hay ghi "chờ duyệt", số cuối dòng là của cột kia. Khách không có trong bảng cũng tính, miễn ô đó rõ là số tiền (dòng đầu bảng có thể đánh số cột).
    // Chữ chép từ PDF cũng vậy: các cột chỉ còn cách nhau dấu cách, ô trống mất hẳn.
    const name = {}, two = {};   // theo số ô của dòng: cột tên; dòng đầu tiên có hai cột số
    lines.forEach((l) => { Object.assign(l, read(l.raw)); const n = l.cells.length; name[n] = Math.max(name[n] ?? -1, l.at ?? -1); });
    lines.forEach((l) => {
        const n = l.cells.length, at = l.who ? l.at : name[n], more = at >= 0 ? l.cells.slice(at + 1, -1).filter(numeric).map(readMoney) : [];
        l.two = more.length > 0;
        if (l.pair || more.some(({ value, why }) => (l.who ? why !== NO_MONEY : value >= 1000))) two[n] = two[n] || l.line;   // dấu "-" có thể là ô tỉnh bỏ trống
    });
    lines.forEach((l) => { l.see = l.blank === false ? 0 : two[l.cells.length]; });   // "khách X: 150 tr" thì rõ, dù dòng khác có hai số
    // Một khách nằm ở nhiều dòng khác nhau (mỗi nhóm hàng một dòng; ô tên gộp lại thì các dòng dưới trống tên): số của một dòng chưa phải mục tiêu của khách đó.
    const first = new Map();   // mã khách → dòng đầu tiên của khách đó
    let own = null;            // dòng gần nhất có tên
    lines.filter((l) => !l.two && !l.see).forEach((l) => {
        const n = l.cells.length, below = !l.who && own && n === own.cells.length && own.at >= 0 && !l.cells[own.at]
            && l.cells.slice(own.at + 1, -1).some(Boolean) && readMoney(l.cells[n - 1]).value >= 1000 && !/^(?:tổng|cộng|total)/.test(squash(l.raw));
        if (!below) own = l.who?.length === 1 ? l : null;
        if (!own) return;
        const old = first.get(own.who[0]), a = readMoney(old?.amount).value, b = readMoney(l.amount).value;
        if (!old) first.set(own.who[0], l);
        else if (below || a !== b || (l.other && old.other && l.other !== old.other)) {
            l.rows = `khách này nằm ở nhiều dòng (${old.line}, ${l.line}): chỉ để một dòng có tổng mục tiêu`;
            old.rows = old.rows || l.rows;
        }
    });
    const head = lines.find((l) => l.why === NOBODY && SCALE.test(squash(l.raw)));   // dòng tiêu đề ghi đơn vị
    lines.forEach((l) => {
        const miss = (why) => bad.push({ line: l.line, text: l.text, why });
        if (l.why) return miss(l.rows || l.why);
        if (l.who.length > 1) return miss(`có ${l.who.length} khách cùng tên này (${l.who.slice(0, 3).join(', ')}): dùng mã khách hoặc nhập thẳng trong bảng`);
        if (!l.amount) return miss(l.two ? BLANK : NO_MONEY);
        if (l.two) return miss(numeric(l.amount) ? TWO : `cột cuối không phải số tiền: ${JUST}`);
        if (l.see) return miss(`có hai cột số (xem dòng ${l.see}): ${JUST}`);
        const { rows } = first.get(l.who[0]);   // hai dòng khác số là đủ để hỏi lại mọi dòng của khách đó: 60 tr, 40 tr, 60 tr thì dòng thứ ba cũng chưa phải mục tiêu
        if (rows) return miss(l.rows || rows);
        if (head && /^[\d., ]+$/.test(squash(l.amount))) return miss(`dòng ${head.line} ghi số tính bằng ${SCALE.exec(squash(head.raw)).slice(1).find(Boolean)}: đổi ra đủ số đồng rồi bỏ dòng đó, hoặc thêm "k", "tr", "tỷ" vào từng số`);
        const { value, why } = readMoney(l.amount), [customer] = l.who;
        if (value === null) return miss(why);
        if (!value) return miss('số 0: muốn bỏ mục tiêu thì sửa ngay trong bảng');
        if (!hits.has(customer)) hits.set(customer, { amount: value, line: l.line });
    });
    return { hits, bad };
}
