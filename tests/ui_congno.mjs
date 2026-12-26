// Tab "Công nợ" của cổng /kd: danh sách từng khách theo kênh (#/congno) và trang một khách (#/congno/<mã>). Trang + view thật, API thật trên
// MariaDB; mọi số, mọi câu trên màn so với phản hồi của máy chủ, ghi bằng bộ định dạng của ui_lib.mjs. Số của máy chủ: test_congno.py.
//
//	node tests/ui_congno.mjs [nhóm …]     nhóm = menu danhsach loc bang quaylai lammoi khach so muon loi tenla rong duongvao; không ghi = tất cả
//
// DB = BC_TEST_DB (mặc định pkd_test_ui_congno) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8240.
import { chay, cho, chu, chuCua, hong, J, man, oSo, phanTram, so, sq, tien } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8240').split(','), CHON = process.argv.slice(2), E = encodeURIComponent;
const [A, B, C, F] = [...'ABCF'].map((x) => `NPP Thử Nghiệm ${x}`), MOI = 'Khách mới thử 2026', MT1 = 'KH-THU-0101', DL = 'Lữ hành thử 03', NAY = '2026-12-24';
const CO = [false, true], ten = (dt) => (dt ? 390 : 1280), the = (k) => `[data-card="${k}"]`, trang = (kh) => `#/congno/${E(kh)}`;
let T, w;

// ─── Màn phải ghi gì, tính lại từ phản hồi của máy chủ ───────────────────────
/** Số gọn của tab này: như mọi màn, riêng từ 10 đến 100 tỷ có một số lẻ. */
const gon = (v) => (Math.abs(v) >= 9.95e9 && Math.abs(v) < 99.95e9 ? `${(Math.round(v / 1e8) / 10).toFixed(1).replace('.', ',')} tỷ` : tien(v));
const co = (v) => Math.round(v) > 0, o = (v) => (co(v) ? gon(v) : '–'), du = (v) => `${so(v)} ₫`, ngay = (iso) => iso.split('-').reverse().join('/');
const cong = (l, k) => l.reduce((s, r) => s + r[k], 0), khongDau = (s) => sq(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const tinh = (r) => (r.province === 'Khác' ? '' : r.province), lau = (r) => (r.oldest_days === null ? 'không rõ' : r.oldest_days ? `${so(r.oldest_days)} ngày` : '–');
const phan = (t) => phanTram(t.debt + t.advance > 0 ? t.overdue / (t.debt + t.advance) * 100 : 0, 0);
const TUOI = [['current', 'Trong hạn'], ['d1_30', '1–30 ngày'], ['d31_60', '31–60 ngày'], ['d61_90', '61–90 ngày'], ['over_90', '> 90 ngày'], ['unknown', 'Không rõ tuổi']];
const LOC = { all: () => true, late: (r) => r.overdue >= 1000, advance: (r) => r.debt < 0, over: (r) => r.over_limit };
const TEN_LOC = { all: 'Mọi khách', late: 'Quá hạn', advance: 'Trả trước', over: 'Vượt hạn mức' };

/** Thẻ của một kênh khi đang lọc loc, tìm q: dòng đầu thẻ (luôn là số của cả kênh), nhãn cột, từng dòng, dòng cộng, câu dưới bảng. null = không có thẻ. */
function theDung(d, k, loc = 'all', q = '') {
    const { label, totals: t } = d.channels.find((x) => x.key === k), het = loc === 'all' && !q, cua = d.rows.filter((r) => r.channel === k), le = cua.filter((r) => r.small).length;
    const rows = cua.filter((r) => !r.small && LOC[loc](r) && [r.customer_name, r.customer, tinh(r)].some((x) => khongDau(x).includes(khongDau(q))));
    const dau = sq(`${label} Công nợ ${het ? '' : 'cả kênh '}${gon(t.debt)} ${!t.owing ? '' : t.late ? `${so(t.late)}/${so(t.owing)} khách nợ quá hạn ${gon(t.overdue)} (${phan(t)})` : `${so(t.owing)} khách nợ, không có nợ quá hạn`}`);
    if (!rows.length) return het ? { dau, cot: [], dong: [], cong: [], ghi: ['Không có công nợ'] } : null;
    const tong = (x) => (het ? t[x] : cong(rows, x));
    if (loc === 'advance') rows.reverse();   // máy chủ xếp nợ nhiều trước: trả trước nhiều nhất nằm cuối
    const vuot = loc === 'over', phanHan = ['% hạn mức', (r) => (r.credit_limit ? phanTram(r.usage_pct, 0) : '–'), ''];
    const cot = loc === 'advance' ? [['Trả trước', (r) => gon(-r.debt), gon(-tong('debt'))]] : [
        ['Công nợ', (r) => gon(r.debt) + (r.debt < 0 ? ' trả trước' : ''), gon(tong('debt'))], ...(vuot ? [['Hạn mức', (r) => gon(r.credit_limit), ''], phanHan] : []),
        ['Quá hạn', (r) => o(r.overdue), o(tong('overdue'))], ['Trễ lâu nhất', lau, ''],
        ...TUOI.filter(([x]) => x !== 'unknown' || rows.some((r) => co(r.unknown))).map(([x, nhan]) => [nhan, (r) => o(r[x]), o(tong(x))]),
        ...(!vuot && rows.some((r) => r.credit_limit) ? [phanHan] : [])];
    return { dau, cot: ['Khách hàng', ...cot.map(([n]) => n)], dong: rows.map((r) => [sq(`${r.customer_name} ${r.closed ? 'đã ngừng' : ''} ${tinh(r)}`), ...cot.map(([, f]) => f(r))]),
        cong: [`Cộng ${so(rows.length)} khách`, ...cot.map(([, , x]) => x)], ghi: het && le ? [`Đã gồm ${so(le)} khách chỉ lệch dưới 1.000 ₫, không liệt kê.`] : [] };
}
/** Cả màn danh sách: kênh nào sáng, bốn thẻ số, số khách của từng nút lọc, các thẻ kênh. */
function manDung(d, k = '', loc = 'all', q = '') {
    const t = k ? d.channels.find((x) => x.key === k).totals : d.totals, dong = d.rows.filter((r) => (!k || r.channel === k) && !r.small), truoc = dong.filter(LOC.advance).length;
    return { kenh: k, so: [['Tổng nợ', gon(t.debt), co(t.advance) ? 'Đã trừ khách trả trước' : `${so(t.owing)} khách nợ`], ['Quá hạn', gon(t.overdue), t.late ? `${phan(t)} số nợ · ${so(t.late)} khách` : 'Không có khách nào'],
        ['Trong hạn', gon(t.current), 'Chưa đến hạn trả'], ['Trả trước', gon(t.advance), truoc ? `${so(truoc)} khách` : 'Không có khách nào']],
    loc: Object.keys(LOC).filter((x) => x !== 'over' || d.totals.over_limit).map((x) => `${TEN_LOC[x]} ${so(dong.filter(LOC[x]).length)}${x === loc ? ' *' : ''}`),
    the: d.channels.filter((c) => !k || c.key === k).map((c) => [c.key, theDung(d, c.key, loc, q)]).filter(([, x]) => x) };
}

// ─── Đọc màn ─────────────────────────────────────────────────────────────────
/** Chữ trong một ô ngày dài hơn chỗ dành cho nó bao nhiêu px. Hai phần này nằm trong cây ẩn của trình duyệt, chỉ hỏi được qua CDP. */
async function thuaChoNgay(p, id) {
    const c = await p.context().newCDPSession(p), { root } = await c.send('DOM.getDocument', { depth: -1, pierce: true });
    const moi = (n) => [n, ...[...(n.children || []), ...(n.shadowRoots || [])].flatMap(moi)], tim_ = (n, k, v) => moi(n).find((x) => (x.attributes || []).some((y, i, l) => i % 2 === 0 && y === k && l[i + 1] === v));
    const rong = async (ten_) => (await c.send('DOM.getBoxModel', { nodeId: tim_(tim_(root, 'id', id), 'pseudo', ten_).nodeId })).model.width;
    return await rong('-webkit-datetime-edit-fields-wrapper') - await rong('-webkit-datetime-edit');
}
/** Bảng sắp xếp được trong khung, gộp hết các trang: nhãn cột, chữ từng ô, dòng cộng. */
async function bang(khung) {
    const doc = () => khung.evaluate((k) => {
        const c = (e) => e.innerText.replace(/\s+/g, ' ').trim(), dong = (r) => [...r.cells].map(c);
        return { cot: [...k.querySelectorAll('th')].map((h) => h.textContent.replace(/[↕▲▼]/, '').replace(/\s+/g, ' ').trim()), dong: [...k.querySelectorAll('tr[data-st-row]')].map(dong),
            cong: [...k.querySelectorAll('.kd-ls-row-total')].flatMap(dong) };
    });
    const ra = await doc(), sau = khung.locator('[data-st-page][data-dir="1"]:not([disabled])');
    while (await sau.count()) { await sau.click(); ra.dong.push(...(await doc()).dong); }
    return ra;
}
const theDoc = async (p, k) => ({ dau: sq(await p.locator(`${the(k)} .kd-no-head`).innerText()), ...await bang(p.locator(the(k))), ghi: await chuCua(p.locator(`${the(k)} .kd-ls-note`)) });
const oThe = (p, khung) => p.locator(`${khung} .kd-kpi-card`).evaluateAll((l) => l.map((e) => [...e.children].map((x) => x.textContent.replace(/\s+/g, ' ').trim())));
async function manDoc(p) {
    const ra = { kenh: await p.$$eval('[data-channel]', (l) => l.filter((e) => e.matches('.kd-active, [aria-current]')).map((e) => e.dataset.channel + (e.matches('.kd-active[aria-current="true"]') ? '' : ' ?')).join('+')), so: await oThe(p, '#kd-no-stats'),
        loc: await p.$$eval('[data-filter]', (l) => l.map((b) => b.innerText.replace(/\s+/g, ' ').trim() + (b.getAttribute('aria-pressed') === 'true' ? ' *' : ''))), the: [] };
    for (const k of await p.$$eval('[data-card]', (l) => l.map((e) => e.dataset.card))) ra.the.push([k, await theDoc(p, k)]);
    return ra;
}
/** So từng phần của màn danh sách, báo đúng phần lệch. */
async function soMan(nhan, p, dung) {
    const thay = await manDoc(p), lech = Object.keys(dung).filter((x) => J(thay[x]) !== J(dung[x]));
    const sai = (a, b) => { const i = b.findIndex((x, j) => J(x) !== J(a?.[j])); return i < 0 ? [a, b] : [a?.[i], b[i]]; };
    return T.check(nhan, !lech.length, J(lech.map((x) => [x, ...(x === 'the' && J(thay.the.map((t) => t[0])) === J(dung.the.map((t) => t[0]))
        ? dung.the.flatMap(([k, t], i) => Object.keys(t).filter((y) => J(t[y]) !== J(thay.the[i][1][y])).map((y) => [k, y, ...(Array.isArray(t[y]) ? sai(thay.the[i][1][y], t[y]) : [thay.the[i][1][y], t[y]])])) : [thay[x], dung[x]])])));
}
/** Chỗ đang xem: đường dẫn, vị trí cuộn, chữ đang tìm, toàn bộ chữ trên màn (trừ câu báo của nút Làm mới), từng bảng đang cuộn ngang tới đâu. */
const choDang = async (p) => [...await p.evaluate(() => [location.hash, Math.round(scrollY), document.getElementById('kd-no-q')?.value]), (await man(p)).chu.replace(/ℹ Đang tải lại dữ liệu…$/, ''),
    await p.$$eval('[data-card] .kd-ls-scroll', (l) => l.map((e) => Math.round(e.scrollLeft)))];
/** Bấm thẳng vào phần tử, không để Playwright cuộn nó vào giữa màn trước. */
const bamThang = async (p, sel, i = 0) => { await p.evaluate(([s, k]) => document.querySelectorAll(s)[k].click(), [sel, i]); await cho(50); await T.yen(p); };
const tim = async (p, q) => { await p.fill('#kd-no-q', q); await cho(20); };
const sang = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await cho(50); await T.yen(p); };

// ─── Dữ liệu bịa ─────────────────────────────────────────────────────────────
// Dữ liệu thử có 21 khách, kênh nào cũng chưa tới một trang, không ai được đặt hạn mức, không ai có tỉnh.
/** Danh sách cùng khoá, cùng luật cộng như máy chủ: NPP 24 khách (6, 18 trả trước, 7 chỉ quá hạn tiền lẻ, 13 không rõ tuổi) và 2 khách lệch tiền lẻ, MT 12,
 *  Du lịch không ai còn số dư, Khác 1. */
