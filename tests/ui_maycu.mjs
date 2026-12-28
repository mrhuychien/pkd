// /kd trên iPhone cũ: Chromium thật, giả Safari đời cũ bằng cách bỏ đi những thứ Safari đó chưa có. Phần không cần trình duyệt: test_maycu.py.
//
//	noi      iOS 13.4 – 14.4 (chưa có inset, gap của khung flex), ba cỡ máy: hộp thoại, câu báo nổi, menu tài khoản, lớp "Đang xử lý" nằm trọn
//	         trong màn, chạm được
//	khe      mọi màn, bốn cỡ máy. iOS 13.4 – 14.4: hai ô liền nhau không dính nhau. Đời đó và iOS 15.0 – 15.3 (có gap, chưa có :has(),
//	         overflow-wrap: anywhere, cqi): bố cục lành như ở máy mới
//	bieudo   iOS dưới 14.5 không đọc được Chart.js 4: chừng đó biểu đồ vẫn vẽ ra bằng Chart.js 3, cùng số liệu
//	cuon     nhảy tới khối nào thì đầu khối hiện ra dưới thanh đầu trang; trả tiêu điểm về nút cũ thì trang đứng yên
//	capnhat  iOS dưới 16.4 (chưa có import map): cập nhật xong, lần mở ĐẦU đã là bản mới; chưa cập nhật gì thì mở lại không tải lại tệp nào;
//	         tab mở từ trước lần cập nhật vẫn chạy
//	quacu    iOS dưới 13.4 không đọc được mã của trang: báo đúng lý do
//
//	node ui_maycu.mjs [nhóm …]
// DB = BC_TEST_DB (mặc định pkd_test_ui_maycu) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8250–8254 (cái cuối cho capnhat).
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { J, boCuc, chay, cho, coSieuThi, haiSieuThi, hong } from './ui_lib.mjs';
const { chromium, request } = createRequire(import.meta.url)('playwright');

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CONG = (process.env.UI_PORTS || '8250,8251,8252,8253,8254').split(','), CHON = process.argv.slice(2);
const E = encodeURIComponent, A = 'NPP Thử Nghiệm A', D = 'NPP Thử Nghiệm D';   // D: khách của kênh MT
const TEN = { moi: 'máy mới', cu: 'iOS 13.4 – 14.4', 15: 'iOS 15.0 – 15.3' };
let T;

// ─── Safari cũ ───────────────────────────────────────────────────────────────
/** CSS như Safari cũ đọc: khối @supports not dành cho máy đó thì có hiệu lực; quy tắc, khai báo máy đó không hiểu thì bỏ. */
const cssCu = (s, kieu) => s.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/[^{};]*:has\([^{}]*\{[^{}]*\}/g, '')
    .replace(/@supports (not )?\((margin-inline: 0|overflow-wrap: anywhere)\)/g, (_, khong, gi) =>
        `@supports (color: ${!khong === (kieu === '15' && gi === 'margin-inline: 0') ? 'red' : 'khong-co'})`)
    .replace(new RegExp(`(?<=[{;]\\s*)(?:${kieu === 'cu' ? 'inset(?:-inline|-block)?\\s*:[^;}]*|aspect-ratio\\s*:[^;}]*|scroll-margin-top\\s*:[^;}]*|' : ''
    }overflow-wrap:\\s*anywhere|appearance\\s*:[^;}]*|[\\w-]+\\s*:[^;{}]*\\d(?:[dsl]v[hw]|cqi)\\b[^;}]*);?`, 'g'), '');

/** Chạy trước mọi mã của trang. Khung flex nào hiện ra cũng bị gỡ gap (khung lưới thì không: máy đó hiểu), nhớ lại khe định đặt; không có
 *  scrollMarginTop; scrollIntoView gặp vật tuỳ chọn thì hiểu là "kéo lên mép trên, không trượt" (iOS 13); focus lờ đi preventScroll; Date
 *  không đọc được "ngày giờ" cách nhau bằng dấu cách; phần trên trang đổi chiều cao thì trang không tự neo. */
const mayCu = () => {
    window.__khe = new Map();
    const go = () => {
        if (!document.head) return;
        if (!document.getElementById('bo-gap')) {
            const st = document.createElement('style');
            st.id = 'bo-gap';
            st.textContent = '*, *::before, *::after { transition: none !important; overflow-anchor: none !important; } [data-bo-gap] { row-gap: 0 !important; column-gap: 0 !important; }';
            document.head.append(st);
        }
        document.querySelectorAll('body *:not([data-bo-gap])').forEach((e) => {
            const s = getComputedStyle(e);
            if (!/flex/.test(s.display) || !(parseFloat(s.rowGap) || parseFloat(s.columnGap))) return;
            window.__khe.set(e, [parseFloat(s.rowGap) || 0, parseFloat(s.columnGap) || 0]);
            e.setAttribute('data-bo-gap', '');
        });
    };
    new MutationObserver(go).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    window.addEventListener('load', go);
    const style = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style');
    Object.defineProperty(HTMLElement.prototype, 'style', { ...style, get() {
        const o = style.get.call(this);
        return this !== document.documentElement ? o : new Proxy(o, { has: (x, t) => t !== 'scrollMarginTop' && t in x,
            get: (x, t) => (typeof x[t] === 'function' ? x[t].bind(x) : x[t]), set: (x, t, v) => { x[t] = v; return true; } });
    } });
    const cuon = Element.prototype.scrollIntoView, tro = HTMLElement.prototype.focus;
    Element.prototype.scrollIntoView = function scrollIntoView(x) { cuon.call(this, x === undefined || !!x); };
    HTMLElement.prototype.focus = function focus() { tro.call(this); };
    window.Date = new Proxy(Date, { construct: (t, a, m) => Reflect.construct(t, a.length === 1 && typeof a[0] === 'string' && /^\d{4}-\d\d-\d\d \d/.test(a[0]) ? [NaN] : a, m) });
};

