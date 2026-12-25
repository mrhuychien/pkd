// Thao tác trên cổng /kd: gõ và dán số tiền, hộp nhập chỉ tiêu, máy chủ báo lỗi, nút sang trang. Trang + view thật, API thật trên MariaDB.
//
//	node tests/ui_thaotac.mjs [nhóm …]     nhóm = tien muctieu chitieu; không ghi = tất cả
//
// DB = BC_TEST_DB (mặc định pkd_test_ui_thaotac) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8224.
import { chay, cho, J, chu } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8224').split(','), CHON = process.argv.slice(2);
const A = 'NPP Thử Nghiệm A', B = 'NPP Thử Nghiệm B', C = 'NPP Thử Nghiệm C', QL = '#/ql-target?k=npp', HOP = '#kd-modal-mount';
let T, w;

const oTien = (kh) => `.kd-tg2-input[data-c="${kh}"]`, nutLuu = (kh) => `.kd-tg2-save[data-c="${kh}"]`;
const triCua = (p, sel) => p.$eval(sel, (e) => e.value);
const toast = (p) => p.evaluate(() => [...document.querySelectorAll('.kd-toast')].at(-1)?.innerText.replace(/^[✓✕⚠ℹ\s]+/, '').trim() ?? '');
/** Mục tiêu đang lưu trên máy chủ: {khách: số}. */
const dangLuu = async () => Object.fromEntries((await w.api('pkd.api.manager.targets', { channel: 'npp', months: 1 })).rows.map((r) => [r.customer, r.monthly_target]).sort());
/** Gõ như người dùng: chọn hết, gõ từng phím, rời ô. */
async function go(p, sel, v) {
    await p.locator(sel).press('Control+a');
    await p.keyboard.press('Delete');
    await p.keyboard.type(v);
    await p.keyboard.press('Tab');
}

