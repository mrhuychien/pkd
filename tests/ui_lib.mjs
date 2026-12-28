// Phần chung của các bộ thử giao diện màn báo cáo /kd: seed, máy chủ thử, mở trang, đọc màn, kiểm bố cục. Không có ca thử ở đây.
//
//	const T = await san({ ten: 'ui_x', db: 'pkd_test_x', cong: ['8200', '8201'] });
//	const moi = await T.mayChu({ kieu: 'reports', ngay: '2026-12-24' });       // seed + mở máy chủ; mỗi máy chủ một DB, một cổng
//	const d = await moi.api('pkd.api.report.get_business_report', { fiscal_year: '' });   // phản hồi thật (tự thêm hist: 1)
//	const p = await moi.mo('#/npp', { dt: true, chan: (ten, args) => … });     // trang đã vẽ xong; dt = điện thoại 390px; rong = bề rộng khác
//	T.check(…); T.same(…); await T.sach(p, 'npp 390');                         // sach(): kiểm chung của mọi màn
//	await T.xong();                                                            // đóng hết, in "N đạt, M trượt", mã thoát
//
// Cần repo bc (BC_REPO, xem kd_seed.py), playwright (NODE_PATH) và mạng tới jsdelivr (Chart.js).
import { createRequire } from 'module';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const { chromium } = createRequire(import.meta.url)('playwright');
const HERE = path.dirname(fileURLToPath(import.meta.url));

export const J = (x) => JSON.stringify(x), sq = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const cho = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ─── Bộ định dạng của bộ thử (viết riêng, cùng kết quả với lib/format.js) ────
const nghin = (n) => (n < 0 ? '-' : '') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** 1234567 → "1.234.567" */
export const so = (n) => nghin(Math.round(Number(n)));
/** Như formatVNDShort: "1,6 tỷ", "12 tỷ", "9,5 tr", "33 tr", "200.000 ₫". Đơn vị nhỏ nhất mà số đã làm tròn còn dưới 1000. */
export function tien(n) {
    n = Number(n) || 0;
    const ghi = (v) => { const x = v.toFixed(1); return Math.abs(x) < 10 ? x : v.toFixed(0); }, tr = ghi(n / 1e6);
    return Math.abs(Math.round(n)) < 1e6 ? `${so(n)} ₫` : Math.abs(tr) < 1000 ? `${tr.replace('.', ',')} tr` : `${ghi(n / 1e9).replace('.', ',')} tỷ`;
}
/** "2026-05" → "T5/26", nhãn tháng trên trục biểu đồ. */
export const thangNgan = (ym) => `T${Number(ym.split('-')[1])}/${ym.slice(2, 4)}`;
/** Phần trăm như trên màn: (1234.56, 1) → "1.234,6%"; số âm nhỏ làm tròn về 0 thì không còn dấu trừ. */
export function phanTram(v, le = 1) {
    const [a, b] = Math.abs(v).toFixed(le).split('.');
    return `${v < 0 && Number(`${a}.${b || 0}`) ? '-' : ''}${nghin(a)}${b ? `,${b}` : ''}%`;
}
/** Tăng trưởng của cặp [nay, trước] như trên màn: "▲ 12,3%"; kỳ gốc dưới 1 triệu hay không có cặp → "—". */
export function tang(cap) {
    if (!cap || Math.abs(cap[1] || 0) < 1e6) return '—';
    const v = (cap[0] - cap[1]) / Math.abs(cap[1]) * 100;
    return `${v >= 0 ? '▲' : '▼'} ${phanTram(Math.abs(v))}`;
}
export const cap = (c) => `${tien(c[0])} / ${tien(c[1])}`;
/** "2026-05-01", "2026-11-30" → "T5–T11/2026" (như monthSpan của old-figures.js). */
export function doan(a, b) {
    const [x, y] = [a, b].map((s) => String(s).slice(0, 7)), t = (s) => `T${Number(s.slice(5))}`, n = (s) => s.slice(0, 4);
    return x === y ? `${t(x)}/${n(x)}` : n(x) === n(y) ? `${t(x)}–${t(y)}/${n(y)}` : `${t(x)}/${n(x)}–${t(y)}/${n(y)}`;
}