/** Các cặp ô liền nhau mà dính nhau, trong những khung flex có đặt khe từ 4px. */
const doKhe = () => {
    /** Phần nhìn thấy của một ô. Ô không nền không viền: lề trong cũng là khe nhìn thấy; là khung tự xuống dòng thì chỉ tính khoảng các ô con của
     *  nó chiếm (ô con mang sẵn lề). */
    const hop = (n) => {
        if (n.nodeType !== 1) { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); }
        const s = getComputedStyle(n), r = n.getBoundingClientRect(), flex = /flex/.test(s.display);
        if (n.matches('button, input, select, textarea') || s.borderTopStyle !== 'none' || s.borderLeftStyle !== 'none' || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none') return r;
        if (!flex) return { left: r.left + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.paddingRight), top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        const con = s.flexWrap === 'nowrap' ? [] : [...n.children].map(hop).filter((c) => c.width && c.height);
        if (!con.length) return r;
        const [left, top] = ['left', 'top'].map((k) => Math.min(...con.map((c) => c[k])));
        const [right, bottom] = ['right', 'bottom'].map((k) => Math.max(...con.map((c) => c[k])));
        return { left, top, right, bottom, width: right - left, height: bottom - top };
    };
    const hien = (n) => (n.nodeType === 3 ? n.data.trim() : n.nodeType === 1 && getComputedStyle(n).display !== 'none' && !/absolute|fixed|sticky/.test(getComputedStyle(n).position));
    const ten = (n) => (n.nodeType === 3 ? `"${n.data.trim().slice(0, 14)}"` : `${n.tagName.toLowerCase()}.${n.className}`);
    const thuTu = (n) => (n.nodeType === 1 ? Number(getComputedStyle(n).order) : 0);   // xếp theo thứ tự hiện ra, không theo HTML
    const dinh = new Set();
    let cap = 0;
    [...window.__khe].forEach(([e, [dong, ngangGap]]) => {
        if (!e.isConnected) { window.__khe.delete(e); return; }
        const s = getComputedStyle(e), cot = /column/.test(s.flexDirection);
        if (!e.getClientRects().length || !/flex/.test(s.display) || (cot ? dong : ngangGap) < 4) return;
        const con = [...e.childNodes].filter(hien).sort((a, b) => thuTu(a) - thuTu(b)).map((n) => [n, hop(n)]).filter(([, r]) => r.width && r.height);
        for (let i = 1; i < con.length; i++) {
            const [a, x] = con[i - 1], [b, y] = con[i], ngang = !cot && y.top < x.bottom - 1 && y.left >= x.left;
            if (!cot && !ngang && dong < 4) continue;   // đã xuống dòng, mà khung này không đặt khe giữa hai dòng
            cap++;
            if ((ngang ? y.left - x.right : y.top - x.bottom) < 3) dinh.add(`${e.className || e.tagName}: ${ten(a)} | ${ten(b)}`);
        }
    });
    return { dinh: [...dinh], cap };
};

// ─── Mở trang ────────────────────────────────────────────────────────────────
/** Thư viện biểu đồ thật ở CDN: tải một lần cho cả lượt, CDN từ chối thì thử lại. Biểu đồ hiện hình ngay, khỏi chờ nó mọc lên. */
const CDN = new Map(), BO_4 = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js';
const layCdn = (url) => {
    if (!CDN.has(url)) CDN.set(url, (async () => {
        const c = await request.newContext();
        for (let i = 0; ; i++) {
            const t = await c.get(url, { timeout: 15000 }).catch((e) => e);
            if (t.ok?.()) return `${await t.text()}\n;Chart.defaults.animation = false;`;
            if (i > 4) throw new Error(`không tải được ${url}: ${t.message || t.status()}`);
            await cho(500);
        }
    })());
    return CDN.get(url);
};
/** Safari dưới 14.5 gặp thuộc tính lớp của Chart.js 4: tệp tải xong, báo lỗi cú pháp, không chạy dòng nào. */
const LOI_4 = 'class A { static x = }', LA_LOI_4 = /^JS: Unexpected token '\}'$/;
const BIEU_TUONG = '.fas { display: inline-block; width: 1.1em; line-height: 1; font-style: normal; } .fas::before { content: "■"; }';   // thế Font Awesome

