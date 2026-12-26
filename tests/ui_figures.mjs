// Số trên các màn của cổng /kd: một khách một số nợ ở mọi màn, phần nào không nằm trong các ô thì nói ra; số tính theo khoảng ngày nào thì ghi
// khoảng ngày đó; tháng chưa tới để trống; chữ ai đọc cũng hiểu. Trang + view thật, API thật trên MariaDB. Số của máy chủ: test_figures.py.
//
//	node tests/ui_figures.mjs [nhóm …]     nhóm = no motkhach ngung mau ten phu luyke chitieu tet khampha lamtron trong tron tenthanh chu; không ghi = tất cả
//
// DB = BC_TEST_DB (mặc định pkd_test_ui_figures) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS (hai cổng), mặc định 8230,8231.
import fs from 'node:fs';
import { bieuDo, chay, chu, chuCua, coSieuThi, dongBang, haiSieuThi, J, khoi, oSo, phanTram, so, sq, tien } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8230,8231').split(','), CHON = process.argv.slice(2);
const [A, B, C, D, F] = [...'ABCDF'].map((x) => `NPP Thử Nghiệm ${x}`), E = encodeURIComponent;
let T, w;
/** Tuỳ chọn mở trang: sửa phản hồi thật của hàm fn trên đường về. */
const sua = (fn, f) => ({ chan: async (ten, a, that) => { if (ten !== fn) return undefined; const d = await that(); f(d); return d; } });
const cot = (rows, ...ten) => rows.map((r) => ten.map((t) => r[t]));
/** Màu của các ô số có nhãn bắt đầu bằng ten: "danger" | "warning" | "success" | "" (chữ thường), hai ô cùng nhãn khác màu thì ghi cả hai;
 *  null = không có ô đó. */
const mauO = (p, ten) => p.locator('#kd-view :is(.kd-kpi-card, .kd-stat-tile)').evaluateAll((l, t) => {
    const e = l.filter((x) => x.querySelector('.kd-kpi-label, .kd-stat-label')?.textContent.trim().startsWith(t));
    return e.length ? [...new Set(e.map((x) => /danger|warning|success/.exec(`${x.className} ${x.querySelector('.kd-kpi-value')?.className || ''}`)?.[0] || ''))].join(' / ') : null;
}, ten);