// ─── Đọc màn ─────────────────────────────────────────────────────────────────
export const chu = (page, sel) => page.evaluate((s) => document.querySelector(s)?.innerText ?? null, sel).then((x) => (x === null ? null : sq(x)));
/** Bảng trong sel → {head, rows, foot}: chữ của từng ô (dòng trong ô nối bằng dấu cách). Bảng phân trang: gộp hết các trang. */
export async function bang(page, sel) {
    const doc = () => page.evaluate((s) => {
        const khung = document.querySelector(s), t = khung?.matches('table') ? khung : khung?.querySelector('table');
        const o = (r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim());
        return t && { head: [...(t.tHead?.rows || [])].flatMap(o), rows: [...t.tBodies].flatMap((b) => [...b.rows]).map(o), foot: [...(t.tFoot?.rows || [])].flatMap(o) };
    }, sel);
    const ra = await doc(), nut = `${sel} [data-pt-next]:not([disabled])`;
    for (let i = 0; ra && i < 60 && await page.$(nut); i++) { await page.click(nut); ra.rows.push(...(await doc()).rows); }
    return ra;
}
/** Thẻ có tiêu đề chứa ten. */
export const khoi = (p, ten) => p.locator('#kd-view .kd-card', { has: p.locator('h3', { hasText: ten }) }).first();
/** Các dòng của bảng trong khung, đủ mọi trang: {nhãn cột (data-label): chữ, $: các link}. bang() ở trên tìm nút sang trang trong chính sel. */
export async function dongBang(khung, phan = 'tbody') {
    const doc = () => khung.locator(`${phan} tr`).evaluateAll((l) => l.map((r) => ({
        ...Object.fromEntries([...r.cells].map((c) => [c.dataset.label || '', c.innerText.replace(/\s+/g, ' ').trim()])),
        $: [...r.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).join(' '),
    })));
    const ra = await doc(), sau = khung.locator('[data-pt-next]:not([disabled])');
    while (phan === 'tbody' && await sau.count()) { await sau.first().click(); ra.push(...await doc()); }
    return ra;
}
/** Ô số có nhãn bắt đầu bằng ten → [số lớn, từng dòng nhỏ…]. */
export const oSo = (p, ten) => p.locator('#kd-view .kd-kpi-card').evaluateAll((l, t) => [...(l.find((x) => x.querySelector('.kd-kpi-label')?.textContent.trim().startsWith(t))?.children || [])]
    .slice(1).map((e) => e.innerText.replace(/\s+/g, ' ').trim()), ten);
export const chuCua = async (loc) => (await loc.allInnerTexts()).map(sq);
/** Biểu đồ trên canvas#id → {labels, sets: [{label, type, data}]} | null. */
export const bieuDo = (page, id) => page.evaluate((i) => {
    const c = window.Chart?.getChart(i);
    return c ? { labels: c.data.labels.map((x) => [].concat(x).join(' ')), sets: c.data.datasets.map((d) => ({ label: d.label, type: d.type || c.config.type, data: [...d.data] })) } : null;
}, id);

/** Bố cục hỏng trong khung ([] = ổn): trang cuộn ngang, phần tử vượt mép phải, chữ bị cắt (cắt có dấu "…" là chủ ý), nhãn màu và phần mới kd-old- gãy dòng,
 *  ô bảng dạng thẻ có chữ bị ép thành cột hẹp từ ba dòng. */