/** Câu trả lời là thật; mỗi câu hỏi chỉ hỏi máy chủ một lần cho cả lượt (máy chủ nào cũng cùng dữ liệu). Bịa cho những màn dữ liệu thử chưa có. */
const NHO = new Map();
const NGUOI = { user: 'a@x', full_name: 'Tài khoản thử', mobile: '0900000001', mobile_no: '0900000001', level: 'truong_phong', level_label: 'Trưởng phòng', enabled: 1, last_active: '2026-12-20 08:15' };
const BIA = {
    list_portal_users: { users: [NGUOI, { ...NGUOI, user: 'b@x', full_name: 'Người thử thứ hai', enabled: 0 }] },
    create_portal_user: { ...NGUOI, password: 'mk-thu', quick_url: `https://thu.local/dang-nhap?token=${'abc123'.repeat(12)}`, expires_days: 7 },
    get_display_summary: { available: true, note: 'Doanh số chỉ để tham khảo.', programs: [{ program: 'CT-1', program_name: 'Trưng bày thử nghiệm', status: 'Đang chạy', progress_pct: 40, approved: 8, target_points: 20, budget: 2e7, budget_used: 8e6, budget_remaining: 12e6 }],
        rank_npp: [{ customer_name: 'NPP thử', route: `/khach/${A}`, approved: 3, revenue_mtd: 12e6, growth_pct: -4.2 }], rank_staff: [{ full_name: 'Nhân viên thử', approved: 5 }] },
    mt_outlet_detail: { title: 'Siêu thị DC-1', by_group: [{ item_group: 'Hàng thử', revenue: 3e6, qty: 12, pct: 75 }, { item_group: 'Hàng Tết', revenue: 1e6, qty: 4, pct: 25 }],
        invoices: [{ invoice: 'HD-THU-0001', posting_date: '2026-12-02', grand_total: 4e6, outstanding: 1e6, status: 'Unpaid' }], monthly: ['11/2026', '12/2026'].map((month, i) => ({ month, qty: 6 + i, revenue: 2e6 * (i + 1) })) },
};
const traLoi = (ten, a, that) => {
    const k = J(a);
    if (BIA[ten]) return BIA[ten];
    if (!NHO.has(k)) NHO.set(k, (async () => {
        const d = await coSieuThi(ten, a, that) ?? (ten === 'mt_chain_outlets' ? await haiSieuThi(ten, a, that) : null) ?? await that();
        if (ten === 'customer_detail') d.item_groups.not_bought = ['Hàng thử', 'Bánh thử nghiệm', 'Nhóm hàng tên dài để phải xuống dòng', 'Hàng Tết thử'];
        return d;
    })().catch((e) => { NHO.delete(k); throw e; }));
    return NHO.get(k);
};

/** Mở #hash trên máy `kieu` (moi | cu | 15). chan: như ui_lib.mjs; chart(route, url): trả lời thay CDN của Chart.js; truoc(page): làm thêm trước khi mở. */
const mo = (w, hash, { kieu = 'cu', rong = 390, cao = 664, chan = traLoi, chart = null, truoc = null } = {}) => w.mo(hash, {
    dt: true, rong, chan,
    truoc: async (p) => {
        await p.setViewportSize({ width: rong, height: cao });
        await p.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, async (r) => {
            const url = r.request().url();
            if (/font-awesome/.test(url)) return r.fulfill({ contentType: 'text/css', body: BIEU_TUONG });
            if (!/\/chart\.js@/.test(url)) return r.abort();
            return chart ? chart(r, url) : r.fulfill({ contentType: 'text/javascript', body: await layCdn(url) }).catch(() => {});
        });
        if (kieu === 'cu') await p.addInitScript(mayCu);
        if (kieu !== 'moi') {
            await p.route((u) => u.pathname.endsWith('/shell.css'), async (r) => {
                const t = await r.fetch();
                await r.fulfill({ response: t, body: cssCu(await t.text(), kieu) });
            });
        }
        await truoc?.(p);
    },
});
const bam = async (p, ds) => {
    for (const s of ds) {
        await p.locator(s).first().evaluate((e) => e.click());
        await cho(50); await T.yen(p);
    }
};