function dsBia(lan = 1) {
    const rows = [], them = (channel, i, goi, o6, tra = 0, han = null) => {
        const [current, d1_30, d31_60, d61_90, over_90, unknown] = o6.map((x) => x * lan), overdue = d1_30 + d31_60 + d61_90 + over_90 + unknown, debt = current + overdue - tra * lan;
        const cu = [0, 12, 45, 75, 130].reduce((m, x, j) => (o6[j] >= 1000 ? x : m), 0);
        rows.push({ customer: `KH-${channel}-${i}`, customer_name: `${goi} ${String(i).padStart(2, '0')}`, channel, province: ['Đà Nẵng', 'Hà Nội', 'Khác', 'Bà Rịa - Vũng Tàu', 'TP HCM'][i % 5], closed: i % 9 === 4,
            debt, overdue, current, d1_30, d31_60, d61_90, over_90, unknown, oldest_days: cu ? cu + i % 11 : overdue >= 1000 ? null : 0,
            credit_limit: han && han * lan, usage_pct: han && Math.max(0, debt) / (han * lan) * 100, over_limit: !!han && debt > han * lan, small: Math.abs(debt) < 1000 });
    };
    const TRA = { 6: 5_200_000, 18: 8_400_000 };
    for (let i = 1; i <= 24; i++) {
        them('npp', i, 'NPP Thử', TRA[i] ? [0, 0, 0, 0, 0, 0] : i === 7 ? [9_450_000, 700, 0, 0, 0, 0] : i === 13 ? [0, 0, 0, 0, 0, 9_700_000] : [i * 1_350_000, i % 2 ? i * 410_000 : 0, i % 3 ? 0 : i * 230_000, i % 5 ? 0 : i * 990_000, i % 4 ? 0 : i * 1_270_000, 0],
            TRA[i], i % 4 === 1 ? 17_000_000 : null);
    }
    them('npp', 25, 'NPP Thử', [0, 640, 0, 0, 0, 0]); them('npp', 26, 'NPP Thử', [0, 0, 0, 0, 0, 0], 0.4);
    for (let i = 1; i <= 12; i++) them('mt', i, 'Siêu thị thử', [i * 800_000, i % 2 ? 0 : i * 350_000, 0, 0, 0, 0], i === 12 ? 15_000_000 : 0);
    them('khac', 1, 'Khách bịa', [2_600_000, 0, 0, 0, 0, 0]);
    rows.sort((a, b) => b.debt - a.debt || (a.customer < b.customer ? -1 : 1));
    const T_ = (l) => ({ ...Object.fromEntries(['debt', 'overdue', ...TUOI.map(([k]) => k)].map((k) => [k, cong(l, k)])), advance: l.reduce((s, r) => s + Math.max(0, -r.debt), 0),
        owing: l.filter((r) => r.debt >= 1000).length, late: l.filter(LOC.late).length, over_limit: l.filter(LOC.over).length });
    return { as_of: NAY, totals: T_(rows), rows, channels: [['npp', 'NPP'], ['mt', 'MT'], ['dulich', 'Du lịch'], ['khac', 'Khác']].map(([key, label]) => ({ key, label, totals: T_(rows.filter((r) => r.channel === key)) })) };
}
/** Máy chủ trả danh sách d; mở khách nào cũng ra số của NPP Thử Nghiệm A, mang mã và tên khách đó. hoi: các lời gọi đã nhận. */
const bia = (hoi = [], d = dsBia()) => async (fn, a) => {
    hoi.push(a.customer === undefined ? fn : `${fn} ${a.customer}`);
    if (fn === 'get_debt_list') return d;
    if (fn === 'get_ledger') return w.api('pkd.api.congno.get_ledger', { ...a, customer: A });
    if (fn !== 'get_customer_debt') return undefined;
    const x = await khachCua(A);
    return { ...x, profile: { ...x.profile, customer: a.customer, customer_name: d.rows.find((r) => r.customer === a.customer)?.customer_name || a.customer } };
};
const khachCua = (customer) => w.api('pkd.api.congno.get_customer_debt', { customer }), soCua = (customer, from_date = '', to_date = '') => w.api('pkd.api.congno.get_ledger', { customer, from_date, to_date });
const dsCua = () => w.api('pkd.api.congno.get_debt_list');

// ─── Trang một khách phải ghi gì ─────────────────────────────────────────────
function khachDung(d) {
    const truoc = Math.max(0, -d.debt), p = d.profile, q = (x) => (x.days === undefined ? 0.5 : x.days), hoaDon = [...d.bills, ...(co(d.unknown) ? [{ owed: d.unknown }] : [])].sort((a, b) => q(b) - q(a));
    return { ten: p.customer_name, dong: [p.customer !== p.customer_name && p.customer, tinh(p), p.closed && 'đã ngừng'].filter(Boolean).join(' · '), kenh: p.channel_label,
        so: [[co(-d.debt) ? 'Khách đang trả trước' : 'Tổng công nợ', du(Math.abs(d.debt))], ['Quá hạn', du(d.overdue), ...(d.oldest_days === null ? ['Không rõ từ ngày nào'] : d.oldest_days ? [`Trễ lâu nhất ${so(d.oldest_days)} ngày`] : [])],
            ['Trong hạn', du(d.current)], d.credit_limit ? ['Hạn mức', du(d.credit_limit), `${d.over_limit ? 'Vượt hạn mức, đã' : 'Đã'} dùng ${phanTram(d.usage_pct, 0)}`] : ['Hạn mức', 'Chưa đặt']],
        tuoi: co(d.debt) ? TUOI.filter(([k]) => k !== 'unknown' || co(d.unknown)).map(([k, nhan]) => [nhan, co(d[k]) ? du(d[k]) : '–']) : [],
        cot: hoaDon.length ? ['Số hoá đơn', 'Còn nợ', 'Quá hạn', 'Hạn trả', 'Tổng tiền'] : [],
        dongHd: hoaDon.map((x) => (x.name ? [`${x.name} ${ngay(x.posting_date)}`, so(x.owed), x.days > 0 ? `${so(x.days)} ngày` : x.days ? `còn ${so(-x.days)} ngày` : 'hạn hôm nay', ngay(x.due_date) + (x.assumed ? ' tạm tính' : ''), so(x.total)]
            : ['Nợ không ứng với hoá đơn nào', so(x.owed), 'không rõ', '–', '–'])), cong: hoaDon.length ? ['Cộng', so(cong(hoaDon, 'owed')), '', '', ''] : [],
        ghi: [...(hoaDon.length ? [] : ['Không có hoá đơn nào còn nợ.']), ...(d.bills.some((x) => x.assumed) ? ['Hạn trả ghi "tạm tính": hoá đơn không ghi hạn trả, tính 30 ngày từ ngày hoá đơn.'] : []),
            ...(co(d.unknown) ? ['Nợ không ứng với hoá đơn nào: ghi bằng bút toán, không biết có từ ngày nào, tính là quá hạn.'] : []), ...(d.unmatched - truoc >= 1000 ? [`Khách đã trả ${du(d.unmatched)} (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào; đã trừ ${truoc ? `${du(d.unmatched - truoc)} ` : ''}vào các hoá đơn cũ nhất${
            d.settled.count ? `, nhờ vậy ${so(d.settled.count)} hoá đơn cũ coi như đã trả xong` : ''}.`] : [])] };
}
async function khachDoc(p) {
    const b = await bang(p.locator('#kd-no-bills'));
    return { ten: await chu(p, '.kd-view-banner-title'), dong: await chu(p, '.kd-view-banner-subtitle') || '', kenh: await chu(p, '.kd-view-banner-badge'), so: await oThe(p, '.kd-no-figures:not(.kd-no-ages)'), tuoi: await oThe(p, '.kd-no-ages'),
        cot: b.cot, dongHd: b.dong, cong: b.cong, ghi: await chuCua(p.locator('#kd-no-bills .kd-ls-note')) };
}
const LOAI = { opening: 'Số dư đầu', invoice: 'Hoá đơn', return: 'Trả hàng', payment: 'Khách trả tiền', refund: 'Trả lại tiền khách', entry: 'Bút toán' };
function soDung(l) {
    const so0 = (v) => (Math.round(v) ? so(v) : '–'), am = [l.opening, l.closing, ...l.rows.map((r) => r.balance)].some((v) => co(-v));
    return { tong: [['Dư đầu kỳ', du(l.opening)], ['+ Tăng', du(l.debit)], ['− Giảm', du(l.credit)], [`= Còn nợ${l.to_date ? ` đến ${ngay(l.to_date)}` : ''}`, du(l.closing)]], cot: l.rows.length ? ['Ngày', 'Tăng', 'Giảm', 'Còn nợ'] : [],
        dong: l.rows.map((r) => [`${ngay(r.date)} ${LOAI[r.kind]}${r.voucher ? ` · ${r.voucher}` : ''}`, so0(r.debit), so0(r.credit), so(r.balance)]),
        ghi: [...(l.rows.length ? [] : [`Không có phát sinh trong kỳ này${l.from_date && co(Math.abs(l.opening)) ? '. Bấm Tất cả để xem số dư từ đâu ra' : ''}`]), ...(l.more ? [`Kỳ này có nhiều chứng từ: chỉ liệt kê ${so(l.rows.length)} chứng từ mới nhất, còn ${so(l.more.count)} chứng từ cũ hơn. Trước đó khách ${
            l.more.balance < 0 ? 'đang trả trước' : 'nợ'} ${du(Math.abs(l.more.balance))}.`] : []), ...(am ? ['Còn nợ ghi số âm là khách đang trả trước.'] : [])] };
}
async function soDoc(p) {
    const b = await bang(p.locator('#kd-no-ledger'));
    return { tong: await p.$$eval('.kd-no-flow > div', (l) => l.map((e) => [...e.children].map((x) => x.textContent.replace(/\s+/g, ' ').trim()))), cot: b.cot, dong: b.dong, ghi: await chuCua(p.locator('#kd-no-ledger > p')) };
}
const ky = (p) => p.evaluate(() => [[...document.querySelectorAll('[data-period][aria-pressed="true"]')].map((b) => b.dataset.period).join('+'), document.getElementById('kd-no-from').value, document.getElementById('kd-no-to').value]);