export const boCuc = (page, khung = '#kd-view') => page.evaluate((k) => {
    const w = document.documentElement.clientWidth, loi = [], o = (e) => e.getBoundingClientRect();
    const bao = (sai, ten, e) => { if (sai) loi.push(`${ten}: ${e.tagName}.${e.className} "${e.textContent.trim().slice(0, 50)}"`); };
    bao(document.scrollingElement.scrollWidth > w + 1, 'trang cuộn ngang', document.body);
    const trong = (e, kieu) => { for (let x = e.parentElement; x && x.matches(`:is(${k}) *`); x = x.parentElement) if (kieu.test(getComputedStyle(x).overflowX)) return true; return false; };
    document.querySelectorAll(`:is(${k}) *`).forEach((e) => {
        if (!o(e).width || e.closest('svg')) return;
        const trongCuon = trong(e, /auto|scroll/);
        bao(o(e).right > w + 1 && !trong(e, /auto|scroll|hidden/), 'vượt mép phải', e);   // khung hidden cắt chữ thì dòng dưới báo ở chính khung đó
        const st = getComputedStyle(e), chuY = st.textOverflow === 'ellipsis' || e.matches('.kd-view-banner');
        bao(!trongCuon && !chuY && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && st.overflowX === 'hidden', 'chữ bị cắt', e);
        bao(!trongCuon && !chuY && e.textContent.trim() && e.scrollHeight > e.clientHeight + 2 && st.overflowY === 'hidden' && e.clientHeight, 'chữ bị cắt dưới', e);
        bao(e.matches('.kd-old-pct, .kd-old-pair, .kd-old-tag, .kd-badge') && e.getClientRects().length > 1, 'gãy dòng', e);
        bao(e.matches('.kd-month-grid, .kd-stat-grid, .kd-kpi-grid, .kd-month-tile, .kd-stat-tile, .kd-kpi-card, .kd-month-tile *, .kd-stat-tile *, .kd-kpi-card *') && e.clientWidth && e.scrollWidth > e.clientWidth, 'chữ lố ô', e);
        bao(e.tagName === 'H3' && o(e).width < o(e.parentElement).width * 0.6 && o(e).height > parseFloat(st.lineHeight || 0) * 2.5, 'tiêu đề bị ép', e);
        if (e.tagName !== 'TD' || st.display === 'table-cell') return;
        bao(e.dataset.label && !/left|start/.test(getComputedStyle(e, '::before').textAlign), 'nhãn không canh trái', e);
        if (st.display !== 'flex') return;
        for (const c of e.childNodes) {
            const g = document.createRange(), tren = []; g.selectNode(c);
            for (const r of g.getClientRects()) if (r.width && !tren.some((y) => Math.abs(y - r.top) < 9)) tren.push(r.top);
            bao(c.textContent.trim() && tren.length > 2 && g.getBoundingClientRect().width < e.clientWidth * 0.45, `chữ bị ép ${tren.length} dòng`, e);
        }
    });
    // Số một dòng, đơn vị rớt xuống dòng sau: ô số, và số tiền, "▲ 12,3%" trong bảng, không được như vậy (câu văn dài, "206 ngày" trong bảng thì được)
    const chu = document.createTreeWalker(document.querySelector(k), NodeFilter.SHOW_TEXT), vung = document.createRange();
    while (chu.nextNode()) {
        const n = chu.currentNode;
        if (!n.parentElement.closest('.kd-kpi-value, .kd-stat-value, .kd-old-nb, td') || !n.parentElement.getClientRects().length) continue;
        for (const m of n.data.matchAll(n.parentElement.closest('.kd-kpi-value, .kd-stat-value') ? /\d[\d.,]*\s(?:₫|(?:tr|tỷ|ngày|thùng)(?!\p{L}))/gu : /\d[\d.,]*\s(?:₫|(?:tr|tỷ)(?!\p{L}))|[▲▼]\s\d[\d.,]*%/gu)) {
            vung.setStart(n, m.index); vung.setEnd(n, m.index + m[0].length);
            if (new Set([...vung.getClientRects()].map((r) => Math.round(r.top))).size > 1) loi.push(`số rời đơn vị: "${m[0]}" trong "${n.parentElement.closest('td, div').textContent.trim().replace(/\s+/g, ' ').slice(0, 50)}"`);
        }
    }
    return [...new Set(loi)].slice(0, 6);
}, khung);