// ─── noi ─────────────────────────────────────────────────────────────────────
/** Nền phủ kín màn; bảng nằm trọn trong màn; cuộn từ cuối lên đầu bảng, nút, ô nhập nào hiện ra cũng chạm trúng chính nó. */
const xemHop = () => {
    const hop = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    const nen = document.querySelector('#kd-modal-mount.kd-show'), bang = nen?.querySelector('.kd-modal-content');
    if (!bang) return { loi: 'không có hộp thoại' };
    const [l, t, r, b] = hop(bang), thay = new Set(), truot = [];
    const cuon = [bang, ...bang.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY));   // cả bảng, danh sách trong bảng
    for (let y = Math.max(...cuon.map((e) => e.scrollHeight - e.clientHeight), 0); y > -150; y -= 150) {
        cuon.forEach((e) => { e.scrollTop = y; });
        bang.querySelectorAll('button, input, select, a[href]').forEach((e) => {
            const o = hop(e), giua = (o[1] + o[3]) / 2, khung = [bang, ...cuon].filter((c) => c.contains(e)).map(hop);
            if (o[3] === o[1] || khung.some(([, tren, , duoi]) => giua <= tren || giua >= duoi)) return;   // đang nằm ngoài phần thấy được
            if (khung.every(([, tren, , duoi]) => o[1] >= tren && o[3] <= duoi)) thay.add(e);              // chỉ đếm nút hiện trọn
            if (!e.contains(document.elementFromPoint((o[0] + o[2]) / 2, giua))) truot.push(e.textContent.trim().slice(0, 30) || e.className);
        });
    }
    return { nen: J(hop(nen)) === J([0, 0, innerWidth, innerHeight]), trong: l >= 0 && t >= 0 && r <= innerWidth && b <= innerHeight && r - l > Math.min(innerWidth * 0.7, 350) && b - t > 80,
        nut: thay.size, truot, hop: [hop(nen), [l, t, r, b]] };
    function J(x) { return x.join(); }
};
const HOP = [   // tên, màn, bấm gì để mở, ít nhất mấy nút + ô nhập, ít nhất mấy cặp ô trong màn và hộp
    ['Chọn giao diện theo mùa', '/them', ['#kd-btn-season'], 5, 20],
    ['Nhập chỉ tiêu', '/chitieu', ['.kd-matrix-cell', '#kd-tg-additem'], 6, 7],
    ['Các năm của một khách', '/lichsu?t=khach', ['#kd-ls-body [data-st-row]'], 1, 10],
];
async function noi(w, rong, cao) {
    const tag = `[${TEN.cu}, ${rong} × ${cao}]`;
    for (const [ten, man, mon, it, itCap] of HOP) {
        const p = await mo(w, `#${man}`, { rong, cao });
        await bam(p, mon);
        await cho(300);                                     // hộp thoại trượt vào xong mới đo
        let k = await p.evaluate(xemHop);
        T.check(`${tag} "${ten}": nền phủ kín, bảng nằm trọn trong màn, chạm được`, !k.loi && k.nen && k.trong && k.nut >= it && !k.truot.length, k);
        k = await p.evaluate(doKhe);
        T.check(`${tag} … các ô không dính nhau`, !k.dinh.length && k.cap >= itCap, k);
        await bam(p, ['#kd-modal-close']);
        k = await p.evaluate(xemHop);
        T.check(`${tag} … bấm đóng thì đóng, không lỗi`, k.loi && !p.loi.length, [k, p.loi]);
        await p.context().close();
    }
    // Màn không có gì để vẽ: hình, tiêu đề, câu giải thích, nút xếp dọc giữa trang
    for (const [ten, man, chan, nut] of [['báo hỏng', '/npp', () => hong(500), '.kd-retry'], ['báo chưa có số cũ', '/lichsu', () => ({ meta: { available: false, reason: 'chua_nap' } }), '.kd-ls-go']]) {
        const p = await mo(w, `#${man}`, { rong, cao, chan });
        const k = { ...await p.evaluate(doKhe), bc: await boCuc(p), nut: await p.evaluate((s) => {
            const e = document.querySelector(s), giua = () => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
            if (e) window.scrollBy(0, giua()[1] - innerHeight / 2);
            return !!e && e.contains(document.elementFromPoint(...giua()));
        }, `#kd-view ${nut}`) };
        T.check(`${tag} màn ${ten}: hình, chữ, nút không dính nhau, nút chạm được`, !k.dinh.length && k.cap >= 2 && !k.bc.length && k.nut, k);
        await p.context().close();
    }
    const p = await mo(w, '#/them', { rong, cao });
    let k = await p.evaluate(() => {
        const s = getComputedStyle(document.getElementById('kd-app'), '::before');
        return [parseFloat(s.width), parseFloat(s.height)];
    });
    T.same(`${tag} nền màu mùa của trang phủ kín màn`, k, [rong, cao]);
    await p.evaluate(() => { window.PKD.showToast('Đã lưu chỉ tiêu tháng 12', 'success'); window.PKD.showToast('Đang tải lại dữ liệu của cả màn đang mở…', 'info'); });
    await cho(350);
    k = await p.evaluate(() => {
        const o = [...document.querySelectorAll('.kd-toast')].map((e) => e.getBoundingClientRect()), dau = document.getElementById('kd-header').getBoundingClientRect().bottom;
        return { n: o.length, trong: o.every((r) => r.left >= 0 && r.right <= innerWidth && r.top >= dau), khe: o[1].top - o[0].bottom };
    });
    T.check(`${tag} hai câu báo nổi: dưới thanh đầu trang, trọn trong màn, không dính nhau`, k.n === 2 && k.trong && k.khe >= 4, k);
    await bam(p, ['#kd-btn-account']);
    k = await p.evaluate(() => {
        const r = document.getElementById('kd-account-menu').getBoundingClientRect(), n = document.getElementById('kd-acct-logout'), o = n.getBoundingClientRect();
        return { trong: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= document.getElementById('kd-header').getBoundingClientRect().bottom, cham: n.contains(document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2)), hop: r };
    });
    T.check(`${tag} menu tài khoản trọn trong màn, nút Đăng xuất chạm được`, k.trong && k.cham, k);
    await p.evaluate(() => { document.getElementById('kd-loading-mount').hidden = false; });
    await cho(100);
    k = await p.evaluate(() => {
        const lop = document.getElementById('kd-loading-mount'), r = lop.getBoundingClientRect(), [quay, chu] = lop.children;   // vòng đang xoay: đo khung chưa xoay của nó
        return { kin: [r.left, r.top, r.width, r.height], khe: chu.offsetTop - quay.offsetTop - quay.offsetHeight, tren: document.elementFromPoint(5, 5).id };
    });
    T.check(`${tag} lớp "Đang xử lý" phủ kín màn, chữ không dính vòng quay`, J(k.kin) === J([0, 0, rong, cao]) && k.tren === 'kd-loading-mount' && k.khe > 10, k);
    await p.context().close();
}