const NHOM = {
    /** Mục Công nợ trên cả hai thanh, sáng đúng lúc. Thanh dưới bảy mục: mỗi chữ một dòng, không chạm nhau. Thanh ngang 12, 13 mục: không vỡ, không che màn. */
    async menu() {
        const DUOI = ['Tổng quan', 'Theo ngày', 'NPP', 'MT', 'Du lịch', 'Công nợ', 'Thêm'], doc = (p, nav) => p.$$eval(`${nav} a`, (l) => l.map((a) => a.textContent.trim() + (a.matches('.kd-active') ? ' *' : '')));
        const NGANG = ['🏠 Tổng quan', '📅 Theo ngày', '🕰 Lịch sử bán hàng', '📦 NPP', '🏬 MT', '🧳 Du lịch', '💰 Công nợ', '🛠 Quản lý kênh', '🎁 Trưng bày', '🧧 Tết', '🎯 Chỉ tiêu', '🔍 Khám phá'], dau = (l) => l.map((x) => (/Công nợ/.test(x) ? `${x} *` : x));
        for (const dt of CO) {
            const nav = dt ? '#kd-bottom-nav' : '#kd-desktop-nav', p = await w.mo('#/them', { dt }), ra = [];
            await T.bam(p, `${nav} a[href="#/congno"]`);
            for (const h of [null, '#/congno?kenh=mt', trang(A)]) { if (h) await sang(p, h); ra.push([await doc(p, nav), await chu(p, '#kd-header-title'), await p.$eval('#kd-btn-back', (b) => b.hidden)]); }
            T.same(`${ten(dt)}: bấm Công nợ ở thanh ${dt ? 'dưới' : 'ngang'} thì mở tab; mục đó sáng ở cả danh sách và trang một khách`, [ra, await p.$$eval('#kd-no-one', (l) => l.length), p.loi],
                [[true, true, false].map((an) => [dau(dt ? DUOI : NGANG), 'Công nợ', an]), 1, []]);
            await p.context().close();
        }
        /** Chỗ của chữ từng mục: số dòng, mép, cỡ chữ. */
        const doCho = (p, nav) => p.$$eval(`${nav} a`, (l) => l.map((a) => {
            const c = a.querySelector('span') || a, r = document.createRange();
            r.selectNodeContents(c);
            const x = r.getBoundingClientRect(), k = a.getBoundingClientRect();
            return { dong: new Set([...r.getClientRects()].map((y) => Math.round(y.top))).size, trai: x.left, phai: x.right, co: parseFloat(getComputedStyle(c).fontSize), khung: [k.left, k.top, k.right, k.bottom] };
        }));
        for (const rong of [320, 345, 346, 360, 375, 390, 412]) {
            const p = await w.mo('#/congno', { dt: true, rong }), m = await doCho(p, '#kd-bottom-nav'), ho = m.slice(1).map((x, i) => Math.round((x.trai - m[i].phai) * 10) / 10);
            T.check(`${rong}px: bảy mục của thanh dưới một dòng, cách nhau từ 4px, không tràn mép, cỡ chữ đọc được`, m.length === 7 && m.every((x) => x.dong === 1 && x.co >= 8.5) && Math.min(...ho) >= 4 && m[0].trai >= 0 && m[6].phai <= rong
                && (rong < 390 || m[0].co === 10.4), J({ ho, co: m[0].co, mep: [m[0].trai, rong - m[6].phai], dong: m.map((x) => x.dong) }));
            await p.context().close();
        }
        for (const [vai, truoc] of [['12 mục', null], ['13 mục, có Người dùng', (x) => x.addInitScript(() => { let v; Object.defineProperty(window, 'PKD_CONTEXT', { get: () => v, set: (y) => { v = { ...y, isAdmin: true }; } }); })]]) {
            for (const rong of [768, 1024, 1366]) {
                const p = await w.mo('#/congno', { rong, truoc }), m = await doCho(p, '#kd-desktop-nav');
                const de = m.flatMap((x, i) => m.slice(i + 1).filter((y) => x.khung[0] < y.khung[2] - 0.5 && y.khung[0] < x.khung[2] - 0.5 && x.khung[1] < y.khung[3] - 0.5 && y.khung[1] < x.khung[3] - 0.5)).length;
                const [dauTrang, tren, duoi, man1, rongTrang] = await p.evaluate(() => { const c = (s) => document.querySelector(s).getBoundingClientRect(), n = c('#kd-desktop-nav'); return [c('.kd-header').bottom, n.top, n.bottom, c('.kd-view-banner').top, document.documentElement.scrollWidth]; });
                T.check(`${rong}px, thanh ngang ${vai}: mỗi mục một dòng, không đè nhau, không bị đầu trang che, không che màn`, m.length === parseInt(vai, 10) && m.every((x) => x.dong === 1 && x.khung[2] <= rong) && !de && tren >= dauTrang - 0.5 && duoi <= man1 && rongTrang <= rong,
                    J({ so: m.length, dong: m.map((x) => x.dong), de, dauTrang, tren, duoi, man1, rongTrang }));
                await p.context().close();
            }
        }
    },

    /** Mọi số trên danh sách = phản hồi của máy chủ, ở tất cả và ở từng kênh. Đổi kênh: đường dẫn đổi theo, không gọi lại máy chủ, không thêm bước Quay lại. */
    async danhsach() {
        const d = await dsCua(), KENH = d.channels.map((c) => c.key);
        T.same('dữ liệu thử có đủ ca: năm kênh, khách đã ngừng, trả trước, nợ không rõ tuổi, còn trong hạn', [KENH, d.rows.some((r) => r.closed), d.totals.advance > 0, d.totals.unknown > 0, d.totals.current > 0], [['npp', 'mt', 'dulich', 'showroom', 'khac'], true, true, true, true]);
        for (const dt of CO) {
            const goi = [], p = await w.mo('#/congno', { dt, chan: async (fn) => { goi.push(fn); } }), dai = () => p.evaluate(() => history.length), n = await dai();
            T.same(`${ten(dt)}: đầu màn nói số tính đến ngày nào; các viên kênh theo đúng thứ tự, là đường dẫn thật`, [await chu(p, '.kd-view-banner'), await p.$$eval('[data-channel]', (l) => l.map((a) => [a.textContent, a.getAttribute('href')]))],
                [`${dt ? '' : 'Công nợ '}Theo sổ cái · tính đến ${ngay(NAY)}`, [['Mọi kênh', '#/congno'], ...d.channels.map((c) => [c.label, `#/congno?kenh=${c.key}`])]]);
            await soMan(`${ten(dt)}: tất cả các kênh: thẻ số, nút lọc, từng kênh, từng khách, dòng cộng đúng như máy chủ trả về`, p, manDung(d));
            const duong = [];
            for (const k of [...KENH, '']) {
                await p.click(`[data-channel="${k}"]`);
                duong.push(await p.evaluate(() => location.hash));
                await soMan(`${ten(dt)}: bấm viên "${d.channels.find((c) => c.key === k)?.label || 'Mọi kênh'}": chỉ còn kênh đó, thẻ số là của kênh đó`, p, manDung(d, k));
            }
            T.same(`${ten(dt)}: đổi kênh thì đường dẫn đổi theo; cả màn chỉ gọi máy chủ một lần, không thêm bước nào vào nút Quay lại`, [duong, goi, await dai()], [[...KENH.map((k) => `#/congno?kenh=${k}`), '#/congno'], ['get_debt_list'], n]);
            await T.sach(p, `danh sách ${ten(dt)}`);
            await p.context().close();
        }
        for (const [h, k] of [['#/congno?kenh=dulich', 'dulich'], ['#/congno?kenh=khongco', ''], ['#/congno?kenh=', '']]) {
            const p = await w.mo(h);
            await soMan(`mở thẳng ${h}: ${k ? 'đúng kênh đó' : 'coi như Mọi kênh'}`, p, manDung(d, k));
            await p.context().close();
        }
        const p = await w.mo('#/congno', { chan: bia([], { ...d, rows: [], channels: ['npp', 'mt', 'dulich'].map((key) => ({ key, label: d.channels.find((c) => c.key === key).label, totals: Object.fromEntries(Object.keys(d.totals).map((x) => [x, 0])) })),
            totals: Object.fromEntries(Object.keys(d.totals).map((x) => [x, 0])) }) });
        T.same('chưa ai nợ gì: ba kênh chính vẫn có mặt, nói là không có công nợ, số 0 không tô đỏ', [await chuCua(p.locator('[data-card]')), await oThe(p, '#kd-no-stats'), await p.locator('#kd-view .danger').count()],
            [['NPP', 'MT', 'Du lịch'].map((k) => `${k} Công nợ 0 ₫ Không có công nợ`), [['Tổng nợ', '0 ₫', '0 khách nợ'], ['Quá hạn', '0 ₫', 'Không có khách nào'], ['Trong hạn', '0 ₫', 'Chưa đến hạn trả'], ['Trả trước', '0 ₫', 'Không có khách nào']], 0]);
        await p.context().close();
    },

    /** Nút lọc, ô tìm không dấu theo tên, mã, tỉnh; khách lệch tiền lẻ không liệt kê; hạn mức. */
    async loc() {
        const d = dsBia(), p = await w.mo('#/congno', { chan: bia() }), khong = async () => [await p.locator('[data-card]').count(), await chu(p, '#kd-no-list')];
        T.same('danh sách bịa có đủ ca', [d.totals.over_limit > 2, d.totals.unknown > 0, d.rows.filter((r) => r.small).length, d.rows.filter(LOC.advance).filter((r) => !r.small).length], [true, true, 2, 3]);
        await soMan('không lọc: đủ khách qua nhiều trang; dòng cộng gồm cả khách lệch tiền lẻ và nói ra; có hạn mức, tỉnh; kênh không ai nợ', p, manDung(d));
        for (const loc of ['late', 'advance', 'over', 'all']) { await p.click(`[data-filter="${loc}"]`); await soMan(`lọc "${TEN_LOC[loc]}": chỉ các khách đó, dòng cộng là của các khách đó, kênh không có ai thì ẩn`, p, manDung(d, '', loc)); }
        for (const [q, vi] of [['da nang', 'tỉnh'], ['ĐÀ  NẴNG ', 'tỉnh, thừa dấu cách'], ['siêu thị THỬ 0', 'tên'], ['kh-npp-2', 'mã khách'], ['vũng', 'một chữ của tỉnh']]) {
            await tim(p, q);
            await soMan(`tìm "${q}" (${vi}): không phân biệt dấu, chữ hoa`, p, manDung(d, '', 'all', q));
        }
        const cacMa = () => p.$$eval('[data-card] .kd-no-name', (l) => l.map((a) => decodeURIComponent(a.getAttribute('href').split('/').pop()))), hcm = [];
        for (const q of ['hcm', 'hồ chí minh', 'HO CHI MINH', 'tp hồ chí minh', 'thành phố hồ chí minh', 'tp.hcm', 'TP. Hồ Chí Minh', 'tphcm', 'sài gòn']) { await tim(p, q); hcm.push(await cacMa()); }
        T.same('gõ tên TP Hồ Chí Minh kiểu nào cũng ra đủ khách ở đó, chỉ khách ở đó', hcm, Array(9).fill(d.channels.flatMap((c) => d.rows.filter((r) => r.channel === c.key && r.province === 'TP HCM').map((r) => r.customer))));
        await tim(p, 'npp thu 25');
        T.same('tìm đúng tên khách chỉ lệch tiền lẻ, tìm tên không có: nói không có khách nào khớp, danh sách chỉ có khách còn số dư', [await khong(), (await tim(p, ' không có ai tên này '), await khong())],
            ['npp thu 25', 'không có ai tên này'].map((q) => [0, `🔍 Không có khách nào khớp "${q}" Danh sách chỉ có khách còn số dư công nợ.`]));
        await tim(p, 'npp thử 0'); await p.click('[data-filter="over"]'); await p.click('[data-channel="mt"]');
        const dangLoc = await khong(); await p.click('[data-clear]');
        T.same('đang lọc mà không ai khớp: nói đang lọc gì; "Bỏ lọc" về mọi kênh, mọi khách', [dangLoc, await p.evaluate(() => location.hash)], [[0, '🔍 Không có khách nào khớp "npp thử 0" Đang lọc: Vượt hạn mức, kênh MT Bỏ lọc'], '#/congno']);
        await soMan('… chữ đang tìm còn nguyên', p, manDung(d, '', 'all', 'npp thử 0'));
        await tim(p, ''); await p.click('[data-channel="khac"]'); await p.click('[data-filter="advance"]');
        T.same('chỉ lọc, không tìm chữ nào, mà kênh không có ai', await khong(), [0, '🔍 Không có khách nào Đang lọc: Trả trước, kênh Khác Bỏ lọc']);
        await p.click('[data-clear]');
        await tim(p, 'nẵng'); await p.click('[data-filter="late"]'); await p.click('[data-channel="npp"]');
        await soMan('kênh, lọc và tìm cùng lúc', p, manDung(d, 'npp', 'late', 'nẵng'));
        await tim(p, ''); await p.click('[data-filter="all"]');
        await soMan('xoá chữ tìm, bỏ lọc: đủ lại như đầu', p, manDung(d, 'npp'));
        await p.click('[data-filter="all"]');   // bảng về trang đầu
        const muoi = d.rows.filter((r) => r.channel === 'npp').slice(0, 10), chuThich = (sel) => p.$$eval(`${the('npp')} tr[data-st-row] ${sel} [title]`, (l) => l.map((e) => [e.title.replace(/\s/g, ' '), !!e.closest('.kd-no-late')]));
        T.same('rê chuột thấy đủ chữ số của tiền viết gọn, thấy hạn mức; hạn mức chỉ đỏ khi vượt, quá hạn chỉ đỏ từ 1.000 ₫', [await chuThich('td:nth-child(2)'), await chuThich('td:nth-child(3)'), await chuThich('td:last-child')],
            [muoi.map((r) => [du(r.debt), false]), muoi.filter((r) => r.overdue).map((r) => [du(r.overdue), true]), muoi.filter((r) => r.credit_limit).map((r) => [`Hạn mức ${du(17e6)}`, r.over_limit])]);
        T.same('… ở dòng cộng thấy đúng từng đồng tổng của kênh, gồm cả khách tiền lẻ', await p.$$eval(`${the('npp')} .kd-ls-row-total [title]`, (l) => l.map((e) => e.title.replace(/\s/g, ' '))),
            ['debt', 'overdue', ...TUOI.map(([k]) => k)].map((k) => du(d.channels[0].totals[k])));
        await tim(p, 'NPP Thử 07');
        T.same('… quá hạn vài trăm đồng thì không đỏ', await chuThich('td:nth-child(3)'), [['700 ₫', false]]);
        await T.sach(p, 'danh sách bịa 1280');
        await p.context().close();
        const le = dsBia(), tongLe = { ...le.channels[0].totals, debt: 1750, overdue: 1750, d1_30: 1750, current: 0, advance: 100, owing: 0, late: 0 };
        Object.assign(le.channels.find((c) => c.key === 'dulich'), { totals: tongLe });
        le.rows.push(...[900, 950, -100].map((debt, i) => ({ ...le.rows[0], customer: `KH-dulich-${i}`, channel: 'dulich', debt, small: true })));
        const r = await w.mo('#/congno', { chan: bia([], le) });
        T.same('kênh chỉ có khách lệch tiền lẻ: có số, có câu giải thích, không nói "Không có công nợ"', await chu(r, the('dulich')), 'Du lịch Công nợ 1.750 ₫ Đã gồm 3 khách chỉ lệch dưới 1.000 ₫, không liệt kê.');
        await r.context().close();
        const q = await w.mo('#/congno');
        T.same('không ai được đặt hạn mức: không có nút "Vượt hạn mức", không có cột hạn mức', [await chuCua(q.locator('[data-filter]')), (await theDoc(q, 'npp')).cot.some((x) => /hạn mức/i.test(x))], [(manDung(await dsCua())).loc.map((x) => x.replace(' *', '')), false]);
        await q.context().close();
        const TY = [[99_950_000_000, '100 tỷ'], [99_949_999_999, '99,9 tỷ'], [12_149_999_999, '12,1 tỷ'], [9_950_000_000, '10,0 tỷ'], [9_949_999_999, '9,9 tỷ'], [-12_340_000_000, '-12,3 tỷ']], ty = dsBia();
        ty.rows = TY.map(([debt], i) => ({ ...ty.rows[0], customer: `KH-ty-${i}`, channel: 'npp', debt, small: false }));
        const t = await w.mo('#/congno', { chan: bia([], ty) });
        T.same('từ 10 đến 100 tỷ có một số lẻ, ngoài khoảng đó viết như mọi màn', (await chuCua(t.locator(`${the('npp')} tr[data-st-row] td:nth-child(2) [title]`))), TY.map(([, x]) => x));
        await t.context().close();
    },

    /** Bấm tiêu đề để sắp xếp, sang trang; mỗi kênh một bảng riêng; bấm cả dòng hay bấm tên đều mở trang của khách. */
    async bang() {
        const d = dsBia(), npp = d.rows.filter((r) => r.channel === 'npp' && !r.small), ma = (l) => l.map((r) => sq(`${r.customer_name} ${r.closed ? 'đã ngừng' : ''} ${tinh(r)}`)), vi = (a, b) => a.customer_name.localeCompare(b.customer_name, 'vi');
        const hoi = [], p = await w.mo('#/congno', { chan: bia(hoi) }), cot0 = async () => (await bang(p.locator(the('npp')))).dong.map((r) => r[0]), theoLau = (r) => r.oldest_days ?? 0.5;
        const mt = async () => chuCua(p.locator(`${the('mt')} tr[data-st-row] td:first-child`)), mt1 = await mt();
        const xep = async (key) => { await p.click(`${the('npp')} th[data-key="${key}"]`); return [await p.$eval(`${the('npp')} th[aria-sort]`, (h) => [h.dataset.key, h.getAttribute('aria-sort')]), await cot0()]; };
        T.same('mặc định nợ nhiều trước; bấm Công nợ thì nợ ít trước', [await cot0(), await xep('debt')], [ma(npp), [['debt', 'ascending'], ma(npp.slice().sort((a, b) => a.debt - b.debt))]]);
        T.same('sắp theo Quá hạn', await xep('overdue'), [['overdue', 'descending'], ma(npp.slice().sort((a, b) => b.overdue - a.overdue))]);
        const l1 = await xep('oldest_days');
        T.same('sắp theo Trễ lâu nhất: nợ không rõ tuổi đứng sau mọi khách quá hạn biết ngày, trước khách còn trong hạn', [l1[0], l1[1].map((x) => theoLau(npp.find((r) => ma([r])[0] === x)))], [['oldest_days', 'descending'], npp.map(theoLau).sort((a, b) => b - a)]);
        T.same('sắp theo tên: lần đầu A → Z, bấm nữa thì ngược lại', [await xep('customer_name'), await xep('customer_name')], [[['customer_name', 'ascending'], ma(npp.slice().sort(vi))], [['customer_name', 'descending'], ma(npp.slice().sort((a, b) => -vi(a, b)))]]);
        const trangSo_ = (p_, k = 'npp') => p_.locator(`${the(k)} .kd-pager-info`).innerText().then(sq), trangSo = (k) => trangSo_(p, k);
        T.same('đang ở trang cuối thì nút Sau tắt; dòng cộng không đổi theo trang; kênh khác đứng yên', [await trangSo('npp'), await p.locator(`${the('npp')} [data-st-page][data-dir="1"]`).isDisabled(), (await bang(p.locator(the('npp')))).cong, await mt(), await trangSo('mt')],
            ['Trang 3/3 · 24 dòng', true, theDung(d, 'npp').cong, mt1, 'Trang 1/2 · 12 dòng']);
        await p.click(`${the('npp')} th[data-key="debt"]`);
        const dau = await trangSo('npp');
        await p.click(`${the('npp')} [data-st-page][data-dir="1"]`); const hai = await trangSo('npp');
        await p.click('[data-filter="late"]');
        T.same('sắp xếp lại, đổi lọc: về trang đầu, thứ tự đang chọn còn nguyên', [dau, hai, await trangSo('npp'), await p.$eval(`${the('npp')} th[aria-sort]`, (h) => h.dataset.key)], ['Trang 1/3 · 24 dòng', 'Trang 2/3 · 24 dòng', `Trang 1/2 · ${npp.filter(LOC.late).length} dòng`, 'debt']);
        await p.click('[data-filter="all"]'); await xep('overdue'); await p.click('[data-filter="advance"]');
        const truoc = await cot0();
        await p.click('[data-filter="all"]');
        T.same('đang sắp theo Quá hạn mà lọc "Trả trước": trả trước nhiều đứng đầu; bỏ lọc thì lại theo Quá hạn', [truoc, await cot0()], [ma(npp.filter(LOC.advance).reverse()), ma(npp.slice().sort((a, b) => b.overdue - a.overdue))]);
        const so1 = p.locator(`${the('npp')} tr[data-st-row] td:nth-child(2) span`).first(); await so1.scrollIntoViewIfNeeded();
        const o1 = await so1.boundingBox(), giua = o1.y + o1.height / 2, chu1 = await so1.innerText();
        await p.mouse.move(o1.x + 1, giua); await p.mouse.down(); await p.mouse.move(o1.x + o1.width - 1, giua, { steps: 5 }); await p.mouse.up(); await cho(50);
        T.same('kéo chuột bôi đen một con số để chép: không mở trang khách', await p.evaluate(() => [getSelection().toString(), location.hash]), [chu1, '#/congno']);
        await p.mouse.click(o1.x + 5, giua); await cho(50); await p.mouse.click(o1.x + 5, giua); await cho(50); await T.yen(p);
        T.check('… bấm một cái cho hết bôi đen, bấm nữa thì mở', /^#\/congno\/KH-npp/.test(await p.evaluate(() => location.hash)), await p.evaluate(() => location.hash));
        await p.context().close();

        // Trang sau có tên dài hơn hai, ba dòng: hai nút sang trang vẫn đứng dưới ngón tay, bấm liền lần nữa không trúng một khách.
        const dai = dsBia(); dai.rows.filter((r) => r.channel === 'npp' && !r.small).slice(10, 20).forEach((r, i) => { r.customer_name = `Công ty thương mại và dịch vụ thử có tên rất dài ở mãi cuối huyện số ${i}`; });
        for (const [dt, rong] of [[true, 320], [true, 390], [false, 1366]]) {
            const p = await w.mo('#/congno', { dt, rong, chan: bia([], dai) }), nut = `${the('npp')} [data-st-page][data-dir="1"]`, o_ = () => p.$eval(nut, (b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; });
            await p.$eval(nut, (b) => b.scrollIntoView({ block: 'center' })); await cho(300);
            const [x, y] = await o_(), so_ = [];
            for (let i = 0; i < 2; i++) { await (dt ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); await cho(250); so_.push(await trangSo_(p), Math.abs((await o_())[1] - y) <= 1); }
            T.same(`${rong}px: bấm "Sau ›" hai lần liền ở cùng một chỗ, trang sau dài hơn: tới trang 3, không mở nhầm khách`, [await p.evaluate(() => location.hash), so_], ['#/congno', ['Trang 2/3 · 24 dòng', true, 'Trang 3/3 · 24 dòng', true]]);
            await p.context().close();
        }

        for (const dt of CO) {
            const goi = [], q = await w.mo('#/congno', { dt, chan: bia(goi) }), mo = [], dich = d.rows.filter((r) => r.channel === 'npp').slice(0, 3);
            for (const [i, bam] of [`${the('npp')} tr[data-i="0"] a`, `${the('npp')} tr[data-i="1"] td:nth-child(3)`, `${the('npp')} tr[data-i="2"] td:first-child`].entries()) {
                await (i === 2 ? q.locator(bam).click({ position: { x: 2, y: 2 } }) : q.click(bam)); await cho(50); await T.yen(q);
                mo.push([await q.evaluate(() => decodeURIComponent(location.hash)), await chu(q, '.kd-view-banner-title')]);
                await q.goBack(); await cho(50); await T.yen(q);
                mo.at(-1).push(await q.evaluate(() => document.activeElement.tagName));
            }
            T.same(`${ten(dt)}: bấm tên, bấm vào số, bấm chỗ trống cạnh tên: đều mở đúng khách đó`, [mo, goi.filter((x) => x.startsWith('get_customer_debt'))], [dich.map((r) => [`#/congno/${r.customer}`, r.customer_name, 'BODY']), dich.map((r) => `get_customer_debt ${r.customer}`)]);
            await q.focus(`${the('npp')} tr[data-i="1"] a`); await q.keyboard.press('Enter'); await cho(50); await T.yen(q);
            const phim = [await chu(q, '.kd-view-banner-title')];
            await q.goBack(); await cho(50); await T.yen(q);
            phim.push(await q.evaluate(() => document.activeElement.textContent));
            const moThe = async (o) => { const [moi] = await Promise.all([q.context().waitForEvent('page'), q.click(o, { modifiers: ['Control'] })]); await moi.waitForURL(/congno\/KH-npp/); const h = decodeURIComponent(new URL(moi.url()).hash); await moi.click('#kd-btn-back'); await cho(50); return [h, await moi.evaluate(() => location.hash)]; };
            const the2 = [await moThe(`${the('npp')} a.kd-no-name`), await moThe(`${the('npp')} tr[data-i="1"] td:nth-child(2)`)];
            T.same(`${ten(dt)}: phím Enter trên tên cũng mở, quay lại thì tiêu điểm ở đúng tên đó; Ctrl + bấm vào tên hay vào số thì mở thẻ mới, danh sách đứng yên; nút ← ở thẻ mới về danh sách`, [phim, the2, await q.evaluate(() => location.hash), q.loi],
                [[dich[1].customer_name, dich[1].customer_name], dich.slice(0, 2).map((r) => [`#/congno/${r.customer}`, '#/congno']), '#/congno', []]);
            const [ho] = await Promise.all([q.context().waitForEvent('page'), q.evaluate((h) => { window.open(h); }, `#/khach/${E(A)}`)]);
            await ho.waitForURL(/khach/); await ho.evaluate(() => { window.cu = 1; }); await ho.click('#kd-btn-back'); await cho(50);
            T.same(`${ten(dt)}: hồ sơ khách mở ở thẻ mới: nút ← vẫn về Tổng quan, trang không phải tải lại`, await ho.evaluate(() => [location.hash, window.cu]), ['#/', 1]);
            await q.context().close();
        }
    },

    /** Mở một khách rồi quay lại bằng cách nào cũng về đúng chỗ đang xem; mở lại từ menu thì về mặc định. */
    async quaylai() {
        for (const dt of CO) {
            const hoi = [], p = await w.mo('#/congno', { dt, chan: bia(hoi) }), lan = () => hoi.filter((x) => x === 'get_debt_list').length, n = ten(dt), nav = dt ? '#kd-bottom-nav' : '#kd-desktop-nav';
            const [, , , macDinh, ngang0] = await choDang(p);
            // Sắp theo tên trước: nhiều khách bằng nhau ở cột "> 90 ngày", thứ tự của họ không được phụ thuộc lần sắp này.
            await p.click('[data-filter="late"]'); for (const k of ['customer_name', 'customer_name', 'over_90', 'over_90']) await p.click(`${the('npp')} th[data-key="${k}"]`);
            await p.evaluate((s) => { document.querySelector(s).scrollLeft = 130; }, `${the('npp')} .kd-ls-scroll`);
            await p.click(`${the('npp')} [data-st-page][data-dir="1"]`);
            await p.evaluate(() => window.scrollTo({ top: 640, behavior: 'instant' })); await cho(350);
            const cu = await choDang(p);
            T.check(`${n}: chỗ đang xem khác hẳn lúc mở màn${dt ? '; sang trang mà bảng vẫn ở cột đang xem' : ''}`, cu[1] === 640 && cu[3] !== macDinh && /Trang 2\/2/.test(cu[3]) && (!dt || cu[4][0] === 130), [...cu.slice(0, 3), cu[4]]);
            const ra = [];
            for (const [mo, ve] of [[`${the('npp')} a.kd-no-name`, () => p.goBack()], [`${the('npp')} tr[data-st-row] td:nth-child(2)`, () => p.click('#kd-btn-back')], [`${the('mt')} a.kd-no-name`, () => p.click('[data-all]')]]) {
                await bamThang(p, mo);
                const dang = [await p.locator('#kd-no-one #kd-no-bills').count(), await p.evaluate(() => Math.round(scrollY))];
                await p.evaluate(() => window.scrollTo({ top: 90, behavior: 'instant' })); await cho(300);   // cuộn ở đây không được ghi vào chỗ đang xem của danh sách
                ra.push([dang, await p.evaluate(() => /^#\/congno\/KH-/.test(location.hash)), (await ve(), await cho(50), await T.yen(p), J(await choDang(p)) === J(cu))]);
            }
            T.same(`${n}: mở khách từ giữa danh sách thì thấy từ đầu trang; nút Quay lại của máy, nút ← của khung, "← Tất cả khách": đều về đúng lọc, thứ tự, trang, vị trí cuộn dọc và ngang; không gọi lại danh sách`, [ra, lan()], [Array(3).fill([[1, 0], true, true]), 1]);
            const buoc = await p.evaluate(() => history.length);
            await p.evaluate((s) => { const o = document.querySelector(s); o.click(); o.click(); }, `${the('npp')} tr[data-st-row] td:nth-child(2)`); await cho(50); await T.yen(p);
            const dup = await p.evaluate(() => history.length);
            await p.goBack(); await cho(50); await T.yen(p);
            T.same(`${n}: bấm đúp một khách: chỉ thêm một bước Quay lại`, [dup, J(await choDang(p)) === J(cu)], [buoc, true]);
            await p.reload(); await T.yen(p);
            const taiLai = J(await choDang(p)) === J(cu);
            await bamThang(p, `${the('npp')} a.kd-no-name`); await p.reload(); await T.yen(p);
            await p.click('[data-all]'); await cho(50); await T.yen(p);
            const quaKhach = J(await choDang(p)) === J(cu);
            await p.click(`${the('npp')} th[data-key="overdue"]`); const vuaXep = J(await choDang(p)); await p.reload(); await T.yen(p);
            T.same(`${n}: điện thoại tự tải lại trang ở danh sách, ở trang khách rồi mới quay về, hay ngay sau khi sắp xếp: vẫn đúng chỗ cũ`, [taiLai, quaKhach, J(await choDang(p)) === vuaXep, vuaXep === J(cu)], [true, true, true, false]);

            await p.click('[data-channel="npp"]'); await p.click('[data-filter="all"]'); await tim(p, 'đà nẵng'); await cho(350);
            const [, , chuTim, manTim] = await choDang(p);
            await T.bam(p, `${the('npp')} a.kd-no-name`); await T.bam(p, '[data-all]');
            const [h2, , chu2, man2] = await choDang(p);
            T.same(`${n}: kênh và chữ đang tìm cũng còn`, [h2, chuTim, chu2, man2 === manTim], ['#/congno?kenh=npp', 'đà nẵng', 'đà nẵng', true]);
            await sang(p, '#/them'); await T.bam(p, `${nav} a[href="#/congno"]`);
            T.same(`${n}: mở lại từ menu: mọi thứ về mặc định`, await choDang(p), ['#/congno', 0, '', macDinh, ngang0]);
            await p.context().close();
        }
        // Hai bước liền nhau trùng đường dẫn: mở lại từ menu rồi chọn đúng kênh cũ. Lùi một lần là về chỗ trước, không phải bấm hai lần.
        for (const dt of CO) {
            const p = await w.mo('#/congno', { dt, chan: bia() }), nav = dt ? '#kd-bottom-nav' : '#kd-desktop-nav';
            await p.click('[data-channel="npp"]'); await p.click('[data-filter="late"]'); await cho(350); const cu = J(await choDang(p));
            await T.bam(p, `${nav} a[href="#/congno"]`); await p.click('[data-channel="npp"]'); await cho(350); const giua = J(await choDang(p));
            await p.goBack(); await cho(50); await T.yen(p); const lui = J(await choDang(p));
            await p.goForward(); await cho(50); await T.yen(p);
            T.same(`${ten(dt)}: hai bước trùng đường dẫn: lùi, tới một lần là đúng chỗ của bước đó`, [giua === cu, lui === cu, J(await choDang(p)) === giua, p.loi], [false, true, true, []]);
            await p.context().close();
        }
        // Trang khách không mở từ danh sách: "Tất cả khách" đi tới danh sách, không lùi về màn trước.
        const p = await w.mo(`#/khach/${E(A)}`);
        await T.bam(p, '#kd-view a[href^="#/congno/"]'); await T.bam(p, '[data-all]');
        const toi = await p.evaluate(() => location.hash);
        await p.goBack(); await cho(50); await T.yen(p);
        T.same('mở từ hồ sơ khách: "← Tất cả khách" sang danh sách; Quay lại thì về trang vừa xem', [toi, await p.evaluate(() => decodeURIComponent(location.hash))], ['#/congno', `#/congno/${A}`]);
        await p.context().close();
        const q = await w.mo(trang(A));
        await T.bam(q, '[data-all]');
        T.same('mở thẳng trang khách bằng đường dẫn: nút đó vẫn ra danh sách', [await q.evaluate(() => location.hash), await q.locator('[data-card]').count()], ['#/congno', 5]);
        await q.context().close();
    },

    /** Nút Làm mới: số mới nhất của máy chủ, ở nguyên chỗ đang xem. */
    async lammoi() {
        const moi = dsBia(2), dl = [dsBia(), moi], hoi = [];
        const p = await w.mo('#/congno?kenh=npp', { chan: async (fn, a) => bia(hoi, dl[hoi.filter((x) => x === 'get_debt_list').length] || moi)(fn, a) });
        await tim(p, 'nẵng'); await p.click('[data-filter="late"]'); await cho(350);
        await T.bam(p, '#kd-btn-refresh');
        T.same('Làm mới ở danh sách: gọi lại máy chủ, còn nguyên kênh, lọc, chữ đang tìm', [hoi, (await choDang(p)).filter((_x, i) => i === 0 || i === 2)], [Array(2).fill('get_debt_list'), ['#/congno?kenh=npp', 'nẵng']]);
        await soMan('… và mọi số là số mới', p, manDung(moi, 'npp', 'late', 'nẵng'));
        await p.context().close();
        const it = await dsCua(), lan = [dsBia(), it, dsBia(), it], m = await w.mo('#/congno', { chan: async (fn) => (fn === 'get_debt_list' ? lan.shift() : undefined) }), sau = `${the('npp')} [data-st-page][data-dir="1"]`;
        await m.click(sau); await m.click(sau);
        await T.bam(m, '#kd-btn-refresh');
        await soMan('đang ở trang 3 mà số mới chỉ còn một trang: đứng ở trang có khách', m, manDung(it));
        await T.bam(m, '#kd-btn-refresh'); await m.click('[data-filter="over"]'); await cho(300);
        await T.bam(m, '#kd-btn-refresh');
        await soMan('đang lọc "Vượt hạn mức" mà nay không còn ai vượt: về Mọi khách', m, manDung(it));
        await m.context().close();
        for (const dt of CO) {
            const q = await w.mo('#/congno', { dt, chan: bia() }), ngang = `${the('npp')} .kd-ls-scroll`, cuon = (x, y) => q.evaluate(([s, l, t]) => { document.querySelector(s).scrollLeft = l; window.scrollTo({ top: t, behavior: 'instant' }); }, [ngang, x, y]);
            await cuon(130, 700); const cu = await choDang(q); await T.bam(q, '#kd-btn-refresh'); const lam = await choDang(q);   // bấm ngay sau khi cuộn
            await cho(300); await q.$eval(ngang, (e) => { e.scrollLeft = 70; }); const cu2 = await choDang(q); await cho(350); await q.reload(); await T.yen(q);
            T.same(`${ten(dt)}, danh sách: cuộn dọc, cuộn ngang rồi Làm mới ngay, hay trình duyệt tự tải lại trang: đứng yên chỗ đang xem`, [cu[1], ...(dt ? [cu[4][0], cu2[4][0]] : []), J(lam) === J(cu), J(await choDang(q)) === J(cu2)], [700, ...(dt ? [130, 70] : []), true, true]);
            await q.context().close();
        }
        const that = await soCua(MOI), soDai = { ...that, rows: Array.from({ length: 45 }, (_, i) => ({ ...that.rows[i % that.rows.length], voucher: `CT-THU-${i}` })) };
        for (const dt of CO) {
            const goi = [], q = await w.mo(trang(MOI), { dt, chan: async (fn) => { goi.push(fn); if (/debt|ledger/.test(fn)) await cho(120); return fn === 'get_ledger' ? soDai : undefined; } });
            await T.bam(q, '[data-period="m12"]'); await q.click('#kd-no-bills th[data-key="owed"]'); await q.click('#kd-no-ledger [data-st-page][data-dir="1"]'); goi.length = 0;
            /** Vị trí cuộn, kỳ, chữ của cả hai bảng. */
            const cho_ = async () => [await q.evaluate(() => Math.round(scrollY)), await ky(q), await chu(q, '#kd-no-bills'), await chu(q, '#kd-no-ledger')];
            const Y = 900, toi = () => q.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Y);
            await toi(); const cu = await cho_(), ra = [];
            await T.bam(q, '#kd-btn-refresh'); ra.push(await cho_());   // bấm ngay sau khi cuộn
            const lan2 = [...goi];
            await toi(); await q.evaluate((s) => document.querySelector(s).click(), dt ? '#kd-bottom-nav a[href="#/them"]' : '#kd-desktop-nav a[href="#/npp"]'); await cho(50); await T.yen(q); await q.goBack(); await cho(50); await T.yen(q); ra.push(await cho_());
            await toi(); await cho(300); await q.reload(); await T.yen(q); ra.push(await cho_());
            T.same(`${ten(dt)}, trang khách: Làm mới, sang màn khác rồi quay lại, trình duyệt tự tải lại trang: vẫn kỳ sổ, thứ tự, trang của bảng, vị trí cuộn đang xem; Làm mới gọi lại cả hai phần`,
                [cu[0], cu[1], /Trang 2\/3/.test(cu[3]), ra.map((x) => J(x) === J(cu) || x.slice(0, 2)), lan2, await q.$eval('#kd-no-one', (e) => e.getAttribute('style') || '')], [Y, ['m12', '2025-12-24', ''], true, [true, true, true], ['get_customer_debt', 'get_ledger'], '']);
            await q.context().close();
        }
    },

    /** Trang một khách: mọi số đủ chữ số, đúng như máy chủ trả về; bảng hoá đơn; câu giải thích. */
    async khach() {
        const thieu = [];
        for (const kh of [MOI, A, B, C, F, MT1, DL, 'KH-UI-DAI']) {
            const d = await khachCua(kh);
            for (const dt of CO) {
                const p = await w.mo(trang(kh), { dt });
                T.same(`${kh} ${ten(dt)}: tên, kênh, bốn số, tuổi nợ, từng hoá đơn, dòng cộng, câu giải thích`, Object.entries(await khachDoc(p)), Object.entries(khachDung(d)));
                T.same('… quá hạn mới tô đỏ; đường sang hồ sơ khách', [await p.locator('.kd-no-figures:not(.kd-no-ages) .kd-kpi-value.danger').count(), await p.getAttribute('.kd-no-nav a:last-child', 'href')], [d.overdue >= 1000 ? 1 : 0, `#/khach/${E(kh)}`]);
                await T.sach(p, `trang ${kh} ${ten(dt)}`);
                await p.context().close();
            }
            thieu.push([d.bills.length > 1, d.settled.count > 0, co(d.unknown), d.debt < 0, d.profile.closed, d.bills.some((x) => x.days <= 0), d.debt === 0]);
        }
        const tab = [], h = await w.mo('#/congno'); tab.push(await h.title());
        await sang(h, trang(A)); tab.push(await h.title()); await sang(h, trang(B)); tab.push(await h.title()); await T.bam(h, '[data-all]'); tab.push(await h.title()); await h.goBack(); await cho(50); await T.yen(h); tab.push(await h.title()); await sang(h, trang('KH-KHONG-CO')); tab.push(await h.title());
        T.same('tên tab trình duyệt ở trang một khách là tên khách đó: mở vài khách ở vài tab vẫn phân biệt được; màn khác giữ tên chung', tab, [tab[0], `${A} · Công nợ`, `${B} · Công nợ`, tab[0], `${B} · Công nợ`, tab[0]]);
        await h.context().close();
        T.same('các khách trên có đủ ca: nhiều hoá đơn, tờ cũ coi như đã trả, không rõ tuổi, trả trước, đã ngừng, còn hạn, không nợ', thieu.reduce((a, l) => a.map((x, i) => x || l[i])), Array(7).fill(true));

        // Hạn mức, hạn tạm tính, tờ đến hạn hôm nay, hơn mười hoá đơn: dữ liệu thử không có.
        const g = await khachCua(MOI), to = (i, days, assumed = false) => ({ name: `SI-THU-${String(i).padStart(3, '0')}`, posting_date: '2026-10-01', due_date: '2026-11-30', assumed, total: 5e6 + i, outstanding: 4e6, owed: 3e6 + i, days });
        const bills = [to(1, 0), to(2, -5, true), to(3, 24), ...Array.from({ length: 11 }, (_, i) => to(i + 4, i * 7 - 20))], debt = cong(bills, 'owed') + 1_234_567;
        for (const [han, vuot] of [[4e7, true], [2e8, false]]) {
            const x = { ...g, debt, unknown: 1_234_567, bills, credit_limit: han, usage_pct: debt / han * 100, over_limit: vuot, unmatched: 2_000_000, settled: { count: 0, amount: 0 }, profile: { ...g.profile, province: 'Đà Nẵng', customer: 'KH-BIA-17', customer_name: 'Khách bịa 17', closed: true } };
            const p = await w.mo(trang('KH-BIA-17'), { chan: async (fn) => (fn === 'get_customer_debt' ? x : fn === 'get_ledger' ? soCua(MOI) : undefined) });
            T.same(`hạn mức ${vuot ? 'đã vượt' : 'còn dư'}, 14 hoá đơn và nợ không có hoá đơn, hạn tạm tính, đến hạn hôm nay`, Object.entries(await khachDoc(p)), Object.entries(khachDung(x)));
            T.same('… hạn mức chỉ đỏ khi vượt; bảng hoá đơn chia trang, sắp xếp được', [await p.locator('.kd-no-figures:not(.kd-no-ages) .kd-kpi-value.danger').count(), await chu(p, '#kd-no-bills .kd-pager-info'),
                (await p.click('#kd-no-bills th[data-key="owed"]'), (await bang(p.locator('#kd-no-bills'))).dong.map((r) => r[1]))], [vuot ? 2 : 1, 'Trang 2/2 · 15 dòng', [...bills.map((b) => b.owed), 1_234_567].sort((a, b) => b - a).map(so)]);
            await p.context().close();
        }
        // Khách trả trước: tiền chưa gắn trừ hết hoá đơn rồi vẫn dư. Phần dư đã ghi ở ô đầu trang, câu dưới bảng ghi riêng phần đã trừ.
        const HET = 'Không có hoá đơn nào còn nợ.', KHONG = Object.fromEntries(['overdue', 'current', 'd1_30', 'd31_60', 'd61_90', 'over_90', 'unknown', 'oldest_days'].map((k) => [k, 0]));
        for (const [ten_, unmatched, count, cau] of [
            ['còn hai hoá đơn chưa gắn tiền', 8_000_000, 2, [HET, `Khách đã trả ${du(8e6)} (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào; đã trừ ${du(5e6)} vào các hoá đơn cũ nhất, nhờ vậy 2 hoá đơn cũ coi như đã trả xong.`]],
            ['không còn hoá đơn nào', 3_000_000, 0, [HET]]]) {
            const x = { ...g, ...KHONG, debt: -3_000_000, bills: [], unmatched, settled: { count, amount: unmatched - 3_000_000 }, credit_limit: null, usage_pct: null, over_limit: false };
            const p = await w.mo(trang(MOI), { chan: async (fn) => (fn === 'get_customer_debt' ? x : undefined) }), thay = await khachDoc(p);
            T.same(`khách trả trước, ${ten_}: ô đầu trang ghi số trả trước, câu giải thích đúng`, [thay.so[0], thay.ghi, Object.entries(thay)], [['Khách đang trả trước', du(3e6)], cau, Object.entries(khachDung(x))]);
            await p.context().close();
        }
    },

    /** Sổ chi tiết: bốn kỳ chọn sẵn, hai ô ngày, ngày sai, kỳ nhiều chứng từ; kỳ đang xem không mất khi sang màn khác rồi quay lại. */
    async so() {
        const KY = { d90: '2026-09-25', month: '2026-12-01', m12: '2025-12-24', all: '' };
        for (const dt of CO) {
            const hoi = [], p = await w.mo(trang(MOI), { dt, chan: async (fn, a) => { if (fn === 'get_ledger') hoi.push([a.from_date, a.to_date]); else if (fn === 'get_customer_debt') hoi.push(fn); } }), n = ten(dt), dong = [];
            for (const k of Object.keys(KY)) {
                if (k !== 'd90') await T.bam(p, `[data-period="${k}"]`);
                const l = await soCua(MOI, KY[k]);
                dong.push(l.rows.length);
                T.same(`${n}, kỳ "${k}": đầu kỳ + tăng − giảm = còn nợ, từng chứng từ đúng như máy chủ trả về`, [await ky(p), ...Object.entries(await soDoc(p))], [[k, KY[k], ''], ...Object.entries(soDung(l))]);
            }
            const dat = async (sel, v) => { await p.fill(sel, v); await p.dispatchEvent(sel, 'change'); await cho(50); await T.yen(p); }, nhac = () => chu(p, '#kd-no-hint');
            await dat('#kd-no-from', '2026-11-01'); await dat('#kd-no-to', '2026-11-30');
            const l = await soCua(MOI, '2026-11-01', '2026-11-30');
            T.same(`${n}: tự chọn ngày: không nút kỳ nào sáng, "còn nợ" ghi rõ đến ngày nào`, [await ky(p), ...Object.entries(await soDoc(p))], [['', '2026-11-01', '2026-11-30'], ...Object.entries(soDung(l))]);
            const goi = hoi.length, cu = J(await soDoc(p)), cau = [];
            await dat('#kd-no-to', '2026-10-31'); cau.push(await nhac());
            await dat('#kd-no-to', '0202-11-30'); cau.push(await nhac());
            T.same(`${n}: ngày ngược, năm đang gõ dở: nhắc ngay cạnh ô, không hỏi máy chủ, sổ đang xem đứng yên`, [cau, hoi.length - goi, J(await soDoc(p)) === cu], [['Từ ngày phải trước đến ngày.', 'Năm phải đủ bốn chữ số.'], 0, true]);
            await dat('#kd-no-to', '2026-11-15');
            const sua = [await nhac(), hoi.at(-1)];
            await dat('#kd-no-from', ''); const den = await ky(p); await dat('#kd-no-to', '');
            T.same(`${n}: sửa lại đúng thì hết nhắc; bỏ trống một ô, rồi cả hai ô (= Tất cả)`, [sua, den, await ky(p), hoi.at(-1), hoi.filter((x) => x === 'get_customer_debt').length], [['', ['2026-11-01', '2026-11-15']], ['', '', '2026-11-15'], ['all', '', ''], ['', ''], 1]);
            // Gõ bằng bàn phím. Ô ngày của trình duyệt thử: tháng, ngày, năm.
            const KHONG = 'Ngày chưa đủ hoặc không có thật. Sổ bên dưới vẫn là kỳ xem trước đó.', veDau = async () => { await T.bam(p, '[data-period="d90"]'); hoi.length = 0; await p.focus('#kd-no-from'); };
            const go = async (chu_, nghi = 1200) => { for (const c of chu_) await p.keyboard.type(c); await cho(nghi); await T.yen(p); }, so90 = J(await (await veDau(), soDoc)(p)), dung = async () => [(await ky(p))[0], [...hoi], J(await soDoc(p)) === so90, await nhac()];
            for (const phim of ['ArrowRight', 'ArrowRight', 'Backspace']) await p.keyboard.press(phim);
            await cho(50); const dangGo = await dung(); await cho(650); const ngung = await dung(); await go('2025');
            T.same(`${n}: xoá năm trong ô Từ rồi gõ năm khác: ngày, tháng còn nguyên, không nhảy sang "Tất cả"; ngừng tay giữa chừng thì được nhắc, gõ đủ thì hết nhắc`, [dangGo, ngung, await ky(p), hoi, await nhac()],
                [['d90', [], true, ''], ['d90', [], true, KHONG], ['', '2025-09-25', ''], [['2025-09-25', '']], '']);
            const go2 = []; for (const x of ['11152026', '11312026', '010520266']) { await veDau(); await go(x); go2.push([x, await dung()]); }
            await p.evaluate(() => document.getElementById('kd-no-from').removeAttribute('max'));   // trình duyệt không chặn năm dài hơn bốn chữ số
            await veDau(); await go('010520266'); go2.push([await p.inputValue('#kd-no-from'), await dung()]);
            T.same(`${n}: gõ cả ngày: gõ xong mới hỏi máy chủ một lần; ngày không có thật (31/11), năm dư chữ số: nhắc ngay cạnh ô, không hỏi, sổ đang xem đứng yên`, go2,
                [['11152026', ['', [['2026-11-15', '']], false, '']], ['11312026', ['d90', [], true, KHONG]], ...['010520266', '20266-01-05'].map((x) => [x, ['d90', [], true, 'Năm phải đủ bốn chữ số.']])]);
            await veDau(); await p.focus('#kd-no-to'); await go('11312026'); const trong = await dung();
            await p.keyboard.press('Backspace'); await cho(700); for (const phim of ['ArrowLeft', 'Backspace', 'ArrowLeft', 'Backspace']) await p.keyboard.press(phim);
            await cho(1200); T.same(`${n}: ô Đến đang trống mà gõ ngày không có thật: ngừng tay là được nhắc; xoá từng phần cho trống lại thì hết nhắc`, [trong, await dung()], [['d90', [], true, KHONG], ['d90', [], true, '']]);
            await veDau(); await go('11152026', 0); const chua = [...hoi]; await p.focus('[data-all]'); await cho(50); await T.yen(p);
            await veDau(); await p.focus('#kd-no-to'); await go('0101', 0); await p.focus('[data-all]'); await cho(50); const doDang = await dung(); await dat('#kd-no-from', KY.d90);
            T.same(`${n}: gõ xong rời ô thì xem ngay; rời ô khi mới gõ nửa ngày thì được nhắc; chọn lại đúng ngày đang xem thì không hỏi lại`, [chua, doDang, [...hoi]], [[], ['d90', [], true, KHONG], []]);
            await veDau(); await go('11152026', 0); await sang(p, trang(A)); await cho(600);
            T.same(`${n}: gõ ngày rồi sang khách khác ngay: khách sau vẫn mở kỳ 90 ngày của mình`, [await chu(p, '.kd-view-banner-title'), await ky(p)], [A, ['d90', KY.d90, '']]);
            await p.goBack(); await cho(50); await T.yen(p);
            await dat('#kd-no-from', '2026-11-10');
            await T.bam(p, '.kd-no-nav a:last-child'); const hoSo = await p.evaluate(() => location.hash);
            await p.goBack(); await cho(50); await T.yen(p);
            T.same(`${n}: sang hồ sơ khách rồi quay lại: vẫn kỳ đang xem`, [hoSo, await ky(p), hoi.at(-1)], [`#/khach/${E(MOI)}`, ['', '2026-11-10', ''], ['2026-11-10', '']]);
            T.check('… các kỳ thử có kỳ nhiều hơn một trang, có kỳ ít dòng', Math.max(...dong) > 20 && Math.min(...dong) < 10, dong);
            await T.sach(p, `sổ chi tiết ${n}`);
            await p.context().close();
        }
        // Sổ dài hơn màn hình: sang trang thì đọc tiếp từ dòng đầu của trang đó, không đứng ở cuối trang như lúc bấm nút.
        const goc = await soCua(MOI), soDai = { ...goc, rows: Array.from({ length: 65 }, (_, i) => ({ ...goc.rows[i % goc.rows.length], voucher: `CT-THU-${i}` })) };
        for (const dt of CO) {
            const p = await w.mo(trang(MOI), { dt, chan: async (fn) => (fn === 'get_ledger' ? soDai : undefined) }), ra = [];
            for (const huong of ['1', '1', '-1']) {
                const nut = `#kd-no-ledger [data-st-page][data-dir="${huong}"]`; await p.$eval(nut, (b) => b.scrollIntoView({ block: 'center' })); await cho(50); await p.click(nut); await cho(50);
                ra.push(await p.evaluate(() => { const y = (x) => document.querySelector(x).getBoundingClientRect(), cach = y('#kd-no-ledger thead').top - y('.kd-header').bottom; return [document.querySelector('#kd-no-ledger tbody tr').innerText.match(/CT-THU-\d+/)[0], cach >= 0 && cach <= 12]; }));
            }
            T.same(`${ten(dt)}: sổ nhiều trang: sang trang, lùi trang thì thấy từ dòng đầu của trang đó, ngay dưới thanh trên`, ra, [['CT-THU-20', true], ['CT-THU-40', true], ['CT-THU-20', true]]);
            await p.context().close();
        }
        // Trong lúc trang đang mở, sổ cái có thêm một phiếu: đổi kỳ thì cả trang lấy số mới, không để phần trên và sổ nói hai số nợ.
        for (const dt of CO) {
            const goi = []; let them = 0;
            const p = await w.mo(trang(MOI), { dt, chan: async (fn, a, that) => { if (!/debt|ledger/.test(fn)) return undefined; goi.push(fn); const x = await that(); return fn === 'get_ledger' ? { ...x, debit: x.debit + them, closing: x.closing + (a.to_date ? 0 : them) } : { ...x, debt: x.debt + them, overdue: x.overdue + them }; } });
            const hai = async () => [await chu(p, '.kd-no-figures .kd-kpi-value'), await p.locator('.kd-no-flow dd').last().innerText().then(sq), (await ky(p))[0]], no = (await khachCua(MOI)).debt, ra = [await hai()];
            them = 50_000_000; goi.length = 0; await p.fill('#kd-no-to', '2026-11-30'); await p.dispatchEvent('#kd-no-to', 'change'); await cho(50); await T.yen(p); const chan_ = [...goi]; goi.length = 0;
            await p.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' })); await cho(300); await bamThang(p, '[data-period="m12"]'); ra.push(await hai(), await p.evaluate(() => Math.round(scrollY))); const doiKy = [...goi]; goi.length = 0;
            await T.bam(p, '[data-period="all"]'); ra.push(await hai());
            T.same(`${ten(dt)}: có phiếu mới ghi sau lúc mở trang: đổi kỳ thì phần trên và sổ cùng lên số mới, giữ kỳ và chỗ đang xem; kỳ có ngày cuối, hay không có gì mới, thì chỉ hỏi sổ`, [ra, chan_, doiKy, goi, p.loi],
                [[[du(no), du(no), 'd90'], [du(no + them), du(no + them), 'm12'], 200, [du(no + them), du(no + them), 'all']], ['get_ledger'], ['get_ledger', 'get_customer_debt', 'get_ledger'], ['get_ledger'], []]);
            await p.context().close();
        }
        for (const kh of [A, B, C, F, MT1]) {
            const p = await w.mo(trang(kh)), l = [await soCua(kh, KY.d90), await soCua(kh)], ra = [Object.entries(await soDoc(p))];
            await T.bam(p, '[data-period="all"]'); ra.push(Object.entries(await soDoc(p)));
            T.same(`${kh}: 90 ngày và tất cả đúng như máy chủ trả về; còn nợ = công nợ ở đầu trang`, [...ra, l[1].closing], [...l.map((x) => Object.entries(soDung(x))), (await khachCua(kh)).debt]);
            await p.context().close();
        }
        const that = await soCua(MOI), LOAI_ = Object.keys(LOAI), nhieu = { ...that, opening: -5e6, rows: that.rows.slice(0, 6).map((r, i) => ({ ...r, kind: LOAI_[i], voucher: i === 0 ? '' : r.voucher, debit: i === 1 ? 750_000 : r.debit, credit: i === 1 ? 250_000 : r.credit })) };
        for (const balance of [3_210_000, -4_000_000]) {
            const x = { ...nhieu, more: { count: 1234, balance } }, p = await w.mo(trang(MOI), { chan: async (fn) => (fn === 'get_ledger' ? x : undefined) });
            if (balance > 0) {
                const dai = { ...x, rows: Array.from({ length: 1000 }, (_, i) => ({ ...x.rows[1], voucher: `CT-THU-${i}` })) }, q = await w.mo(trang(MOI), { chan: async (fn) => (fn === 'get_ledger' ? dai : undefined) });
                T.same('sổ 1.000 chứng từ: 20 dòng một trang, số dòng viết có dấu chấm', [await q.locator('#kd-no-ledger tr[data-st-row]').count(), await chu(q, '#kd-no-ledger .kd-pager-info')], [20, 'Trang 1/50 · 1.000 dòng']);
                await q.context().close();
            }
            T.same(`sổ quá dài: nói còn bao nhiêu chứng từ cũ hơn, trước đó khách ${balance < 0 ? 'trả trước' : 'nợ'} bao nhiêu; đủ sáu loại chứng từ, tờ vừa tăng vừa giảm, tờ không có số`, Object.entries(await soDoc(p)), Object.entries(soDung(x)));
            await p.context().close();
        }
    },

    /** Câu trả lời của lượt trước về sau: không được đè lên màn đang xem. Rời màn khi chưa tải xong: ui_late.mjs. */
    async muon() {
        /** Giữ lượt gọi hợp với trung cho tới khi tha(); loi: lượt đó hỏng. */
        const giu = (trung, loi) => { let tha; const cua = new Promise((ok) => { tha = ok; }), ra = { co: 0, tha: () => tha(), chan: async (fn, a) => { if (!trung(fn, a)) return undefined; ra.co++; await cua; return loi ? hong(500) : undefined; } }; return ra; };
        const thaRoi = async (p, g) => { g.tha(); await cho(250); await T.yen(p); };
        for (const loi of CO) {
            const duoi = loi ? 'lượt trước báo lỗi' : 'lượt trước về sau', g = giu((fn, a) => fn === 'get_ledger' && a.from_date === '2025-12-24', loi), p = await w.mo(trang(MOI), { chan: g.chan });
            await p.click('[data-period="m12"]'); await cho(100);
            const tren = await khachDoc(p);
            await p.click('[data-period="month"]');
            await p.waitForSelector('.kd-no-flow'); const truoc = J([await ky(p), await soDoc(p)]);
            await thaRoi(p, g);
            T.same(`sổ: chọn 12 tháng rồi Tháng này, ${duoi}: sổ là của Tháng này; phần trên đứng yên suốt lúc chờ`, [g.co, J(tren) === J(khachDung(await khachCua(MOI))), J([await ky(p), await soDoc(p)]) === truoc, truoc === J([['month', '2026-12-01', ''], soDung(await soCua(MOI, '2026-12-01'))])], [1, true, true, true]);
            await p.context().close();
            for (const fn of ['get_customer_debt', 'get_ledger']) {
                const so_ = [], h = giu((f, a) => { if (f === 'get_ledger') so_.push(a.customer); return f === fn && a.customer === A; }, loi), q = await w.mo('#/them', { chan: h.chan });
                await q.evaluate((x) => { location.hash = x; }, trang(A)); for (let i = 0; i < 100 && !h.co; i++) await cho(50);
                await q.evaluate((x) => { location.hash = x; }, trang(B)); await q.waitForSelector('.kd-no-flow');
                await thaRoi(q, h);
                T.same(`mở khách A rồi khách B, ${duoi} (${fn}): màn là của B, cả hai phần; không hỏi thêm sổ của A`, [h.co, so_, Object.entries(await khachDoc(q)), Object.entries(await soDoc(q))],
                    [1, fn === 'get_ledger' ? [A, B] : [B], Object.entries(khachDung(await khachCua(B))), Object.entries(soDung(await soCua(B, '2026-09-25')))]);
                await q.context().close();
            }
        }
        let tha; const cua = new Promise((ok) => { tha = ok; }), hoi = [], cu = dsBia(), moi = dsBia(2);
        const p = await w.mo('#/congno', { chan: async (fn) => { if (fn !== 'get_debt_list') return undefined; const lan = hoi.push(fn); if (lan === 2) await cua; return lan === 3 ? moi : cu; } });
        await p.click('#kd-btn-refresh'); await cho(100); await p.click('#kd-btn-refresh'); await p.waitForSelector('[data-card]');
        tha(); await cho(250); await T.yen(p);
        await soMan('bấm Làm mới hai lần, câu trả lời đầu về sau: danh sách là số của lần sau', p, manDung(moi));
        await p.click('[data-filter="late"]');
        await soMan('… nút lọc vẫn chạy trên chính số đó', p, manDung(moi, '', 'late'));
        await sang(p, '#/them'); await sang(p, '#/congno');
        await soMan('… và số cũ không được cất lại cho lần mở sau', p, manDung(moi));
        T.same('… lần mở sau lấy số đã cất, không gọi thêm', hoi.length, 3);
        await p.context().close();
    },

    /** Máy chủ hỏng: nói rõ, đúng chỗ, làm lại được. Sổ hỏng không kéo theo phần trên. */
    async loi() {
        const CAU = [[500, 'Máy chủ gặp lỗi (mã 500). Thử lại mà vẫn lỗi thì báo quản trị.', 'Thử lại'], [0, 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', 'Thử lại'], [403, 'Tài khoản này không có quyền dùng phần này.', 'Tải lại trang']];
        for (const [h, fn, khung] of [['#/congno?kenh=npp', 'get_debt_list', '#kd-no-body'], [trang(MOI), 'get_customer_debt', '#kd-no-one'], [trang(MOI), 'get_ledger', '#kd-no-ledger']]) {
            const mau = await w.mo(h), dung = await man(mau);
            await mau.context().close();
            for (const [ma, cau, nut] of CAU) {
                let hu = true; const goi = [], p = await w.mo(h, { chan: async (t) => { goi.push(t); return hu && t === fn ? hong(ma) : undefined; } });
                const bao = [await p.locator('#kd-view .kd-error').count(), await chu(p, `${khung} .kd-error`)], con = await p.locator('#kd-view :is(.kd-no-figures, #kd-no-bills, [data-all])').count();
                hu = false; goi.length = 0;
                await T.bam(p, `${khung} .kd-retry`);
                T.same(`${fn} ${ma || 'mất mạng'}: báo đúng chỗ, ${fn === 'get_ledger' ? 'phần trên còn nguyên' : 'không còn số nào trên màn'}; "${nut}" thì đủ như thường`, [bao, con, (await man(p)).chu === dung.chu, goi, p.loi.filter((x) => !x.startsWith(`${ma} `))],
                    [[1, `⚠️ Không tải được dữ liệu ${cau} ${nut}`], { get_debt_list: 0, get_customer_debt: 1, get_ledger: 4 }[fn], true, ma !== 403 ? [fn, ...(fn === 'get_customer_debt' ? ['get_ledger'] : [])] : fn === 'get_debt_list' ? [fn] : ['get_customer_debt', 'get_ledger'], []]);
                await p.context().close();
            }
        }
        const chuaCo = hong(417, { _server_messages: J([J({ message: "Failed to get method for command pkd.api.congno.get_customer_debt with module 'pkd.api.congno' has no attribute" })]) });
        let cho1 = true; const m = await w.mo(trang(MOI), { chan: async (fn) => (cho1 && fn === 'get_customer_debt' ? chuaCo : undefined) }), bao = await chu(m, '#kd-no-one .kd-error');
        cho1 = false; await T.bam(m, '#kd-no-one .kd-retry');
        T.same('trang mới mà máy chủ chưa khởi động lại: trang khách bảo thử lại và có nút Thử lại', [bao, await chu(m, '.kd-view-banner-title')], ['⚠️ Không tải được dữ liệu Máy chủ chưa cập nhật xong. Thử lại sau ít phút. Thử lại', MOI]);
        await m.context().close();
        const la = 'Khách bịa 99/không có?', p = await w.mo(trang(la)), thay = await chu(p, '#kd-view');
        const khong = await p.locator('.kd-retry').evaluateAll((l) => l.map((e) => [e.tagName, e.textContent]));
        await T.bam(p, '#kd-view a.kd-retry');
        T.same('mã khách không có thật: nói không tìm thấy, không chép mã vào câu lỗi, có đường về danh sách thay cho "Thử lại"', [thay, khong, await p.evaluate(() => location.hash), await p.locator('[data-card]').count()],
            ['🔍 Không tìm thấy khách này. Về danh sách công nợ', [['A', 'Về danh sách công nợ']], '#/congno', 5]);
        await p.context().close();
    },

    /** Tên có HTML không chạy; mã khách có ký tự đặc biệt mở đúng khách; tên rất dài; số chứng từ lạ. */
    async tenla() {
        const HTML = '<img src=x onerror=window.__xss=1>', d = await dsCua(), LA = [[`Đại lý "Q" onmouseover="window.__xss=1" x='`, `Đại lý ${HTML} thử`], ["Cửa hàng A/B #1 50% & 'C' ? +D %20", 'Cửa hàng A/B & <b onclick=window.__xss=1>C</b>'],
            ['KH-UI-DAI', 'Công ty thử nghiệm có tên rất dài ở tận cuối huyện xa nhất, chi nhánh thứ mười bảy, kho số hai']], hoi = [];
        LA.forEach(([customer, customer_name], i) => Object.assign(d.rows[i], { customer, customer_name, province: i ? 'Hà Nội' : `Tỉnh ${HTML}` }));
        const chan = async (fn, a, that) => {
            if (fn === 'get_debt_list') return d;
            if (!['get_customer_debt', 'get_ledger'].includes(fn)) return undefined;
            hoi.push(a.customer);
            const x = fn === 'get_ledger' ? await soCua(MOI) : await khachCua(MOI);
            if (fn === 'get_ledger') { x.rows.forEach((r) => { r.voucher = `PT-${HTML}`; }); return { ...x, customer: a.customer }; }
            x.bills[0].name = `SI-${HTML}`;
            return { ...x, profile: { ...x.profile, customer: a.customer, customer_name: LA.find(([ma]) => ma === a.customer)?.[1], province: `Tỉnh ${HTML}` } };
        };
        for (const dt of CO) {
            const p = await w.mo('#/congno', { dt, chan }), n = ten(dt);
            await T.sach(p, `danh sách có tên khách, tỉnh chứa HTML ${n}`);
            for (const [ma, goi] of LA) {
                hoi.length = 0;
                await T.bam(p, `${the(d.rows.find((r) => r.customer === ma).channel)} a.kd-no-name[href="${trang(ma)}"]`);
                T.same(`${n}, "${ma}": bấm tên mở đúng khách, tên và mã hiện đúng từng ký tự; đường sang hồ sơ đúng mã`, [hoi, await chu(p, '.kd-view-banner-title'), (await chu(p, '.kd-view-banner-subtitle')).startsWith(`${ma} · Tỉnh <img`), await p.getAttribute('.kd-no-nav a:last-child', 'href')],
                    [[ma, ma], goi, true, `#/khach/${E(ma)}`]);
                await T.sach(p, `trang khách đó ${n}`);
                await T.bam(p, '[data-all]');
            }
            await tim(p, `"><${HTML.slice(1)}`); await cho(300); await sang(p, '#/them'); await p.goBack(); await cho(50); await T.yen(p);
            T.same(`${n}: gõ HTML vào ô tìm, sang màn khác rồi quay lại: vẫn chỉ là chữ`, [await p.inputValue('#kd-no-q'), await p.evaluate(() => [window.__xss, document.querySelectorAll('#kd-view img').length])], [`"><${HTML.slice(1)}`, [null, 0]]);
            await p.context().close();
        }
    },

    /** Bảy bề rộng: không tràn ngang, không cắt chữ, với số của dữ liệu thử và số lớn gấp nghìn lần. */
    async rong() {
        const LON = (x) => (typeof x === 'number' ? x * 1000 : Array.isArray(x) ? x.map(LON) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, /days|count|owing|late|over_limit|usage/.test(k) && typeof v !== 'object' ? v : LON(v)])) : x);
        const la = (x) => ({ ...x, ...Object.fromEntries(['unknown', 'overdue', 'debt'].map((k) => [k, x[k] + 1_234_567])) });   // sáu ô tuổi nợ
        const lon = { chan: async (fn) => (fn === 'get_debt_list' ? dsBia(1000) : fn === 'get_customer_debt' ? LON(la(await khachCua(MOI))) : fn === 'get_ledger' ? LON(await soCua(MOI)) : undefined) };
        const chuc = dsBia(50); chuc.totals.advance = 950_000;   // "950.000 ₫": chữ số dài nhất mà một thẻ có thể ghi
        const MAN = [['danh sách', '#/congno'], ['danh sách, số lớn', '#/congno', lon], ['danh sách, hàng chục tỷ', '#/congno', { chan: bia([], chuc) }], [MOI, trang(MOI)], [A, trang(A)], [C, trang(C)], ['trang khách, số lớn', trang(MOI), lon]], viec = [320, 345, 360, 390, 768, 1024, 1366], khuat = [], lo = [], ngayCat = [], thap = [], be = [], che = [];
        await Promise.all([0, 1, 2].map(async () => {
            while (viec.length) {
                const rong = viec.shift();
                for (const [nhan, h, them] of MAN) {
                    const p = await w.mo(h, { dt: rong < 768, rong, ...them });
                    await T.sach(p, `${rong}px: ${nhan}`);
                    // Phần khuất bên phải của từng bảng: cột nào phải cuộn ngang mới thấy
                    khuat.push([rong, nhan, await p.$$eval('#kd-view .kd-ls-scroll', (l) => l.map((e) => {
                        const phai = e.getBoundingClientRect().right;
                        return [e.closest('[data-card], #kd-no-bills, #kd-no-ledger').id || 'ds', [...e.querySelectorAll('th')].filter((c) => c.getBoundingClientRect().right > phai + 1).map((c) => c.textContent.replace(/[↕▲▼]/, '').replace(/\s+/g, ' ').trim())];
                    }))]);
                    lo.push(...(await p.$$eval('#kd-view .kd-ls-table :is(td, th), #kd-view .kd-kpi-value', (l) => l.filter((e) => {
                        const c = document.createRange(), o = (e.closest('.kd-kpi-card') || e).getBoundingClientRect();
                        c.selectNodeContents(e);
                        const x = c.getBoundingClientRect();
                        return x.width && (x.left < o.left - 0.5 || x.right > o.right + 0.5);
                    }).map((e) => e.innerText.replace(/\s+/g, ' ').trim()))).map((x) => [rong, nhan, x]));
                    // Chữ của từng ô phải là thứ nằm trên cùng ở chỗ đó, không bị cột dính bên trái đè lên
                    che.push(...(await p.$$eval('#kd-no-bills :is(th, tr[data-st-row] td), #kd-no-ledger :is(th, tr[data-i="0"] td)', (l) => l.filter((e) => {
                        const c = document.createRange();
                        e.scrollIntoView({ block: 'center' }); c.selectNodeContents(e);
                        const x = c.getBoundingClientRect();
                        return x.width && !e.contains(document.elementFromPoint((x.left + x.right) / 2, (x.top + x.bottom) / 2));
                    }).map((e) => e.innerText.replace(/\s+/g, ' ').trim()))).map((x) => [rong, nhan, x]));
                    if (nhan === MOI) ngayCat.push([rong, await thuaChoNgay(p, 'kd-no-from')]);
                    be.push(...(await p.$$eval('.kd-no-figures .kd-kpi-card, #kd-no-stats .kd-kpi-card', (l) => l.map((e) => { const c = (s) => parseFloat(getComputedStyle(e.querySelector(s)).fontSize); return [e.innerText.replace(/\s+/g, ' '), c('.kd-kpi-value'), e.closest('#kd-no-stats') ? 10 : c('.kd-kpi-label')]; })))
                        .filter(([, a, b]) => a < b).map((x) => [rong, nhan, ...x]));
                    if (rong < 576) thap.push(...(await p.$$eval('#kd-view :is(.kd-no-channels a, .kd-no-chip, .kd-no-go)', (l) => l.map((e) => [e.textContent.trim(), e.getBoundingClientRect().height]))).filter(([, cao]) => cao < 36).map((x) => [rong, nhan, ...x]));
                    await p.context().close();
                }
            }
        }));
        T.same('mọi bảng, mọi thẻ số, mọi bề rộng: chữ và số nằm trọn trong ô của nó', lo, []);
        T.same('trang một khách: không ô nào của hai bảng bị ô khác che', che, []);
        T.same('điện thoại: viên kênh, nút lọc, nút kỳ, hai nút ở đầu trang khách cao từ 36px', thap, []);
        T.same('ô ngày của sổ: ở bề rộng nào cũng thấy đủ ngày, tháng, năm', [ngayCat.length, ngayCat.filter(([, thua]) => !(thua <= 0))], [7, []]);
        const an = (f) => khuat.flatMap(([rong, nhan, l]) => l.filter(([k, cot]) => cot.length && f(rong, k, cot)).map((x) => [rong, nhan, ...x]));
        T.same('sổ chi tiết: ở bề rộng nào cũng thấy đủ các cột, không phải cuộn ngang', an((_r, k) => k === 'kd-no-ledger'), []);
        T.same('danh sách: từ 360px thấy ngay Công nợ, Quá hạn, Trễ lâu nhất; từ 1024px thấy mọi cột', an((r, k, cot) => k === 'ds' && r >= 360 && (r >= 1024 || cot.some((c) => /Công nợ|Quá hạn|Trễ lâu nhất/.test(c)))), []);
        T.same('hoá đơn còn nợ: ở bề rộng nào cũng thấy đủ các cột, không phải cuộn ngang', an((_r, k) => k === 'kd-no-bills'), []);
        T.same('thẻ số: số tiền không nhỏ hơn nhãn của nó; bốn số một hàng trên điện thoại từ 10px', be, []);
        // Máy để chữ lớn (nút Aa của iPhone, cỡ chữ của Android): số không mất chữ số cuối, không đè lên số bên cạnh.
        const matSo = [];
        for (const [rong, co_] of [[320, 130], [360, 150], [390, 200]]) for (const [nhan, h, them] of MAN.filter(([x]) => [MOI, 'danh sách, số lớn', 'trang khách, số lớn'].includes(x))) {
            const p = await w.mo(h, { dt: true, rong, ...them });
            await p.addStyleTag({ content: `html, body { -webkit-text-size-adjust: ${co_}% !important; text-size-adjust: ${co_}% !important; }` }); await cho(100);
            matSo.push(...(await p.evaluate(() => {
                const chu_ = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); }, ra = [], bao = (e, x) => ra.push(`${x}: ${e.innerText.trim()}`);
                if (parseFloat(getComputedStyle(document.querySelector('.kd-ls-title')).fontSize) === 0) ra.push('?');
                document.querySelectorAll('#kd-view .kd-kpi-value, .kd-no-sheet td:not(:first-child), .kd-no-flow dd').forEach((e) => { const a = chu_(e), o_ = (e.closest('.kd-kpi-card, td, .kd-no-flow > div')).getBoundingClientRect(); if (a.width && (a.left < o_.left - 1 || a.right > o_.right + 1 || a.right > innerWidth)) bao(e, 'cắt'); });
                document.querySelectorAll('#kd-no-stats, .kd-no-sheet tr').forEach((h_) => { const l = [...h_.querySelectorAll('.kd-kpi-value, td:not(:first-child)')].map((e) => [e, chu_(e)]).filter(([, r]) => r.width); l.forEach(([e, r], i) => l.slice(i + 1).forEach(([, q]) => { if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) bao(e, 'đè'); })); });
                return ra;
            })).map((x) => [rong, co_, nhan, x]));
            if (rong === 390) matSo.push(...(await p.$eval('.kd-ls-title', (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().height; }) > 30 ? [] : [['chữ không phóng to, phép thử không thử gì', nhan]]));
            await p.context().close();
        }
        T.same('điện thoại để chữ to 130%, 150%, 200%: mọi số vẫn đủ chữ số, không đè nhau', matSo, []);
        for (const [rong, cao, it] of [[360, 616, 2], [390, 664, 3], [412, 732, 4], [430, 739, 4]]) {
            const p = await w.mo('#/congno?kenh=khac', { dt: true, rong, chan: bia() });
            await p.setViewportSize({ width: rong, height: cao });
            /** Các nút của một hàng: mấy hàng, nút đang chọn có nằm trọn trong màn không. */
            const hang = (s, chon) => p.$eval(s, (h, c) => { const l = [...h.children].map((e) => Math.round(e.getBoundingClientRect().top)), k = h.getBoundingClientRect(), x = h.querySelector(c).getBoundingClientRect(); return [new Set(l).size, x.left >= k.left && x.right <= k.right]; }, chon);
            const kenh = await hang('.kd-no-channels', '.kd-active');
            await p.click('[data-filter="over"]'); const loc_ = await hang('.kd-no-tools .kd-no-chips', '[aria-pressed="true"]'); await p.click('[data-filter="all"]'); await p.click('[data-channel=""]');
            const thay = await p.evaluate(() => { const day = document.querySelector('#kd-bottom-nav').getBoundingClientRect().top; return [[...document.querySelectorAll('tr[data-st-row]')].filter((r) => r.getBoundingClientRect().bottom <= day).length,
                new Set([...document.querySelectorAll('#kd-no-stats .kd-kpi-card')].map((e) => Math.round(e.getBoundingClientRect().top))).size]; });
            T.check(`${rong}×${cao}: mở tab là thấy trọn ít nhất ${it} khách; kênh, bốn số, nút lọc mỗi thứ một hàng, nút đang chọn không bị khuất`, J([kenh, loc_, thay[1]]) === J([[1, true], [1, true], 1]) && thay[0] >= it, J([kenh, loc_, thay]));
            // Bấm vào ô tìm: ô lên sát dưới đầu trang, gõ tới khi còn một khách hay không còn ai thì ô vẫn đứng đó.
            const oTim = () => p.evaluate(() => Math.round(document.getElementById('kd-no-q').getBoundingClientRect().top - document.querySelector('.kd-header').getBoundingClientRect().bottom)), cho_ = [];
            await p.click('#kd-no-q'); cho_.push(await oTim()); for (const q of ['npp thử 0', 'npp thử 01', 'không có ai']) { await tim(p, q); cho_.push(await oTim()); }
            await p.evaluate(() => document.activeElement.blur()); cho_.push(await oTim());
            T.same(`${rong}×${cao}: bấm vào ô tìm thì ô lên sát đầu trang và đứng yên khi danh sách ngắn lại`, cho_, Array(5).fill(8));
            await p.context().close();
        }
    },

    /** Các màn khác có đường vào đây, tới đúng kênh, đúng khách; số bên đó và số ở đây là một. */
    async duongvao() {
        for (const dt of CO) {
            const p = await w.mo('#/them', { dt }), ra = [], n = ten(dt), theSo = (s) => p.locator('#kd-no-stats .kd-kpi-card', { hasText: s }).locator('.kd-kpi-value').innerText().then(sq);
            const vao = async (h, nhan) => { await sang(p, h); const a = p.locator('#kd-view a.kd-no-more'), x = [await a.count(), sq(await a.innerText()), (await a.boundingBox()).height >= 36]; await a.click(); await cho(50); await T.yen(p); return [...x, await p.evaluate(() => decodeURIComponent(location.hash)), nhan]; };
            for (const k of ['npp', 'mt', 'dulich']) {
                await sang(p, `#/ql-debt?k=${k}`);
                const kia = await Promise.all(['Tổng công nợ', 'Nợ quá hạn', 'Trong hạn'].map(async (s) => (await oSo(p, s))[0]));
                ra.push([...await vao(`#/ql-debt?k=${k}`, k), J(kia) === J(await Promise.all(['Tổng nợ', 'Quá hạn', 'Trong hạn'].map(theSo))) || kia]);
            }
            T.same(`${n}: Quản lý kênh › Công nợ: "Xem từng khách" mở đúng kênh, ba số hai bên như nhau`, ra, ['npp', 'mt', 'dulich'].map((k) => [1, 'Xem từng khách', true, `#/congno?kenh=${k}`, k, true]));
            T.same(`${n}: Tổng quan, Kênh NPP`, [await vao('#/', ''), await vao('#/npp', 'npp')], [[1, 'Xem từng khách', true, '#/congno', ''], [1, 'Xem từng khách', true, '#/congno?kenh=npp', 'npp']]);
            for (const [kh, k] of [[MOI, 'npp'], [MT1, 'mt']]) {
                await sang(p, `#/khach/${E(kh)}`); const no = [(await oSo(p, 'Công nợ'))[0]], a = await vao(`#/khach/${E(kh)}`, '');
                await sang(p, `#/ql-khach?k=${k}&c=${E(kh)}`); no.push((await oSo(p, 'Tổng công nợ'))[0]);
                const b = await vao(`#/ql-khach?k=${k}&c=${E(kh)}`, ''), d = await khachCua(kh);
                T.same(`${n}: hồ sơ khách và Chi tiết khách của ${kh}: "Chi tiết công nợ" mở đúng khách, cùng một số nợ`, [a, b, no, await chu(p, '.kd-no-figures .kd-kpi-value')], [...Array(2).fill([1, 'Chi tiết công nợ', true, `#/congno/${kh}`, '']), Array(2).fill(tien(d.debt)), du(d.debt)]);
            }
            T.same(`${n}: các lượt trên không lỗi`, p.loi, []);
            await p.context().close();
        }
    },
};

await chay({ ten: 'ui_congno', db: process.env.BC_TEST_DB || 'pkd_test_ui_congno', cong: CONG }, async (san) => {
    T = san;
    w = await T.mayChu({ ngay: NAY });
    for (const [nhom, viec] of Object.entries(NHOM)) {
        if (CHON.length && !CHON.includes(nhom)) continue;
        console.log(`\n── ${nhom} ──`);
        await viec();
    }
});