/** Mọi thứ người dùng thấy: chữ, câu báo nổi, ô chọn, số liệu của từng biểu đồ. */
export const man = (p) => p.evaluate(() => ({
    chu: document.getElementById('kd-view').innerText + document.getElementById('kd-toast-mount').innerText, chon: [...document.querySelectorAll('#kd-view select')].map((s) => `${s.value} / ${s.options.length}`),
    ve: [...document.querySelectorAll('#kd-view canvas')].map((c) => { const x = window.Chart?.getChart(c); return x ? [x.data.labels, x.data.datasets.map((d) => d.data)] : null; }),
})).then((x) => ({ ...x, chu: sq(x.chu) }));
/** Kênh MT của dữ liệu thử chưa có địa chỉ giao: sửa phản hồi cho bấm được chuỗi. */
export const coSieuThi = async (ten, a, that) => {
    if (ten !== 'get_mt_dashboard') return undefined;
    const d = await that();
    d.hygiene.addr_ok = true;
    d.outlets = a.chain ? [{ shipping_address_name: `Điểm giao của ${a.chain}`, trailing_3m: 5e6, mtd: 1e6, last_invoice: '2026-12-01' }] : [];
    return d;
};
/** Chi tiết khách MT: hai siêu thị bịa, tên và biểu đồ khác nhau. */
export const haiSieuThi = async (ten, a, that) => (ten === 'mt_chain_outlets' ? (async (d) => ({ ...d, outlets: ['DC-1', 'DC-2'].map((x) => ({ ...d.no_addr, outlet: x, title: `Siêu thị ${x}` })) }))(await that())
    : ten === 'mt_outlet_detail' ? { title: `Siêu thị ${a.outlet}`, by_group: [], invoices: [], monthly: [{ month: 'T12/26', qty: 1, revenue: Number(a.outlet.at(-1)) * 1e6 }] } : undefined);
/** chan() trả hong(mã, thân) → lời gọi đó hỏng với mã này; mã 0 = không tới được máy chủ. */
export const hong = (ma, than = {}) => ({ ma, than });

/** Dấu vết phần mới trên màn (phải trống khi tắt số cũ). */
export const dauVet = (page) => page.evaluate(() => [...document.querySelectorAll('#kd-view [class*="kd-old-"]')].slice(0, 3).map((e) => e.outerHTML.slice(0, 160))
    .concat((document.getElementById('kd-view').innerText.match(/[^\n]*(hệ thống cũ|🕰)[^\n]*/gi) || []).slice(0, 3)));