// ─── khe ─────────────────────────────────────────────────────────────────────
const MAN = [   // [màn, bấm thêm gì trước khi đo]
    ['/'], ['/theongay', ['[data-dd-day]']], ['/lichsu'], ['/npp'], ['/lichsu?t=khach'], ['/mt', ['.kd-mt-chain']], ['/dulich'], ['/lichsu?t=hang'], ['/congno'], ['/lichsu?t=tet'], [`/congno/${E(A)}`],
    [`/khach/${E(A)}`], ['/them'], ['/trungbay'], ['/tet'], ['/chitieu'], ['/khampha', ['#kd-ex-run']], ['/npp-tt'], ['/quan-tri', ['#kd-adm-create']],
    ['/ql-ov?k=npp'], ['/ql-sp?k=npp', ['.kd-sp-cov-drill']], [`/ql-khach?k=npp&c=${E(A)}`], ['/ql-target?k=npp'], [`/ql-khach?k=mt&c=${E(D)}`, ['.kd-ot-drill']], ['/ql-alert?k=npp'], ['/ql-khach?k=mt'],
    ['/ql-debt?k=npp'], ['/ql-ds?k=npp'], ['/ql-ov?k=dulich'],
];
const GIO_THO = /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d|Invalid Date|\bNaN\b/;
/** Đi lần lượt các màn trên một trang → [{ten, cap, dinh, bc: bố cục hỏng, hu: màn không vẽ ra được}]. */
async function di(w, kieu, rong, man) {
    const p = await mo(w, '#/them', { kieu, rong }), ra = [];
    for (const [hash, mon = []] of man) {
        await p.evaluate((h) => { location.hash = h; }, `#${hash}`);
        await cho(50); await T.yen(p);
        if (hash === '/quan-tri') { await p.fill('#kd-adm-name', 'Người thử'); await p.fill('#kd-adm-mobile', '0900000001'); }
        await bam(p, mon);
        const chu = await p.evaluate(() => document.getElementById('kd-view').innerText), hu = p.loi.splice(0).filter((x) => !LA_LOI_4.test(x));
        if (chu.length < 150 || /Thử lại|Không tải được/.test(chu)) hu.push(chu.slice(0, 200));
        if (GIO_THO.test(chu)) hu.push(GIO_THO.exec(chu)[0]);
        // iPad dọc: bảng nhiều trang phải chiếm trọn bề ngang, không chia đôi với khối bên cạnh
        const doi = await p.evaluate(() => (innerWidth < 1024 ? [...document.querySelectorAll('#kd-view .kd-grid-2')].filter((e) => e.querySelector('.kd-paged') && / /.test(getComputedStyle(e).gridTemplateColumns)).map(() => 'bảng nhiều trang bị bóp trong lưới hai cột') : []));
        ra.push({ ten: `${decodeURIComponent(hash)}${mon.length ? ` → ${mon}` : ''}`, hu, bc: [...await boCuc(p), ...doi], ...(kieu === 'cu' ? await p.evaluate(doKhe) : { cap: 0, dinh: [] }) });
    }
    await p.context().close();
    return ra;
}
async function khe(w, kieu, rong) {
    const tag = `[${TEN[kieu]}] ${rong}px`, kq = await di(w, kieu, rong, MAN), cap = kq.reduce((s, x) => s + x.cap, 0);
    if (kieu === 'cu') T.check(`${tag}: ${MAN.length} màn, ${cap} cặp ô liền nhau, không cặp nào dính nhau`, cap > 450 && kq.every((x) => !x.dinh.length), [cap, kq.filter((x) => x.dinh.length).map((x) => [x.ten, x.dinh])]);
    const nghi = MAN.filter((_, i) => kq[i].bc.length), moi = nghi.length ? await di(w, 'moi', rong, nghi) : [];   // chỗ hỏng mà máy mới cũng y vậy thì không phải tại máy cũ
    const hong = kq.map((x) => [x.ten, x.bc.filter((l) => !moi.find((y) => y.ten === x.ten)?.bc.includes(l))]).filter(([, l]) => l.length);
    T.check(`${tag}: màn nào cũng vẽ đủ, bố cục lành như ở máy mới, không lỗi`, !hong.length && kq.every((x) => !x.hu.length), [hong, kq.filter((x) => x.hu.length).map((x) => [x.ten, x.hu])]);
}

