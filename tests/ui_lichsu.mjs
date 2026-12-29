// Kiểm tab "Lịch sử bán hàng" (#/lichsu) của cổng /kd bằng trình duyệt: trang + view thật, pkd.api.history thật trên MariaDB.
//
//	node tests/ui_lichsu.mjs     tự seed (seed_ui.py), tự mở và tự dừng hai máy chủ thử (server.py: vai kd, vai admin)
//
// DB = BC_TEST_DB, mặc định pkd_test_ui_ls (bị XOÁ và dựng lại); cổng = UI_PORTS, mặc định 8190,8191; "hôm nay" 24/12/2026.
// Cần repo bc (BC_REPO, xem kd_seed.py), playwright (NODE_PATH) và mạng tới jsdelivr (Chart.js). In "N đạt, M trượt".
//
// Số trên màn được so với số TÍNH LẠI Ở ĐÂY từ phản hồi thật của máy chủ, bằng bộ định dạng viết riêng (không nhập mã của view).
// Ca không có trong seed (tháng hở, số cỡ lớn, lý do lỗi): chặn lượt gọi của trang, trả phản hồi sửa từ phản hồi thật.
import { createRequire } from 'module';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const { chromium } = createRequire(import.meta.url)('playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url)), HOM_NAY = '2026-12-24';
const ENV = { ...process.env, BC_TEST_DB: process.env.BC_TEST_DB || 'pkd_test_ui_ls', PYTHONDONTWRITEBYTECODE: '1' };
const CONG = (process.env.UI_PORTS || '8190,8191').split(',');
const SHELL_BUILD = /SHELL_BUILD = "([^"]+)"/.exec(fs.readFileSync(path.join(HERE, '../pkd/www/kd.py'), 'utf8'))[1];
let kd, admin, browser;   // địa chỉ máy chủ thử vai Phòng Kinh doanh / vai quản trị

// Trùng docs/verified/harness/seed_ui_ls.py của repo bc
const XSS_KHACH = 'Đại lý <img src=x onerror=window.__xss=1> thử', XSS_HANG = 'Bánh <b onclick=window.__xss=2>thử</b> & "mứt"';
const TEN_DAI = 'CÔNG TY TNHH MỘT THÀNH VIÊN THƯƠNG MẠI DỊCH VỤ VÀ PHÂN PHỐI HÀNG TIÊU DÙNG GIẢ ĐỊNH THỬ NGHIỆM — CHI NHÁNH THỬ';
const TAB = { 'tong-quan': 'Tổng quan', tet: 'Mùa Tết', khach: 'Khách hàng', hang: 'Sản phẩm', tinh: 'Tỉnh thành' };
const KENH = [['', 'Tất cả'], ['npp', 'NPP'], ['mt', 'MT'], ['dulich', 'Du lịch'], ['showroom', 'Showroom'], ['khac', 'Khác']];
const MAU_KENH = { npp: '#f59e0b', mt: '#10b981', dulich: '#3b82f6', showroom: '#8b5cf6', khac: '#ec4899' };
const NHOM = { tet: ['Hàng Tết', '#7c3aed'], traditional: ['Truyền thống', '#f59e0b'], other: ['Khác', '#64748b'] };
const SO_DO = { qty: 'Hộp', sales: 'Bán ra', returns: 'Trả về', net: 'Thực bán' };
const BANG = {   // so = số đo mặc định; ten, ma = khoá tên dòng, mã tìm kèm tên
    khach: { so: 'sales', cot: 'Khách', dem: 'khách', ten: 'customer', ma: 'customer_id' },
    hang: { so: 'qty', cot: 'Sản phẩm', dem: 'mã', ten: 'item_name', ma: 'item_code' },
    tinh: { so: 'sales', cot: 'Tỉnh thành', dem: 'tỉnh', ten: 'province' },
};