const NHOM = {
    async no() {
        // Số dư sổ cái cộng tay từ dữ liệu thử: hoá đơn còn nợ, cộng trừ NO_SO_CAI của seed_ui.py. F đã ngừng; D nay thuộc MT.
        const NO = { [A]: 657_960, [B]: 7e6, [C]: -9e6, [F]: 7_711_200, [D]: 1_543_860 }, dong_ = (n) => `${so(n)} ₫`, thay = [];
        for (const k of Object.keys(NO)) {
            const p = await w.mo(`#/khach/${E(k)}`), q = await w.mo(`#/ql-khach?k=${k === D ? 'mt' : 'npp'}&c=${E(k)}`);
            thay.push([k, (await oSo(p, 'Công nợ'))[0], (await oSo(q, 'Tổng công nợ'))[0]]);
            await p.context().close(); await q.context().close();
        }
        T.same('trang Khách = Chi tiết khách = số dư sổ cái', thay, Object.entries(NO).map(([k, v]) => [k, tien(v), tien(v)]));

        const npp = await w.mo('#/npp'), ov = await w.mo('#/ql-ov?k=npp'), no = await w.mo('#/ql-debt?k=npp'), mt = await w.mo('#/mt'), ovMt = await w.mo('#/ql-ov?k=mt'), chung = await w.mo('#/');
        const bangNo = khoi(npp, 'Công nợ theo tuổi nợ'), dongNpp = await dongBang(bangNo);
        const bangOv = Object.fromEntries(cot(await dongBang(ov.locator('#kd-ql-table')), 'NPP', 'Công nợ'));
        T.same('bảng NPP nợ nhiều nhất: đúng số; quá hạn bao lâu; nợ bút toán thì không rõ', [F, B, A].map((k) => dongNpp.find((r) => r['Khách'] === k)).map((r) => [r?.['Nợ'], r?.['Nợ lâu nhất']]),
            [[tien(NO[F]), 'quá hạn 119 ngày'], [tien(NO[B]), 'không rõ'], [tien(NO[A]), 'quá hạn 38 ngày']]);
        T.same('danh sách NPP: cùng số đó; khách đã ngừng không có trong danh sách', [A, B, C, F].map((k) => bangOv[`${k} ${k}`]), [dong_(NO[A]), dong_(NO[B]), dong_(NO[C]), undefined]);
        const dsMt = (await dongBang(ovMt.locator('#kd-ql-table'))).map((r) => [r['Chuỗi'], tien(r['Công nợ'].replace(/[^\d-]/g, ''))]), chuoi = (await dongBang(khoi(mt, 'Chuỗi siêu thị'))).map((r) => [r['Chuỗi'].replace(' 👤', ''), r['Nợ']]);
        T.same('bảng chuỗi MT: nợ từng chuỗi như ở danh sách chuỗi, đã trừ tiền trả chưa gắn hoá đơn', [chuoi.length > 2, chuoi.filter(([ten, no_]) => !dsMt.some(([x, v]) => x.startsWith(ten) && v === no_)),
            Object.fromEntries(chuoi)['Siêu thị thử 02']], [true, [], '3,0 tr']);
        await T.chonO(chung, '#kd-gov-channel', 'npp');
        const tong = [(await oSo(npp, 'Tổng nợ NPP'))[0], (await oSo(ov, 'Tổng công nợ'))[0], (await oSo(no, 'Tổng công nợ'))[0], /Tổng công nợ\s*([\d.,]+ (?:tr|tỷ))/.exec(await chu(chung, '#kd-gov-body'))?.[1]];
        T.same('tổng nợ kênh NPP: Kênh NPP = Tổng quan kênh = Công nợ = Giám sát', tong, Array(4).fill('25 tr'));
        T.same('tổng quan kênh: nói rõ phần của khách đã ngừng', (await oSo(ov, 'Tổng công nợ')).at(-1), 'Gồm 7,7 tr của 1 NPP đã ngừng');
        T.same('bảng nợ quá hạn: khách đã ngừng có nhãn', (await dongBang(khoi(no, 'nợ quá hạn'))).filter((r) => /đã ngừng/.test(r.NPP)).map((r) => [r.NPP, r['Nợ quá hạn']]), [[`${F} đã ngừng`, dong_(NO[F])]]);

        const CAU = ['Còn 7,0 tr nợ không ứng với hoá đơn nào nên không biết tuổi nợ', 'Tổng nợ đã trừ 9,0 tr khách trả trước.'];
        T.same('tuổi nợ của kênh: phần không nằm trong các ô thì nói ra', [(await chuCua(bangNo.locator('p'))), await chuCua(no.locator('#kd-view p', { hasText: 'nợ không ứng' }))],
            [[`${CAU[0]}. ${CAU[1]}`], [`${CAU[0]}, được tính vào nợ quá hạn. ${CAU[1]}`]]);
        const rong = await npp.$$eval('.kd-aging-bar span', (l) => l.map((e) => parseFloat(e.style.width)));
        T.check('thanh tuổi nợ: các phần lấp đầy thanh, phần không rõ tuổi có mặt', Math.abs(rong.reduce((s, v) => s + v, 0) - 100) < 0.5 && rong[5] > 20, rong);
        T.same('chú giải thanh tuổi nợ: có dòng không rõ tuổi khi có nợ như vậy', [(await chuCua(npp.locator('.kd-aging-list > div'))).at(-1), await npp.locator('.kd-aging-list > div').count()], ['Không rõ tuổi: 7,0 tr', 6]);
        const b = await w.mo(`#/khach/${E(B)}`);
        T.same('trang Khách: nợ không rõ tuổi thì nói ở ô Công nợ và dưới danh sách hoá đơn', [await oSo(b, 'Công nợ'), await chuCua(b.locator('#kd-view p', { hasText: 'nợ không ứng' }))],
            [['7,0 tr', 'Quá 90 ngày: 0 ₫ · không rõ tuổi nợ: 7,0 tr', 'Chi tiết công nợ'], [`${CAU[0]}.`]]);
        await b.context().close();
        for (const [p, ten] of [[npp, 'Kênh NPP'], [ov, 'Tổng quan kênh'], [no, 'Công nợ'], [mt, 'Kênh MT'], [ovMt, 'Tổng quan kênh MT'], [chung, 'Tổng quan']]) { await T.sach(p, `${ten}, có nợ bút toán và khách trả trước`); await p.context().close(); }

        const du = await w.mo('#/ql-debt?k=dulich');
        T.check('kênh không có nợ bút toán, không ai trả trước: không câu thừa', !/không ứng với|trả trước/.test(await chu(du, '#kd-view')));
        await du.context().close();
        const TRA = 'Có 3,0 tr khách đã trả (tiền hoặc hàng trả lại) chưa gắn vào hoá đơn nào, nên các hoá đơn cộng lại lớn hơn tổng công nợ.';
        for (const dt of [false, true]) {
            const a = await w.mo(`#/khach/${E(A)}`, { dt }), qa = await w.mo(`#/ql-khach?k=npp&c=${E(A)}`, { dt }), c = await w.mo(`#/khach/${E(C)}`, { dt }), qc = await w.mo(`#/ql-khach?k=npp&c=${E(C)}`, { dt }), qb = await w.mo(`#/ql-khach?k=npp&c=${E(B)}`, { dt });
            const o = dt ? 390 : 1280, doO = (p, ten) => p.locator('#kd-view .kd-kpi-card', { hasText: ten }).first().locator('.kd-kpi-value.danger').count();
            T.same(`${o}: tiền trả chưa gắn hoá đơn: hai trang nói cùng một câu dưới danh sách hoá đơn`, [await chuCua(khoi(a, '20 hoá đơn gần nhất').locator('p')), await chuCua(khoi(qa, 'Hoá đơn còn nợ').locator('p'))], [[TRA], [TRA]]);
            T.same(`${o}: khách trả trước: số âm không tô đỏ, nói là trả trước`, [(await oSo(c, 'Công nợ')), await doO(c, 'Công nợ'), (await oSo(qc, 'Tổng công nợ')), await doO(qc, 'Tổng công nợ')],
                [['-9,0 tr', 'Khách đang trả trước', 'Chi tiết công nợ'], 0, ['-9,0 tr', 'Khách đang trả trước · theo sổ cái', 'Chi tiết công nợ'], 0]);
            T.same(`${o}: khách nợ bút toán: nói không biết tuổi nợ, được tính quá hạn`, [await chuCua(khoi(qb, 'Tuổi nợ').locator('p')), (await oSo(qb, 'Nợ quá hạn'))[0]], [[`${CAU[0]}, được tính vào nợ quá hạn.`], '7,0 tr']);
            for (const [p, ten] of [[a, 'trang Khách A'], [qa, 'Chi tiết A'], [c, 'trang Khách C'], [qc, 'Chi tiết C'], [qb, 'Chi tiết B']]) { await T.sach(p, `${ten} ${o}`); await p.context().close(); }
        }
    },

    /** Một khách ở năm màn: nợ, quá hạn, từng ô tuổi nợ là một bộ số. Cộng tay từ hoá đơn của dữ liệu thử; tổng ở các màn khác = tổng của tab Công nợ. */
    async motkhach() {
        // [kênh, nợ, quá hạn, trong hạn, 1–30, 31–60, 61–90, > 90, không rõ tuổi]
        const SO = { [A]: ['npp', 657_960, 657_960, 0, 0, 657_960, 0, 0, 0], [B]: ['npp', 7e6, 7e6, 0, 0, 0, 0, 0, 7e6], [C]: ['npp', -9e6, 0, 0, 0, 0, 0, 0, 0],
            [F]: ['npp', 7_711_200, 7_711_200, 0, 2_922_480, 0, 4_176_360, 612_360, 0],
            'Khách mới thử 2026': ['npp', 13_593_420, 3_570_480, 10_022_940, 0, 0, 0, 3_570_480, 0],
            [D]: ['mt', 1_543_860, 1_543_860, 0, 0, 0, 0, 1_543_860, 0], 'Lữ hành thử 03': ['dulich', 5_274_720, 1_325_160, 3_949_560, 0, 1_325_160, 0, 0, 0] };
        const O = ['Trong hạn', '1–30 ngày', '31–60 ngày', '61–90 ngày', '> 90 ngày', 'Không rõ tuổi'];
        const dong_ = (n) => `${so(n)} ₫`, gon = (n) => (n ? tien(n) : '–');
        const ds = await w.mo('#/congno'), dongCua = await ds.$$eval('#kd-no-list [data-st-row]', (l) => Object.fromEntries(l.map((tr) => {
            const cot = [...tr.closest('table').querySelectorAll('thead th')].map((th) => th.textContent.replace(/[▲▼↕]/g, '').replace(/\s+/g, ' ').trim());
            const khach = decodeURIComponent(tr.querySelector('.kd-no-name').getAttribute('href').slice('#/congno/'.length));
            return [khach, { kenh: tr.closest('[data-card]').dataset.card,
                ...Object.fromEntries([...tr.cells].map((td, i) => [cot[i], (td.querySelector('[title]') || td).innerText.replace(/\s+/g, ' ').trim()])) }];
        })));
        const quaHan = {};
        for (const k of ['npp', 'mt', 'dulich']) {
            const p = await w.mo(`#/ql-debt?k=${k}`);
            for (const r of await dongBang(khoi(p, 'nợ quá hạn'))) quaHan[Object.values(r)[0].replace(' đã ngừng', '')] = r['Nợ quá hạn'];
            await p.context().close();
        }
        for (const [k, [kenh, no, han, ...o]] of Object.entries(SO)) {
            const [ho, ct, cn] = await Promise.all([`#/khach/${E(k)}`, `#/ql-khach?k=${kenh}&c=${E(k)}`, `#/congno/${E(k)}`].map((h) => w.mo(h)));
            const tuoi = o.slice(0, 5), la = o[5], the = async (loc) => Object.fromEntries(await loc.evaluateAll((l) => l.map((e) =>
                ['.kd-kpi-label', '.kd-kpi-value'].map((x) => e.querySelector(x).textContent.replace(/\s+/g, ' ').trim()))));
            const bon = await the(cn.locator('.kd-no-figures:not(.kd-no-ages) .kd-kpi-card')), d = dongCua[k] || {};
            T.same(`${k}: hồ sơ khách, Chi tiết khách, Quản lý kênh › Công nợ, tab Công nợ, trang công nợ của khách: một bộ số`, {
                'hồ sơ': (await oSo(ho, 'Công nợ')).slice(0, 2),
                'chi tiết': [(await oSo(ct, 'Tổng công nợ'))[0], ...(await oSo(ct, 'Nợ quá hạn')).slice(0, 2)],
                'chi tiết, tuổi nợ': [await khoi(ct, 'Tuổi nợ').locator('tr').evaluateAll((l) => l.map((tr) =>
                    [...tr.cells].map((x) => x.innerText.replace(/\s+/g, ' ').trim()))),
                    (await chuCua(khoi(ct, 'Tuổi nợ').locator('p'))).map((x) => /Còn (.+?) nợ/.exec(x)?.[1])],
                'quản lý kênh': quaHan[k],
                'danh sách': [d.kenh, ...['Công nợ', 'Quá hạn', ...O].map((x) => d[x] ?? '–')],
                'trang công nợ': [bon['Tổng công nợ'] || `-${bon['Khách đang trả trước']}`, bon['Quá hạn'], bon['Trong hạn']],
                'trang công nợ, tuổi nợ': await the(cn.locator('.kd-no-ages .kd-kpi-card')),
            }, {
                'hồ sơ': [tien(no), no < 0 ? 'Khách đang trả trước' : `Quá 90 ngày: ${tien(tuoi[4])}${la ? ` · không rõ tuổi nợ: ${tien(la)}` : ''}`],
                'chi tiết': [tien(no), tien(han), `>90 ngày: ${tien(tuoi[4])}`],
                'chi tiết, tuổi nợ': no > 0 ? [tuoi.map((v, i) => [O[i], dong_(v)]), la ? [tien(la)] : []] : [[], []],
                'quản lý kênh': han ? dong_(han) : undefined,
                'danh sách': [kenh, tien(no), ...[han, ...o].map(gon)],
                'trang công nợ': [no, han, tuoi[0]].map(dong_),
                'trang công nợ, tuổi nợ': no > 0 ? Object.fromEntries(O.map((x, i) => [x, o[i] ? dong_(o[i]) : '–']).slice(0, la ? 6 : 5)) : {},
            });
            for (const p of [ho, ct, cn]) await p.context().close();
        }

        const tong = async (p) => (await oSo(p, 'Tổng công nợ'))[0], tongDs = async () => (await oSo(ds, 'Tổng nợ'))[0], tq = await w.mo('#/'), thay = [await tongDs()];
        const cho_ = [/Tổng nợ (.+?) ·/.exec((await oSo(tq, 'Nợ quá 30 ngày'))[1])?.[1]];
        await tq.context().close();
        for (const k of ['npp', 'mt', 'dulich']) {
            await T.bam(ds, `[data-channel="${k}"]`);
            thay.push(await tongDs());
            const p = await w.mo(`#/ql-ov?k=${k}`);
            cho_.push(await tong(p));
            await p.context().close();
        }
        T.same('tổng ở tab Công nợ: mọi kênh = Tổng quan, từng kênh = Tổng quan kênh', thay, cho_);
        await ds.context().close();
    },

    /** Khách đã ngừng (F) mà còn nợ: màn nào có họ cũng ghi nhãn, mở được, đổi kỳ không mất. DSO một con số ở mọi màn. */
    async ngung() {
        const dso = (await w.api('pkd.api.channel.get_npp_dashboard')).debt.dso, goi = `~${Math.round(dso)} ngày`;
        const npp = await w.mo('#/npp'), ov = await w.mo('#/ql-ov?k=npp'), gs = () => ov.locator('#kd-view .kd-stat-tile', { hasText: 'DSO' }).locator('.kd-stat-value').innerText();
        const ky = async (n) => { await T.chonO(ov, '#kd-ql-period', n); return [(await oSo(ov, 'Tổng công nợ')).find((x) => x.startsWith('DSO')), /DSO: (~\d+ ngày)/.exec(await chu(ov, '#kd-ql-risk'))?.[1], await gs()]; };
        const mot = [`DSO ${goi} (12 tháng) · theo sổ cái`, goi, so(dso)];
        T.same('số ngày thu tiền: Kênh NPP = Tổng quan kênh, xem kỳ nào cũng vậy = Giám sát', [(await oSo(npp, 'Tổng nợ NPP'))[1], await ky('1'), await ky('3'), await ky('12')], [`DSO ${goi} · đã trừ 9,0 tr khách trả trước`, mot, mot, mot]);
        T.check('Giám sát: nợ quá hạn trên nợ của các khách đang nợ, nói phần khách trả trước', /Tổng nợ đã trừ 9,0 tr khách trả trước\./.test(await chu(ov, '#kd-view')), await chu(ov, '#kd-view'));
        await npp.context().close(); await ov.context().close();
        const am = await w.mo('#/ql-ov?k=npp', sua('overview', (d) => { d.totals.dso = d.risk.dso = null; }));
        T.same('không tính được thì ghi "—", không phải "~0 ngày"', [(await oSo(am, 'Tổng công nợ')).find((x) => x.startsWith('DSO')), /DSO: (—|~)/.exec(await chu(am, '#kd-ql-risk'))?.[1]], ['DSO — (12 tháng) · theo sổ cái', '—']);
        await am.context().close();

        for (const dt of [false, true]) {
            const o = dt ? 390 : 1280, p = await w.mo('#/ql-debt?k=npp', { dt, ...sua('receivables', (d) => { d.credit = [{ customer: F, customer_name: F, credit_limit: 1e7, outstanding: 7_711_200, usage_pct: 77, closed: true }]; }) });
            T.same(`${o}: bảng hạn mức tín dụng: khách đã ngừng có nhãn`, (await dongBang(khoi(p, 'ạn mức tín dụng'))).map((r) => r.NPP), [`${F} đã ngừng`]);
            await T.bam(p, `#kd-view a[href$="${E(F)}"]`);
            const chon = () => p.$eval('#kd-d-pick', (e) => [e.value, e.selectedOptions[0]?.text]), nhan = async () => [await chon(), await p.locator('#kd-d-body .kd-badge', { hasText: 'Đã ngừng' }).count(), (await chu(p, '#kd-d-body')).includes('Không còn trong danh sách khách của kênh, chỉ còn việc thu nợ.')];
            const co = await nhan();
            await T.chonO(p, '#kd-d-period', '3');
            T.same(`${o}: bấm khách đã ngừng ở Công nợ: mở chi tiết, ô chọn có tên họ; đổi kỳ vẫn là họ`, [co, await nhan(), await p.$eval('#kd-d-period', (e) => e.value)], [...Array(2).fill([[F, `${F} · đã ngừng`], 1, true]), '3']);
            await T.sach(p, `Chi tiết khách đã ngừng ${o}`);
            await p.context().close();
            const a = await w.mo('#/ql-alert?k=npp', { dt });
            T.same(`${o}: Cần xử lý: khách đã ngừng chỉ có việc thu nợ`, (await dongBang(a.locator('#kd-ac-body'))).filter((r) => r.NPP.startsWith(F)).map((r) => [r['Phân khúc'], r['Hành động']]), [['đã ngừng', 'Gọi thu nợ']]);
            await T.sach(a, `Cần xử lý ${o}`);
            await a.context().close();
            const tt = await w.mo('#/npp-tt', { dt });
            T.same(`${o}: Thanh toán NPP: khách đã ngừng còn hoá đơn đến hạn vẫn có trong bảng, có nhãn`, (await dongBang(tt.locator('#kd-tt-table'))).filter((r) => r.NPP.startsWith(F)).map((r) => [r.NPP.startsWith(`${F} đã ngừng`), r['Còn nợ đến hạn']]), [[true, '4,8 tr 2 HĐ · cũ nhất đến hạn 27/08/2026']]);   // hoá đơn thứ ba đến hạn sau ngày chốt 05/12
            const ghi = await chu(tt, '#kd-view');
            T.same(`${o}: Thanh toán NPP: nói rõ quá hạn tính từ ngày nào, nợ đến hạn chưa trừ gì`, ['Quá hạn tính từ hạn thanh toán của kỳ: ', 'cộng từng hoá đơn đến hạn còn nợ, gồm cả hoá đơn đầu kỳ, chưa trừ tiền khách đã trả mà chưa gắn vào hoá đơn nào.'].map((x) => ghi.includes(x)), [true, true]);
            await T.sach(tt, `Thanh toán NPP ${o}`);
            await tt.context().close();
        }
    },

    /** Ô số chỉ có màu khi có gì để báo: bằng 0 thì chữ thường. Nợ trong hạn, mới quá hạn vài ngày cũng vậy. */
    async mau() {
        const hai = (d, ten, v) => ten.forEach((t) => { d[t] = v; });
        for (const [h, fn, f, o] of [
            ['#/npp', 'get_npp_dashboard', (d, v) => { d.debt.buckets.total = v; }, { 'Tổng nợ NPP': 'danger' }],
            ['#/ql-ov?k=npp', 'overview', (d, v) => hai(d.totals, ['debt', 'required_payment'], v), { 'Tổng công nợ': 'danger', 'Cần trả': 'warning' }],
            ['#/ql-debt?k=npp', 'receivables', (d, v) => { d.totals.overdue = v; hai(d.buckets, Object.keys(d.buckets), v); }, { 'Nợ quá hạn': 'danger', 'Trong hạn': '', '1–30 ngày': '', '31–60 ngày': 'warning', '61–90 ngày': 'warning', '> 90 ngày': 'danger' }],
            ['#/npp-tt', 'get_npp_payment', (d, v) => { hai(d.summary, ['n_cut', 'n_penalty'], v && 2); d.summary.total_thuong_mat = v; }, { 'Cắt thưởng': 'danger', 'Phạt 50%': 'warning', 'Thưởng bị cắt/giảm': 'danger' }],
            ['#/', 'get_governance', (d, v) => { hai(d.health, ['new_90', 'lost_90'], v && 2); d.debt.overdue_pct = v && 20; }, { 'Khách mới 90 ngày': 'success', 'Khách rời bỏ 90 ngày': 'danger', 'Nợ quá hạn': 'warning' }],
            ['#/', 'get_overview', (d, v) => hai(d.aging_total, ['d31_60', 'd61_90', 'd90p'], v), { 'Nợ quá 30 ngày': 'danger' }],
            ['#/dulich', 'get_tourism_dashboard', (d, v) => { d.quiet_regulars = v ? [{ customer: A, customer_name: A, days_since: 30, avg_cycle: 7 }] : []; }, { 'Khách quen im ắng': 'warning' }],
            ['#/ql-alert?k=npp', 'action_center', (d, v) => d.rows.forEach((r) => { r.risk_value = v; }), { 'Tổng giá trị rủi ro': 'danger' }],
        ]) {
            const ra = [], ten = Object.keys(o);
            for (const v of [5e6, 0]) { const p = await w.mo(h, sua(fn, (d) => f(d, v))); ra.push(await Promise.all(ten.map((t) => mauO(p, t)))); await p.context().close(); }
            T.same(`${h}, ${ten.join(', ')}: có số thì tô, bằng 0 thì thôi`, ra, [Object.values(o), ten.map(() => '')]);
        }
        // Dòng trong thẻ và ô bảng: cùng luật
        const dong = (p, o, ten) => p.locator(o).evaluateAll((l, t) => t.map((x) => /--kd-(\w+)/.exec(l.find((e) => e.textContent.trim().startsWith(x)).querySelector('[style*="--kd-"]')?.getAttribute('style') || '')?.[1] || ''), ten);
        for (const [h, fn, f, sel, o] of [
            ['#/', 'get_governance', (d, v) => { hai(d.debt, ['overdue', 'over_90', 'no_buy_amount'], v); d.debt.no_buy_count = v && 2; }, '#kd-gov-body .kd-gov-row', { 'Quá hạn': 'warning', 'Quá hạn >90 ngày': 'danger', 'Còn nợ nhưng đã ngừng mua': 'danger' }],
            ['#/', 'get_business_report', (d, v) => d.channels.forEach((c) => { c.returns = -v; c.return_rate_pct = v && 0.4; }), '.kd-mini-panel .kd-mini-row', { 'Trả về': 'danger', 'Tỷ lệ trả': 'warning' }],
            [`#/ql-khach?k=npp&c=${E(A)}`, 'customer_detail', (d, v) => { d.finance.debt = 5e6; hai(d.finance.buckets, Object.keys(d.finance.buckets), v); }, '.kd-card:has(> h3:text-is("Tuổi nợ")) tr', { 'Trong hạn': 'success', '1–30 ngày': '', '61–90 ngày': '', '> 90 ngày': 'danger' }],
            ['#/ql-alert?k=npp', 'action_center', (d, v) => d.rows.forEach((r) => { r.risk_value = v; }), '#kd-ac-body td[data-label="Giá trị rủi ro"]', { '': 'danger' }],
        ]) {
            const ra = [], ten = Object.keys(o);
            for (const v of [5e6, 0]) { const p = await w.mo(h, sua(fn, (d) => f(d, v))); ra.push(await dong(p, sel, ten)); await p.context().close(); }
            T.same(`${h}, ${sel.split(' ').pop()} ${ten.join(', ')}: có số thì tô, bằng 0 thì thôi`, ra, [Object.values(o), ten.map(() => '')]);
        }
        const doi = [];
        for (const n of [2, -3, 0]) { const p = await w.mo('#/', sua('get_governance', (d) => { d.health.net_90 = n; })); doi.push(await chu(p, '#kd-gov-body .kd-stat-tile:nth-child(3) .kd-stat-sub')); await p.context().close(); }
        T.same('Giám sát: khách mới trừ khách rời bỏ, nói thành câu', doi, ['mới trừ rời bỏ: +2 khách', 'mới trừ rời bỏ: -3 khách', 'mới trừ rời bỏ: 0 khách']);

        // Kênh bán vài thùng một tháng: trục số thùng không lặp "0 0 1 1"
        const le = (l) => l.forEach((m, i) => { m.qty = i % 2; }), truc = {};
        for (const [h, fn, f, id] of [['#/ql-ov?k=npp', 'overview', (d) => le(d.monthly), 'kd-ql-trend'], [`#/ql-khach?k=npp&c=${E(A)}`, 'customer_detail', (d) => le(d.sales.monthly), 'kd-d-trend'], [`#/ql-khach?k=mt&c=${E(D)}`, '', null, 'kd-ot-trend']]) {
            const p = await w.mo(h, fn ? sua(fn, f) : { chan: haiSieuThi });
            if (!fn) await T.bam(p, '.kd-ot-drill');
            truc[id] = await p.evaluate((i) => window.Chart.getChart(i).scales.y1.ticks.map((t) => t.label), id);
            await p.context().close();
        }
        T.same('trục số thùng: không số nào lặp lại', truc, Object.fromEntries(Object.keys(truc).map((k) => [k, ['0', '1']])));
    },

    /** Điện thoại hẹp: tên dài thì xuống dòng, không bị cắt mất đuôi. */
    async ten() {
        const DAI = 'Công ty thử nghiệm có tên rất dài ở tận cuối huyện xa nhất', cat = {};
        for (const [h, fn, f, o] of [
            ['#/', 'get_action_queues', (d) => d.queues.forEach((q) => q.items.forEach((x) => { x.customer_name = DAI; })), '#kd-ov-queues .kd-queue-row > *'],
            ['#/tet', 'get_tet_business', (d) => d.products.forEach((x) => { x.item_name = DAI; }), '#kd-tb-body .kd-donut-name'],
            // bảng mã tăng, giảm lúc không có số hệ thống cũ
            [`#/ql-khach?k=npp&c=${E(A)}`, 'customer_detail', (d) => { delete d.history; d.products.forEach((x, i) => { x.item_name = DAI; x.delta = i % 2 ? 9e6 : -9e6; }); }, '#kd-view .kd-text-sm > span:first-child'],
            ['#/ql-sp?k=npp', 'products', (d) => { delete d.history; Object.values(d.movers).flat().forEach((x) => { x.item_name = DAI; }); }, ':is(#kd-sp-up, #kd-sp-down) .kd-text-sm > span:first-child'],
            // … và lúc có
            [`#/ql-khach?k=npp&c=${E(A)}&`, 'customer_detail', (d) => d.products.forEach((x, i) => { x.item_name = DAI; x.delta = i % 2 ? 9e6 : -9e6; }), '#kd-view .kd-old-mover > span:first-child'],
            ['#/ql-sp?k=npp&', 'products', (d) => Object.values(d.movers).flat().forEach((x) => { x.item_name = DAI; }), ':is(#kd-sp-up, #kd-sp-down) .kd-old-mover > span:first-child'],
        ]) {
            const p = await w.mo(h, { dt: true, rong: 360, ...sua(fn, f) });
            cat[h] = await p.locator(o).evaluateAll((l, t) => [l.some((e) => e.innerText.includes(t)), l.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2).length], DAI);
            await T.sach(p, `${h.split('?')[0]} 360, tên dài`);
            await p.context().close();
        }
        T.same('360: hàng đợi, chú giải biểu đồ tròn, bảng mã tăng giảm: có tên dài, không ô nào bị cắt', Object.values(cat), Array(6).fill([true, 0]));
    },

    /** Ba chỗ nói về độ phủ nhóm hàng ra ba số khác nhau vì đếm ba khoảng khác nhau: chỗ nào cũng ghi khoảng của mình. */
    async phu() {
        const npp = await w.mo('#/npp'), a = await w.mo(`#/khach/${E(A)}`), q = await w.mo(`#/ql-khach?k=npp&c=${E(A)}`);
        const nhom = async () => (await khoi(q, 'Độ phủ danh mục').locator('p').first().innerText()).trim();
        T.same('Kênh NPP: trong 90 ngày', [/^Trong \d+ NPP có mua 90 ngày qua · \d+ NPP chưa đủ$/.test((await oSo(npp, 'Mua từ 3 nhóm hàng trở lên'))[1]), await khoi(npp, 'Mua chưa đủ 3 nhóm hàng trong 90 ngày').count(),
            /% có mua trong 90 ngày qua · tháng này: \d+$/.test((await oSo(npp, 'NPP còn mua hàng'))[1])], [true, 1, true]);
        const vang = await w.mo('#/npp', sua('get_npp_dashboard', (d) => { Object.assign(d.sku_mix, { du_nhom_pct: null, buyers: 0, short: 0, thieu: [] }); }));
        T.same('… chưa NPP nào mua thì nói vậy, không phải "0 NPP chưa đủ"', await oSo(vang, 'Mua từ 3 nhóm hàng trở lên'), ['—', 'Chưa NPP nào mua trong 90 ngày qua']);
        await vang.context().close();
        T.same('trang Khách: trong 12 tháng', await khoi(a, 'Cơ cấu nhóm hàng (đã mua trong 12 tháng)').count(), 1);
        const cuoi = async (f) => { const p = await w.mo(`#/khach/${E(A)}`, sua('get_customer_detail', f)), r = (await dongBang(khoi(p, 'Cơ cấu nhóm hàng'))).at(-1); await p.context().close(); return [r['Nhóm hàng'], r['Doanh số'], r['%']]; };
        T.same('trang Khách: nhiều nhóm hơn bảng chứa được thì có dòng "Khác", đủ nhóm thì không', [await cuoi((d) => { d.mix_rest = { count: 2, amount: 3e6, pct: 4.2 }; }), (await cuoi(() => {}))[0].startsWith('Khác')], [['Khác (2 nhóm)', '3,0 tr', '4,2%'], false]);
        const am = async (amount) => { const p = await w.mo('#/', sua('get_overview', (d) => { d.mix_rest = { count: 2, amount }; })), c = p.locator('#kd-ov-mix-note'), ra = await c.isVisible() ? sq(await c.innerText()) : ''; await p.context().close(); return ra; };
        T.same('Tổng quan: nhóm hàng trả về nhiều hơn bán ra không vẽ được trên biểu đồ tròn thì nói ra; lẻ vài hào thì thôi', [await am(-3e6), await am(-0.4)], ['Không vẽ 2 nhóm hàng còn lại: trả về nhiều hơn bán ra, cộng lại -3,0 tr.', '']);
        const mot = [/^\d+\/\d+ nhóm hàng kênh bán 12 tháng qua$/.test((await oSo(q, 'Độ đa dạng'))[1]), await nhom()];
        await T.chonO(q, '#kd-d-period', '3');
        T.same('Chi tiết khách: theo kỳ đang chọn, trên số nhóm kênh bán 12 tháng qua', [...mot, await nhom()], [true,
            'Nhóm hàng đã mua trong 12 tháng, trên số nhóm hàng kênh bán 12 tháng qua. Không tính nhóm kênh đã ngừng bán: Hộp.', 'Nhóm hàng đã mua trong 3 tháng, trên số nhóm hàng kênh bán 12 tháng qua.']);
        for (const p of [npp, a, q]) await p.context().close();
    },

    /** Kinh doanh chung: năm tài chính T5/2026–T4/2027, hôm nay 24/12/2026. */
    async luyke() {
        const p = await w.mo('#/', sua('get_business_report', (d) => { d.months[1].returns = -300_000; })), d = await w.api('pkd.api.report.get_business_report', { fiscal_year: '' });
        const cum = await bieuDo(p, 'kd-bc-cum'), io = await bieuDo(p, 'kd-bc-inout'), trong = (l) => l.map((v) => (v == null ? 1 : 0)).join(''), DUNG = '000000001111';
        T.same('luỹ kế, bán ra, trả về: dừng ở tháng này, tháng chưa tới để trống', [cum.sets[0].data, io.sets[0].data, io.sets[1].data].map(trong), [DUNG, DUNG, DUNG]);
        T.same('đường năm trước đủ 12 tháng', trong(cum.sets[1].data), '0'.repeat(12));
        for (const id of ['kd-bc-ch-gross', 'kd-bc-ch-returns']) T.same(`${id}, từng kênh theo tháng: tháng chưa tới cũng để trống`, (await bieuDo(p, id)).sets.map((s) => trong(s.data)), Array(5).fill(DUNG));
        T.same('trả về dưới nửa triệu: ghi 0, không ghi "-0"', [Object.is(io.sets[1].data[1], 0), await p.locator('#kd-bc-body .kd-month-tile').evaluateAll((l) => l.filter((e) => /-0$/.test(e.innerText.trim())).length)], [true, 0]);
        await p.context().close();
        const q = await w.mo('#/'), luy = await bieuDo(q, 'kd-bc-cum');
        T.same('điểm cuối của luỹ kế = ô Doanh số thực bán', [luy.sets[0].data[7], await q.locator('#kd-bc-body .kd-stat-tile').nth(2).locator('.kd-stat-value').innerText()], [Math.round(d.totals.net / 1e6), so(d.totals.net / 1e6)]);
        T.check('tiêu đề khối kênh không đếm sai số kênh', (await chu(q, '#kd-bc-body')).includes('luôn đủ các kênh') && d.channels.length === 5, d.channels.length);
        const o = (p_, khung) => p_.locator(`${khung} .kd-month-tile`).evaluateAll((l) => l.map((e) => [e.querySelector('.kd-month-label').innerText.trim(), e.querySelector('.kd-month-value').innerText.trim(), e.title]).filter(([t]) => /^T[1-4]\/27$/.test(t))), CHUA = [1, 2, 3, 4].map((t) => [`T${t}/27`, '—']);
        T.same('ô tháng chưa tới: "—", không phải 0', await o(q, '#kd-bc-body'), [...CHUA, ...CHUA].map((x) => [...x, 'Chưa tới tháng này']));
        await q.context().close();
        const t = await w.mo('#/tet'), cu = await w.mo('#/tet', sua('get_tet_business', (x) => { delete x.asof; }));
        T.same('màn Tết, ô tháng chưa tới: "—"; máy chủ bản cũ chưa gửi hôm nay thì như trước', [(await o(t, '#kd-tb-body')).map((x) => x.slice(0, 2)), (await o(cu, '#kd-tb-body')).map((x) => x[1])], [CHUA, ['0', '0', '0', '0']]);
        await t.context().close(); await cu.context().close();
    },

    /** Chỉ tiêu: tháng chưa tới chưa có gì để chấm. */
    async chitieu() {
        const p = await w.mo('#/chitieu'), mau = (x) => `kd-cell-${x.attainment_pct >= x.pace_pct ? 'green' : x.attainment_pct >= x.pace_pct * 0.8 ? 'amber' : 'red'}`;
        const o = (t, k) => p.$eval(`.kd-matrix-cell[data-thang="${t}"][data-kenh="${k}"]`, (e) => [...[...e.children].slice(0, 3).map((x) => x.innerText.replace(/\s+/g, ' ').trim()), e.querySelector('.kd-cell-light').className.split(' ')[1]]);
        const co = (await w.api('pkd.api.targets.get_target_attainment', { nam: 2026 })).matrix.filter((x) => x.target != null), thay = [];
        for (const x of co) thay.push(await o(x.thang, x.kenh));
        T.same('tháng đã qua, tháng này: chấm phần trăm như cũ', [thay, co.length], [co.map((x) => [tien(x.target), `Thực bán ${tien(x.actual)}`, phanTram(x.attainment_pct, 0), mau(x)]), 6]);
        await T.chonO(p, '#kd-tg-year', '2027');
        T.same('tháng chưa tới: "chưa tới", không phải 0% xanh', [await o(1, 'npp'), await o(1, 'mt'), (await o(2, 'mt'))[0]], [['70 tr', 'Thực bán —', 'chưa tới', 'kd-cell-empty'], ['40 tr', 'Thực bán —', 'chưa tới', 'kd-cell-empty'], '+ nhập']);
        await T.sach(p, 'Chỉ tiêu 2027');
        await p.context().close();
    },

    /** Màn Tết đầu năm tài chính: chưa bán hàng Tết, chưa mở cửa sổ mùa. */
    async tet() {
        const he = await T.mayChu({ ngay: '2026-06-10' }), NGUOC = /(\d\d)\/(\d\d)\/(\d{4})\D{1,12}(\d\d)\/(\d\d)\/(\d{4})/g;
        const nguoc = async (p) => [...(await chu(p, '#kd-view')).matchAll(NGUOC)].filter((m) => `${m[3]}${m[2]}${m[1]}` > `${m[6]}${m[5]}${m[4]}`).map((m) => m[0]);
        for (const dt of [false, true]) {
            const p = await he.mo('#/tet', { dt }), o = dt ? 390 : 1280;
            T.same(`${o}: không khoảng ngày nào có ngày đầu sau ngày cuối`, await nguoc(p), []);
            T.same(`${o}: màn trống thì nói vì sao, có nút xem mùa trước`, [/Chưa có hoá đơn hàng Tết nào trong năm tài chính 2026-2027 \(01\/05\/2026 → 30\/04\/2027\)\. Xem mùa Tết 2026/.test(await chu(p, '#kd-tb-body .kd-tet-note')),
                (await chu(p, '#kd-tet-body')).includes('Cửa sổ mở ngày 09/09/2026; từ hôm đó bảng này cộng doanh số từng khách')], [true, true]);
            T.check(`${o}: còn bao nhiêu ngày tới ngày mở cửa sổ`, (await chu(p, '#kd-tet-body')).includes('(còn 91 ngày)'), await chu(p, '#kd-tet-body .kd-tet-note'));
            await T.sach(p, `Tết 10/06/2026, ${o}`);
            await T.bam(p, '[data-tet-year]');
            T.same(`${o}: bấm nút thì cả hai khối sang mùa trước, ô chọn đổi theo`, [await p.$eval('#kd-tet-year', (e) => [e.value, e.selectedOptions[0].text]), (await chu(p, '#kd-tb-body')).startsWith('Hàng Tết trong năm tài chính 2025-2026'),
                (await chu(p, '#kd-tet-body')).startsWith('Mùa Tết 2026'), await p.locator('[data-tet-year]').count(), await nguoc(p)], [['2026', 'Tết 2026'], true, true, 0, []]);
            await T.sach(p, `Tết 2026 mở từ nút, ${o}`);
            await p.context().close();
        }
        // Cửa sổ dài hơn chỉ đáng gợi ý khi nó đã mở. Hôm nay còn 241 ngày tới mùng 1, cửa sổ dài nhất chọn được là 180 ngày.
        // Bỏ các mùa trước khỏi biểu đồ thì khung biểu đồ cũng phải nói vì sao trống.
        const loi = async (f = () => {}) => {
            const q = await he.mo('#/tet', sua('get_tet_dashboard', (d) => { d.series = d.series.filter((s) => s.is_current); f(d); }));
            await T.chonO(q, '#kd-tet-ig', 'Hàng truyền thống');
            const ghi = await chuCua(q.locator('#kd-tet-body .kd-tet-note')), bieu = await chuCua(q.locator('#kd-tet-body .kd-empty'));
            const nut = await q.locator('[data-tet-window]').count();
            await q.context().close();
            return [/nên số mùa này đang là 0\. ?(.*)$/.exec(ghi.find((x) => x.startsWith('⏳')))?.[1], nut, /Mùa này chưa vào cửa sổ tính.*$/.exec(bieu.join(' '))?.[0], ghi.some((x) => /Đã bán [\d,]+ (?:tr|tỷ).* TRƯỚC cửa sổ/.test(x))];
        };
        T.same('còn 241 ngày: không bảo chọn cửa sổ dài hơn, không nút mở rộng; nói ngày cửa sổ dài nhất mở', await loi(), ['Cửa sổ dài nhất, 180 ngày, đến 10/08/2026 mới mở.', 0, 'Mùa này chưa vào cửa sổ tính.', true]);
        T.same('còn 170 ngày: cửa sổ 180 ngày đã mở thì gợi ý, có nút mở rộng', await loi((d) => { d.cards.days_to_tet = 170; }), ['Chọn Cửa sổ dài hơn để tính từ sớm hơn.', 1, 'Mùa này chưa vào cửa sổ tính — chọn Cửa sổ dài hơn.', true]);
        T.same('đang chọn cửa sổ dài nhất mà vẫn chưa mở: không câu gợi ý nào', (await loi((d) => { d.window_days = 180; })).slice(0, 2), ['', 0]);

        const p = await w.mo('#/tet');
        const haiKhoi = async () => [(await oSo(p, 'NPP đã lên đơn')).length > 0, (await p.locator('#kd-tet-body .kd-kpi-label', { hasText: 'NPP đã lên đơn' }).innerText()).toLowerCase(), (await p.locator('#kd-tet-body h3', { hasText: 'Chuỗi MT trong cửa sổ Tết' }).innerText()).split(' — ')[0]];
        const moi = await haiKhoi();
        await T.chonO(p, '#kd-tet-ig', 'Hàng truyền thống');
        T.same('lọc một nhóm hàng: hai khối đếm khách mua mọi hàng thì ghi "(mọi hàng)"', [moi, await haiKhoi()], [[true, 'npp đã lên đơn', 'Chuỗi MT trong cửa sổ Tết'], [true, 'npp đã lên đơn (mọi hàng)', 'Chuỗi MT trong cửa sổ Tết (mọi hàng)']]);
        await T.chonO(p, '#kd-tet-ig', '');
        const mung1 = await w.mo('#/tet', sua('get_tet_dashboard', (d) => { Object.assign(d.cards, { days_to_tet: 0, off_today: 0 }); })), tq = await w.mo('#/', sua('get_overview', (d) => { Object.assign(d.tet, { days_to_tet: 0, in_window: true }); }));
        T.same('đúng mùng 1: "Hôm nay", không phải "Đã qua" hay "còn 0 ngày"', [(await oSo(mung1, 'Còn đến Tết 2027'))[0], await chu(tq, '#kd-ov-tet')], ['Hôm nay', '🧧 Mùa Tết 2027 — hôm nay mùng 1. Xem theo dõi Tết →']);
        const luyKe = async (q) => (await q.locator('#kd-tet-body .kd-kpi-label', { hasText: 'Luỹ kế mùa này' }).innerText()).toLowerCase(), cuaSo = (await w.api('pkd.api.tet.get_tet_dashboard')).window_days;
        T.same('luỹ kế mùa này ghi đến ngày nào bằng lời', [await luyKe(p), await luyKe(mung1)], ['luỹ kế mùa này (đến hôm nay)', 'luỹ kế mùa này (đến mùng 1)']);
        T.same('biểu đồ luỹ kế: trục là số ngày trước mùng 1, chú giải nói thành câu', await p.evaluate(() => {
            const g = window.Chart.getChart('kd-tet-chart'), n = g.data.labels.length - 1, cau = (i) => g.options.plugins.tooltip.callbacks.title([{ dataIndex: i }]);
            return [g.data.labels[0], g.data.labels[n - 1], g.data.labels[n], cau(0), cau(n), g.options.scales.x.title.text];
        }), [cuaSo, 1, 'Mùng 1', `Trước mùng 1 Tết ${cuaSo} ngày`, 'Mùng 1 Tết', 'Số ngày trước mùng 1 Tết']);
        await mung1.context().close(); await tq.context().close();
        T.same('đang giữa mùa: không câu "chưa có", không nút', [await p.locator('[data-tet-year]').count(), /Chưa có hoá đơn hàng Tết nào|Cửa sổ mở ngày/.test(await chu(p, '#kd-view'))], [0, false]);
        await p.context().close();
    },

    /** Khám phá: xem theo chiều nào thì cộng các dòng cũng ra cùng một tổng. */
    async khampha() {
        const p = await w.mo('#/khampha'), so_ = (s) => Number(s.replace(/[^\d-]/g, ''));
        await p.selectOption('#kd-ex-preset', 'custom');
        await p.fill('#kd-ex-from', '2026-05-01'); await p.fill('#kd-ex-to', '2026-12-24');
        const tong = {}, dong = {};
        for (const [chieu, nhan] of [['channel', 'Kênh'], ['customer', 'Khách hàng'], ['item', 'Mặt hàng'], ['item_group', 'Nhóm hàng'], ['month', 'Tháng'], ['territory', 'Tỉnh/Khu vực']]) {
            await p.selectOption('#kd-ex-dim', chieu); await p.selectOption('#kd-ex-measure', 'boxes');   // thùng: bảng ghi đủ số, không rút gọn
            await T.bam(p, '#kd-ex-run');
            const l = await dongBang(p.locator('#kd-ex-result'));
            dong[chieu] = l.map((r) => r[nhan]); tong[chieu] = l.reduce((s, r) => s + so_(r['Thùng']), 0);
        }
        const doi = tong.customer, lech = Object.entries(tong).filter(([, v]) => Math.abs(v - doi) > 15);   // mỗi dòng làm tròn tới 1 thùng
        T.check('theo Tháng: tháng viết như mọi màn khác', dong.month.length > 5 && dong.month.every((x) => /^T\d{1,2}\/2026$/.test(x)), dong.month);
        T.same('theo Kênh có dòng "Khác"; mọi chiều cộng lại bằng nhau', [dong.channel.includes('Khác'), doi > 1000, lech], [true, true, []]);
        await T.sach(p, 'Khám phá theo tỉnh');
        await p.context().close();

        // Bảng bị cắt, có khách chỉ mua kỳ trước. Máy chủ chỉ đưa về 5 dòng.
        const du = { dimension: 'customer', date_from: '2026-11-01', date_to: '2026-12-24', compare: 'prev' }, d = await w.api('pkd.api.explore.get_revenue_breakdown', du);
        const mat = d.rows.filter((r) => !r.value && r.prev_value > 0), tong2 = [d.meta.total, d.meta.prev_total].map(tien);
        for (const dt of [false, true]) {
            const o = dt ? 390 : 1280, q = await w.mo('#/khampha', { dt, chan: (ten, a) => (ten === 'get_revenue_breakdown' && a.fmt === 'json' ? w.api(a.cmd, { ...a, limit: 5 }) : undefined) });
            await q.selectOption('#kd-ex-preset', 'custom');
            await q.fill('#kd-ex-from', du.date_from); await q.fill('#kd-ex-to', du.date_to);
            await q.selectOption('#kd-ex-dim', 'customer'); await q.selectOption('#kd-ex-compare', 'prev');
            await T.bam(q, '#kd-ex-run');
            T.same(`${o}: bảng bị cắt thì nói còn bao nhiêu dòng, ghi tổng của mọi dòng`, [await q.locator('#kd-ex-result h3').innerText(), await chuCua(q.locator('#kd-ex-result p')), (await dongBang(q.locator('#kd-ex-result'))).length],
                [`Kết quả (5 dòng đầu trong ${d.meta.count}, tải CSV để có đủ)`, ['01/11/2026 – 24/12/2026 · mọi kênh · mọi nhóm hàng · so với 01/09/2026 – 24/10/2026', `Tổng: ${tong2[0]} · kỳ so sánh: ${tong2[1]}`], 5]);
            const [tep] = await Promise.all([q.waitForEvent('download'), q.click('#kd-ex-csv')]), chuTep = fs.readFileSync(await tep.path(), 'utf8');
            T.same(`${o}: tệp CSV có đủ mọi dòng`, chuTep.trim().split('\n').length, d.meta.count + 1);
            await T.sach(q, `Khám phá, bảng bị cắt ${o}`);
            await q.context().close();
        }
        const q = await w.mo('#/khampha', sua('get_revenue_breakdown', (x) => { if (x.meta?.compare) { x.rows = mat; x.meta.count = mat.length; } else { delete x.meta?.count; delete x.meta?.total; } }));
        T.same('máy chủ bản cũ, chưa có tổng: vẫn ghi số dòng, không có câu tổng', [/^Kết quả \(\d+\)$/.test(await q.locator('#kd-ex-result h3').innerText()), await q.locator('#kd-ex-result p', { hasText: 'Tổng' }).count()], [true, 0]);
        await q.selectOption('#kd-ex-compare', 'prev');
        await T.bam(q, '#kd-ex-run');
        T.same('khách chỉ mua kỳ trước: có trong bảng, không vẽ cột 0 trên biểu đồ', [mat.length > 0, (await dongBang(q.locator('#kd-ex-result'))).length, await q.locator('#kd-ex-chart-card').isVisible()], [true, mat.length, false]);
        await q.context().close();

        // Đổi bộ lọc mà chưa chạy lại: bảng mờ đi, có câu nói rõ. Tải CSV lúc đó thì bảng chạy lại, để bảng và tệp là một.
        for (const dt of [false, true]) {
            const r = await w.mo('#/khampha', { dt }), o = dt ? 390 : 1280, CU = '01/12/2026 – 24/12/2026 · mọi kênh · mọi nhóm hàng', MOI = '01/12/2026 – 24/12/2026 · kênh MT · mọi nhóm hàng';
            const xem = async () => [await r.isVisible('#kd-ex-stale'), await r.$eval('#kd-ex-result', (e) => e.style.opacity), sq(await r.locator('#kd-ex-result p').first().innerText())], thay = [await xem()];
            for (const v of ['mt', '', 'mt']) { await r.selectOption('#kd-ex-channel', v); thay.push(await xem()); }
            await T.sach(r, `Khám phá, bộ lọc vừa đổi ${o}`);
            const [tep] = await Promise.all([r.waitForEvent('download'), r.click('#kd-ex-csv')]), dongTep = fs.readFileSync(await tep.path(), 'utf8').trim().split('\n').length - 1;
            await T.yen(r);
            T.same(`${o}: đổi bộ lọc: bảng cũ mờ đi và nói rõ; đổi lại như cũ thì thôi; tải CSV thì bảng tính lại`, [...thay, await xem(), (await dongBang(r.locator('#kd-ex-result'))).length], [[false, '', CU], [true, '0.4', CU], [false, '', CU], [true, '0.4', CU], [false, '', MOI], dongTep]);
            await r.context().close();
        }
        let goiNguoc = 0;
        const n = await w.mo('#/khampha', { chan: (ten, a) => { if (ten === 'get_revenue_breakdown' && a.date_from > a.date_to) goiNguoc++; } });
        await n.selectOption('#kd-ex-preset', 'custom'); await n.fill('#kd-ex-from', '2026-12-24'); await n.fill('#kd-ex-to', '2026-12-01');
        const bao = [];
        for (const nut of ['#kd-ex-run', '#kd-ex-csv']) { await T.bam(n, nut); bao.push(await n.locator('#kd-toast-mount').innerText()); }
        T.same('ngày bắt đầu sau ngày kết thúc: nói ra, không gọi máy chủ', [bao.map((x) => x.includes('Khoảng ngày bị ngược: ngày bắt đầu sau ngày kết thúc')), goiNguoc], [[true, true], 0]);
        await n.context().close();
    },

    /** Số sát ngưỡng đổi đơn vị; phần trăm âm rất nhỏ. */
    async lamtron() {
        const p = await w.mo('#/them'), DOI = { 0: '0 ₫', 999999: '999.999 ₫', 1000000: '1,0 tr', 9940000: '9,9 tr', 9960000: '10 tr', 10000000: '10 tr', 999400000: '999 tr', 999600000: '1,0 tỷ', 1000000000: '1,0 tỷ', 9960000000: '10 tỷ', 123400000000: '123 tỷ',
            '-999600000': '-1,0 tỷ', '-9960000': '-10 tr', '-0.4': '0 ₫', '999999.6': '1,0 tr' };
        const ra = await p.evaluate(async (l) => { const m = await import(document.querySelector('script[type=module]').src.replace('shell.js', 'lib/format.js')); return l.map((n) => [m.formatVNDShort(Number(n)), m.formatCurrency(1234567)]); }, Object.keys(DOI));
        T.same('tiền rút gọn: làm tròn rồi mới chọn đơn vị ("1,0 tỷ", không phải "1000 tr"; "10 tr", không phải "10,0 tr")', ra.map(([x]) => sq(x)), Object.values(DOI));
        T.check('số và đơn vị nối bằng dấu cách không ngắt dòng', ra.every(([x, y]) => /^[\d.,-]+\u00a0(?:₫|tr|tỷ)$/.test(x) && y === '1.234.567\u00a0₫'), ra);
        await p.context().close();

        const AM = -0.3, thay = [];
        const xem = async (h, fn, f, doc) => { const q = await w.mo(h, sua(fn, f)); thay.push([h, ...await doc(q)]); await q.context().close(); };
        await xem('#/', 'get_overview', (d) => { d.total.attainment_pct = AM; d.channels.forEach((c) => { c.attainment_pct = AM; }); }, async (q) => [(await oSo(q, '% Đạt chỉ tiêu'))[0].split(' ')[0], ...new Set(await chuCua(q.locator('#kd-ov-channels .kd-dash-sub', { hasText: 'đạt' })))]);
        await xem('#/chitieu', 'get_target_attainment', (d) => d.matrix.forEach((x) => { if (x.attainment_pct != null) Object.assign(x, { attainment_pct: AM, pace_pct: 50, actual: -1e6 }); }), async (q) => [...new Set(await chuCua(q.locator('.kd-cell-light:not(.kd-cell-empty)')))]);
        await xem('#/ql-target?k=npp', 'targets', (d) => { d.rows.forEach((r) => { Object.assign(r, { target: 1e9, revenue: -3e6, attainment_pct: AM }); }); d.totals.revenue = -3e6; }, async (q) => [(await oSo(q, '% hoàn thành'))[0], ...new Set((await dongBang(q.locator('#kd-tg2-table'))).map((r) => r['% đạt']))]);
        await xem(`#/ql-khach?k=npp&c=${E(A)}`, 'customer_detail', (d) => { Object.assign(d.target, { attainment_pct: AM, monthly_target: 1e9 }); }, async (q) => [(await oSo(q, 'Mục tiêu'))[0]]);
        T.same('trả về nhiều hơn bán ra một chút: "0%", không phải "-0%"', thay, [['#/', '0%', 'đạt 0%'], ['#/chitieu', '0%'], ['#/ql-target?k=npp', '0%', '0%'], [`#/ql-khach?k=npp&c=${E(A)}`, '0%']]);
    },

    /** Kênh chưa chọn nhóm khách trong PKD Settings: máy chủ trả chuỗi 12 tháng rỗng. */
    async trong() {
        for (const [h, fn, id] of [['#/npp', 'get_npp_dashboard', 'kd-npp-12m'], ['#/dulich', 'get_tourism_dashboard', 'kd-dl-12m']]) {
            const p = await w.mo(h, sua(fn, (d) => { d.series_12m = []; })), the = khoi(p, 'Doanh số 12 tháng');
            T.same(`${h}: thẻ biểu đồ nói vì sao trống`, [await p.locator(`#${id}`).count(), await chuCua(the.locator('.kd-empty'))], [0, ['📭 Chưa có dữ liệu Kênh này chưa chọn nhóm khách. Nhờ quản trị chọn ở trang PKD Settings.']]);
            await T.sach(p, `${h}, kênh chưa có nhóm khách`);
            await p.context().close();
        }
        // Độ phủ sản phẩm: bảng trống vì chưa bán gì khác với bảng trống vì đã phủ hết
        const nhom = (buyers) => [{ item_group: 'Hàng Tết', revenue: 1e6, qty: 1, buyers, total_npp: 2, coverage_pct: 50 }], cau = [];
        for (const [groups, partial] of [[[], false], [nhom(null), true], [nhom(2), false], [nhom(2), true]]) {
            const p = await w.mo('#/ql-sp?k=npp', sua('products', (d) => { d.coverage = []; d.groups = groups; d.history.partial = partial; }));
            cau.push(await chu(p, '#kd-sp-coverage'));
            await p.context().close();
        }
        T.same('Phân tích sản phẩm, bảng độ phủ trống: nói đúng vì sao', cau, ['Kỳ này kênh chưa bán mã nào.', 'Kỳ này kênh chưa có hoá đơn trên ERPNext nên chưa tính được độ phủ.', 'Mọi SKU đã phủ toàn bộ NPP 🎉', 'Mọi SKU đã phủ toàn bộ NPP 🎉']);
        // Kênh cả năm chưa bán gì: khách chưa mua không được khen là đã mua đủ
        const p = await w.mo(`#/ql-khach?k=npp&c=${E(A)}`, sua('customer_detail', (d) => { Object.assign(d.item_groups, { by_group: [], coverage_pct: 0, bought: 0, total_groups: 0, not_bought: [], stopped: [] }); d.products_not_bought = []; }));
        T.same('Chi tiết khách, kênh 12 tháng qua chưa bán gì', [await chu(p, '#kd-d-body .kd-kpi-value.kd-mt-2'), (await chuCua(khoi(p, 'Độ phủ danh mục').locator('p'))).at(-1), await chuCua(khoi(p, 'Mã hàng CHƯA nhập').locator('p'))],
            ['— (0/0 nhóm)', '12 tháng qua kênh chưa bán nhóm hàng nào.', ['12 tháng qua kênh chưa bán mã nào.']]);
        await p.context().close();
        const tb = await w.mo('#/trungbay', sua('get_display_summary', (d) => { d.available = false; }));
        T.same('Trưng bày, máy chủ chưa cài Salep: nói đúng lý do', await chu(tb, '#kd-tb-body .kd-empty'), '🧩 Chưa có dữ liệu trưng bày Hệ thống này chưa cài phần mềm trưng bày (Salep). Nhờ quản trị cài giúp.');
        await tb.context().close();
    },

    /** Biểu đồ tròn: Chart.js vẽ số âm thành một lát như thường, nên nhóm bị trả nhiều hơn bán không được đưa vào. */
    async tron() {
        const NHOM = [['Hàng Tết', -12e6], ['Hàng truyền thống', 30e6], ['Sản phẩm khác', 10e6]].map(([item_group, revenue]) => ({ item_group, revenue, qty: 0, buyers: 1, pct: 0 }));
        const xem = async (p, id) => [await bieuDo(p, id).then((b) => b && [b.labels, b.sets[0].data], () => null), sq(await p.locator(`.kd-card:has(#${id}) > .kd-text-sm`).last().innerText()), await p.locator(`#${id}`).isVisible()];
        const co = [], KQ = [[['Hàng truyền thống', 'Sản phẩm khác'], [30e6, 10e6]], 'Không vẽ nhóm Hàng Tết (-12 tr): trả về nhiều hơn bán ra.', true];
        for (const [h, fn, id, dat] of [['#/ql-ov?k=npp', 'overview', 'kd-ql-group', (d, l) => { d.by_group = l; }], [`#/ql-khach?k=npp&c=${E(A)}`, 'customer_detail', 'kd-d-group', (d, l) => { d.item_groups.by_group = l; }]]) {
            let l = NHOM;
            const p = await w.mo(h, sua(fn, (d) => dat(d, l)));
            co.push(await xem(p, id));
            const lai = async (rows) => { l = rows; await T.chonO(p, h.includes('khach') ? '#kd-d-period' : '#kd-ql-period', rows.length ? '6' : '3'); return (await xem(p, id)).slice(1); };
            T.same(`${h}: cả kỳ chỉ có hàng trả, rồi kỳ không có gì: không vẽ hình tròn rỗng, nói vì sao`, [await lai(NHOM.slice(0, 1)), await lai([])],
                [['Không vẽ nhóm Hàng Tết (-12 tr): trả về nhiều hơn bán ra.', false], ['Chưa có doanh số trong kỳ.', false]]);
            await T.sach(p, `${h}: biểu đồ tròn`);
            await p.context().close();
        }
        T.same('Cơ cấu nhóm hàng ở hai màn quản lý kênh: nhóm âm không thành lát, ghi ra ở dưới', co, [KQ, KQ]);
        const p = await w.mo('#/', sua('get_business_report', (d) => { d.nganh_hang.forEach((r, i) => { r.net = i ? 40e6 : -5e6; }); }));
        T.same('Tỷ trọng ngành hàng: ngành âm không thành lát', (await bieuDo(p, 'kd-bc-nganh')).sets[0].data, [0, 40e6]);
        await p.context().close();
    },

    /** Biểu đồ thanh ngang trên điện thoại: tên dài xuống dòng, thanh nào cũng có tên, không tên nào mất phần đầu. */
    async tenthanh() {
        const DAI = (i) => (i === 3 ? 'MA-THU-RAT-DAI-KHONG-CO-DAU-CACH-NAO-CA-2026' : `${i + 1}. Bánh thử truyền thống hộp giấy 400g mẫu mới, loại đặc biệt dành làm quà biếu`), dat = (l, k) => l.forEach((r, i) => { r[k] = DAI(i); });
        const nhieu = (l, n, k) => { l.splice(0, l.length, ...Array.from({ length: n }, (_, i) => ({ ...l[0], [k]: DAI(i) }))); };
        const sai = [], dem = [];
        for (const [h, fn, f, ...ids] of [
            ['#/', 'get_business_report', (d) => { nhieu(d.top_products_revenue, 10, 'item_name'); nhieu(d.top_products_qty, 10, 'item_code'); d.top_products_qty.forEach((r) => { r.old_only = false; }); }, 'kd-bc-sprev', 'kd-bc-spqty'],
            ['#/ql-ov?k=npp', 'overview', (d) => nhieu(d.customers, 10, 'customer_name'), 'kd-ql-top'],
            ['#/ql-sp?k=npp', 'products', (d) => nhieu(d.top, 10, 'item_name'), 'kd-sp-top'],
            ['#/khampha', 'get_revenue_breakdown', (d) => { nhieu(d.rows, 15, 'label'); d.rows.forEach((r) => { r.value = 5e6; }); }, 'kd-ex-chart'],
            ['#/tet', 'get_tet_business', (d) => { nhieu(d.products, 10, 'item_code'); d.products.forEach((r) => { Object.assign(r, { qty: 5, old_only: false }); }); }, 'kd-tb-qty'],
        ]) {
            const p = await w.mo(h, { dt: true, rong: 360, ...sua(fn, f) });
            if (h === '#/khampha') await T.bam(p, '#kd-ex-run');
            for (const id of ids) {
                const b = await p.evaluate((i) => {
                    const c = window.Chart.getChart(i), y = c.scales.y;
                    c.ctx.font = `11px ${window.Chart.defaults.font.family}`;
                    const nhan = y.ticks.map((t) => [].concat(t.label));
                    return { nhan, ten: c.data.labels, tran: nhan.flat().filter((s) => c.ctx.measureText(s).width > y.width - 10), cao: y.height / c.data.labels.length };
                }, id);
                dem.push(b.nhan.length);
                b.ten.forEach((t, i) => { const x = b.nhan[i] || [], lien = x.join(i === 3 ? '' : ' '); if (x.length > 2 || (lien.endsWith('…') ? !t.startsWith(lien.slice(0, -1)) || lien.length < 25 : lien !== t)) sai.push(`${id}: ${lien || '(mất tên)'}`); });
                if (b.tran.length || b.cao < 26) sai.push(`${id}: ${b.tran.length} dòng quá rộng, mỗi thanh ${b.cao.toFixed(1)}px`);
            }
            await T.sach(p, `${h} 360: tên dài trên biểu đồ`);
            await p.context().close();
        }
        T.same('360: sáu biểu đồ, thanh nào cũng có tên đọc từ đầu, tối đa hai dòng, không chồng nhau', [sai, dem], [[], [10, 10, 10, 10, 15, 10]]);
    },

    /** Mọi màn: tiền viết một kiểu, ngày viết một kiểu, không lộ tên cột, chữ lập trình. */
    async chu() {
        const MAN = ['/', '/theongay', '/lichsu', '/npp', '/mt', '/dulich', '/trungbay', '/tet', '/chitieu', '/khampha', '/npp-tt', '/them', '/congno', `/congno/${E(A)}`, `/congno/${E(C)}`, `/khach/${E(A)}`, `/khach/${E(D)}`, '/ql-ov?k=npp', '/ql-ov?k=mt', '/ql-ov?k=dulich', '/ql-sp?k=npp', '/ql-sp?k=mt',
            `/ql-khach?k=npp&c=${E(A)}`, `/ql-khach?k=mt&c=${E(D)}`, '/ql-target?k=npp', '/ql-target?k=mt', '/ql-alert?k=npp', '/ql-alert?k=mt', '/ql-debt?k=npp', '/ql-debt?k=mt', '/ql-ds?k=npp'];
        const LA = [['tiền kiểu "6,126,840đ"', /\d,\d{3}\b/], ['số dính chữ d, đ', /\d(?:đ|d)(?![\p{L}\d])/u], ['ngày kiểu máy', /\b20\d\d-\d\d-\d\d\b/], ['"-0"', /(?<![\d.,-])-0(?![\d.,-])/],
            ['chữ kỹ thuật', /\b(net_total|is_return|is_opening|docstatus|custom_\w+|roster|snapshot|trailing|coverage|sku mix|sell-(?:in|out)|run-rate|period-aligned|opening|bucket|aging|white space|cross-sell|hygiene|attribution|payment entry|sales invoice|credit limit|territory|action center|drill|fixture|app npp)\b/i],
            ['viết tắt lạ', /(?<![\p{L}\d-])(GL|FY|3T|KH thiếu|MTD|YTD|YoY|Pareto|vs|tap|TH|\d+N|12T|D-\d+|mốc D)(?![\p{L}\d])/u], ['phần trăm dấu chấm', /\d\.\d{1,2}%/],
            ['chữ của người viết phần mềm', /Error Log|\b(portal|user|server|site|bench|migrate|copy|link)\b/i]];
        const viec = [...MAN], sai = [];
        await Promise.all([0, 1, 2].map(async () => {
            while (viec.length) {
                const h = viec.shift(), p = await w.mo(`#${h}`, { chan: async (t, a, that) => (await coSieuThi(t, a, that)) ?? haiSieuThi(t, a, that) });
                if (h === '/mt') await T.bam(p, '.kd-mt-chain');
                if (h.startsWith('/ql-khach?k=mt')) await T.bam(p, '.kd-ot-drill');
                if (h.startsWith('/ql-sp')) await T.bam(p, '.kd-sp-cov-drill');
                await p.addStyleTag({ content: '* { text-transform: none !important; }' });   // nhãn viết hoa bằng CSS: đọc chữ gốc
                const dong = await p.evaluate(() => [document.getElementById('kd-view').innerText, ...[...document.querySelectorAll('#kd-view [title], #kd-view [placeholder], #kd-view option')].map((e) => `${e.title || ''} ${e.placeholder || ''} ${e.matches('option') ? e.textContent : ''}`)].join('\n').split('\n'));
                for (const [ten, mau] of LA) for (const x of dong) if (mau.test(x)) sai.push(`${decodeURIComponent(h)}: ${ten}: ${sq(x).slice(0, 90)}`);
                await p.context().close();
            }
        }));
        T.same(`${MAN.length} màn, kể cả bảng siêu thị và bảng mở thêm: chữ và số ai đọc cũng hiểu`, sai, []);
    },
};

await chay({ ten: 'ui_figures', db: process.env.BC_TEST_DB || 'pkd_test_ui_figures', cong: CONG }, async (san) => {
    T = san;
    w = await T.mayChu({});
    for (const [ten, viec] of Object.entries(NHOM)) {
        if (CHON.length && !CHON.includes(ten)) continue;
        console.log(`\n── ${ten} ──`);
        await viec();
    }
});