// ─── bieudo ──────────────────────────────────────────────────────────────────
/** Thư viện đời mấy; từng biểu đồ: tên, kiểu, nhãn, các dãy số, trục nào bỏ đường viền; mực: số điểm ảnh đã tô của từng cái. */
const xemBieuDo = () => ({
    doi: parseInt(window.Chart?.version, 10) || 0, hong: document.querySelectorAll('#kd-view .kd-chart-none').length,
    ds: [...document.querySelectorAll('#kd-view canvas')].filter((c) => c.offsetParent).map((c) => {
        const x = window.Chart?.getChart(c);
        return x && { ten: c.id, kieu: x.config.type, nhan: x.data.labels, day: x.data.datasets.map((d) => [d.label, d.type, d.data]),
            vien: Object.values(x.scales).filter((t) => (window.Chart.version[0] === '3' ? t.options.grid.drawBorder : t.options.border.display) === false).map((t) => t.id) };
    }),
    muc: [...document.querySelectorAll('#kd-view canvas')].filter((c) => c.offsetParent).map((c) => {
        const anh = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < anh.length; i += 4) if (anh[i] > 40) n++;
        return n;
    }),
});
const MAN_BD = [   // [màn, mấy biểu đồ, bấm gì trước]: đủ mọi <canvas> của các màn
    ['/', 13], ['/tet', 9], ['/ql-ov?k=npp', 5], ['/theongay', 2], [`/ql-khach?k=npp&c=${E(A)}`, 2], [`/ql-khach?k=mt&c=${E(D)}`, 3, ['.kd-ot-drill']], ['/lichsu', 1], ['/lichsu?t=tet', 1], ['/npp', 1], ['/dulich', 1],
    [`/khach/${E(A)}`, 1], ['/ql-sp?k=npp', 1], ['/khampha', 1, ['#kd-ex-run']],
];
async function bieudo(w, man) {
    for (const [m, so, mon = []] of man) {
        const kq = {}, xin = [];
        for (const kieu of ['moi', 'cu']) {
            const p = await mo(w, `#${m}`, { kieu, chart: async (r, url) => {
                xin.push(`${kieu} ${/@([\d.]+)/.exec(url)[1]}`);
                await r.fulfill({ contentType: 'text/javascript', body: kieu === 'cu' && url === BO_4 ? LOI_4 : await layCdn(url) }).catch(() => {});
            } });
            await bam(p, mon);
            kq[kieu] = { ...await p.evaluate(xemBieuDo), loi: p.loi.filter((x) => kieu === 'moi' || !LA_LOI_4.test(x)) };
            await p.context().close();
        }
        const lanh = (k, doi) => k.doi === doi && !k.hong && !k.loi.length && k.ds.length === so && k.muc.every((n) => n > 1000), { cu, moi } = kq;
        T.check(`[${TEN.cu}] ${decodeURIComponent(m)}: ${so} biểu đồ vẽ bằng Chart.js 3 y như máy mới vẽ bằng Chart.js 4`, lanh(moi, 4) && lanh(cu, 3) && J(cu.ds) === J(moi.ds) && moi.muc.every((n, i) => Math.abs(cu.muc[i] / n - 1) < 0.03)
            && J(xin) === J(['moi 4.4.0', 'cu 4.4.0', 'cu 3.9.1']), { xin, so, ...Object.fromEntries(Object.entries(kq).map(([k, x]) => [k, { ...x, ds: x.ds.map((d) => d && [d.ten, d.vien, d.day.length]) }])) });
    }
}

// ─── cuon ────────────────────────────────────────────────────────────────────
const dungYen = async (p) => { for (let i = 0, truoc = -1; i < 40; i++) { const y = await p.evaluate(() => scrollY); if (y === truoc && i > 4) return y; truoc = y; await cho(100); } return -1; };
async function cuon(w) {
    const NHAY = [   // màn, bấm gì, khối phải hiện ra, tên
        ['/theongay', '[data-dd-day]', '#kd-dd-cust', 'Theo ngày: bấm một ngày'],
        ['/mt', '.kd-mt-chain', '#kd-mt-outlets', 'MT: bấm một chuỗi'],
        [`/ql-khach?k=mt&c=${E(D)}`, '.kd-ot-drill', '#kd-ot-detail', 'Quản lý kênh: bấm xem một siêu thị'],
        ['/quan-tri', '#kd-adm-create', '#kd-adm-result', 'Quản trị: tạo tài khoản xong'],
    ];
    for (const kieu of ['cu', 'moi']) {
        for (const [man, nut, dich, viec] of NHAY) {
            const p = await mo(w, `#${man}`, { kieu });
            if (man === '/quan-tri') { await p.fill('#kd-adm-name', 'Người thử'); await p.fill('#kd-adm-mobile', '0900000001'); }
            await p.locator(nut).first().evaluate((e) => { window.scrollTo(0, 0); window.scrollBy(0, e.getBoundingClientRect().bottom - innerHeight); });   // đang đứng ở chỗ có nút đó
            await bam(p, [nut]);
            await dungYen(p);
            const k = await p.evaluate((s) => {
                const r = document.querySelector(s).getBoundingClientRect(), dau = document.getElementById('kd-header').getBoundingClientRect().bottom, day = document.getElementById('kd-bottom-nav').getBoundingClientRect().top;
                return { ho: Math.round(r.top - dau), con: Math.round(day - r.top), y: scrollY };
            }, dich);
            T.check(`[${TEN[kieu]}] ${viec} thì đầu khối vừa mở hiện ra dưới thanh đầu trang`, k.ho >= 0 && k.con > 120 && k.y > 0 && !p.loi.length, [k, p.loi]);
            await p.context().close();
        }
    }
    // Bấm tiêu đề cột để xếp lại, cuộn xuống cuối bảng, mở một dòng rồi đóng: tiêu điểm trở về tiêu đề cột mà trang đứng yên
    const p = await mo(w, '#/lichsu?t=khach');
    await p.locator('#kd-ls-body .kd-ls-sort').first().evaluate((e) => { e.focus(); e.click(); });
    await T.yen(p);
    const keo = await p.evaluate(() => {
        window.scrollTo(0, 1e6);
        const y = scrollY, nut = document.activeElement;
        nut.blur(); nut.focus();
        const xa = y - scrollY;
        window.scrollTo(0, y);
        return { xa, nut: nut.className };
    });
    const y = await dungYen(p);
    await p.locator('#kd-ls-body [data-st-row]').last().evaluate((e) => e.click());
    await cho(300);
    const mo_ = await p.evaluate(() => [!!document.querySelector('#kd-modal-mount.kd-show'), document.activeElement.id]);
    await p.click('#kd-modal-close');
    await cho(100);
    const k = await p.evaluate(() => [scrollY, document.activeElement.className]);
    T.check(`[${TEN.cu}] Lịch sử bán hàng: đóng hộp thoại, tiêu điểm về nút cũ ở đầu bảng mà trang không bị kéo theo`, keo.xa > 200 && J(mo_) === J([true, 'kd-modal-close']) && Math.abs(k[0] - y) < 2 && k[1] === 'kd-ls-sort' && !p.loi.length, [keo, y, mo_, k, p.loi]);
    await p.context().close();
}