let bad = 0, total = 0;
const J = (x) => JSON.stringify(x), sq = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
function check(label, ok, detail = '') {
    total++;
    if (!ok) bad++;
    console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` ${String(detail).slice(0, 700)}`}`);
}
/** Hai mảng bằng nhau; không thì in chỗ lệch đầu tiên. */
function same(label, got, want) {
    const i = got?.length === want.length ? want.findIndex((x, j) => J(got[j]) !== J(x)) : -2;
    check(label, i === -1, i === -2 ? `${got?.length} ≠ ${want.length} phần tử: ${J(got)} ≠ ${J(want)}` : `[${i}] ${J(got[i])} ≠ ${J(want[i])}`);
}

// ─── Bộ định dạng của bộ thử ─────────────────────────────────────────────────
const nghin = (n) => (n < 0 ? '-' : '') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const so = (n) => nghin(Math.round(n)), mot = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
function tien(n) {
    const a = Math.abs(n);
    return a >= 1e9 ? `${mot(n / 1e9)} tỷ` : a >= 1e8 ? `${so(n / 1e6)} tr` : a >= 1e6 ? `${mot(n / 1e6)} tr` : a >= 1e3 ? `${so(n / 1e3)}k` : so(n);
}
const pt = (v) => `${nghin(Math.floor(Math.round(v * 10) / 10))},${Math.round(v * 10) % 10}%`;
const tang = (v) => (v === null ? '—' : `${v >= 0 ? '▲' : '▼'} ${pt(Math.abs(v))}`);
const soVoi = (a, b) => (b ? Math.round((a - b) / Math.abs(b) * 1000) / 10 : null);
const phan = (a, b) => (a > 0 && a / b < 0.01 ? 'dưới 1%' : `${Math.round(a / b * 100)}%`);
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`, my = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`, tThang = (m) => `T${Number(m.slice(5, 7))}`;
const congThang = (ym, n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const muoiHai = (tu) => Array.from({ length: 12 }, (_, i) => congThang(tu, i));
const khongDau = (s) => sq(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const cong = (l) => l.reduce((a, v) => a + v, 0), noi = (...a) => a.filter(Boolean).join(' | ');

// ─── Số chờ, tính từ phản hồi của máy chủ (o = get_overview, mt = get_matrix) ─
const duSo = (o, m) => m >= o.meta.first && !o.meta.gap.includes(m), nayThang = (o) => o.meta.today.slice(0, 7);
/** Vì sao một năm chưa trọn: "đến 24/12, thiếu T5"; năm trọn → "". */
function viSao(o, y) {
    const ho = muoiHai(y.start.slice(0, 7)).filter((m) => o.meta.gap.includes(m));
    return [y.running && `đến ${dm(o.meta.today)}`, y.start.slice(0, 7) < o.meta.first && `từ ${my(o.meta.first)}`,
        ho.length > 1 ? `thiếu ${ho.length} tháng` : ho.length && `thiếu ${tThang(ho[0])}`].filter(Boolean).join(', ');
}
/** Vì sao một mùa Tết chưa trọn: "đến 24/12, thiếu T11" · "chỉ có T1"; trọn → "". */
function viSaoMua(o, s) {
    const thang = muoiHai(`${s.tet_year - 1}-11`).filter((m) => m <= s.tet_date), co = thang.filter((m) => duSo(o, m));
    const thieu = thang.filter((m) => !duSo(o, m)), chu = thieu.length && `thiếu ${thieu.map(tThang).join(', ')}`;
    return s.running ? [`đến ${dm(o.meta.today)}`, chu].filter(Boolean).join(', ') : thieu.length > co.length ? `chỉ có ${co.map(tThang)}` : chu || '';
}
const tenNam = (o, y, ngan) => (ngan ? y.label.slice(2) : y.label) + (viSao(o, y) && ` (${viSao(o, y)})`);
const oNam = (o, y) => noi(y.label, viSao(o, y));   // ô "Năm TC" của các bảng
function choThe(o) {
    const tron = o.years.filter((y) => y.complete), y0 = tron[0], y1 = tron.at(-1), chay = o.years.at(-1);
    const s1 = o.seasons.findLast((s) => s.complete), s0 = o.seasons.find((s) => s.tet_year === s1.tet_year - 1), sChay = o.seasons.at(-1);
    const top = o.months.slice().sort((a, b) => b.sales - a.sales)[0], n1 = s1.months.length, n0 = s0.months.length;
    return [
        ['💰Năm trọn gần nhất', tien(y1.sales), ['Bán ra năm', y1.label], [`So ${tron.at(-2).label}`, tang(y1.growth_pct)],
            [tenNam(o, chay, true), tien(chay.sales)]],
        ['🧧Mùa Tết gần nhất', tien(s1.sales), ['Bán ra hàng Tết', String(s1.tet_year)], [`So ${s0.tet_year}`, tang(s1.growth_pct)],
            ...(n0 !== n1 ? [['Mùa dài', `${n1} tháng (${s0.tet_year}: ${n0})`]] : []), [`${sChay.tet_year} (${viSaoMua(o, sChay)})`, tien(sChay.sales)]],
        ['📈Tăng trưởng bình quân/năm', tang(Math.round((Math.exp(Math.log(y1.sales / y0.sales) / (y1.fy - y0.fy)) - 1) * 1000) / 10),
            [`Bán ra ${y0.label}`, tien(y0.sales)], [`Bán ra ${y1.label}`, tien(y1.sales)]],
        ['🏆Tháng cao nhất', tien(top.sales), ['Bán ra tháng', my(top.period)], ['Thuộc năm', o.years.find((y) => y.fy === top.fy).label]],
    ];
}
const choBangNam = (o) => o.years.slice().reverse().map((y) =>
    [oNam(o, y), tien(y.sales), tien(y.returns), tien(y.sales - y.returns), pt(y.returns / y.sales * 100), tang(y.growth_pct)]);
/** Nhãn đọc của mọi ô lưới tháng, năm mới nhất trước; tháng chưa có số → null. */
const choLuoi = (o) => o.years.slice().reverse().map((y) => [y.label.slice(2), ...muoiHai(y.start.slice(0, 7)).map((p) => {
    const m = o.months.find((x) => x.period === p);
    return m ? `Tháng ${my(p)}, năm ${tenNam(o, y)}: ${y.complete ? `${phan(m.sales, y.sales)} bán ra cả năm, ${tien(m.sales)}`
        : `${tien(m.sales)}, chưa tính tỷ trọng`}` : null;
})]);
const choMua = (o) => o.seasons.slice().reverse().map((s) => {
    const nay = nayThang(o), den = `đến ${dm(o.meta.today)}`, nhan = muoiHai(`${s.tet_year - 1}-11`), thang = nhan.filter((m) => m <= s.tet_date);
    const hut = nhan.filter((m) => m <= nay && !duSo(o, m)).map(tThang);   // tháng không đủ số trong 12 tháng nhận hàng trả
    const chuHut = hut.length && `thiếu ${hut.length > 2 ? `${hut[0]}–${hut.at(-1)}` : hut.join(', ')}`;
    const het = [1, 2, 3].map((n) => (thang.length >= n && thang.slice(0, n).every((m) => m <= nay && duSo(o, m))
        ? noi(tien(cong(s.months.slice(0, n).map((m) => m.sales))), thang[n - 1] === nay && den) : '—'));
    return [`Tết ${s.tet_year} | ${dm(s.tet_date)}/${s.tet_year}`, ...het, noi(tien(s.sales), viSaoMua(o, s)),
        noi(tien(s.returns), [nay <= nhan[11] && den, chuHut].filter(Boolean).join(', ')),
        s.complete && !hut.length ? pt(s.returns / s.sales * 100) : '—', tang(s.growth_pct)];
});
const choNhom = (o) => o.years.map((y, i) => [oNam(o, y), ...[['tet', 'qty', so], ['traditional', 'qty', so], ['tet', 'sales', tien],
    ['traditional', 'sales', tien], ['other', 'sales', tien]].map(([n, c, f]) => f(o.kinds.find((x) => x.key === n)[c][i]))]).reverse();
/** Khách / mã cũ chưa nối: năm chưa nằm trọn ở hệ thống cũ thì trống là chưa biết ("—"), và không đem so. */
const trongCu = (o, i) => o.years[i].end.slice(0, 7) <= o.meta.cutover;
const chuaBiet = (o, r, i) => r.old_only && !trongCu(o, i) && ![r.sales, r.net, r.qty].some((v) => v?.[i]);
/** Bảng × năm. loc: {m: số đo, kind: nhóm hàng, q: chữ tìm, gan: công tắc, k: kênh}; rong: màn có thêm các năm cũ + cột Tổng. */
function choBang(o, mt, dim, { m = BANG[dim].so, kind = '', q = '', gan = true, k = '' } = {}, rong = true) {
    const b = BANG[dim], ys = o.years, i1 = ys.findLastIndex((y) => y.complete), i0 = i1 - 1, f = m === 'qty' ? so : tien, vt = [...ys.keys()];
    const con = [...vt.filter((i) => i > i1), ...(rong ? vt.filter((i) => i < i0).reverse() : [])];
    const dong = (v, r = {}) => {
        const o1 = (i) => (chuaBiet(o, r, i) ? '—' : f(v[i]));
        return [o1(i1), o1(i0), tang(!r.old_only || trongCu(o, i1) ? soVoi(v[i1], v[i0]) : null), ...con.map(o1), ...(rong ? [f(cong(v))] : [])];
    };
    const khop = mt.rows.filter((r) => (dim !== 'khach' || !k || r.channel === k) && (!kind || r.kind === kind)
        && khongDau(`${r[b.ten]} ${dim === 'khach' && r.old_only ? '' : r[b.ma]}`).includes(khongDau(q)));
    const list = khop.filter((r) => !gan || vt.some((i) => i >= i0 && (r.sales[i] || r.net[i] || r.qty?.[i]))).sort((x, y) => y[m][i1] - x[m][i1]);
    return { list, an: khop.length - list.length,
        head: [b.cot, tenNam(o, ys[i1], true), tenNam(o, ys[i0], true), `${ys[i1].label.slice(2)} so ${ys[i0].label.slice(2)}`, ...con.map((i) => tenNam(o, ys[i], true)), ...(rong ? ['Tổng'] : [])],
        rows: list.map((r) => [noi(sq(r[b.ten]), dim === 'hang' && r.item_code, r.old_only && 'hệ thống cũ'), ...dong(r[m], r)]),
        total: [`Tổng ${so(list.length)} ${b.dem}`, ...dong(vt.map((i) => cong(list.map((r) => r[m][i]))))] };
}
/** Hộp chi tiết của dòng r khi đang xem số đo m; nut: link "Mở trang khách" — chỉ khách đang dùng mới có. */
function choHop(o, dim, m, r) {
    const v = { ...r, returns: r.sales.map((x, i) => x - r.net[i]) }, cot = [m, ...Object.keys(SO_DO).filter((c) => c !== m && v[c])];
    const f = (c, x) => (c === 'qty' ? so : tien)(x), tron = (i) => o.years[i]?.complete, xep = ([a, ...l], tangTruong) => [a, tangTruong, ...l];
    return { title: sq(r[BANG[dim].ten]), nut: dim === 'khach' && !r.old_only ? [`#/khach/${encodeURIComponent(r.customer_id)}`] : [],
        head: ['Năm TC', ...xep(cot.map((c) => SO_DO[c]), `Tăng trưởng (${m === 'qty' ? 'số hộp' : SO_DO[m].toLowerCase()})`)],
        rows: o.years.map((y, i) => [oNam(o, y), ...xep(cot.map((c) => (chuaBiet(o, r, i) ? '—' : f(c, v[c][i]))),
            tang(tron(i) && tron(i - 1) && (!r.old_only || trongCu(o, i)) ? soVoi(v[m][i], v[m][i - 1]) : null))]).reverse(),
        total: ['Tổng', ...xep(cot.map((c) => f(c, cong(v[c]))), '')] };
}

// ─── Trình duyệt ─────────────────────────────────────────────────────────────
const cho = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Mở một trang của máy chủ goc. errors: gom lỗi JS / console / HTTP (font, biểu tượng ở CDN ngoài không về thì không tính);
 *  truoc(page): việc làm trước khi mở. */
async function moTrang(goc, hash, { mobile = false, errors = [], truoc } = {}) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    ctx.setDefaultTimeout(15000);
    const page = await ctx.newPage(), minh = (u) => /127\.0\.0\.1|jsdelivr/.test(u);
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && (!/^Failed to load resource/.test(m.text()) || minh(m.location().url))) errors.push(m.text()); });
    page.on('response', (r) => { if (r.status() >= 400 && minh(r.url())) errors.push(`${r.status()} ${r.url()}`); });
    if (truoc) await truoc(page);
    await page.goto(`${goc}/kd${hash}`);
    return page;
}
const duong = (t, k) => ['#/lichsu', [t !== 'tong-quan' && `t=${t}`, k && `k=${k}`].filter(Boolean).join('&')].filter(Boolean).join('?');
/** Chờ vẽ xong tab t, kênh k (data-view chỉ có khi đã vẽ) và mọi biểu đồ của tab. */
async function xong(page, t = 'tong-quan', k = '') {
    await page.waitForSelector(`#kd-ls-body[data-view="${t}|${k}"]:not([aria-busy])`);
    await page.waitForFunction(() => [...document.querySelectorAll('#kd-ls-body canvas')].every((c) => window.Chart?.getChart(c)));
}
async function mo(goc, t = 'tong-quan', k = '', opt = {}) {
    const page = await moTrang(goc, duong(t, k), opt);
    await xong(page, t, k);
    return page;
}
const sangTab = async (page, t, k = '') => { await page.click(`.kd-ls-tab[data-tab="${t}"]`); await xong(page, t, k); };
const sangKenh = async (page, t, k) => { await page.selectOption('#kd-ls-k', k); await xong(page, t, k); };
const tim = async (page, q) => { await page.fill('#kd-ls-q', q); await cho(260); };   // ô tìm gom phím 150ms
const hashOf = (page) => page.evaluate(() => location.hash);
const giaTri = (page, s) => page.$eval(s, (e) => (e.type === 'checkbox' ? e.checked : e.value));
const txt = (page, s) => page.evaluate((x) => document.querySelector(x)?.textContent ?? '', s).then(sq);
/** Khoá "ls:…" của khách / mã cũ có lọt ra trang hay đường dẫn không. */
const lo = (page) => page.evaluate(() => /\bls(:|%3A)/i.test(document.documentElement.outerHTML + location.href));
const thamSo = (r) => Object.fromEntries(new URLSearchParams(r.postData() || ''));
/** Chặn lượt gọi API của trang: fn(tên hàm, tham số, route) trả phản hồi giả; undefined → tới máy chủ; null → fn tự lo. */
const chan = (page, fn) => page.route((u) => u.pathname === '/', async (r) => {
    const a = thamSo(r.request()), m = await fn(a.cmd.split('.').pop(), a, r);
    if (m !== null) await (m === undefined ? r.continue() : r.fulfill({ json: { message: m } }));
});