const NHOM = {
    /** lib/money.js: mỗi cách viết một số, hoặc một lý do. */
    async tien() {
        const p = await w.mo('#/them');
        const doc = (ham, ...a) => p.evaluate(async ([h, x]) => {
            const m = await import(document.querySelector('script[type=module]').src.replace('shell.js', 'lib/money.js')), r = m[h](...x);
            return h === 'readMoney' ? r : { hits: [...r.hits].map(([k, v]) => [k, v.amount]), bad: r.bad.map((b) => [b.line, b.why]) };
        }, [ham, a]);
        const DUNG = { 15e7: ['150.000.000', '150,000,000', '150 000 000', '150\u00a0000\u00a0000', '150000000', ' 150.000.000 đ', '150.000.000 VNĐ', '₫150.000.000', '150.000.000 đồng', '150.000.000,00', '150,000,000.00',
            '150000000.00', '150 tr', '150tr', '150 triệu', '150 TRIỆU', '150000k', '0,15 tỷ', '0.15 tỷ'], 15e8: ['1,5 tỷ', '1.5 tỷ', '1.500.000.000', '1.500 tr'], 1500: ['1.500', '1,500', '1500'], 0: ['', '  ', '0', '0 đ'], 999999999999: ['999.999.999.999'] };
        const sai = [];
        for (const [n, viet] of Object.entries(DUNG)) for (const v of viet) { const r = await doc('readMoney', v); if (r.value !== Number(n) || r.why) sai.push([v, r]); }
        T.same('đọc số tiền: mọi cách viết quen dùng', sai, []);
        const HONG = { 'số âm': ['-5000000', '(150.000)', '−5 tr'], 'không phải số tiền': ['abc', 'tr', '150.000.000đ/tháng', '1 tỷ 5', '12a'],
            'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ': ['150.5', '1,5', '1.50.000', '150..000', '150000.000', '1,250 tỷ'],
            'số quá nhỏ: ghi đủ số đồng, hoặc thêm "tr", "tỷ"': ['150', '1', '999'], 'số quá lớn': ['1.000.000.000.000', '1000 tỷ'] };
        for (const [why, viet] of Object.entries(HONG)) for (const v of viet) { const r = await doc('readMoney', v); if (r.value !== null || r.why !== why) sai.push([v, r]); }
        T.same('đọc số tiền: không chắc thì nói lý do, không đoán', sai, []);
        const KH = [['KH-1', 'Đại lý Thử Một'], ['KH-2', 'Cty A, chi nhánh B'], ['KH-3', 'Trùng Tên'], ['KH-4', 'Trùng Tên'], ['KH-5', 'Siêu thị'], ['KH-6', 'Siêu thị 123'], ['KH-7', 'Đại lý Số 5']]
            .map(([customer, customer_name]) => ({ customer, customer_name }));
        const TAB = '\t', dan = (s) => doc('readPasted', s, KH);
        T.same('dán: tab, phẩy, dấu cách; tên có phẩy, có số; mã kèm tên; ô có dấu nháy', await dan([`đại lý thử một${TAB}150.000.000`, 'Cty A, chi nhánh B, 90,000,000', `KH-3${TAB}Trùng Tên${TAB}7 tr`, '',
            'Đại lý Số 5 150 000 000', `"Siêu thị 123"${TAB}1,5 tỷ`, `KH-1${TAB}150 tr`].join('\r\n')),
        { hits: [['KH-1', 15e7], ['KH-2', 9e7], ['KH-3', 7e6], ['KH-7', 15e7], ['KH-6', 15e8]], bad: [] });
        T.same('dán: dòng không chắc thì nêu số dòng và lý do', await dan(['Khách hàng\tMục tiêu', 'KH-1\t150.5', 'Khách Lạ\t5 tr', 'Trùng Tên\t5 tr', 'KH-2', 'KH-2\t0', 'KH-7\t5 tr', 'KH-7\t6 tr', 'Siêu thị 123 456 789'].join('\n')),
            { hits: [['KH-7', 5e6]], bad: [[1, 'không có khách nào tên hay mã này trong bảng'], [2, 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ'], [3, 'không có khách nào tên hay mã này trong bảng'],
                [4, 'có 2 khách cùng tên này: dùng mã khách (KH-3, KH-4)'], [5, 'không có số tiền'], [6, 'số 0: muốn bỏ mục tiêu thì sửa ngay trong bảng'], [8, 'khách này đã có ở dòng 7 với số 5.000.000'],
                [9, 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu tab']] });
        await p.context().close();
    },

    /** Quản lý kênh › Mục tiêu: dán, gõ, lưu từng khách, lưu tất cả. */
    async muctieu() {
        const p = await w.mo(QL), gui = [];
        p.on('request', (r) => { const a = new URLSearchParams(r.postData() || ''); if (/set_target/.test(a.get('cmd') || '')) gui.push(a.get('data') ? JSON.parse(a.get('data')) : [{ customer: a.get('customer'), amount: Number(a.get('amount')) }]); });
        await p.click('details summary');
        await p.fill('#kd-tg2-paste', `${A}\t150.000.000\n${B}, 90,000,000\nKhách Không Có\t5.000.000\n${C}\t150.5`);
        await T.bam(p, '#kd-tg2-apply');
        T.same('dán: ô hiện đúng số đã hiểu', [await triCua(p, oTien(A)), await triCua(p, oTien(B))], ['150.000.000', '90.000.000']);
        T.same('dán: dòng chưa điền được nêu kèm lý do', [await toast(p), await chu(p, '#kd-tg2-bad')], ['Đã điền 2 khách vào bảng, 2 dòng chưa điền được — kiểm tra rồi "Lưu tất cả"',
            `2 dòng chưa điền: Dòng 3 “Khách Không Có 5.000.000”: không có khách nào tên hay mã này trong bảng Dòng 4 “${C} 150.5”: không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ`]);
        const cu = await dangLuu();
        await T.bam(p, '#kd-tg2-saveall');
        T.same('dán rồi Lưu tất cả: gửi và ghi đúng số', [gui, await dangLuu()], [[[{ customer: A, amount: 15e7 }, { customer: B, amount: 9e7 }]], { ...cu, [A]: 15e7, [B]: 9e7 }]);
        await T.sach(p, 'Mục tiêu: sau khi dán và lưu');

        gui.length = 0;
        await go(p, oTien(A), '175.000.000');
        T.same('gõ có dấu chấm: ô giữ đúng số', await triCua(p, oTien(A)), '175.000.000');
        await go(p, oTien(B), '1,2 tỷ');
        T.same('gõ "1,2 tỷ": rời ô thì viết lại đủ số', await triCua(p, oTien(B)), '1.200.000.000');
        await go(p, oTien(C), '150.5');
        await T.bam(p, nutLuu(C)); await T.bam(p, '#kd-tg2-saveall');
        T.same('gõ số không rõ: nêu lý do dưới ô, không lưu, nêu tên khách', [gui, await p.$eval(oTien(C), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent), await toast(p)],
            [[], 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ', `Chưa lưu: 1 ô chưa đọc được số (${C})`]);
        await T.bam(p, nutLuu(A));
        T.same('lưu một khách: nháp của khách khác còn nguyên', [gui, await triCua(p, oTien(A)), await triCua(p, oTien(B)), await triCua(p, oTien(C))], [[[{ customer: A, amount: 175e6 }]], '175.000.000', '1.200.000.000', '150.5']);
        await T.chonO(p, '#kd-tg2-period', '3');
        T.same('đổi kỳ: nháp còn nguyên', [await triCua(p, oTien(B)), await triCua(p, oTien(C))], ['1.200.000.000', '150.5']);
        gui.length = 0;
        await go(p, oTien(C), '');
        await p.locator(oTien(B)).focus();   // bấm Lưu ngay khi con trỏ còn trong ô
        await T.bam(p, '#kd-tg2-saveall');
        T.same('ô trống = bỏ mục tiêu; Lưu tất cả chỉ gửi ô có đổi', [gui.flat().filter((x) => x.customer !== C), (await dangLuu())[B], (await dangLuu())[C]], [[{ customer: B, amount: 12e8 }], 12e8, 0]);
        await T.bam(p, '#kd-tg2-saveall');
        T.same('… lưu xong thì hết nháp', [await toast(p), await p.locator('#kd-tg2-table .kd-badge-warning').count()], ['Không có thay đổi để lưu', 0]);
        await p.context().close();

        // mục tiêu bản trước đã ghi sai (150 đồng), khách không còn trên hệ thống
        const q = await w.mo(QL, { dt: true, chan: async (ten, a, that) => {
            if (ten === 'set_targets_bulk') return { updated: 1, missing: [B] };
            if (ten !== 'targets') return undefined;
            const d = await that();
            d.rows.find((r) => r.customer === C).monthly_target = 150;
            return d;
        } });
        T.same('mục tiêu dưới 1.000đ đang lưu: chỉ ra khách nào', await chu(q, '#kd-tg2-tiny'), `⚠️ 1 khách đang có mục tiêu dưới 1.000đ, nhiều khả năng do bản trước đọc nhầm số dán vào: ${C}. Nhập lại rồi lưu.`);
        await go(q, oTien(A), '5 tr'); await go(q, oTien(B), 'năm triệu');
        await T.sach(q, 'Mục tiêu 390: ô không đọc được');
        await go(q, oTien(B), '5 triệu');
        await T.bam(q, '#kd-tg2-saveall');
        T.same('máy chủ báo khách không còn: nói ra', await toast(q), 'Đã lưu 1 khách, 1 khách không còn trên hệ thống');
        await q.context().close();
    },

    /** Chỉ tiêu › hộp nhập một ô. */
    async chitieu() {
        const o = (t, k) => `td[data-thang="${t}"][data-kenh="${k}"]`, luu = [];
        let tha;
        const p = await w.mo('#/chitieu', { chan: async (ten, a) => {
            if (ten !== 'save_target') return undefined;
            luu.push(JSON.parse(a.data));
            await new Promise((ok) => { tha = ok; setTimeout(ok, 5000); });
            return { ok: 1 };
        } });
        const bao = () => chu(p, '#kd-tg-warn'), khoa = () => p.$eval('#kd-tg-save', (e) => e.disabled);
        await T.bam(p, o(10, 'npp'));
        await go(p, '#kd-tg-total', '900.000.000');
        await p.click('#kd-tg-additem');
        await go(p, '.kd-tg-amt', '900 tr');
        T.same('chia tiền mà chưa chọn nhóm hàng: nhắc, chưa cho lưu', [await bao(), await khoa()], ['Dòng 1: chưa chọn nhóm hàng', true]);
        await p.selectOption('.kd-tg-ig', 'Hàng Tết');
        T.same('gõ 900.000.000 và 900 tr: khớp nhau, cho lưu', [await triCua(p, '#kd-tg-total'), await triCua(p, '.kd-tg-amt'), await bao(), await khoa()], ['900.000.000', '900.000.000', '', false]);
        await go(p, '.kd-tg-amt', '900.5');
        T.same('số không rõ ở nhóm hàng: nói lý do, chưa cho lưu', [await bao(), await khoa()], ['Dòng 1: không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ', true]);
        await p.click('#kd-tg-additem');
        T.same('… thêm dòng thì chữ đang gõ còn nguyên', await triCua(p, '.kd-tg-amt[data-i="0"]'), '900.5');
        await p.click('.kd-tg-del[data-i="1"]'); await p.click('.kd-tg-del[data-i="0"]');
        await go(p, '#kd-tg-total', 'chín trăm triệu');
        T.same('chỉ tiêu tháng không phải số: nói lý do, chưa cho lưu', [await bao(), await khoa()], ['Chỉ tiêu tháng: không phải số tiền', true]);
        await go(p, '#kd-tg-total', '0,9 tỷ');
        await T.sach(p, 'Chỉ tiêu, hộp nhập', HOP);

        await p.click('#kd-tg-save');
        for (let i = 0; i < 50 && !luu.length; i++) await cho(20);
        await p.click('#kd-modal-close');
        await p.click(o(11, 'mt'));   // mở ô khác khi ô trước chưa lưu xong
        await go(p, '#kd-tg-total', '55.000.000');
        tha(); await cho(200); await T.yen(p);
        T.same('lưu xong ô trước: hộp của ô đang mở còn nguyên, câu báo nói rõ ô nào', [luu, await chu(p, `${HOP} .kd-font-bold.kd-mb-2`), await p.$eval('#kd-tg-total', (e) => e.value).catch(() => null), await toast(p)],
            [[{ nam: 2026, thang: 10, kenh: 'npp', chi_tieu_thang: 9e8, items: [] }], 'MT · Tháng 11/2026', '55.000.000', 'Đã lưu chỉ tiêu NPP T10/2026']);
        const hop = () => p.$eval(HOP, (e) => [e.innerHTML !== '', e.classList.contains('kd-show')]);
        if (!(await hop())[0]) await T.bam(p, o(9, 'npp'));
        const truoc = await hop();
        await p.evaluate(() => { location.hash = '#/them'; });
        await cho(100); await T.yen(p);
        T.same('rời màn khi hộp còn mở: hộp đóng theo', [truoc, await hop()], [[true, true], [false, false]]);
        await p.context().close();
    },
};

await chay({ ten: 'ui_thaotac', db: process.env.BC_TEST_DB || 'pkd_test_ui_thaotac', cong: CONG }, async (san) => {
    T = san;
    w = await T.mayChu({});
    for (const [ten, viec] of Object.entries(NHOM)) {
        if (CHON.length && !CHON.includes(ten)) continue;
        console.log(`\n── ${ten} ──`);
        await viec();
    }
});