// ─── capnhat ─────────────────────────────────────────────────────────────────
// KHÔNG chặn đường nào ở đây: route() của Playwright tắt bộ nhớ đệm HTTP, thứ đang cần thử. Địa chỉ ngoài 127.0.0.1 bị trình duyệt từ chối ngay từ
// bước tìm tên. Máy chủ chạy trên BẢN CHÉP của app để sửa mã được.
const MAN_DAU = ['/lichsu', 'views/lichsu.js'];   // màn mở ra lúc đầu: dùng nhiều lib/, components/ nhất
const MAN_KHAC = ['/npp', 'views/npp.js'];        // màn mà tab cũ chưa mở bao giờ
async function capnhat() {
    const tag = '[không có import map]', tam = fs.mkdtempSync(path.join(os.tmpdir(), 'pkd-maycu-'));
    const b = await chromium.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
    try {
        fs.cpSync(path.join(process.env.PKD_APP_ROOT || REPO, 'pkd'), path.join(tam, 'pkd'), { recursive: true, filter: (t) => !t.includes('__pycache__') });
        const w = await T.mayChu({ app: tam }), ctx = await b.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });
        ctx.setDefaultTimeout(15000);
        const veXong = (p) => p.waitForFunction(() => document.querySelector('#kd-view .kd-card') && ![...document.querySelectorAll('.kd-skeleton')].some((e) => e.getClientRects().length)).then(() => cho(200)).catch(() => {});
        const moTab = async () => {
            const M = { p: await ctx.newPage(), loi: [], tep: [] };
            M.p.on('pageerror', (e) => M.loi.push(e.message));
            M.p.on('response', (r) => { if (/\.(js|css)(\?|$)/.test(r.url()) && r.url().startsWith(w.goc)) M.tep.push([r.url().slice(w.goc.length), r.headers()['cache-control']]); });
            await M.p.goto(`${w.goc}/kd#${MAN_DAU[0]}`);
            await veXong(M.p);
            return M;
        };
        /** Trang đang chạy bản nào: các tệp bản mới đã tự ghi tên, chữ lấy từ lib/ mới, CSS; đã vẽ ra chưa. */
        const ban = (M) => M.p.evaluate(() => ({ moi: [...new Set(window.__moi || [])].sort(), chu: window.__chuMoi || '', css: getComputedStyle(document.documentElement).getPropertyValue('--ban-moi').trim(), ve: document.querySelectorAll('#kd-view .kd-card').length > 0 }));
        const taiLai = (M) => M.p.evaluate(() => performance.getEntriesByType('resource').filter((x) => /-assets\/.+\.(js|css)/.test(x.name) && x.transferSize > 0).map((x) => new URL(x.name).pathname));
        const sua = (tep, ham) => { const t = path.join(tam, 'pkd/public/pkd', tep); fs.writeFileSync(t, ham(fs.readFileSync(t, 'utf8'))); };

        const Cu = await moTab();                           // tab này để mở suốt lần cập nhật
        const luc = await ban(Cu);
        T.check(`${tag} trình duyệt không có import map vẫn mở được`, luc.ve && !Cu.loi.length && !(await Cu.p.$('script[type="importmap"]')), [luc, Cu.loi]);
        if (!luc.ve) return;                                // không mở nổi thì các phép dưới chỉ là chờ hết giờ
        const DAU = /^\/kd-assets\/([0-9a-f]{12})\//;
        T.check(`${tag} mọi tệp ở cùng một địa chỉ mang phiên bản`, Cu.tep.length > 20 && new Set(Cu.tep.map(([x]) => (DAU.exec(x) || [0, x])[1])).size === 1, Cu.tep.map(([x]) => x));
        let N = await moTab(), lai = await taiLai(N);
        T.check(`${tag} chưa cập nhật gì, mở lại không tải lại tệp nào`, !lai.length && N.tep.length > 20, lai);
        await N.p.close();

        // Bản mới: màn đang mở dùng một thứ lib/ vừa có thêm (bản cũ của lib/ mà còn nằm trong máy thì màn hỏng ngay)
        const CAN = [...new Set(Cu.tep.map(([x]) => x.replace(DAU, '').replace(/\?.*/, '')).filter((x) => x.endsWith('.js')))].sort();
        [...CAN, MAN_KHAC[1]].forEach((t) => sua(t, (s) => `${s}\n(window.__moi = window.__moi || []).push('${t}');\n`));
        sua('lib/format.js', (s) => `${s}export const CHU_MOI = 'chữ của bản mới';\n`);
        sua(MAN_DAU[1], (s) => `import { CHU_MOI } from '../lib/format.js';\n${s}window.__chuMoi = CHU_MOI;\n`);
        sua('shell.css', (s) => `${s}\n:root { --ban-moi: 1; }\n`);
        await w.khoiDongLai();

        N = await moTab();
        let k = await ban(N);
        T.check(`${tag} cập nhật xong, lần mở ĐẦU: cả ${CAN.length} tệp của shell, lib/, components/, màn đang mở đều là bản mới`, CAN.length > 20 && J(k.moi) === J(CAN) && k.chu === 'chữ của bản mới' && k.ve && !N.loi.length, [k.chu, CAN.filter((x) => !k.moi.includes(x)), N.loi]);
        T.check(`${tag} … cả CSS`, k.css === '1', k.css);
        await N.p.close();

        // Tab mở từ trước: sang một màn chưa mở bao giờ
        Cu.tep.length = 0;
        await Cu.p.evaluate((h) => { location.hash = h; }, MAN_KHAC[0]);
        await Cu.p.waitForFunction((t) => (window.__moi || []).includes(t), MAN_KHAC[1]).catch(() => {});
        await veXong(Cu.p);
        k = await ban(Cu);
        T.check(`${tag} tab mở từ trước lần cập nhật sang màn chưa mở bao giờ vẫn chạy, tệp của màn đó là bản mới`, J(k.moi) === J([MAN_KHAC[1]]) && k.ve && !Cu.loi.length, [k, Cu.loi]);
        T.check(`${tag} … tệp đó không bị giữ lại dưới địa chỉ của phiên bản cũ`, Cu.tep.some(([x]) => x.includes(MAN_KHAC[1])) && Cu.tep.every(([, c]) => c === 'no-cache'), Cu.tep);
        N = await moTab();
        lai = await taiLai(N);
        k = await ban(N);
        T.check(`${tag} mở lại lần nữa: vẫn bản mới, không tải lại tệp nào`, J(k.moi) === J(CAN) && !N.loi.length && !lai.length, [k, lai]);
    } finally {
        await b.close();
        fs.rmSync(tam, { recursive: true, force: true });
    }
}