// ─── Đọc màn ─────────────────────────────────────────────────────────────────
/** Bảng trong sel: tiêu đề, dòng, dòng tổng; mỗi ô "chính | chữ nhỏ | nhãn". */
const docBang = (page, sel) => page.evaluate((s) => {
    const t = document.querySelector(`${s} table`), chu = (e) => e.textContent.replace(/\s+/g, ' ').trim();
    const o = (td) => {
        const c = td.cloneNode(true), phu = [...c.querySelectorAll('.kd-ls-sub, .kd-ls-tag')].map((x) => { x.remove(); return chu(x); });
        c.querySelector('.kd-ls-sort-ico')?.remove();
        return [chu(c), ...phu].join(' | ');
    };
    const dong = [...(t?.tBodies[0].rows || [])].map((r) => [r.matches('.kd-ls-row-total'), [...r.cells].map(o)]);
    return t && { head: [...t.tHead.rows[0].cells].map(o), rows: dong.filter((r) => !r[0]).map((r) => r[1]), total: dong.find((r) => r[0])?.[1] };
}, sel);
/** Bảng × năm, bấm "Sau ›" đi hết các trang rồi về trang đầu. */
async function docHet(page) {
    const ra = await docBang(page, '#kd-ls-table'), nut = (d) => `#kd-ls-table .kd-pager-btn[data-dir="${d}"]:not([disabled])`;
    while (ra && await page.$(nut(1))) { await page.click(nut(1)); ra.rows.push(...(await docBang(page, '#kd-ls-table')).rows); }
    while (ra && await page.$(nut(-1))) await page.click(nut(-1));
    return ra;
}
const docThe = (page) => page.$$eval('#kd-ls-kpi > .kd-ls-stat', (l) => {
    const chu = (x) => x.textContent.replace(/\s+/g, ' ').trim();
    return l.map((c) => [chu(c.querySelector('.kd-kpi-label')), chu(c.querySelector('.kd-kpi-value')),
        ...[...c.querySelectorAll('.kd-ls-stat-row')].map((r) => [...r.children].map(chu))]);
});
const docCoCau = (page, id) => page.$$eval(`#${id}-mix .kd-ls-mix > *`, (l) => l.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
/** Lưới tháng: mỗi ô {p, nhan: nhãn đọc, gach: gạch chéo, sang: độ sáng}. */
const docLuoi = (page) => page.$$eval('.kd-ls-heat tbody tr', (l) => l.map((tr) => [tr.cells[0].textContent.trim(), ...[...tr.cells].slice(1).map((td) => {
    const b = td.querySelector('button'), st = b && getComputedStyle(b), [r, g, x] = st?.backgroundColor.match(/[\d.]+/g) || [];
    return b && { p: b.dataset.lsCell, nhan: b.getAttribute('aria-label').replace(/\s+/g, ' '), gach: st.backgroundImage !== 'none',
        sang: 0.21 * r + 0.72 * g + 0.07 * x };
})]));
/** Bố cục hỏng trong khung ([] = ổn): trang cuộn ngang, bảng ra khỏi thẻ, phần tử vượt mép phải, chữ bị cắt, con số gãy dòng, mũi tên
 *  sai màu, cột Tăng trưởng / "25–26 so 24–25" phải cuộn ngang mới thấy (bảng mùa Tết nhiều cột: được phép). */
const boCuc = (page, khung = '.kd-ls-bar, #kd-ls-body') => page.evaluate((k) => {
    const w = document.documentElement.clientWidth, loi = [], rg = document.createRange(), o = (e) => e.getBoundingClientRect();
    const bao = (sai, ten, e) => { if (sai) loi.push(`${ten}: ${e.textContent.trim().slice(0, 40)}`); };
    bao(document.scrollingElement.scrollWidth > w, 'trang cuộn ngang', document.querySelector('h1, h2, h3'));
    document.querySelectorAll(`:is(${k}) *`).forEach((e) => {
        const mui = e.matches('.kd-ls-up, .kd-ls-down'), bang = e.closest('.kd-ls-scroll');
        bao((mui || e.matches('.kd-ls-nb, [title$="₫"], .kd-ls-stat-row b')) && e.getClientRects().length > 1, 'gãy dòng', e);
        bao(mui && e.textContent.includes('▲') !== e.matches('.kd-ls-up'), 'sai màu', e);
        bao(!bang && o(e).width && o(e).right > w + 0.5, 'vượt mép phải', e);
        bao(!bang && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'hidden', 'chữ bị cắt', e);
        if (e !== bang) return;
        const the = o(e.closest('.kd-card, .kd-modal-content'));
        const cot = [...e.querySelectorAll('th')].findIndex((x) => /^(Tăng trưởng|\d\d–\d\d\s+so )/.test(x.textContent.trim()));
        bao(o(e).left < the.left || o(e).right > the.right, 'bảng ra khỏi thẻ', e);
        if (cot < 0 || e.closest('#kd-ls-seasons')) return;
        e.querySelectorAll('tr').forEach((tr) => { rg.selectNodeContents(tr.cells[cot]); bao(o(rg).right > o(e).right, 'cột Tăng trưởng bị cắt', tr); });
    });
    return loi.slice(0, 5);
}, khung);

// ─── So một tab đang hiện với phản hồi API ───────────────────────────────────
/** Các dãy của biểu đồ: [nhãn, bán ra từng năm, màu]. */
const dayKenh = (o, k) => (k ? [['Bán ra', o.years.map((y) => y.sales), MAU_KENH[k]]]
    : KENH.slice(1).map(([c, l]) => [l, o.years.map((y) => y.by_channel[c]), MAU_KENH[c]]));
const dayNhom = (o) => o.kinds.map((x) => [NHOM[x.key][0], x.sales, NHOM[x.key][1]]);
/** Dòng cơ cấu dưới biểu đồ, năm thứ i: ["Năm 2025–26: 43,9 tỷ", "NPP 21,1 tỷ · 48%", …]; một dãy thì không có dòng này. */
function choCoCau(o, day, i) {
    const tong = cong(day.map(([, a]) => a[i]));
    return day.length < 2 ? [] : [`Năm ${tenNam(o, o.years[i])}: ${tien(tong)}`, ...day.map(([l, a]) => `${l} ${tien(a[i])} · ${phan(a[i], tong)}`)];
}
async function soBieuDo(page, tag, o, id, day, dung) {
    const c = await page.evaluate((i) => {
        const x = window.Chart.getChart(i), chu = [], n = x.data.labels.length;
        x.ctx.fillText = (s, a, b) => {
            const w = x.ctx.measureText(s).width, trai = a - (x.ctx.textAlign === 'center' ? w / 2 : 0);
            chu.push([s, trai >= 0 && trai + w <= x.width && b >= 8 && b <= x.height]);
        };
        x.draw();
        delete x.ctx.fillText;
        return [x.options.indexAxis, x.data.labels.map((v) => [].concat(v).join(', ')), chu.slice(-n),
            ...x.data.datasets.map((s) => [s.label, s.data, s.backgroundColor])];
    }, id);
    const nam = dung ? o.years : o.years.slice().reverse(), theo = (a) => nam.map((y) => a[o.years.indexOf(y)]);
    const huong = dung ? 'cột đứng, năm cũ → mới' : 'thanh ngang, năm mới nhất trên cùng';
    same(`${tag} biểu đồ ${huong}: nhãn, số đầu cột không bị cắt, từng dãy, năm chưa trọn nhạt màu`, c,
        [dung ? 'x' : 'y', nam.map((y) => [y.label, viSao(o, y)].filter(Boolean).join(', ')),
            theo(o.years.map((_, i) => [tien(cong(day.map(([, a]) => a[i]))), true])),
            ...day.map(([l, a, mau]) => [l, theo(a), nam.map((y) => (y.complete ? mau : `${mau}59`))])]);
    same(`${tag} dòng cơ cấu mở đầu ở năm trọn mới nhất`, await docCoCau(page, id), choCoCau(o, day, o.years.findLastIndex((y) => y.complete)));
}
async function soTongQuan(page, tag, o, k, dung) {
    same(`${tag} bốn thẻ số`, await docThe(page), choThe(o));
    await soBieuDo(page, tag, o, 'kd-ls-year-chart', dayKenh(o, k), dung);
    same(`${tag} bảng năm: mọi ô`, (await docBang(page, '#kd-ls-year-table')).rows, choBangNam(o));
    const l = await docLuoi(page);
    same(`${tag} lưới tháng: nhãn đọc của mọi ô`, l.map((r) => r.map((x) => (x?.p ? x.nhan : x))), choLuoi(o));
    const cac = l.flat().filter((x) => x?.p).map((x) => {
        const m = o.months.find((v) => v.period === x.p), y = o.years.find((v) => v.fy === m.fy);
        return { ...x, tt: y.complete ? m.sales / y.sales : null };
    }), xep = cac.filter((x) => x.tt !== null).sort((x, y) => x.tt - y.tt);
    check(`${tag} lưới tháng: tỷ trọng càng cao ô càng đậm, năm chưa trọn gạch chéo`, xep.every((x, i) => !i || x.sang <= xep[i - 1].sang + 1)
        && xep[0].sang - xep.at(-1).sang > 100 && cac.every((x) => x.gach === (x.tt === null)), J(xep.map((x) => [x.p, Math.round(x.sang)])));
}
async function soTet(page, tag, o, dung) {
    same(`${tag} bảng mùa Tết: mọi ô`, (await docBang(page, '#kd-ls-seasons')).rows, choMua(o));
    await soBieuDo(page, tag, o, 'kd-ls-kind-chart', dayNhom(o), dung);
    same(`${tag} bảng số hộp + bán ra theo nhóm hàng: mọi ô`, (await docBang(page, '#kd-ls-boxes')).rows, choNhom(o));
}
async function soBang(page, tag, o, mt, dim, loc = {}, rong = true) {
    const w = choBang(o, mt, dim, loc, rong), g = await docHet(page), an = /[\d.]+/.exec(await txt(page, '#kd-ls-hidden'))?.[0] ?? '0', b = BANG[dim];
    if (w.list.length) {
        same(`${tag} ${w.rows.length} dòng qua mọi trang, tiêu đề cột, dòng tổng, số ${b.dem} đang ẩn`, [g?.head, ...(g?.rows || []), g?.total, an],
            [w.head, ...w.rows, w.total, so(w.an)]);
    } else {
        const cau = await txt(page, '#kd-ls-table .kd-empty-title');
        check(`${tag} không dòng nào khớp → câu báo trống`, !g && cau.startsWith(`Không có ${b.dem} nào khớp`), J([cau, g]));
    }
    return w;
}
/** Mở hộp chi tiết của n dòng đầu rồi so với chuỗi năm của dòng đó; Esc đóng hộp. */
async function soHop(page, tag, o, dim, m, list, n) {
    const loi = [];
    for (const [i, r] of list.slice(0, n).entries()) {
        await page.locator('#kd-ls-table .kd-ls-name').nth(i).click();
        const w = choHop(o, dim, m, r), g = { title: await txt(page, '#kd-modal-mount h3'), ...await docBang(page, '#kd-ls-row-years'),
            nut: await page.$$eval('#kd-modal-mount a', (l) => l.map((a) => a.getAttribute('href'))) };
        loi.push(...Object.keys(w).filter((c) => J(g[c]) !== J(w[c])).map((c) => `dòng ${i} ${c}: ${J(g[c])} ≠ ${J(w[c])}`));
        if (!i) loi.push(...await boCuc(page, '#kd-modal-mount'));
        if (await lo(page)) loi.push('khoá ls:… nằm trong trang');
        await page.keyboard.press('Escape');
        if (await page.$('#kd-modal-mount.kd-show')) loi.push('Esc không đóng hộp');
    }
    check(`${tag} hộp chi tiết của ${Math.min(n, list.length)} dòng đầu: đủ năm, tổng, tăng trưởng, link trang khách đúng dòng`, !loi.length, loi[0]);
}

// ─── Mọi số trên năm tab ─────────────────────────────────────────────────────
async function docApi(goc) {
    const ctx = await browser.newContext(), d = { o: {}, mt: {} };
    const goi = async (ten, form) => (await (await ctx.request.post(`${goc}/`, { form: { cmd: `pkd.api.history.${ten}`, ...form } })).json()).message;
    for (const [k] of KENH) {
        d.o[k] = await goi('get_overview', { channel: k });
        for (const dim of Object.keys(BANG)) d.mt[`${dim}|${k}`] = await goi('get_matrix', { dim, channel: k });
    }
    await ctx.close();
    return d;
}
/** Điều phải đúng với dữ liệu thử, viết tay — để số chờ tính từ phản hồi không "đúng theo" một phản hồi sai. */
function soViet(d) {
    const o = d.o[''], co = (y, chu) => `${chu}${y.complete ? ' trọn' : ''}${y.running ? ' chạy' : ''}`;
    same('bộ định dạng của bộ thử ra đúng chuỗi viết tay',
        [...[43864000000, 1999999999, 999600000, 24630000, 12500, 0, -200000].map(tien), so(1234567), pt(1234.5), tang(-3.1), phan(1, 3), phan(1, 300),
            khongDau('  Đà  Nẵng')],
        ['43,9 tỷ', '2 tỷ', '1.000 tr', '24,6 tr', '13k', '0', '-200k', '1.234.567', '1.234,5%', '▼ 3,1%', '33%', 'dưới 1%', 'da nang']);
    same('dữ liệu thử: số cũ từ 01/2023, mốc 04/2026, năm + mùa trọn / đang chạy, tháng ghép, không tháng hở',
        [o.meta.first, o.meta.cutover, o.years.map((y) => co(y, y.label)), o.seasons.map((s) => co(s, s.tet_year)),
            o.months.filter((m) => m.source === 'ghep').map((m) => m.period), o.meta.gap],
        ['2023-01', '2026-04', ['2022–23', '2023–24 trọn', '2024–25 trọn', '2025–26 trọn', '2026–27 chạy'],
            ['2023', '2024 trọn', '2025 trọn', '2026 trọn', '2027 chạy'], ['2023-08', '2024-08'], []]);
    check('dữ liệu thử: bảng khách, bảng mã có dòng cũ chưa nối, có ô chưa biết; ba bảng đều có dòng bị công tắc ẩn',
        ['khach|', 'hang|'].every((x) => d.mt[x].rows.some((r) => r.old_only && chuaBiet(o, r, 4))) && Object.keys(BANG).every((x) => choBang(o, d.mt[`${x}|`], x).an > 0));
}
/** Năm tab liền nhau trên một trang; không lọc kênh thì xem thêm hộp chi tiết. */
async function namTab(d, vai, goc, mobile, k = '') {
    const tag = `[${vai} ${mobile ? 390 : 1280}${k && ` ${k}`}]`, errors = [], loi = [], o = d.o[k], page = await mo(goc, 'tong-quan', k, { mobile, errors });
    for (const t of Object.keys(TAB)) {
        const g = `${tag} ${TAB[t]}:`, mt = d.mt[t === 'khach' ? 'khach|' : `${t}|${k}`], [y0, y1] = o.years.slice(2);
        await sangTab(page, t, k);
        if (t === 'tong-quan') await soTongQuan(page, g, o, k, !mobile);
        else if (t === 'tet') await soTet(page, g, o, !mobile);
        else {
            const w = await soBang(page, g, o, mt, t, { k }, !mobile);
            if (!k) await soHop(page, g, o, t, BANG[t].so, w.list, 15);
            // Bảng khách, bảng tỉnh có đủ mọi khách / tỉnh: dù công tắc đang bật, dòng Tổng phải ra đúng số của tab Tổng quan
            if (!k && t !== 'hang') same(`${g} dòng tổng = tab Tổng quan`, w.total.slice(1, 4), [tien(y1.sales), tien(y0.sales), tang(y1.growth_pct)]);
        }
        const url = await hashOf(page), chon = await txt(page, '.kd-ls-tab.kd-active[aria-selected="true"]'), chanMan = await txt(page, '#kd-ls-foot');
        if (url !== duong(t, k) || chon !== TAB[t]) loi.push(`${t}: ${url} ${chon}`);
        // Số cũ không cộng vào báo cáo: nói một lần, ở Tổng quan
        const le = [o.meta.early && `${tien(o.meta.early.sales)} hệ thống cũ ghi trước ${my(o.meta.first)}`,
            o.meta.late && `${tien(o.meta.late.sales)}${o.meta.early ? '' : ' hệ thống cũ'} ghi sau ${my(o.meta.cutover)} (`].filter(Boolean);
        const du = t !== 'tong-quan' ? !chanMan : chanMan.includes(`Đến hết ${my(o.meta.cutover)}: hệ thống cũ (theo tháng)`)
            && chanMan.includes('Không cộng vào báo cáo: ') === le.length > 0 && le.every((x) => chanMan.includes(x));
        if (!du || /đang tắt/.test(chanMan)) loi.push(`${t}: ${chanMan}`);
        loi.push(...(await boCuc(page)).map((x) => `${t}: ${x}`));
    }
    same(`${tag} năm tab: URL, chân màn, trang không cuộn ngang, không số nào gãy dòng, cột Tăng trưởng thấy trọn, không lỗi JS / console / HTTP`,
        [...loi, ...errors], []);
    await page.context().close();
}

// ─── Kịch bản: mỗi kịch bản một trang riêng; ném lỗi giữa chừng → một mục trượt, các kịch bản khác vẫn chạy ─────────────────
const KICH_BAN = [];
/** coY: kịch bản cố ý làm hỏng lượt gọi → trình duyệt tự ghi lỗi tải vào console, chỉ tính lỗi JS thoát ra ngoài. */
const them = (ten, fn, coY = false) => KICH_BAN.push(async (d) => {
    const errors = [];
    try {
        for (const page of [].concat(await fn(d, `${ten}:`, errors))) await page.context().close();
        same(`${ten}: không lỗi JS / console / HTTP`, errors.filter((e) => !coY || e.startsWith('pageerror')), []);
    } catch (e) { check(`${ten}: kịch bản chạy hết`, false, e.message.split('\n').slice(0, 3).join(' ')); }
});

them('Menu', async (d, tag, errors) => {
    const page = await moTrang(kd, '#/them', { mobile: true, errors }), rong = await mo(kd, 'tong-quan', '', { errors });
    const muc = (p, s) => p.$$eval(s, (l) => l.map((a) => a.textContent.trim() + (a.matches('.kd-active') ? ' *' : '')));
    same(`${tag} mục đầu của "Thêm"`,
        await page.$eval('.kd-menu-item', (a) => [a.getAttribute('href'), ...[...a.querySelectorAll('div')].map((x) => x.textContent)]),
        ['#/lichsu', 'Lịch sử bán hàng', 'Doanh số các năm, mùa Tết, khách, sản phẩm, tỉnh — số hệ thống cũ nối với ERPNext']);
    await page.evaluate(() => { window.__dau = 1; });
    await page.click('.kd-menu-item');
    await xong(page);
    same(`${tag} bấm → mở màn ngay trong trang (không tải lại), tiêu đề đúng; thanh dưới bảy mục, "Thêm" sáng`,
        [await page.evaluate(() => window.__dau), await hashOf(page), await txt(page, '#kd-header-title'), ...await muc(page, '.kd-nav-item')],
        [1, '#/lichsu', 'Lịch sử bán hàng', 'Tổng quan', 'Theo ngày', 'NPP', 'MT', 'Du lịch', 'Công nợ', 'Thêm *']);
    same(`${tag} thanh trên: ngay sau Theo ngày, đang sáng`, (await muc(rong, '#kd-desktop-nav a')).slice(0, 4),
        ['🏠 Tổng quan', '📅 Theo ngày', '🕰 Lịch sử bán hàng *', '📦 NPP']);
    await cho(3300);   // kd.html so bản shell sau khi tải xong 3 giây
    same(`${tag} bản shell = www/kd.py (${SHELL_BUILD}), không hiện dải đỏ`,
        await rong.evaluate(() => [window.PKD.build, document.querySelectorAll('div[style*="99999"]').length]), [SHELL_BUILD, 0]);
    return [page, rong];
});

them('URL', async (d, tag, errors) => {
    const page = await mo(kd, 'hang', 'mt', { errors });
    const ds = async () => [await hashOf(page), await giaTri(page, '#kd-ls-k'), await txt(page, '.kd-ls-tab.kd-active')];
    await page.reload();
    await xong(page, 'hang', 'mt');
    same(`${tag} tải lại trang giữ tab + kênh`, await ds(), ['#/lichsu?t=hang&k=mt', 'mt', 'Sản phẩm']);
    await page.evaluate(() => { document.querySelector('#kd-ls-body').id = 'cu'; location.hash = '#/lichsu?t=abc&k=xyz'; });
    await xong(page);
    same(`${tag} t / k lạ → Tổng quan, mọi kênh`, (await ds()).slice(1), ['', 'Tổng quan']);
    return page;
});

them('Lượt gọi, nút ↻', async (d, tag, errors) => {
    const nk = [], page = await mo(kd, 'tong-quan', '', { errors }), goi = (ten, w) => same(`${tag} ${ten}`, nk.splice(0).sort(), w);
    const loc = () => Promise.all(['#kd-ls-m', '#kd-ls-q', '#kd-ls-recent'].map((s) => giaTri(page, s)));
    page.on('request', (r) => {   // "tq npp ↻" = get_overview kênh npp, refresh=1; "khach" = get_matrix bảng khách
        const a = thamSo(r);
        if (/^pkd\.api\.history\./.test(a.cmd)) nk.push([a.dim || 'tq', a.channel, a.refresh === '1' && '↻'].filter(Boolean).join(' '));
    });
    for (const t of ['tet', 'khach', 'tong-quan', 'khach']) await sangTab(page, t);
    goi('đổi tab qua lại: chỉ thêm một lượt bảng khách', ['khach']);
    await sangKenh(page, 'khach', 'npp');
    goi('đổi kênh ở tab Khách hàng: bảng khách lọc tại chỗ', ['tq npp']);
    await sangTab(page, 'tinh', 'npp');
    await sangTab(page, 'khach', 'npp');
    await page.selectOption('#kd-ls-m', 'net');
    await page.uncheck('#kd-ls-recent');
    await tim(page, 'thử');
    goi('bảng tỉnh tải theo kênh; số đo, công tắc, ô tìm không gọi gì', ['tinh npp']);
    await Promise.all([page.waitForRequest((r) => /^pkd\.api\.history\./.test(thamSo(r).cmd)), page.click('#kd-btn-refresh')]);
    await xong(page, 'khach', 'npp');
    goi('↻: gọi lại với refresh=1', ['khach ↻', 'tq npp ↻']);
    same(`${tag} ↻ giữ tab, kênh, số đo, chữ tìm, công tắc`, [await hashOf(page), ...await loc()], ['#/lichsu?t=khach&k=npp', 'net', 'thử', false]);
    await soBang(page, `${tag} sau ↻:`, d.o.npp, d.mt['khach|'], 'khach', { k: 'npp', m: 'net', q: 'thử', gan: false });
    await sangTab(page, 'hang', 'npp');
    goi('tab mở sau ↻ cũng lấy số mới', ['hang npp ↻']);
    await page.click('#kd-desktop-nav a[data-route="/lichsu"]');
    await xong(page);
    await sangTab(page, 'khach');
    goi('mở lại từ menu: không refresh', ['khach', 'tq']);
    same(`${tag} mở lại từ menu: bộ lọc về mặc định`, await loc(), ['sales', '', true]);
    return page;
});

them('Bảng khách', async (d, tag, errors) => {
    const o = d.o[''], mt = d.mt['khach|'], page = await mo(admin, 'khach', '', { errors });
    await page.uncheck('#kd-ls-recent');
    const tat = await soBang(page, `${tag} tắt công tắc:`, o, mt, 'khach', { gan: false }), bat = choBang(o, mt, 'khach').list;
    await page.check('#kd-ls-recent');
    // Không dấu ↔ có dấu, kể cả dấu gõ rời (Unicode tổ hợp); chữ hoa, d ↔ đ; thừa dấu cách, cả trong tên khách; mã khách; khách đã nghỉ
    // (công tắc đang ẩn); khoá "ls:LSK-…" của khách cũ thì không tìm được
    for (const [q, n] of [['sieu thi', 7], ['Siêu thị'.normalize('NFD'), 7], ['DAI LY', 1], [' showroom   thu 02 ', 3], ['kh-thu-0101', 1],
        [tat.list.find((r) => !bat.includes(r)).customer, 0], ['LSK', 0]]) {
        await tim(page, q);
        check(`${tag} tìm "${q}" ra ${n} khách`, (await soBang(page, `${tag} tìm "${q}":`, o, mt, 'khach', { q })).list.length === n);
    }
    await tim(page, '');
    await page.selectOption('#kd-ls-m', 'net');
    const { list, rows } = await soBang(page, `${tag} số đo Thực bán:`, o, mt, 'khach', { m: 'net' });
    await soHop(page, `${tag} Thực bán:`, o, 'khach', 'net', list, 2);
    const nam = (r) => r.net[2], delta = (r) => soVoi(r.net[3], r.net[2]) ?? -1e9;
    for (const [ten, cot, f, chieu] of [['24–25 → giảm dần', 'y2024', nam, -1], ['lần nữa → tăng dần', 'y2024', nam, 1],
        ['25–26 so 24–25 → dòng không so được đứng cuối', 'delta', delta, -1]]) {
        await page.click(`#kd-ls-table th[data-key="${cot}"]`);
        const g = (await docHet(page)).rows.map((r) => f(list[rows.findIndex((x) => x[0] === r[0])]));
        same(`${tag} bấm tiêu đề ${ten}`, g, list.map(f).sort((x, y) => chieu * (x - y)));
    }
    // Hơn chục khách chưa mua gì năm 26–27 cùng là 0: phải đứng theo thứ tự máy chủ trả, không theo cột vừa sắp trước đó
    for (const c of ['name', 'y2026']) await page.click(`#kd-ls-table th[data-key="${c}"]`);
    const muon = mt.rows.filter((r) => bat.includes(r)).sort((x, y) => y.net[4] - x.net[4]);
    same(`${tag} sắp theo tên rồi theo 26–27: khách bằng nhau đứng theo thứ tự máy chủ trả`, (await docHet(page)).rows.map((r) => r[0]),
        muon.map((r) => rows[list.indexOf(r)][0]));
    return page;
});

them('Mốc giữa năm', async (d, tag, errors) => {
    // Mốc 12/2025: năm 2025–26 trọn mà phần sau ở ERPNext — dòng cũ chưa nối thì không đem so, năm trống là chưa biết, không phải 0.
    const o = structuredClone(d.o['']);
    o.meta.cutover = '2025-12';
    const page = await mo(kd, 'khach', '', { errors, truoc: (p) => chan(p, (ten) => (ten === 'get_overview' ? o : undefined)) });
    await page.uncheck('#kd-ls-recent');
    const { list, rows } = await soBang(page, `${tag}`, o, d.mt['khach|'], 'khach', { gan: false });
    const cu = list.map((r, i) => [r.sales[3], ...rows[i]]).filter((r) => / \| hệ thống cũ$/.test(r[1]));
    check(`${tag} khách cũ chưa nối: có số thì vẫn hiện, trống là "—", không dòng nào có phần trăm`, cu.some((r) => r[0]) && cu.some((r) => !r[0])
        && cu.every((r) => (r[2] === '—') === !r[0] && r[4] === '—'), J(cu));
    await soHop(page, `${tag}`, o, 'khach', 'sales', list, 15);
    return page;
});

them('Bàn phím', async (d, tag, errors) => {
    const page = await mo(kd, 'khach', '', { errors }), phim = (k) => page.keyboard.press(k);
    /** Phần tử đang nhận phím: chữ (bỏ mũi tên sắp xếp), cột của tiêu đề; mọi cột đang sắp xếp. */
    const dang = () => page.evaluate(() => {
        const e = document.activeElement, c = e.cloneNode(true);
        c.querySelector('.kd-ls-sort-ico')?.remove();
        return { chu: (e.id === 'kd-modal-close' ? 'Đóng hộp' : c.textContent).trim(), cot: e.closest('th')?.dataset.key || '',
            xep: [...document.querySelectorAll('#kd-ls-table th[aria-sort]')].map((th) => `${th.dataset.key} ${th.getAttribute('aria-sort')}`).join() };
    });
    await page.focus('#kd-ls-q');
    let den = 0;
    while (den < 20 && (await dang()).cot !== 'y2024') { den++; await phim('Tab'); }
    const truoc = (await docHet(page)).rows.map((r) => r[0]);
    await page.focus('#kd-ls-table th[data-key="y2024"] button');
    await phim('Enter');
    const [mot, xepLai] = [await dang(), (await docHet(page)).rows.map((r) => r[0])];
    await page.focus('#kd-ls-table th[data-key="y2024"] button');
    await phim('Space');
    const hai = await dang();
    check(`${tag} Tab tới được tiêu đề cột; Enter, Space đổi thứ tự, máy đọc màn hình biết chiều sắp xếp, tiêu điểm ở nguyên cột đó`, den > 0 && den < 20 && mot.cot === 'y2024' && mot.xep === 'y2024 descending'
        && hai.cot === 'y2024' && hai.xep === 'y2024 ascending' && truoc.join() !== xepLai.join() && truoc.length === xepLai.length, { den, mot, hai });
    const trang = () => page.$eval('#kd-ls-table .kd-pager-info', (e) => /Trang (\d+)\/(\d+)/.exec(e.textContent).slice(1).map(Number)), di = [];
    await page.focus('#kd-ls-table .kd-pager-btn[data-dir="1"]');
    for (let [t, het] = await trang(); t < het; [t] = await trang()) { await phim('Enter'); di.push((await dang()).chu); }
    check(`${tag} sang trang bằng Enter: tiêu điểm ở nút Sau, tới trang cuối thì sang nút Trước`, di.length > 0 && di.at(-1) === '‹ Trước' && di.slice(0, -1).every((x) => x === 'Sau ›'), di);
    const ten = await page.$eval('#kd-ls-table .kd-ls-name', (e) => { e.focus(); return e.textContent.trim(); });
    await phim('Enter');
    const trongHop = [await dang(), await txt(page, '#kd-modal-mount h3')];
    await phim('Escape');
    check(`${tag} Enter ở tên khách mở hộp, tiêu điểm vào nút Đóng; Esc đóng hộp, tiêu điểm về đúng tên đó`, trongHop[0].chu === 'Đóng hộp' && trongHop[1] === ten
        && (await dang()).chu === ten && !await page.$('#kd-modal-mount .kd-modal-content'), [trongHop, await dang()]);
    // Kéo chuột bôi đen một con số để chép: thả chuột không mở hộp, nhưng bấm hay Enter ở tên khách của chính dòng đó thì vẫn mở
    const hop = () => page.isVisible('#kd-modal-mount .kd-modal-content');
    const [x1, x2, y] = await page.evaluate(() => { const r = document.createRange(), dong = document.querySelector('#kd-ls-table tbody tr');
        dong.scrollIntoView({ block: 'center' });
        r.selectNodeContents([...dong.cells].slice(1).find((c) => /\d/.test(c.textContent)));
        const o = r.getBoundingClientRect();
        return [o.left - 1, o.right + 1, o.top + o.height / 2]; });
    await page.mouse.move(x1, y);
    await page.mouse.down();
    await page.mouse.move(x2, y, { steps: 5 });
    await page.mouse.up();
    const thay = [/\d/.test(await page.evaluate(() => getSelection().toString())), await hop()];
    await page.click('#kd-ls-table .kd-ls-name');
    thay.push(await hop());
    await phim('Escape');
    await phim('Enter');
    thay.push(await hop());
    await phim('Escape');
    same(`${tag} bôi đen một số: thả chuột không mở hộp; bấm tên khách, Enter ở tên khách thì mở`, thay, [true, false, true, true]);
    return page;
});

them('Sản phẩm', async (d, tag, errors) => {
    const page = await mo(kd, 'hang', '', { errors, mobile: true }), loc = { m: 'sales' };
    await page.selectOption('#kd-ls-m', 'sales');
    for (loc.kind of ['tet', 'traditional']) {
        await page.selectOption('#kd-ls-kind', loc.kind);
        const { list } = await soBang(page, `${tag} Bán ra, nhóm ${loc.kind}:`, d.o[''], d.mt['hang|'], 'hang', loc, false);
        await soHop(page, `${tag} nhóm ${loc.kind}:`, d.o[''], 'hang', 'sales', list, 1);
        loc.q = '';
        if (loc.kind === 'traditional') await tim(page, loc.q = khongDau(list[0].item_name));
    }
    await sangKenh(page, 'hang', 'npp');
    const w = await soBang(page, `${tag} đổi kênh giữ số đo, nhóm hàng, chữ tìm:`, d.o.npp, d.mt['hang|npp'], 'hang', { ...loc, k: 'npp' }, false);
    check(`${tag} tìm "${loc.q}" ra đúng một mã`, w.list.length === 1);
    return page;
});

them('Tên lạ', async (d, tag, errors) => {
    const mt = structuredClone(d.mt['khach|']), ma = mt.rows.find((x) => x.customer === XSS_KHACH).customer_id;
    mt.rows.find((x) => x.old_only && x.sales[3]).customer = '';   // một khách cũ không có tên
    const page = await mo(kd, 'khach', '', { errors, mobile: true, truoc: (p) => chan(p, (ten, a) => (a.dim === 'khach' ? mt
        : ten.startsWith('get_customer') ? null : undefined)) });   // màn chi tiết khách không thuộc bộ thử này: để lượt gọi của nó treo
    await tim(page, 'không rõ');
    await page.locator('#kd-ls-table .kd-ls-name').click();
    same(`${tag} khách cũ không tên → "(không rõ)", khoá ls:… không hiện ra đâu`,
        [(await docBang(page, '#kd-ls-table')).rows.map((x) => x[0]), await txt(page, '#kd-modal-mount h3'), await lo(page)],
        [['(không rõ) | hệ thống cũ'], '(không rõ)', false]);
    await page.keyboard.press('Escape');
    await tim(page, TEN_DAI.toLowerCase());
    same(`${tag} tên rất dài xuống dòng trong cột tên, cột số vẫn trong thẻ`, await page.$eval('#kd-ls-table .kd-ls-name', (b) => {
        const o = (e) => e.getBoundingClientRect(), td = b.closest('td');
        return [b.textContent, o(td).width <= 150, o(b).right <= o(td).right + 0.5, o(td.nextElementSibling).right <= o(td.closest('.kd-ls-scroll')).right];
    }), [TEN_DAI, true, true, true]);
    await sangTab(page, 'hang');
    await tim(page, 'mứt');
    same(`${tag} tên hàng có HTML hiện thành chữ`, (await docBang(page, '#kd-ls-table')).rows.map((x) => x[0]), [`${XSS_HANG} | MH-UI-HTML`]);
    await sangTab(page, 'khach');
    await tim(page, 'onerror');
    await page.focus('#kd-ls-table .kd-ls-name');
    await page.keyboard.press('Enter');
    same(`${tag} tên khách có HTML hiện thành chữ ở bảng; Enter mở hộp: tiêu đề, nhãn đọc cũng là chữ`, [(await docBang(page, '#kd-ls-table')).rows[0][0],
        await txt(page, '#kd-modal-mount h3'), await page.getAttribute('#kd-modal-mount [role="dialog"]', 'aria-label')], [XSS_KHACH, XSS_KHACH, XSS_KHACH]);
    check(`${tag} không đoạn HTML nào chạy`,
        await page.evaluate(() => window.__xss === undefined && !document.querySelector('#kd-ls-body img, #kd-modal-mount img')));
    await page.click('#kd-modal-mount .kd-ls-go');
    await page.waitForFunction(() => !document.querySelector('#kd-ls-body'));
    same(`${tag} bấm "Mở trang khách" → đúng khách, hộp đóng lại`, [await hashOf(page), !!await page.$('#kd-modal-mount.kd-show')],
        [`#/khach/${encodeURIComponent(ma)}`, false]);
    return page;
});

them('Biểu đồ, lưới tháng', async (d, tag, errors) => {
    const o = d.o[''], n = o.years.length, trang = [], loi = [], di = [];
    for (const [mobile, t, id, day] of [[false, 'tong-quan', 'kd-ls-year-chart', dayKenh(o)], [true, 'tet', 'kd-ls-kind-chart', dayNhom(o)]]) {
        const page = await mo(kd, t, '', { errors, mobile });
        trang.push(page);
        await page.$eval(`#${id}`, (e) => e.scrollIntoView({ block: 'center' }));   // giữa màn: thanh menu dưới đáy không che
        for (let i = 0; i < n; i++) {
            const [x, y] = await page.evaluate(([c, j]) => {
                const b = window.Chart.getChart(c), r = b.canvas.getBoundingClientRect(), a = b.chartArea, v = b.getDatasetMeta(0).data[j];
                return b.options.indexAxis === 'y' ? [r.left + a.left + 12, r.top + v.y] : [r.left + v.x, r.top + (a.top + a.bottom) / 2];
            }, [id, mobile ? n - 1 - i : i]);
            await (mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
            let g = await docCoCau(page, id);
            for (let k = 0; k < 40 && J(g) !== J(choCoCau(o, day, i)); k++) { await cho(50); g = await docCoCau(page, id); }   // Chart.js gom sự kiện sang khung hình kế: máy bận thì tới trễ
            if (J(g) !== J(choCoCau(o, day, i))) loi.push(`${t} năm ${i}: ${J(g)}`);
        }
    }
    same(`${tag} bấm từng năm (cột đứng, thanh ngang) → dòng cơ cấu của đúng năm đó`, loi, []);
    const [rong, dt] = trang, dong = () => txt(dt, '#kd-ls-heat-line'), m = o.months.find((x) => x.period === '2025-12');
    await sangTab(dt, 'tong-quan');
    await dt.locator('[data-ls-cell="2025-12"]').tap();
    const kt = await dt.$eval('.kd-ls-cell', (b) => [b.offsetWidth, b.offsetHeight]);
    same(`${tag} chạm ô T12/2025 → tháng, năm, tỷ trọng, số tiền; ô đủ lớn để chạm (${kt})`, [await dong(), kt[0] >= 18 && kt[1] >= 32],
        [`T12 · năm 2025–26: ${phan(m.sales, o.years[3].sales)} · ${tien(m.sales)}`, true]);
    for (const phim of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp']) { await dt.keyboard.press(phim); di.push((await dong()).slice(0, 14)); }
    same(`${tag} phím mũi tên đi từng ô; cả lưới là một điểm dừng Tab`, [...di, (await dt.$$('.kd-ls-cell[tabindex="0"]')).length],
        ['T11 · năm 2025', 'T11 · năm 2024', 'T12 · năm 2024', 'T12 · năm 2025', 1]);
    await rong.setViewportSize({ width: 700, height: 800 });
    await rong.waitForFunction(() => window.Chart.getChart('kd-ls-year-chart')?.options.indexAxis === 'y', null, { timeout: 3000 }).catch(() => {});
    await soBieuDo(rong, `${tag} thu cửa sổ còn 700px:`, o, 'kd-ls-year-chart', dayKenh(o), false);
    return trang;
});

them('Phản hồi cũ về sau', async (d, tag, errors) => {
    // Lượt kênh NPP: máy chủ trả ngay, đường truyền giao muộn 900ms — tới sau khi đã chuyển sang MT.
    const page = await mo(kd, 'tong-quan', '', { errors }), sangMenu = (p) => p.evaluate(() => { location.hash = '#/them'; });
    let cham = true;
    await chan(page, async (_ten, a, r) => {
        if (a.channel !== 'npp' || !cham) return undefined;
        const response = await r.fetch();
        await cho(900);
        await r.fulfill({ response }).catch(() => {});
        return null;
    });
    const ve = page.waitForResponse((r) => thamSo(r.request()).channel === 'npp');
    await page.selectOption('#kd-ls-k', 'npp');
    check(`${tag} đang chờ: khung xương, vùng số báo bận`,
        !!await page.waitForSelector('#kd-ls-body[aria-busy="true"] .kd-skeleton', { timeout: 800 }).catch(() => null));
    await sangKenh(page, 'tong-quan', 'mt');
    await ve;
    await cho(200);
    same(`${tag} lượt NPP về sau không đè số kênh MT`, [await hashOf(page), ...await docThe(page)], ['#/lichsu?k=mt', ...choThe(d.o.mt)]);
    cham = false;
    await sangKenh(page, 'tong-quan', 'npp');
    same(`${tag} chọn lại NPP → đúng số NPP`, await docThe(page), choThe(d.o.npp));
    // Đang chờ số, hoặc module của màn về chậm, mà đã sang màn khác: không vẽ đè màn đó
    cham = true;
    await page.click('#kd-btn-refresh');
    await page.waitForSelector('#kd-ls-body[aria-busy="true"]');
    await sangMenu(page);
    const sau = await moTrang(kd, '#/lichsu', { errors, truoc: (p) => p.route(/views\/lichsu\.js/, async (r) => { await cho(700); await r.continue(); }) });
    await sangMenu(sau);
    await cho(1300);
    for (const p of [page, sau]) {
        check(`${tag} ${p === page ? 'số' : 'module của màn'} về khi đã sang màn khác → màn đó còn nguyên`, await p.isVisible('.kd-menu-list')
            && !await p.$('#kd-ls-body') && await hashOf(p) === '#/them');
    }
    return [page, sau];
});

them('Lỗi tải', async (d, tag, errors) => {
    let hong = 'loi';
    const page = await mo(kd, 'tong-quan', '', { errors, truoc: (p) => chan(p, async (ten, _a, r) => {
        if (hong === 'loi') return { meta: { available: false, reason: 'loi' } };
        if (hong !== ten) return undefined;
        await r.fulfill({ status: 417, json: { exc_type: 'ValidationError' } });
        return null;
    }) }), bao = () => txt(page, '#kd-ls-body .kd-empty-title');
    same(`${tag} máy chủ đọc hỏng (reason "loi") → báo trong màn, tab còn đó`,
        [await bao(), await txt(page, '#kd-ls-body .kd-text-sm'), await page.isVisible('.kd-ls-bar')],
        ['Không tải được dữ liệu', 'Không đọc được số của hệ thống cũ. Báo quản trị xem giúp.', true]);
    hong = 'get_matrix';
    await sangTab(page, 'tong-quan');
    same(`${tag} bấm lại tab → tải lại được`, await docThe(page), choThe(d.o['']));
    await sangTab(page, 'khach');
    check(`${tag} bảng khách lỗi 417 → báo lỗi ở tab đó`, await bao() === 'Không tải được dữ liệu', await bao());
    const mat = await moTrang(kd, '#/lichsu', { errors, truoc: (p) => p.route(/jsdelivr/, (r) => r.abort()) });
    await mat.waitForSelector('#kd-ls-year-chart-box .kd-chart-none');
    same(`${tag} mất thư viện biểu đồ → số vẫn đủ`, [...await docCoCau(mat, 'kd-ls-year-chart'), ...await docThe(mat)],
        [...choCoCau(d.o[''], dayKenh(d.o['']), 3), ...choThe(d.o[''])]);
    return [page, mat];
}, true);

const CO_LUONG = new Set(['sales', 'returns', 'net', 'cum', 'qty', ...KENH.map(([k]) => k)]);
/** Phản hồi x với mọi số tiền, số hộp gấp n lần. */
const nhanLen = (x, n) => JSON.parse(J(x), (k, v) => (!CO_LUONG.has(k) ? v : Array.isArray(v) ? v.map((a) => a * n) : typeof v === 'number' ? v * n : v));
/** Phản hồi khi mốc sớm hơn (moc) và ERPNext chỉ đủ số từ tháng tu: các tháng ở giữa là tháng hở — không có hoá đơn nào,
 *  riêng tháng hở cuối còn vài hoá đơn lẻ (1%). Phần chia theo kênh, theo nhóm hàng giữ nguyên. */
function mocSom(goc, moc, tu) {
    const o = structuredClone(goc), gap = muoiHai(congThang(moc, 1)).filter((m) => m < tu), le = gap.at(-1);
    const bot = (l) => l.filter((m) => m.period === le || !gap.includes(m.period))
        .map((m) => (m.period === le ? { ...m, sales: m.sales / 100, returns: m.returns / 100 } : m));
    Object.assign(o.meta, { cutover: moc, gap });
    o.months = bot(o.months);
    o.years.filter((y) => muoiHai(y.start.slice(0, 7)).some((m) => gap.includes(m))).forEach((y) => {
        const [sales, returns] = ['sales', 'returns'].map((c) => cong(o.months.filter((m) => m.fy === y.fy).map((m) => m[c])));
        Object.assign(y, { complete: false, growth_pct: null, sales, returns, net: sales - returns, return_rate: returns / sales * 100 });
    });
    o.seasons.forEach((s) => {
        s.sales = 0;
        s.months = bot(s.months).map((m) => ({ ...m, cum: s.sales += m.sales }));
        s.returns_gap = muoiHai(`${s.tet_year - 1}-11`).filter((m) => m <= nayThang(o) && !duSo(o, m));
        if (s.returns_gap.length) s.return_rate = null;
    });
    return o;
}
them('Tháng hở, số cỡ lớn', async (d, tag, errors) => {
    // Mốc 02/2026, ERPNext đủ số từ 12/2026: năm 2025–26 thiếu T3, T4; năm đang chạy thiếu T5 → T11, mùa đang chạy thiếu T11 (còn
    // vài hoá đơn lẻ); Trả về của mùa 2026 thiếu T3 → T10. Số gấp tám: doanh số năm hàng trăm tỷ, máy 390px vẫn thấy trọn cột Tăng trưởng.
    const o = mocSom(nhanLen(d.o[''], 8), '2026-02', '2026-12'), mt = nhanLen(d.mt['khach|'], 8), trang = [];
    mt.meta.years = o.years.map(({ fy, label, complete, running }) => ({ fy, label, complete, running }));
    const [m27, m26] = choMua(o).map((r) => r.slice(1).map((x) => x.split(' | ').pop()));   // chữ nhỏ của từng ô, không có thì cả ô
    same(`${tag} năm, mùa thiếu gì (viết tay)`, [choBangNam(o).map((r) => r[0]), m27, m26.slice(4, 6)],
        [['2026–27 | đến 24/12, thiếu 7 tháng', '2025–26 | thiếu 2 tháng', '2024–25', '2023–24', '2022–23 | từ 01/2023'],
            ['—', '—', '—', 'đến 24/12, thiếu T11', 'đến 24/12, thiếu T11', '—', '—'], ['thiếu T3–T10', '—']]);
    for (const mobile of [true, false]) {
        const page = await mo(kd, 'tong-quan', '', { errors, mobile, truoc: (p) => chan(p, (ten) => (ten === 'get_overview' ? o : mt)) });
        const g = `${tag} ${mobile ? 390 : 1280}:`, thang = async (s) => (await txt(page, s)).match(/\d\d\/\d{4}/g), loi = [];
        trang.push(page);
        same(`${g} băng báo, đầu màn nói đúng tháng`, [await thang('#kd-ls-gap'), await thang('.kd-view-banner-subtitle')],
            [['03/2026', '11/2026', '02/2026'], ['02/2026', '12/2026']]);
        await soTongQuan(page, g, o, '', !mobile);
        loi.push(...await boCuc(page));
        await page.locator('[data-ls-cell="2026-11"]').click();
        check(`${g} bấm ô của tháng hở → nói rõ là vài hoá đơn lẻ`, (await txt(page, '#kd-ls-heat-line')).startsWith('T11 (vài hoá đơn lẻ) · năm 2026–27'));
        await sangTab(page, 'tet');
        await soTet(page, g, o, !mobile);
        await sangTab(page, 'khach');
        await soBang(page, g, o, mt, 'khach', {}, !mobile);
        same(`${g} bố cục`, [...loi, ...await boCuc(page)], []);
    }
    return trang;
});

them('Máy chủ thử', async (d, tag, errors) => {
    const page = await moTrang(kd, '#/them', { errors }), { request } = page.context(), ma = [];
    const ban = /\/kd-assets\/(\w+)\/shell\.js/.exec(await page.content())[1];
    for (const u of ['shell.js', 'shell.css', 'khong-co.js', '..%2F..%2Fwww%2Fkd.py', '%2e%2e/%2e%2e/hooks.py']) {
        ma.push((await request.get(`${kd}/kd-assets/${ban}/${u}`)).status());
    }
    for (const [cmd, dim] of [['frappe.client.get_list', ''], ['pkd.api._history.status', ''], ['pkd.api.history.get_matrix', 'xyz']]) {
        ma.push((await request.post(`${kd}/`, { form: { cmd, dim } })).status());
    }
    same(`${tag} chỉ phục vụ tệp trong public/pkd; hàm không whitelisted → 403, tham số sai → 417`, ma, [200, 200, 404, 404, 404, 403, 403, 417]);
    return page;
});

// ─── Số cũ tắt trong báo cáo · chưa có số ────────────────────────────────────
async function luotTat() {
    const cau = 'Số hệ thống cũ đang tắt trong các báo cáo khác';
    for (const [vai, goc, duoi, link] of [['kd', kd, '.', []], ['admin', admin, ' (bật lại).', [['/bc#/nap-lich-su', '_blank']]]]) {
        const errors = [], page = await mo(goc, 'tinh', '', { errors, mobile: vai === 'kd' }), d = await docApi(goc);
        await soBang(page, `[${vai}] công tắc tắt mà vẫn đủ số:`, d.o[''], d.mt['tinh|'], 'tinh', {}, vai !== 'kd');
        await sangTab(page, 'tong-quan');
        same(`[${vai}] công tắc tắt: chân màn nói ra${link.length ? ', có link bật lại' : ''}; không lỗi`,
            [d.o[''].meta.in_reports, /Số hệ thống cũ đang tắt.*$/.exec(await txt(page, '#kd-ls-foot'))?.[0],
                await page.$$eval('#kd-ls-foot a', (l) => l.map((a) => [a.getAttribute('href'), a.target])), errors],
            [false, cau + duoi, link, []]);
        await page.context().close();
    }
}
const LY_DO = {   // mã lý do → [câu báo, câu của người không phải quản trị, quản trị có nút "Nạp số hệ thống cũ" không, việc quản trị phải làm]
    chua_nap: ['Chưa nạp số bán hàng của hệ thống cũ. Nạp một lần ở cổng Báo cáo, xong là tab này và các báo cáo của Phòng Kinh doanh có số ngay.',
        'Nhờ quản trị nạp giúp.', true],
    chua_cai_bc: ['Hệ thống này chưa cài phần mềm Báo cáo (bc). Số của hệ thống cũ nạp ở đó.', 'Nhờ quản trị cài giúp.', false],
    bc_cu: ['Phần mềm Báo cáo (bc) trên máy chủ là bản cũ, chưa có cổng cho Phòng Kinh doanh.', 'Nhờ quản trị cập nhật giúp.', false,
        'Cập nhật bc rồi khởi động lại máy chủ.'],
    chua_migrate: ['Phần mềm Báo cáo (bc) chưa cập nhật xong.', 'Nhờ quản trị cập nhật giúp.', false, 'Chạy bench migrate rồi khởi động lại máy chủ.'],
    chua_co_moc: ['Đã nạp số nhưng chưa đặt tháng mốc (tháng cuối cùng lấy số hệ thống cũ).', 'Nhờ quản trị đặt giúp.', true],
    '0 năm': ['Đã nạp số nhưng tháng mốc đang đặt trước mọi tháng có số.', 'Nhờ quản trị đặt lại giúp.', true],   // available mà years rỗng
};
async function luotTrong() {
    for (const [vai, goc] of [['kd', kd], ['admin', admin]]) {
        for (const [ma, [cau, nho, nut, viec]] of Object.entries(LY_DO)) {   // chua_nap: máy chủ thật trả; các lý do khác: phản hồi giả
            const gia = ma === 'chua_nap' ? undefined : ma !== '0 năm' ? { meta: { available: false, reason: ma } }
                : { meta: { available: true, cutover: '2020-01', gap: [] }, years: [], rows: [] };
            const errors = [], page = await mo(goc, 'khach', 'npp', { errors, mobile: vai === 'kd', truoc: (p) => chan(p, () => gia) });
            const chu = await page.$$eval('#kd-ls-body .kd-empty-title, #kd-ls-body .kd-text-sm', (l) => l.map((x) => x.textContent.trim()));
            const link = await page.$$eval('#kd-ls-body a, #kd-ls-body button',
                (l) => l.map((a) => [a.textContent, a.getAttribute('href'), a.target, getComputedStyle(a).color]));
            same(`[${vai}] chưa có số (${ma}): một khung gọn, ${vai === 'kd' ? 'nhờ quản trị' : nut ? 'nút nạp số' : 'không nút'}`,
                [chu, link, await page.isVisible('.kd-ls-bar'), await txt(page, '#kd-ls-foot'), await boCuc(page), errors],
                [['Chưa có số liệu của hệ thống cũ', cau, ...(vai === 'kd' ? [nho] : viec ? [viec] : [])],
                    vai === 'admin' && nut ? [['Nạp số hệ thống cũ', '/bc#/nap-lich-su', '_blank', 'rgb(255, 255, 255)']] : [], false, '', [], []]);
            await page.context().close();
        }
    }
}

// ─── Chạy ────────────────────────────────────────────────────────────────────
const mayChu = [];
const dungMayChu = () => Promise.all(mayChu.splice(0).map((p) => new Promise((ok) => {
    if (p.exitCode !== null) ok(); else { p.once('exit', ok); p.kill(); }
})));
process.on('exit', () => mayChu.forEach((p) => p.kill()));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
const moMayChu = (port, vai) => new Promise((ok, loi) => {
    const p = spawn('python3', ['-B', path.join(HERE, 'server.py'), port, HOM_NAY], { env: { ...ENV, KD_UI_ROLE: vai } });
    let ra = '';
    mayChu.push(p);
    [p.stdout, p.stderr].forEach((s) => s.on('data', (x) => { ra += x; if (/^http/m.test(ra)) ok(`http://127.0.0.1:${port}`); }));
    p.on('exit', () => loi(new Error(`máy chủ thử (${vai}, cổng ${port}) không lên: ${ra.slice(-800)}`)));
});
/** Seed lại DB rồi mở hai máy chủ mới (cache Redis giả nằm trong tiến trình máy chủ). */
async function gieo(kieu) {
    await dungMayChu();
    const r = spawnSync('python3', ['-B', path.join(HERE, 'seed_ui.py'), kieu], { env: ENV, encoding: 'utf8' });
    if (/^BỎ QUA/m.test(r.stdout)) { console.log(r.stdout.trim()); process.exit(0); }
    if (r.status !== 0) throw new Error(`seed_ui.py ${kieu} hỏng: ${(r.stderr || r.stdout).slice(-1500)}`);
    console.log(`\n═ ${r.stdout.trim()}`);
    [kd, admin] = await Promise.all([moMayChu(CONG[0], 'kd'), moMayChu(CONG[1], 'admin')]);
}
browser = await chromium.launch();
try {
    await gieo('seed');
    const d = await docApi(kd);
    check('hai vai nhận cùng một phản hồi', J(d) === J(await docApi(admin)));
    soViet(d);
    await namTab(d, 'kd', kd, false);
    await namTab(d, 'admin', admin, true);
    for (const [i, [k]] of KENH.slice(1).entries()) await namTab(d, 'kd', kd, i % 2 === 0, k);
    for (const chay of KICH_BAN) await chay(d);
    await gieo('off');
    await luotTat();
    await gieo('empty');
    await luotTrong();
} catch (e) {
    check('bộ thử chạy hết', false, e.stack);
} finally {
    await browser.close();
    await dungMayChu();
}
console.log(`\n${total - bad} đạt, ${bad} trượt`);
process.exit(bad ? 1 : 0);