// ─── Sân thử ─────────────────────────────────────────────────────────────────
export async function san({ ten, db, cong }) {
    let dat = 0, trot = 0;
    const chay = [], conCong = [...cong], browser = await chromium.launch();
    const env = (them) => ({ ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...them });
    const check = (nhan, ok, them = '') => {
        ok ? dat++ : trot++;
        console.log(`  ${ok ? '✓' : '✗'} ${nhan}${ok ? '' : `  ${typeof them === 'string' ? them.slice(0, 900) : J(them).slice(0, 900)}`}`);
        return !!ok;
    };
    /** Bằng nhau theo JSON; mảng thì in chỗ lệch đầu tiên. */
    const same = (nhan, co, dung) => {
        const i = Array.isArray(co) && Array.isArray(dung) && co.length === dung.length ? dung.findIndex((x, j) => J(co[j]) !== J(x)) : -2;
        return check(nhan, J(co) === J(dung), i >= 0 ? `[${i}] ${J(co[i])} ≠ ${J(dung[i])}` : `${J(co)} ≠ ${J(dung)}`);
    };
    /** Seed một DB (kieu của seed_ui.py) rồi mở máy chủ thử với "hôm nay" = ngay. app: thư mục chứa một bản pkd khác, để máy chủ chạy bản đó. */
    async function mayChu({ kieu = 'reports', ngay = '2026-12-24', vai = 'kd', app = '' } = {}) {
        const port = conCong.shift(), e = env({ BC_TEST_DB: `${db}_${port}`, KD_UI_ROLE: vai,
            ...(app && { PKD_APP_ROOT: app, BC_REPO: process.env.BC_REPO || path.join(HERE, '../../bc') }) });
        const n = spawnSync('python3', ['-B', path.join(HERE, 'seed_ui.py'), kieu, ngay], { env: e, encoding: 'utf8' });
        if (n.status) throw new Error(`seed ${kieu}: ${n.stdout}${n.stderr}`);
        let err = '', p;
        const bat = () => new Promise((ok, hong) => {
            p = spawn('python3', ['-B', path.join(HERE, 'server.py'), port, ngay], { env: e, stdio: ['ignore', 'pipe', 'pipe'] });
            p.stderr.on('data', (d) => { err += d; });
            chay.push(p);
            p.stdout.on('data', (d) => { const m = /(http:\S+)\/kd/.exec(d); if (m) ok(m[1]); });
            p.on('exit', (c) => hong(new Error(`máy chủ thử dừng (${c}): ${err.slice(-1500)}`)));
        });
        const goc = await bat();
        /** Như bench restart: nạp lại mã Python; địa chỉ và phiên của người dùng giữ nguyên. */
        const khoiDongLai = async () => {
            e.KD_UI_MA = await (await fetch(`${goc}/bc`)).text();
            p.kill();
            await new Promise((ok) => { p.on('exit', ok); });
            await bat();
        };
        async function api(cmd, args = {}) {
            const r = await fetch(`${goc}/`, { method: 'POST', body: new URLSearchParams({ hist: 1, ...args, cmd }) }), d = await r.json();
            if (r.status !== 200) throw new Error(`${cmd}: ${r.status} ${d.exception}`);
            return d.message;
        }
        /** Mở #hash, chờ vẽ xong. chan(tên hàm, args, phản hồi thật()) → phản hồi thay | hong(mã) | undefined (để nguyên); truoc(page): việc làm
         *  trước khi mở trang. Lỗi JS / console / HTTP: page.loi. */
        async function mo(hash, { dt = false, chan = null, rong = 0, truoc = null } = {}) {
            const ctx = await browser.newContext({ viewport: dt ? { width: rong || 390, height: 844 } : { width: rong || 1280, height: 900 }, isMobile: dt, hasTouch: dt });
            ctx.setDefaultTimeout(15000);
            const page = await ctx.newPage(), minh = (u) => u.startsWith(goc);
            Object.assign(page, { loi: [], dangGoi: 0 });
            page.on('pageerror', (x) => page.loi.push(`JS: ${x.message}`));
            page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) page.loi.push(`console: ${m.text().slice(0, 300)}`); });
            page.on('response', (r) => { if (r.status() >= 400 && minh(r.url())) page.loi.push(`${r.status()} ${r.request().postData() || r.url()}`.slice(0, 300)); });
            page.on('request', (r) => { if (minh(r.url())) page.dangGoi++; });
            for (const v of ['requestfinished', 'requestfailed']) page.on(v, (r) => { if (minh(r.url())) page.dangGoi--; });
            // Đồng hồ của trình duyệt theo "hôm nay" của máy chủ: năm mặc định của Chỉ tiêu, "Tháng này" của Khám phá, "còn N ngày" của Tết lấy giờ máy người xem.
            await page.addInitScript((lech) => {
                const D = Date;
                window.Date = class Date extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + lech); } static now() { return D.now() + lech; } };
            }, Date.parse(`${ngay}T10:00:00`) - Date.now());
            if (chan) {
                await page.route((u) => u.pathname === '/' && u.href.startsWith(goc), async (r) => {
                    const a = Object.fromEntries(new URLSearchParams(r.request().postData() || '')), that = async () => (await (await r.fetch()).json()).message;
                    try {
                        const m = await chan(a.cmd.split('.').pop(), a, that);
                        await (m === undefined ? r.continue() : m?.ma === 0 ? r.abort() : m?.ma ? r.fulfill({ status: m.ma, [typeof m.than === 'string' ? 'body' : 'json']: m.than }) : r.fulfill({ json: { message: m } }));
                    } catch (e) {   // bộ thử đóng màn khi lượt gọi còn dở thì thôi
                        await cho(300);
                        if (!page.isClosed()) throw e;
                    }
                });
            }
            await truoc?.(page);
            await page.goto(`${goc}/kd${hash}`);
            await yen(page);
            return page;
        }
        return { goc, api, mo, khoiDongLai, stderr: () => err };
    }
    /** Chờ hết lượt gọi, hết khung xương, mọi biểu đồ đang hiện đã vẽ, rồi màn đứng yên ba lần liền. */
    async function yen(page) {
        for (let i = 0, truoc = '', lien = 0; i < 130; i++) {
            const nay = await page.evaluate(() => {
                const v = document.getElementById('kd-view'), cv = [...document.querySelectorAll('#kd-view canvas')];
                return `${[...v.querySelectorAll('.kd-skeleton')].filter((e) => e.offsetParent).length + cv.filter((c) => c.offsetParent && !window.Chart?.getChart(c)).length}|${v.innerHTML.length}|${
                    document.getElementById('kd-modal-mount')?.innerHTML.length}|${location.hash}`;
            }).catch(() => 'x');
            lien = nay === truoc && nay.startsWith('0|') && page.dangGoi <= 0 ? lien + 1 : 0;
            if (lien >= 2) return;
            truoc = nay;
            await cho(100);
        }
        page.loi.push('màn không đứng yên sau 13 giây');
    }
    /** Đổi ô chọn / bấm rồi chờ vẽ xong. */
    const chonO = async (page, sel, v) => { await page.selectOption(sel, v); await cho(50); await yen(page); };
    const bam = async (page, sel) => { await page.click(sel); await cho(50); await yen(page); };
    /** Kiểm chung của mọi màn: không lỗi, không chữ máy, không lộ khoá ls:, tên có HTML không chạy, bố cục lành. */
    async function sach(page, nhan, khung = '#kd-view') {
        const x = await page.evaluate((k) => ({ xss: window.__xss, img: document.querySelectorAll('#kd-app img[src="x"], #kd-modal-mount img[src="x"]').length,
            may: (document.querySelector(k)?.innerText.match(/[^\n]*(NaN|undefined|\bnull\b|\[object|Infinity)[^\n]*/g) || []).slice(0, 3),
            ls: (document.documentElement.outerHTML.match(/.{0,60}\bls(?::|%3A)LS.{0,20}/gi) || []).slice(0, 2) }), khung);
        const bc = await boCuc(page, khung);
        return check(`${nhan}: không lỗi, không chữ máy, không lộ khoá khách cũ, tên có HTML không chạy, bố cục lành`,
            !page.loi.length && !x.xss && !x.img && !x.may.length && !x.ls.length && !bc.length, J({ loi: page.loi.slice(0, 3), ...x, bc }));
    }
    async function xong() {
        await browser.close();
        chay.forEach((p) => { p.removeAllListeners('exit'); p.kill(); });
        console.log(`\n${ten}: ${dat} đạt, ${trot} trượt`);
        process.exit(trot ? 1 : 0);
    }
    return { browser, check, same, mayChu, yen, chonO, bam, sach, xong };
}
/** Chạy bộ thử: hỏng giữa chừng thì vẫn đóng máy chủ, mã thoát 1. */
export async function chay(cauHinh, viec) {
    const T = await san(cauHinh);
    try { await viec(T); } catch (e) { T.check('bộ thử chạy hết', false, e.stack); }
    await T.xong();
}