// ─── quacu ───────────────────────────────────────────────────────────────────
async function quacu(w) {
    /** Trình duyệt không chạy được shell.js. khongHieu: vì chưa có cú pháp đó; không thì vì tệp hỏng. */
    const xem = async (khongHieu) => {
        const p = await mo(w, '#/', { kieu: 'moi', truoc: async (t) => {
            await t.route((x) => x.pathname.endsWith('/shell.js'), (r) => r.fulfill({ contentType: 'text/javascript', body: 'let x = ;' }));
            if (khongHieu) await t.addInitScript(() => {
                const F = window.Function;
                window.Function = function Gia(...a) {
                    if (/\?\.|\?\?/.test(a.join())) throw new SyntaxError('Unexpected token');
                    return new F(...a);
                };
            });
        } });
        await p.waitForFunction(() => /⚠️/.test(document.body.lastElementChild.textContent), null, { timeout: 8000 }).catch(() => {});
        const kq = await p.evaluate(() => {
            const e = document.body.lastElementChild, r = e.getBoundingClientRect();
            return { chu: e.textContent, thay: e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && r.top >= 0 && r.right <= innerWidth };
        });
        await p.context().close();
        return kq;
    };
    const [cu, hu] = await Promise.all([xem(true), xem(false)]);
    T.check('[iOS dưới 13.4] nói máy quá cũ, cần iOS 13.4, thấy ngay ở đầu trang', /quá cũ/.test(cu.chu) && cu.chu.includes('iOS 13.4 trở lên') && !/cache|Tải lại/i.test(cu.chu) && cu.thay, cu);
    T.check('[máy đọc được mã mà tệp hỏng] không đổ tại máy cũ', /⚠️/.test(hu.chu) && !/quá cũ|iOS/.test(hu.chu), hu);
}

await chay({ ten: 'ui_maycu', db: process.env.BC_TEST_DB || 'pkd_test_ui_maycu', cong: CONG }, async (san) => {
    T = san;
    const VIEC = {   // việc nặng đứng trước
        khe: [...[390, 320, 768, 1024].map((r) => (w) => khe(w, 'cu', r)), ...[390, 320, 768].map((r) => (w) => khe(w, '15', r))],
        noi: [[390, 664], [320, 454], [1024, 690]].map((c) => (w) => noi(w, ...c)),
        bieudo: [0, 1, 2].map((i) => (w) => bieudo(w, MAN_BD.filter((_, j) => j % 3 === i))),
        cuon: [cuon], quacu: [quacu],
    };
    const hang = Object.entries(VIEC).flatMap(([ten, l]) => (!CHON.length || CHON.includes(ten) ? l.map((lam) => [ten, lam]) : []));
    const may = [];
    for (const _ of CONG.slice(0, Math.min(CONG.length - 1, hang.length))) may.push(await T.mayChu({ vai: 'admin' }));
    const chayViec = ([ten, lam], w) => lam(w).catch((e) => T.check(`nhóm ${ten} chạy hết`, false, e.stack));
    await Promise.all([!CHON.length || CHON.includes('capnhat') ? chayViec(['capnhat', capnhat]) : null,
        ...may.map(async (w) => { for (let v = hang.shift(); v; v = hang.shift()) await chayViec(v, w); })]);
});
