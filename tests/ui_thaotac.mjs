// Thao tác trên cổng /kd: gõ và dán số tiền, hộp nhập chỉ tiêu, máy chủ báo lỗi, nút sang trang. Trang + view thật, API thật trên MariaDB.
//
//	node tests/ui_thaotac.mjs [nhóm …]     nhóm = tien muctieu luucho chitieu loi cauloi luuhong bieudo bang giuchon dangtai taikhoan thanhduoi duongdan;
//	                                       không ghi = tất cả
//
// DB = BC_TEST_DB (mặc định pkd_test_ui_thaotac) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8224.
import { chay, cho, coSieuThi, haiSieuThi, J, chu, hong, man, oSo, tien } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8224').split(','), CHON = process.argv.slice(2);
const A = 'NPP Thử Nghiệm A', B = 'NPP Thử Nghiệm B', C = 'NPP Thử Nghiệm C', D = 'NPP Thử Nghiệm D', QL = '#/ql-target?k=npp', HOP = '#kd-modal-mount';
const E = encodeURIComponent, MAN = ['/', '/theongay', '/lichsu', '/lichsu?t=khach', '/npp', '/mt', '/dulich', '/congno', `/congno/${E(A)}`, '/trungbay', '/tet', '/chitieu', '/khampha', '/npp-tt', '/quan-tri', `/khach/${E(A)}`,
    '/ql-ov?k=npp', '/ql-sp?k=npp', `/ql-khach?k=npp&c=${E(A)}`, `/ql-khach?k=mt&c=${E(D)}`, '/ql-target?k=npp', '/ql-alert?k=npp', '/ql-debt?k=npp', '/ql-ds?k=npp'];
const KHONG_RO = 'không rõ dấu chấm, phẩy là hàng nghìn hay phần lẻ (viết liền như 150000000 cũng được)', QUA_NHO = 'số quá nhỏ: ghi đủ số đồng, hoặc thêm "tr", "tỷ"', KHONG_DOC = 'không đọc được số tiền (viết như 150.000.000, 150 tr, 1,5 tỷ)';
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
/** Dán đè cả ô rồi rời ô. ho: bàn phím điện thoại dán hộ, trình duyệt không báo là dán. */
async function danDe(p, sel, v, ho) {
    if (!ho) await p.evaluate((x) => { const t = document.body.appendChild(document.createElement('textarea')); t.value = x; t.select(); document.execCommand('copy'); t.remove(); }, v);
    await p.locator(sel).press('Control+a');
    await (ho ? p.keyboard.insertText(v) : p.keyboard.press('Control+v'));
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
            '150000000.00', '150 tr', '150tr', '150 triệu', '150 TRIỆU', '150000k', '0,15 tỷ', '0.15 tỷ', '0,150 tỷ', '0.150 tỷ', '0150.000.000', '0150000000',
            '150 trieu', '150.000 nghìn', '150.000 ngàn', '150.000.000 vnd', '150.000.000 dong', '150.000.000₫'], 15e8: ['1,5 tỷ', '1,5 tỷ'.normalize('NFD'), '1,5 tỉ', '1,5 ty', '1,5 ti', '1.5 tỷ', '1.500.000.000', '1.500 tr', '1 500 tr'], 1500: ['1.500', '1,500', '1500'], 0: ['', '  ', '0', '0 đ'], 999999999999: ['999.999.999.999'] };
        const sai = [], DIEN_THOAI = 'giống số điện thoại, không phải số tiền', NHIEU = (a, b) => `khách này nằm ở nhiều dòng (${a}, ${b}): chỉ để một dòng có tổng mục tiêu`, CHI_CO = (dai, ten) => `không có khách nào tên “${dai}” trong bảng, chỉ có “${ten}”`;
        for (const [n, viet] of Object.entries(DUNG)) for (const v of viet) { const r = await doc('readMoney', v); if (r.value !== Number(n) || r.why) sai.push([v, r]); }
        T.same('đọc số tiền: mọi cách viết quen dùng', sai, []);
        const HONG = { 'số âm': ['-5000000', '(150.000)', '−5 tr'], [KHONG_DOC]: ['abc', 'tr', '150.000.000đ/tháng', '1 tỷ 5', '12a', '(Hà Nội) 150 tr'], 'không có số tiền': [' -   ', '- ₫', '(chưa chốt)'],
            [KHONG_RO]: ['1.50.000', '150..000', '150000.000', '1,250 tỷ', '150.000,000', '150,000.000', '150 000.000', '0.150.000', '1.500,500 tr', '98000000,150000000', '150.000.000,1200', '150 200 300', '150\t200\t300', '150 200', '150 200 300,5'],
            [QUA_NHO]: ['150', '1', '999', '150.5', '1,5', '999,9'], 'số quá lớn': ['1.000.000.000.000', '1000 tỷ'], [DIEN_THOAI]: ['0912345678', '0912.345.678', '024 3825 1234'] };
        for (const [why, viet] of Object.entries(HONG)) for (const v of viet) { const r = await doc('readMoney', v); if (r.value !== null || r.why !== why) sai.push([v, r]); }
        T.same('đọc số tiền: không chắc thì nói lý do, không đoán', sai, []);
        const KH = [['KH-1', 'Đại lý Thử Một'], ['KH-2', 'Cty A, chi nhánh B'], ['KH-3', 'Trùng Tên'], ['KH-4', 'Trùng Tên'], ['KH-5', 'Siêu thị'], ['KH-6', 'Siêu thị 123'], ['KH-7', 'Đại lý Số 5']]
            .map(([customer, customer_name]) => ({ customer, customer_name }));
        const TAB = '\t', dan = (s) => doc('readPasted', s, KH);
        T.same('dán: tab, phẩy, dấu cách; tên có phẩy, có số; mã kèm tên; ô có dấu nháy', await dan([`đại lý thử một${TAB}150.000.000`, 'Cty A, chi nhánh B, 90,000,000', `KH-3${TAB}Trùng Tên${TAB}7 tr`, '',
            'Đại lý Số 5 150 000 000', `"Siêu thị 123"${TAB}1,5 tỷ`, `KH-5${TAB}150 tr`].join('\r\n')),
        { hits: [['KH-1', 15e7], ['KH-2', 9e7], ['KH-3', 7e6], ['KH-7', 15e7], ['KH-6', 15e8], ['KH-5', 15e7]], bad: [] });
        T.same('dán: dòng không chắc thì nêu số dòng và lý do', await dan(['Khách hàng\tMục tiêu', 'KH-1\t150.00.000', 'Khách Lạ\t5 tr', 'Trùng Tên\t5 tr', 'KH-2', 'KH-2\t0', 'KH-7\t5 tr', 'KH-7\t6 tr', 'Siêu thị 123 456 000'].join('\n')),
            { hits: [], bad: [[1, 'không có khách nào tên hay mã này trong bảng'], [2, KHONG_RO], [3, 'không có khách nào tên hay mã này trong bảng'],
                [4, 'có 2 khách cùng tên này (KH-3, KH-4): dùng mã khách hoặc nhập thẳng trong bảng'], [5, 'không có số tiền'], [6, 'số 0: muốn bỏ mục tiêu thì sửa ngay trong bảng'], [7, NHIEU(7, 8)], [8, NHIEU(7, 8)],
                [9, 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu hai chấm']] });
        const cot = (...dong) => dan(dong.map((o) => o.join(TAB)).join('\n')), HAI = 'có hai cột số: chỉ chép cột khách và cột mục tiêu', THIEU = 'không có số tiền';
        T.same('dán nhiều cột: số thứ tự, mã, tên, tỉnh đứng trước số thì được; hai cột số hay hai khách trên một dòng thì hỏi lại',
            await cot(['1', 'KH-1', 'Đại lý Thử Một', 'Hà Nội', '150 tr'], ['KH-2', '90.000.000', '120.000.000'], ['KH-6', 'Đại lý Số 5', '5 tr'], ['KH-7', '0', '5 tr']),
            { hits: [['KH-1', 15e7]], bad: [[2, HAI], [3, 'dòng này có tên của hai khách khác nhau'], [4, HAI]] });
        T.same('… cột số điện thoại thì không tính là cột số tiền, cũng không thành mục tiêu', await cot(['KH-1', '0912345678', '5 tr'], ['KH-5', '', '6 tr'], ['KH-7', '0912.345.678']), { hits: [['KH-1', 5e6], ['KH-5', 6e6]], bad: [[3, DIEN_THOAI]] });
        T.same('dán: ô mục tiêu trống thì không lấy số ở cột bên cạnh', await cot(['KH-1', '150 tr', ''], ['KH-7', '', ''], ['KH-2', ''], ['', 'KH-5', '', '5 tr']),
            { hits: [['KH-5', 5e6]], bad: [[1, 'cột cuối đang trống: chỉ chép cột khách và cột mục tiêu'], [2, THIEU], [3, THIEU]] });
        T.same('dán ngăn bằng dấu phẩy mà có hai cột số: hỏi lại, không coi cột sau là phần lẻ', await dan('KH-1,98000000,150000000\nKH-2,150.000.000,1200\nKH-5,98.000.000,150.000.000\nKH-6;98000000;150000000\nKH-7,98123456.7891'),
            { hits: [['KH-7', 98123457]], bad: [[1, HAI], [2, HAI], [3, HAI], [4, HAI]] });

        const LA = 'không có khách nào tên hay mã này trong bảng', XEM = (n) => `có hai cột số (xem dòng ${n}): chỉ chép cột khách và cột mục tiêu`, CUOI = 'cột cuối không phải số tiền: chỉ chép cột khách và cột mục tiêu';
        T.same('dán bảng có hai cột số: ô mục tiêu trống, ghi chữ, ghi lỗi thì không lấy số của cột kia; dòng kiểu khác vẫn điền', await cot(['Khách', 'Mục tiêu', 'Thực hiện'], ['KH-1', '150.000.000', '80.000.000'],
            ['KH-2', '', '31.000.000'], ['KH-5', 'chờ duyệt', '61.000.000'], ['KH-6', '#N/A', '5 tr'], ['KH-7', '90 tr']), { hits: [['KH-7', 9e7]], bad: [[1, LA], [2, HAI], [3, XEM(2)], [4, XEM(2)], [5, HAI]] });
        T.same('… dòng của khách không có trong bảng cũng cho biết điều đó, kể cả khi đánh số "1."', [await cot(['KH-1', '', '80.000.000'], ['Khách Lạ', '150.000.000', '61.000.000']), await cot(['1.', 'Khách Lạ', '150.000.000', '61.000.000'], ['2.', 'KH-1', '', '80.000.000'])],
            [{ hits: [], bad: [[1, XEM(2)], [2, LA]] }, { hits: [], bad: [[1, LA], [2, XEM(1)]] }]);
        for (const o of ['########', '1 tỷ 200 triệu', '150tr/tháng', '150.000.000/tháng', '1,5E+08', '(chưa chốt)', '-', '0', '150']) if ((await cot(['KH-1', o, '80.000.000'])).bad[0]?.[1] !== HAI) sai.push(o);
        T.same('… ô mục tiêu chưa đọc được: một dòng cũng hỏi lại', sai, []);
        T.same('… cột cuối là ghi chú hay đơn vị: nói đúng như vậy', await cot(['KH-1', '150 tr', 'chốt qua điện thoại'], ['KH-2', '150', 'tr']), { hits: [], bad: [[1, CUOI], [2, CUOI]] });
        T.same('dán: hàng đánh số cột, địa chỉ, phần trăm, dấu gạch ở giữa không làm hỏng cả bảng', await cot(['(1)', '(2)', '(3)', '(4)'], ['1', 'KH-1', '12 Trần Phú', '5 tr'], ['2', 'KH-2', '20%', '6 tr'], ['3', 'KH-5', '-', '7 tr']),
            { hits: [['KH-1', 5e6], ['KH-2', 6e6]], bad: [[1, LA], [4, HAI]] });
        T.same('… cột tên tính theo từng dòng', [await cot(['3', 'KH-5', 'Hà Nội', '7 tr'], ['10234', '4', 'KH-7', '8 tr']), await cot(['KH-5', '150.000.000', '7 tr'], ['4', 'KH-7', '8 tr'])],
            [{ hits: [['KH-5', 7e6], ['KH-7', 8e6]], bad: [] }, { hits: [], bad: [[1, HAI], [2, XEM(1)]] }]);
        const CHO = 'không rõ chỗ ngắt giữa tên và số tiền: ngăn hai phần bằng dấu hai chấm';
        T.same('dán gõ tay: số của tên hay của cột khác không ghép vào số tiền', await dan('Đại lý Thử Một 2 150 tr\nSiêu thị    98    150 tr\nĐại lý Thử Một 2: 150 tr\nSiêu thị 98000000 150000000\nSiêu thị 123,150,000,000\nSiêu thị 123: 150 000 000'),
            { hits: [['KH-6', 15e7]], bad: [[1, CHO], [2, CHO], [3, CHI_CO('Đại lý Thử Một 2', 'Đại lý Thử Một')], [4, HAI], [5, CHO]] });
        const CHUA = 'không đọc được số tiền (viết như 150.000.000, 150 tr, 1,5 tỷ)', TRONG = 'cột cuối đang trống: chỉ chép cột khách và cột mục tiêu';
        T.same('dán ngăn bằng dấu phẩy mà ô cuối trống: số đứng trước là của cột khác', await dan('KH-1,98000000,\nKH-2;97.000.000 ;\nKH-7;8 tr,\nKH-6 9 tr'), { hits: [['KH-7', 8e6]], bad: [[1, TRONG], [2, TRONG], [4, XEM(1)]] });
        T.same('dán tin nhắn: danh sách đánh số, gạch đầu dòng, mũi tên, dấu cuối dòng', await dan('Mục tiêu tháng 1:\n1. Đại lý Thử Một: 150tr;\n2)Siêu thị 123 90 tr,\n- Đại lý Số 5 - 1,5 tỷ\n•\tKH-2 -> 70 triệu.\n7 Siêu thị 8 tr'),
            { hits: [['KH-1', 15e7], ['KH-6', 9e7], ['KH-7', 15e8], ['KH-2', 7e7]], bad: [[1, LA], [6, LA]] });
        T.same('… trước số tiền còn chữ: nói đó là tên chưa có, không chê số tiền', await dan('Siêu thị Hà Nội 150 tr\nKH-5, kho lạnh, 90.000.000\nKH-7 1 tỷ 200 triệu'), { hits: [], bad: [[1, CHI_CO('Siêu thị Hà Nội', 'Siêu thị')], [2, CHI_CO('KH-5, kho lạnh', 'KH-5')], [3, CHUA]] });
        T.same('dán chữ chép từ PDF: một dòng có hai số tiền thì dòng chỉ ngăn bằng dấu cách có thể đang trống ô mục tiêu', [await dan('KH-1 150.000.000 80.000.000\nKH-2 61.000.000\nKH-7: 5 tr'), await dan('KH-1 90 triệu\nKH-2 - 61 triệu\nTổng cộng 300 triệu 172 triệu')],
            [{ hits: [['KH-7', 5e6]], bad: [[1, HAI], [2, XEM(1)]] }, { hits: [], bad: [[1, XEM(3)], [2, XEM(3)], [3, LA]] }]);
        T.same('… hai năm ở tiêu đề, "1 tỷ 200 triệu" thì không phải hai cột số', await dan('Mục tiêu 2026 so với 2025\nKH-1 1 tỷ 200 triệu\nKH-2 90 tr'), { hits: [['KH-2', 9e7]], bad: [[1, LA], [2, CHUA]] });
        const TINH = (n, u) => `dòng ${n} ghi số tính bằng ${u}: đổi ra đủ số đồng rồi bỏ dòng đó, hoặc thêm "k", "tr", "tỷ" vào từng số`;
        for (const [o, u] of [['Mục tiêu (nghìn đồng)', 'nghìn đồng'], ['MT (1.000đ)', '1.000đ'], ['MT (x1000)', '1000'], ['Mục tiêu (tr)', 'tr'], ['Mục tiêu 2026, triệu đồng', 'triệu đồng'], ['KH 2026 triệu đồng', 'triệu đồng'],
            ['KẾ HOẠCH (ĐVT: Tỷ)', 'tỷ'], ['ĐV: 1 triệu đồng', '1 triệu đồng'], ['MT (1.000.000đ)', '1.000.000đ'], ['MT (tr/tháng)', 'tr'], ['MT (VNĐ nghìn)', 'nghìn'], ['MT (K)', 'k']]) {
            const r = await cot(['Khách', o], ['KH-1', '1.250']);
            if (r.hits.length || r.bad[1]?.[1] !== TINH(1, u)) sai.push([o, r]);
        }
        T.same('dán bảng mà tiêu đề ghi số tính bằng nghìn, triệu: hỏi lại, không coi là đồng', sai.splice(0), []);
        T.same('… số tự ghi đơn vị thì vẫn điền', await cot(['KH-1', '150'], ['KH-2', '90 tr'], ['KH-5', '5.000.000 đ'], ['(ĐVT: triệu đồng)']), { hits: [['KH-2', 9e7], ['KH-5', 5e6]], bad: [[1, TINH(4, 'triệu đồng')], [4, LA]] });
        for (const o of ['Mục tiêu (đồng)', 'Đại lý Thử Triệu\t150 triệu đồng', 'Đại lý Lạ (Triệu Thử)\t90 tr', 'Khách Lạ\t150.000đ', 'Khách Lạ\t1.000.000đ', 'Khách Lạ\t2 tỷ đồng', 'ĐVT: kg']) if ((await dan(`${o}\nKH-1\t5.000.000`)).hits.length !== 1) sai.push(o);
        T.same('… chữ "triệu", "000đ" của tên và của số tiền thì không phải đơn vị của cột', sai.splice(0), []);
        T.same('dán: mỗi nhóm hàng một dòng, ô tên gộp lại thì không lấy số của một dòng; dòng tổng không ghi chữ không tính vào khách cuối', await cot(['KH-1', 'Bánh', '100.000.000'], ['', 'Bột', '50.000.000'], ['KH-2', 'Bánh', '40.000.000'], ['', '', '190.000.000'],
            ['KH-5', 'Bánh', '5 tr'], ['KH-5', 'Bột', '5 tr']), { hits: [['KH-2', 4e7]], bad: [[1, NHIEU(1, 2)], [2, NHIEU(1, 2)], [4, LA], [5, NHIEU(5, 6)], [6, NHIEU(5, 6)]] });
        T.same('… nhóm ở giữa chưa có số thì nhóm sau vẫn là của khách đó, kể cả khi số của nhóm sau chưa đọc được', await cot(['KH-1', 'Bánh', '60 tr'], ['', 'Kẹo', '-'], ['', 'Bột', 'chờ duyệt'], ['', 'Mứt', '40 tr'], ['KH-2', 'Bánh', ''], ['', 'Kẹo', '7 tr'], ['KH-5', 'Bánh', '9 tr'], ['', 'Kẹo', '1 tỷ 200 triệu']),
            { hits: [], bad: [[1, NHIEU(1, 4)], [2, LA], [3, LA], [4, NHIEU(1, 4)], [5, THIEU], [6, NHIEU(5, 6)], [7, NHIEU(7, 8)], [8, NHIEU(7, 8)]] });
        T.same('… chỉ một dòng có tiền thì điền; dòng ký tên dưới bảng không tính vào khách cuối', await cot(['KH-1', 'Bánh', '60 tr'], ['', 'Kẹo', '-'], ['', 'Mứt', '0'], ['', 'Bột', ''], ['KH-7', 'Hà Nội', '8 tr'], ['', 'Người lập', 'Giám đốc']),
            { hits: [['KH-1', 6e7], ['KH-7', 8e6]], bad: [[2, LA], [3, LA], [4, LA], [6, LA]] });
        T.same('… một khách nằm ở hai dòng thì không điền, kể cả khi hai dòng cùng số, hay một dòng là số 0, trống, chưa đọc được', await cot(['KH-1', '5 tr'], ['KH-1', '0'], ['KH-2', '#N/A'], ['KH-2', '6 tr'], ['KH-5', '7 tr'], ['KH-5', ''], ['KH-7', '6 tr'], ['Đại lý Số 5', '6.000.000']),
            { hits: [], bad: [[1, NHIEU(1, 2)], [2, NHIEU(1, 2)], [3, NHIEU(3, 4)], [4, NHIEU(3, 4)], [5, NHIEU(5, 6)], [6, THIEU], [7, NHIEU(7, 8)], [8, NHIEU(7, 8)]] });
        T.same('… ba dòng mà hai dòng cùng số thì dòng nào cũng hỏi lại', await cot(['KH-1', '60 tr'], ['KH-1', '40 tr'], ['KH-1', '60 tr'], ['KH-2', '5 tr'], ['KH-2', '5 tr'], ['KH-2', '9 tr']),
            { hits: [], bad: [[1, NHIEU(1, 2)], [2, NHIEU(1, 2)], [3, NHIEU(1, 3)], [4, NHIEU(4, 5)], [5, NHIEU(4, 5)], [6, NHIEU(4, 6)]] });
        const DOI = [['Trùng Tên', 'Trùng Tên'], ['Trùng Tên - 1', 'Trùng Tên'], ['KH-9', 'Đại lý "Thử" - Kho 1']].map(([customer, customer_name]) => ({ customer, customer_name }));
        T.same('dán: hai khách cùng tên mà mã của một khách chính là tên đó thì hỏi lại, đủ mã và tên thì điền; nháy cong, gạch dài của Word vẫn nhận ra', await doc('readPasted', 'Trùng Tên\t5 tr\nTrùng Tên\tTrùng Tên\t6 tr\nTrùng Tên - 1\tTrùng Tên\t7 tr\nĐại lý “Thử” – Kho 1\t8 tr', DOI),
            { hits: [['Trùng Tên', 6e6], ['Trùng Tên - 1', 7e6], ['KH-9', 8e6]], bad: [[1, 'có 2 khách cùng tên này (Trùng Tên, Trùng Tên - 1): dùng mã khách hoặc nhập thẳng trong bảng']] });
        T.same('dán: dòng chỉ có tên khách thì số ở cuối tên không thành mục tiêu của khách có tên ngắn hơn', await dan('Siêu thị 123\nSiêu thị 150.000.000\nđại lý số 5,'), { hits: [['KH-5', 15e7]], bad: [[1, 'không có số tiền'], [3, 'không có số tiền']] });
        T.same('dán: dòng tổng ghi chữ ở cột giữa không phải dòng thứ hai của khách cuối', await cot(['KH-1', 'Hà Nội', '150.000.000'], ['KH-2', 'Nghệ An', '90.000.000'], ['', 'Tổng cộng', '240.000.000']), { hits: [['KH-1', 15e7], ['KH-2', 9e7]], bad: [[3, LA]] });
        const DAU = [['K1', 'Đại lý Thử Hóa'], ['K2', 'Đại lý Thử Thuỷ'], ['K3', 'Thử Hoà'], ['K4', 'Thử Hòa'], ['a  b', 'Hai mã'], ['a b', 'gần giống'], ['K5', 'Đại lý Thử Bình Hòa'], ['K6', 'Đại lý Thử Thụy']].map(([customer, customer_name]) => ({ customer, customer_name }));
        T.same('dán: "Hoá" và "Hóa" là một, có cả hai cách viết thì đúng từng chữ; hai mã chỉ khác nhau dấu cách thì hỏi lại', await doc('readPasted', 'Đại lý Thử Hoá\t5 tr\nđại lý thử thủy, 6 tr\nThử Hòa\t7 tr\nThử Hoà\t8 tr\na b\t9 tr\nĐại lý Thử Bình Hoà\t3 tr\nĐại lý Thử Thuỵ\t4 tr', DAU),
            { hits: [['K1', 5e6], ['K2', 6e6], ['K4', 7e6], ['K3', 8e6], ['K5', 3e6], ['K6', 4e6]], bad: [[5, 'có 2 khách cùng tên này (a  b, a b): dùng mã khách hoặc nhập thẳng trong bảng']] });
        await p.context().close();
    },

    /** Quản lý kênh › Mục tiêu: dán, gõ, lưu từng khách, lưu tất cả. */
    async muctieu() {
        const p = await w.mo(QL), gui = [], nghe = (trang) => trang.on('request', (r) => { const a = new URLSearchParams(r.postData() || ''); if (/set_target/.test(a.get('cmd') || '')) gui.push(a.get('data') ? JSON.parse(a.get('data')) : [{ customer: a.get('customer'), amount: Number(a.get('amount')) }]); });
        nghe(p);
        await p.click('details summary');
        await p.fill('#kd-tg2-paste', `${A}\t150.000.000\n${B}, 90,000,000\nKhách <i>Không</i> Có\t5.000.000\n${C}\t150.5`);
        await T.bam(p, '#kd-tg2-apply');
        T.same('dán: ô hiện đúng số đã hiểu', [await triCua(p, oTien(A)), await triCua(p, oTien(B))], ['150.000.000', '90.000.000']);
        T.same('dán: dòng chưa điền được nêu kèm lý do', [await toast(p), await chu(p, '#kd-tg2-bad')], ['Đã điền 2 khách vào bảng, 2 dòng chưa điền được — kiểm tra rồi "Lưu tất cả"',
            `2 dòng chưa điền (ô của các khách đó giữ nguyên số đang có): Dòng 3 “Khách <i>Không</i> Có 5.000.000”: không có khách nào tên hay mã này trong bảng Dòng 4 “${C} 150.5”: ${QUA_NHO}`]);
        const cu = await dangLuu();
        await T.bam(p, '#kd-tg2-saveall');
        T.same('dán rồi Lưu tất cả: gửi và ghi đúng số', [gui, await dangLuu()], [[[{ customer: A, amount: 15e7 }, { customer: B, amount: 9e7 }]], { ...cu, [A]: 15e7, [B]: 9e7 }]);
        await T.sach(p, 'Mục tiêu: sau khi dán và lưu');
        await p.fill('#kd-tg2-paste', `${A}\t150 tr`);
        await T.bam(p, '#kd-tg2-apply');
        T.same('dán lại cho đúng: hết danh sách dòng hỏng của lần trước', await chu(p, '#kd-tg2-bad'), '');

        gui.length = 0;
        await go(p, oTien(A), '175.000.000');
        T.same('gõ có dấu chấm: ô giữ đúng số', await triCua(p, oTien(A)), '175.000.000');
        await go(p, oTien(B), '1,2 tỷ');
        T.same('gõ "1,2 tỷ": rời ô thì viết lại đủ số', await triCua(p, oTien(B)), '1.200.000.000');
        await go(p, oTien(C), '150.00.000');
        await T.bam(p, nutLuu(C)); await T.bam(p, '#kd-tg2-saveall');
        T.same('gõ số không rõ: nêu lý do dưới ô, không lưu, nêu tên khách', [gui, await p.$eval(oTien(C), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent), await toast(p)],
            [[], KHONG_RO, `Chưa lưu: 1 ô chưa đọc được số (${C})`]);
        await T.bam(p, nutLuu(A));
        T.same('lưu một khách: nháp của khách khác còn nguyên', [gui, await triCua(p, oTien(A)), await triCua(p, oTien(B)), await triCua(p, oTien(C))], [[[{ customer: A, amount: 175e6 }]], '175.000.000', '1.200.000.000', '150.00.000']);
        await T.chonO(p, '#kd-tg2-period', '3');
        T.same('đổi kỳ: nháp còn nguyên', [await triCua(p, oTien(B)), await triCua(p, oTien(C))], ['1.200.000.000', '150.00.000']);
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
        await T.bam(q, nutLuu(C));
        T.same('… bấm Lưu khi chưa nhập lại: nói vì sao chưa lưu, không thành nháp', [await toast(q), await q.locator('#kd-tg2-table .kd-badge-warning').count()], [`Chưa lưu: ${QUA_NHO}`, 0]);
        await go(q, oTien(A), '5 tr'); await go(q, oTien(B), 'năm triệu');
        await T.sach(q, 'Mục tiêu 390: ô không đọc được');
        await go(q, oTien(B), '5 triệu');
        const vach = () => q.$eval('#kd-tg2-table table', (e) => Math.round(e.getBoundingClientRect().top + scrollY)), cu2 = await vach();
        await T.bam(q, '#kd-tg2-saveall');
        T.same('máy chủ báo khách không còn: nói ra; khách có mục tiêu dưới 1.000đ chưa đụng tới thì không chặn Lưu tất cả', await toast(q), `Đã lưu mục tiêu của ${A}, 1 khách không còn trên hệ thống`);
        await go(q, oTien(B), ''); await go(q, oTien(C), '6 tr');
        await T.bam(q, nutLuu(C));
        T.same('… nhập lại xong thì hết báo, bảng không nhích lên giữa chừng', [await toast(q), await q.locator('#kd-tg2-tiny').count(), await vach()], [`Đã lưu mục tiêu của ${C}`, 0, cu2]);
        await q.context().close();

        // mở màn rồi người khác mới sửa mục tiêu
        const M = 'Khách mới thử 2026';
        let luu = { [A]: 5e6, [B]: 0, [C]: 2e5 };
        const r = await w.mo(QL, { chan: async (ten, a, that) => {
            if (/^set_target/.test(ten)) return { updated: 1, missing: [] };
            if (ten !== 'targets') return undefined;
            const d = await that();
            d.rows.forEach((x) => { x.monthly_target = luu[x.customer] ?? x.monthly_target; });
            return d;
        } }), cuoi = async (kh, chu) => { await r.locator(oTien(kh)).press('End'); await r.keyboard.type(chu); await r.keyboard.press('Tab'); }, cau = (kh) => r.$eval(oTien(kh), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent);
        nghe(r);
        gui.length = 0;
        T.same('chưa có mục tiêu: ô để trống; mục tiêu nhỏ đang lưu: không nhắc', [await triCua(r, oTien(B)), await triCua(r, oTien(C)), await cau(C), await r.getAttribute(oTien(B), 'placeholder')], ['', '200.000', '', '0']);
        await r.locator(oTien(B)).click({ position: { x: 4, y: 10 } });   // mép trái ô
        await r.keyboard.type('150000000'); await r.keyboard.press('Tab');
        T.same('… gõ vào mép trái ô trống: không dính số 0 nào', await triCua(r, oTien(B)), '150.000.000');
        await go(r, oTien(C), '150.000');
        T.same('số vừa gõ quá nhỏ với một mục tiêu tháng: nhắc bằng chữ xám', [await cau(C), await r.locator('.kd-tg2-why .kd-text-muted').count()], ['đang hiểu là 150.000 đồng; tính bằng nghìn hay triệu thì thêm "k", "tr"', 1]);
        await go(r, oTien(C), '200 k');
        await go(r, oTien(A), '5 tr');
        await T.bam(r, nutLuu(A));
        T.same('Lưu một dòng không đổi: không gửi gì; 5 triệu thì không nhắc', [gui, await toast(r), await cau(A)], [[], 'Không có thay đổi để lưu', '']);
        luu = { ...luu, [A]: 7e6, [C]: 3e6 };
        await T.chonO(r, '#kd-tg2-period', '3');
        T.same('người khác vừa sửa mục tiêu: đổi kỳ thì hiện số mới, nháp thật vẫn còn', [await triCua(r, oTien(A)), await triCua(r, oTien(C)), await triCua(r, oTien(B))], ['7.000.000', '3.000.000', '150.000.000']);
        await T.bam(r, '#kd-tg2-saveall');
        T.same('… Lưu tất cả chỉ ghi ô mình sửa', gui, [[{ customer: B, amount: 15e7 }]]);
        luu = { [A]: 1.5, [B]: 98.5, [C]: 1e8, [M]: 1.125 };
        await T.chonO(r, '#kd-tg2-period', '1');
        T.same('mục tiêu lẻ dưới 1.000đ (bản trước đọc "1.500.000.000" thành 1,5): hiện cả phần lẻ, không làm tròn', [await triCua(r, oTien(A)), await triCua(r, oTien(B)), await triCua(r, oTien(M))], ['1,5', '98,5', '1,1250']);
        const daGui = gui.length;
        await T.bam(r, nutLuu(M));
        T.same('… phần lẻ ba chữ số: chỉ bấm Lưu thì không thành 1.125đ', [gui.length - daGui, await toast(r)], [0, `Chưa lưu: ${KHONG_RO}`]);
        await cuoi(A, ' tỷ'); await cuoi(B, ' tr'); await cuoi(M, ' tỷ');
        T.same('… thêm đơn vị theo câu nhắc: ra đúng số lúc đầu', [await triCua(r, oTien(A)), await triCua(r, oTien(B)), await triCua(r, oTien(M))], ['1.500.000.000', '98.500.000', '1.125.000.000']);
        await cuoi(C, '0');
        const them = [await triCua(r, oTien(C)), await cau(C)];
        await r.locator(oTien(C)).press('Home'); await r.keyboard.press('Delete'); await r.keyboard.type('2'); await r.keyboard.press('End'); await r.keyboard.press('Backspace'); await r.keyboard.press('Tab');
        T.same('thêm, xoá chữ số trong số màn đã viết, ở một chỗ hay hai chỗ: đọc đúng, không bị từ chối vì dấu chấm của màn', [...them, await triCua(r, oTien(C)), await cau(C)], ['1.000.000.000', '', '200.000.000', '']);
        await r.locator(oTien(C)).press('Home'); await r.keyboard.press('Delete'); await r.keyboard.press('Tab');
        T.same('… xoá chữ số đầu rồi bỏ đó: hỏi lại, không coi là bỏ mục tiêu', [await triCua(r, oTien(C)), await cau(C)], ['00.000.000', KHONG_RO]);
        await go(r, oTien(C), '200.000.00');
        T.same('… tự gõ thiếu một số 0 thì vẫn hỏi lại', [await triCua(r, oTien(C)), await cau(C)], ['200.000.00', KHONG_RO]);
        await go(r, oTien(C), '150 tr'); await cuoi(C, '.5000');
        T.same('… tự gõ thêm dấu chấm vào số màn đã viết: đọc đúng như đã gõ, hỏi lại', [await triCua(r, oTien(C)), await cau(C)], ['150.000.000.5000', KHONG_RO]);
        await go(r, oTien(C), '100 tr'); await r.locator(oTien(C)).press('End');
        const boGo = await r.context().newCDPSession(r);
        for (const text of ['.', '.5', '.50']) await boGo.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        await r.keyboard.press('Tab');
        T.same('… gõ qua bộ gõ (bàn phím Android, Telex: trình duyệt báo là đang ghép chữ) cũng vậy', [await triCua(r, oTien(C)), await cau(C)], ['100.000.000.50', KHONG_RO]);
        await go(r, oTien(C), '150 tr'); await r.locator(oTien(C)).press('End'); await r.keyboard.insertText('000'); await r.keyboard.press('Tab');
        const phim000 = await triCua(r, oTien(C));
        await go(r, oTien(C), '5 tr'); await r.locator(oTien(C)).press('End'); await r.keyboard.press('Backspace'); await r.keyboard.press('Tab');
        T.same('… phím "000" là gõ, không phải dán; xoá còn dưới 1 triệu thì hỏi lại', [phim000, await triCua(r, oTien(C)), await cau(C)], ['150.000.000.000', '5.000.00', KHONG_RO]);
        const saiDan = [];
        for (const [so, chuDan, ho, ra, vi] of [['150 tr', '150.5', 1, '150.5', QUA_NHO], ['1,5 tỷ', '1.833333', 0, '1.833333', QUA_NHO], ['1,5 tỷ', '1.833333', 1, '1.833333', QUA_NHO], ['1,5 tỷ', '1.500000', 0, '1.500000', QUA_NHO], ['1,5 tỷ', '1.500000', 1, '1.500000', QUA_NHO], ['150 tr', '172096194.000', 0, '172096194.000', KHONG_RO], ['150 tr', '120.000.000', 0, '120.000.000', '']]) {
            await go(r, oTien(C), so); await danDe(r, oTien(C), chuDan, ho);
            const duoc = [await triCua(r, oTien(C)), await cau(C)];
            if (J(duoc) !== J([ra, vi])) saiDan.push([so, chuDan, ho, ...duoc]);
        }
        T.same('dán đè cả ô mà trùng vài chữ số với số cũ: đọc như đã dán, không ghép vào số cũ', saiDan, []);
        await r.context().close();
    },

    /** Mục tiêu: ghi lâu, tải lâu, tải hỏng thì ô đang gõ, trang đang xem và danh sách của kênh trước ra sao. Khách bịa: máy chủ không ghi gì. */
    async luucho() {
        const gui = [], tai = [], giu = [], ma = (i) => (i === 9 ? 'MA "9" \\ kho' : `MA-${i}`), ten = (i) => `Khách bịa ${i}${i === 2 || i === 17 ? ' có tên rất dài ở tận cuối huyện xa nhất' : ''}`;
        let ghiCham = false, taiCham = false, hu = false, khac = {};   // khac: mục tiêu người khác vừa đặt ở máy khác
        const doi = () => new Promise((ok) => giu.push(ok)), tha = async (p) => { giu.splice(0).forEach((ok) => ok()); await cho(200); await T.yen(p); };
        const chan = async (h, a, that) => {
            if (/^set_target/.test(h)) {
                const l = a.data ? JSON.parse(a.data) : [{ customer: a.customer, amount: Number(a.amount) }];
                gui.push(l.map((x) => [x.customer, x.amount]));
                if (ghiCham) await doi();
                return a.data ? { updated: l.length, missing: [] } : { customer: a.customer, monthly_target: l[0].amount };
            }
            if (h !== 'targets') return undefined;
            tai.push(`${a.channel} ${a.months}`);
            if (taiCham) await doi();
            if (hu) return hong(500);
            const d = await that(), n = Number(a.months);
            const moiThang = (i) => khac[ma(i)] ?? (i === 5 ? 0 : 1e7);
            d.rows = Array.from({ length: 23 }, (_, i) => ({ ...d.rows[0], customer: ma(i), customer_name: ten(i), monthly_target: moiThang(i), target: moiThang(i) * n, revenue: 5e6 * n, attainment_pct: i === 5 ? null : 50, suggested: 6e6 }));
            d.totals = { ...d.totals, target: 22e7 * n, revenue: 23 * 5e6 * n };
            return d;
        };
        const p = await w.mo(QL, { chan }), dong = (i) => p.locator('#kd-tg2-table tbody tr', { has: p.locator(oTien(ma(i))) }).innerText().then((x) => x.replace(/\s+/g, ' '));
        const tong = async () => [(await oSo(p, 'Tổng mục tiêu'))[0], (await oSo(p, '% hoàn thành'))[0]], trang = () => chu(p, '#kd-tg2-table .kd-pager-info');
        const nut = () => p.$$eval('#kd-tg2-fill, #kd-tg2-saveall, #kd-tg2-apply', (l) => l.map((e) => e.disabled)), goDuoc = () => p.$eval('#kd-tg2-table', (e) => (e.inert ? e.style.pointerEvents !== 'none' && 'điện thoại cũ vẫn bấm được' : !e.style.pointerEvents));
        await T.bam(p, '#kd-tg2-table [data-pt-next]');
        await go(p, oTien(ma(12)), '20 tr');
        T.check('gõ xong một ô: dòng đó có nhãn nháp', /nháp/.test(await dong(12)) && !/nháp/.test(await dong(13)));
        ghiCham = true;
        await p.click(nutLuu(ma(12))); await cho(100);
        await p.locator(oTien(ma(13))).press('Control+a'); await p.keyboard.type('30.0');   // lượt ghi chưa xong đã gõ tiếp khách dưới
        await tha(p);
        await p.keyboard.type('00.000'); await p.keyboard.press('Tab');
        T.same('lưu xong khách này trong lúc đang gõ khách khác: số đang gõ không cụt, vẫn ở trang 2, không tải lại', [await triCua(p, oTien(ma(13))), await trang(), tai, gui, await toast(p)],
            ['30.000.000', 'Trang 2/3 · 23 dòng', ['npp 1'], [[[ma(12), 2e7]]], `Đã lưu mục tiêu của ${ten(12)}`]);
        T.same('… hết nháp, % đạt và ô tổng tính theo số mới', [/nháp/.test(await dong(12)), /25%$/.test(await dong(12)), await tong()], [false, true, [tien(23e7), '48%']]);
        T.same('… % hoàn thành không lấy doanh số của khách chưa đặt mục tiêu, và nói vậy', (await oSo(p, '% hoàn thành')).at(-1), 'Tính trên 22/23 khách có mục tiêu');

        await p.click(nutLuu(ma(13))); await cho(100);
        await go(p, oTien(ma(13)), '40 tr');
        await p.click(nutLuu(ma(13))); await p.click('#kd-tg2-saveall'); await cho(100);
        T.same('lượt ghi trước chưa xong mà bấm Lưu nữa: chưa gửi, nói chờ', [gui.length, await toast(p)], [2, 'Đang lưu lượt trước, chờ một chút rồi bấm lại']);
        await tha(p);
        T.check('… số gõ sau còn là nháp', /nháp/.test(await dong(13)) && await triCua(p, oTien(ma(13))) === '40.000.000');
        ghiCham = false;
        await go(p, oTien(ma(14)), '');
        await T.bam(p, nutLuu(ma(14)));
        T.same('xoá trắng ô rồi lưu: nói là đã bỏ mục tiêu', [gui.at(-1), await toast(p)], [[[ma(14), 0]], `Đã bỏ mục tiêu của ${ten(14)}`]);
        await go(p, oTien(ma(15)), '');
        await go(p, oTien(ma(16)), '7 tr');
        await T.bam(p, '#kd-tg2-saveall');
        T.same('Lưu tất cả: đếm riêng số khách đặt và số khách bỏ', [gui.at(-1), await toast(p), await trang(), await tong()], [[[ma(13), 4e7], [ma(15), 0], [ma(16), 7e6]], `Đã lưu mục tiêu 2 khách, bỏ mục tiêu của ${ten(15)}`, 'Trang 2/3 · 23 dòng', [tien(22e7 + 1e7 + 3e7 - 1e7 - 1e7 - 3e6), '42%']]);
        await T.bam(p, '#kd-tg2-table [data-pt-prev]');
        await p.locator('.kd-tg2-input').nth(9).fill('12 tr');
        await p.locator('.kd-tg2-save').nth(9).click(); await cho(50); await T.yen(p);
        T.same('mã khách có dấu nháy, dấu gạch chéo: vẫn lưu được', [gui.at(-1), await toast(p)], [[[ma(9), 12e6]], `Đã lưu mục tiêu của ${ten(9)}`]);
        // Nhãn "nháp" hiện ra mà đẩy bảng đi thì ô đang gõ chạy mất, cú bấm sang dòng kế bị trượt. Khách tên dài: thêm vài chữ là xuống dòng.
        const dinh = () => p.$$eval('#kd-tg2-table tbody tr, #kd-tg2-table .kd-tg2-input', (l) => l.map((e) => { const h = e.getBoundingClientRect(); return `${Math.round(h.left)} ${Math.round(h.top + scrollY)}`; }).join());
        for (const [rong, so] of [[1280, '7'], [390, '8']]) {
            await p.setViewportSize({ width: rong, height: 900 });
            const cu = await dinh(), sau = [];
            await p.locator(oTien(ma(2))).press('Control+a'); await p.keyboard.type(so); sau.push(await dinh() === cu);
            await p.keyboard.type(' tr'); await p.keyboard.press('Tab'); sau.push(await dinh() === cu);
            await T.bam(p, nutLuu(ma(2))); sau.push(await dinh() === cu);
            T.same(`${rong}px: gõ phím đầu, rời ô, lưu xong: không dòng nào, ô nào dời chỗ`, [...sau, gui.at(-1)], [true, true, true, [[ma(2), Number(so) * 1e6]]]);
        }
        await p.setViewportSize({ width: 1280, height: 900 });
        const why = () => p.$eval(oTien(ma(5)), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent);
        await T.bam(p, `.kd-tg2-use[data-c="${ma(6)}"]`);
        T.same('bấm "dùng": gợi ý vào ô, thành nháp', [await triCua(p, oTien(ma(6))), /nháp/.test(await dong(6))], ['6.000.000', true]);
        await go(p, oTien(ma(6)), '10 tr');
        await go(p, oTien(ma(5)), '1.50.000');
        await T.bam(p, '#kd-tg2-fill'); await T.bam(p, '#kd-tg2-fill');
        const xong = await toast(p);
        await p.locator(oTien(ma(6))).press('End'); await p.keyboard.type('7'); await p.keyboard.press('Backspace');   // trình duyệt không báo "ô đã đổi"
        await T.bam(p, '#kd-tg2-table [data-pt-next]'); await T.bam(p, '#kd-tg2-table [data-pt-prev]');
        T.same('gõ thêm một chữ số rồi xoá, chuyển trang quay lại: số trong ô còn đủ dấu chấm', await triCua(p, oTien(ma(6))), '10.000.000');
        const con = [xong, await triCua(p, oTien(ma(5))), await why()];
        await p.locator(oTien(ma(5))).press('End'); await p.keyboard.type('0');
        T.same('Điền gợi ý không đè chữ chưa đọc được, bấm lần nữa thì nói không còn ô để điền; chuyển trang còn cả câu lý do; gõ tiếp thì câu đó mất', [...con, await why()], ['Không còn ô trống nào có gợi ý để điền', '1.50.000', KHONG_RO, '']);
        await go(p, oTien(ma(5)), '');
        T.same('xoá trắng rồi rời ô: ô để trống, không có sẵn số 0', await triCua(p, oTien(ma(5))), '');
        await p.locator(oTien(ma(5))).press('End'); await p.keyboard.type('150');
        const som = await dong(5);
        await p.keyboard.type('.000.000'); await p.keyboard.press('Tab');
        T.check('đang gõ, chưa rời ô: dòng đó đã có nhãn nháp', /nháp/.test(som));
        T.same('ô chưa có mục tiêu, gõ vào cuối ô: đọc đúng số', [await triCua(p, oTien(ma(5))), await p.$eval(oTien(ma(5)), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent)], ['150.000.000', '']);

        // Gõ khách dưới, quay lên gõ hỏng khách trên, rồi bấm Lưu của khách dưới: câu lý do hiện ra đẩy nút đi giữa lúc nhấn và nhả
        const nhan = async (sel) => { const h = await (await p.$(sel)).boundingBox(); await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await p.mouse.down(); await cho(80); await p.mouse.up(); await cho(100); await T.yen(p); };
        await go(p, oTien(ma(3)), '70 tr');
        await p.locator(oTien(ma(2))).fill('1.50.000');
        await nhan(nutLuu(ma(3)));
        T.same('ô trên vừa gõ hỏng, bấm Lưu của khách dưới: vẫn lưu, câu lý do hiện sau khi nhả chuột', [gui.at(-1), await toast(p), await p.$eval(oTien(ma(2)), (e) => e.parentElement.querySelector('.kd-tg2-why').textContent)],
            [[[ma(3), 7e7]], `Đã lưu mục tiêu của ${ten(3)}`, KHONG_RO]);
        await go(p, oTien(ma(2)), '10 tr');

        // Đổi kỳ khi đang ghi: khách 7 có nháp trùng số đang lưu, người khác vừa đặt lại khách đó; khách 4 bấm Lưu xong thì đổi ý, gõ lại số cũ;
        // khách 8 vừa lưu xong thì người khác đặt lại
        await go(p, oTien(ma(7)), '10 tr');
        ghiCham = true;
        await go(p, oTien(ma(4)), '8 tr'); await go(p, oTien(ma(8)), '8 tr');
        await p.click('#kd-tg2-saveall'); await cho(100);
        await go(p, oTien(ma(4)), '10 tr');
        const lan = tai.length, tongCu = await tong();
        khac = { [ma(7)]: 12e6, [ma(4)]: 8e6, [ma(8)]: 85e5 };
        taiCham = true;
        await p.selectOption('#kd-tg2-period', '6'); await cho(200);
        const truoc = tai.length - lan;
        giu.splice(0).forEach((ok) => ok()); await cho(300);   // ghi xong, bảng mới còn chưa về
        // vừa ghi: khách 5 150 tr, khách 14 và 15 gợi ý 6 tr, khách 2 từ 8 lên 10 tr, khách 4 và 8 từ 10 xuống 8 tr
        T.same('đổi kỳ khi đang lưu: ghi xong mà bảng mới chưa về thì các ô tổng tính luôn số vừa lưu', [tongCu[0], ...await tong()], [tien(297e6), tien(297e6 + 15e7 + 12e6 + 2e6 - 4e6), '25%']);
        ghiCham = taiCham = false;
        await tha(p);
        T.same('… ghi xong mới đọc lại bảng; ô không sửa gì hiện mục tiêu mới của người khác', [truoc, tai.slice(lan), await triCua(p, oTien(ma(7)))], [0, ['npp 6'], '12.000.000']);
        T.same('… số gõ lại trong lúc lưu còn là nháp, dù trùng số trước khi lưu; số đã lưu thì hết nháp', [await triCua(p, oTien(ma(4))), /nháp/.test(await dong(4)), await triCua(p, oTien(ma(8))), /nháp/.test(await dong(8))], ['10.000.000', true, '8.500.000', false]);
        gui.length = 0;
        await T.bam(p, '#kd-tg2-saveall');
        T.same('… Lưu tất cả không ghi đè lên số đó', gui.flat().filter(([m]) => m === ma(7)), []);
        khac = {};

        await go(p, oTien(ma(5)), '160 tr');
        taiCham = true;
        await p.selectOption('#kd-tg2-period', '3'); await cho(100);
        T.same('đang tải kỳ khác: chưa điền, dán, lưu, gõ được', [await nut(), await goDuoc()], [[true, true, true], false]);
        await tha(p);
        T.same('… tải xong thì được, nháp còn nguyên', [await nut(), await goDuoc(), await triCua(p, oTien(ma(5)))], [[false, false, false], true, '160.000.000']);
        const dinhCu = await dinh();
        await T.bam(p, nutLuu(ma(5)));
        T.same('lưu khách cuối cùng chưa có mục tiêu: các dòng không nhảy chỗ, mục tiêu kỳ nhân số tháng', [await dinh(), await tong()], [dinhCu, [tien((22e7 + 16e7) * 3), '30%']]);
        await p.evaluate(() => { location.hash = '#/ql-target?k=mt'; }); await cho(100);
        const luc = [await nut()];
        hu = true; await tha(p);
        luc.push(await nut(), await goDuoc(), await p.locator('.kd-error').count());
        hu = taiCham = false;
        await T.bam(p, '.kd-retry');
        T.same('sang kênh khác, đang tải hay tải hỏng: danh sách kênh trước không dùng được; Thử lại thì dùng được', [...luc, await nut(), tai.slice(-2)], [[true, true, true], [true, true, true], true, 1, [false, false, false], ['mt 1', 'mt 1']]);

        ghiCham = true;
        await go(p, oTien(ma(3)), '33 tr');
        await go(p, oTien(ma(1)), '9 tr');
        await p.click(nutLuu(ma(1))); await cho(100);
        await p.evaluate(() => { location.hash = '#/them'; }); await cho(200);
        await tha(p);
        T.same('rời màn khi chưa lưu xong: vẫn báo đã lưu, không lỗi', [await toast(p), p.loi.filter((x) => !x.startsWith('500 '))], [`Đã lưu mục tiêu của ${ten(1)}`, []]);
        await p.evaluate(() => { location.hash = '#/ql-target?k=mt'; }); await cho(100); await T.yen(p);
        T.same('… vào lại màn: hiện mục tiêu đang lưu, không còn nháp cũ', await triCua(p, oTien(ma(3))), '10.000.000');

        // Bấm đúp: câu dưới ô của khách trên hiện ra giữa hai cú, cú sau rơi vào dòng khác thì bỏ
        ghiCham = false;
        // dem: trình duyệt đếm cú sau là cú thứ mấy (Safari trên iPhone, iPad không đếm lần chạm: 1); cach: hai cú cách nhau bao lâu
        const nhanNha = async (dem) => { await p.mouse.down({ clickCount: dem }); await p.mouse.up({ clickCount: dem }); };
        const tatCa = () => p.$$eval('.kd-tg2-input', (l) => l.map((e) => e.value)), haiCu = async (sel, cach = 60, dem = 2) => {
            const h = await p.locator(sel).boundingBox();
            await p.mouse.click(h.x + h.width / 2, h.y + h.height / 2); await cho(cach); await nhanNha(dem); await cho(100); await T.yen(p);
        };
        for (const [width, height, chuGo, x, kieu = 'chuột', cach, dem] of [[1280, 2200, '750.000', 7], [1024, 2200, '150tr/thang', 8, 'Safari không đếm lần chạm', 120, 1],
            [1280, 2200, '750.000', 4, 'máy đặt bấm đúp chậm', 600], [768, 5000, '750.000', 6]]) {
            await p.setViewportSize({ width, height });
            const lac = [], dup = async (sel) => { await go(p, oTien(ma(0)), '10 tr'); await p.locator(oTien(ma(0))).fill(chuGo); const cu = await tatCa(); await haiCu(sel, cach, dem); return cu; };
            for (const i of [1, 2, 4, 7]) {
                const can = await dup(oTien(ma(i)));
                await p.keyboard.type('33000000'); await p.keyboard.press('Tab');
                can[i] = '33.000.000';
                if (J(await tatCa()) !== J(can)) lac.push(i, await tatCa());
            }
            await p.evaluate(() => window.addEventListener('click', (e) => { window.CUOI = e; }, true));
            const can = await dup(`.kd-tg2-use[data-c="${ma(x)}"]`);
            can[x] = '6.000.000';
            T.same(`${width}px, ${kieu}: gõ "${chuGo}" rồi bấm đúp ô của khách dưới: số gõ tiếp vào đúng ô đã bấm; "dùng" chỉ điền một dòng, không mở liên kết`, [lac, await tatCa(), await p.evaluate(() => window.CUOI.defaultPrevented)], [[], can, true]);
            gui.length = 0;
            await dup(nutLuu(ma(x)));
            T.same('… "Lưu" chỉ ghi một dòng', gui, [[[ma(x), 6e6]]]);
            await dup(oTien(ma(x)));
            await p.keyboard.type('33000000'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await cho(50); await T.yen(p);
            T.same('… gõ xong bấm Tab, Enter vào "Lưu": vẫn lưu', gui.slice(1), [[[ma(x), 33e6]]]);
        }
        // Không phải bấm đúp thì cú nào cũng tính
        await p.setViewportSize({ width: 1280, height: 2200 });
        await go(p, oTien(ma(0)), '10 tr');
        const giua = async (sel) => { const h = await p.locator(sel).boundingBox(); return [h.x + h.width / 2, h.y + h.height / 2]; };
        await p.locator(oTien(ma(0))).fill('80.000');   // câu dưới ô hiện ra giữa hai cú, các dòng dưới xuống
        await p.mouse.click(...await giua(`.kd-tg2-use[data-c="${ma(1)}"]`)); await cho(50);
        await p.mouse.move(...await giua(`.kd-tg2-use[data-c="${ma(3)}"]`)); await nhanNha(2);   // điện thoại có thể đếm cả hai lần chạm ở hai nút gần nhau
        T.same('… bấm "dùng" của hai dòng liền tay: điền cả hai', [await triCua(p, oTien(ma(1))), await triCua(p, oTien(ma(3)))], ['6.000.000', '6.000.000']);
        const oMep = await p.locator(oTien(ma(3))).boundingBox(), nutKe = await p.locator(nutLuu(ma(3))).boundingBox();
        gui.length = 0;
        await p.mouse.click(oMep.x + oMep.width - 4, oMep.y + oMep.height / 2); await cho(120);
        await p.mouse.move(nutKe.x + 5, nutKe.y + nutKe.height / 2); await nhanNha(2); await cho(100); await T.yen(p);
        T.same('… bấm trượt vào mép ô rồi bấm lại ngay nút "Lưu" kế bên: vẫn lưu', gui, [[[ma(3), 6e6]]]);
        await cho(600);
        await p.locator(oTien(ma(0))).fill('750.000');
        const choBam = await giua(oTien(ma(4)));
        await p.$eval('#kd-tg2-table', (e) => { window.BAM = []; e.addEventListener('click', (c) => { window.BAM.push(c.target.closest('tr').rowIndex); }); });
        await p.mouse.click(...choBam); await cho(600);
        const nayLa = await p.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('tr').rowIndex, choBam);
        await p.mouse.click(...choBam);
        T.same('… bấm lại chỗ cũ sau 0,6 giây: vào dòng đang nằm dưới con trỏ', [nayLa < 5, await p.evaluate(() => window.BAM)], [true, [5, nayLa]]);
        await p.setViewportSize({ width: 1280, height: 500 });
        await p.locator(oTien(ma(3))).evaluate((e) => e.scrollIntoView({ block: 'center' }));
        const [oNham, oDung] = [await p.locator(oTien(ma(3))).boundingBox(), await p.locator(oTien(ma(5))).boundingBox()];
        await p.mouse.click(oNham.x + 20, oNham.y + 15);
        await p.evaluate((top) => window.scrollBy({ top, behavior: 'instant' }), oDung.y - oNham.y);
        await p.mouse.click(oNham.x + 20, oNham.y + 15);
        T.same('… bấm nhầm ô, cuộn rồi bấm ngay ô khác nằm đúng dưới con trỏ: vào ô sau', await p.evaluate(() => document.activeElement.dataset.c), ma(5));
        await p.setViewportSize({ width: 1280, height: 2200 });
        await go(p, oTien(ma(0)), '10 tr');
        const sang = [];
        for (const dem of [2, 1]) {
            await haiCu('#kd-tg2-table [data-pt-next]', 60, dem); sang.push(await trang());
            if (dem === 2) await haiCu('#kd-tg2-table [data-pt-prev]');
        }
        T.same('… nút sang trang: bấm nhanh hai lần vẫn sang hai trang', sang, ['Trang 3/3 · 23 dòng', 'Trang 3/3 · 23 dòng']);

        // Nhập lại lần lượt các mục tiêu quá nhỏ: tên dài lên hàng đầu câu nhắc thì câu nhắc không được dài thêm
        khac = Object.fromEntries([12, 13, 14, 15, 16, 17].map((i) => [ma(i), 150]));
        const nhich = [];
        for (const [width, ky] of [[1280, '3'], [820, '6'], [390, '12'], [320, '1']]) {
            await p.setViewportSize({ width, height: 900 });
            await T.chonO(p, '#kd-tg2-period', ky);
            await T.bam(p, '#kd-tg2-table [data-pt-next]');
            for (const i of [12, 13, 14]) {
                await go(p, oTien(ma(i)), '10 tr');
                const cu = await dinh();
                await T.bam(p, nutLuu(ma(i)));
                if (await dinh() !== cu) nhich.push([width, i]);
            }
        }
        T.same('nhập lại từng mục tiêu quá nhỏ: lưu xong mỗi khách, bảng không nhích', [nhich, (await chu(p, '#kd-tg2-tiny')).split(' khách')[0]], [[], '⚠️ 3']);
        // Dòng "Tính trên 10/23 khách có mục tiêu" xuống còn 9/23 thì có bề rộng ngắn đi một hàng chữ
        khac = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [ma(i + 11), 0]));
        const choThua = () => p.$eval('#kd-tg2-totals', (e) => { const cu = e.style.minHeight, cao = e.offsetHeight; e.style.minHeight = 0; const d = cao - e.offsetHeight; e.style.minHeight = cu; return d; });
        /** Chiều cao các ô tổng khi dòng đó ghi 9, 10, 11 … 22 khách */
        const caoTheoSo = () => p.$eval('#kd-tg2-totals', (o) => {
            const l = o.querySelectorAll('.kd-kpi-sub'), e = l[l.length - 1], cu = e.textContent, cao = Array.from({ length: 14 }, (_, i) => { e.textContent = cu.replace(/\d+/, i + 9); return o.offsetHeight; });
            e.textContent = cu;
            return cao;
        });
        await T.chonO(p, '#kd-tg2-period', '3');
        let rong = 0, lech = [];
        for (let width = 480; width < 800; width += 2) {
            await p.setViewportSize({ width, height: 900 });
            const [chin, ...tu10] = await caoTheoSo();
            if (new Set(tu10).size > 1) lech.push(width);
            if (tu10[0] > chin) rong = rong || width;
        }
        T.same('đặt thêm mục tiêu cho từng khách: số khách đổi mà vẫn hai chữ số thì ô tổng không đổi chiều cao', lech, []);
        await p.setViewportSize({ width: rong, height: 900 });
        await go(p, oTien(ma(3)), '');
        const cu3 = await dinh();
        await T.bam(p, nutLuu(ma(3)));
        const sau3 = [await dinh() === cu3, await choThua() > 0];
        khac[ma(3)] = 0;
        await T.chonO(p, '#kd-tg2-period', '1');
        T.same(`${rong}px, bỏ mục tiêu một khách: ô tổng thấp đi thì giữ chỗ, bảng không nhích; tải lại thì trả chỗ`, [...sau3, await choThua()], [true, true, 0]);
        await go(p, oTien(ma(1)), '11 tr'); await T.bam(p, nutLuu(ma(1)));
        hu = true; await T.chonO(p, '#kd-tg2-period', '3'); hu = false;
        T.same('đổi kỳ mà tải hỏng: không còn ô tổng của kỳ trước, không chừa chỗ trống', await p.$eval('#kd-tg2-totals', (e) => [e.innerText, e.offsetHeight]), ['', 0]);
        await p.context().close();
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
        await p.locator('.kd-tg-amt').press('End'); await p.keyboard.press('Backspace'); await p.keyboard.type('00');
        const giua = await bao();
        await p.keyboard.press('Backspace'); await p.keyboard.press('Tab');
        T.same('… xoá, thêm chữ số trong số màn đã viết: đọc đúng, không chê dấu chấm của màn', [giua, await triCua(p, '.kd-tg-amt'), await bao()], ['Tổng chi tiết 9.000.000.000 ≠ chỉ tiêu tháng 900.000.000', '900.000.000', '']);
        await danDe(p, '.kd-tg-amt', '900.000000');
        T.same('… dán số có phần lẻ đè lên, trùng chữ số với số cũ: đọc như đã dán', [await triCua(p, '.kd-tg-amt'), await bao()], ['900.000000', `Dòng 1: ${QUA_NHO}`]);
        await go(p, '.kd-tg-amt', '900.00.000');
        T.same('số không rõ ở nhóm hàng: nói lý do, chưa cho lưu', [await bao(), await khoa()], [`Dòng 1: ${KHONG_RO}`, true]);
        await p.click('#kd-tg-additem');
        T.same('… thêm dòng thì chữ đang gõ còn nguyên, ô mới để trống', [await triCua(p, '.kd-tg-amt[data-i="0"]'), await triCua(p, '.kd-tg-amt[data-i="1"]')], ['900.00.000', '']);
        await p.click('.kd-tg-del[data-i="1"]'); await p.click('.kd-tg-del[data-i="0"]');
        await go(p, '#kd-tg-total', 'chín trăm triệu');
        T.same('chỉ tiêu tháng không phải số: nói lý do, chưa cho lưu', [await bao(), await khoa()], [`Chỉ tiêu tháng: ${KHONG_DOC}`, true]);
        await go(p, '#kd-tg-total', '0,9 tỷ');
        await T.sach(p, 'Chỉ tiêu, hộp nhập', HOP);

        await p.click('#kd-tg-save');
        for (let i = 0; i < 50 && !luu.length; i++) await cho(20);
        await p.click('#kd-modal-close');
        await p.click(o(11, 'mt'));   // mở ô khác khi ô trước chưa lưu xong
        await go(p, '#kd-tg-total', '55.000.000');
        tha(); await cho(200); await T.yen(p);
        T.same('lưu xong ô trước: hộp của ô đang mở còn nguyên, câu báo nói rõ ô nào', [luu, await chu(p, `${HOP} .kd-font-bold.kd-mb-2`), await p.$eval('#kd-tg-total', (e) => e.value).catch(() => null), await toast(p)],
            [[{ nam: 2026, thang: 10, kenh: 'npp', chi_tieu_thang: 9e8, modified: null, items: [] }], 'MT · Tháng 11/2026', '55.000.000', 'Đã lưu chỉ tiêu NPP T10/2026']);
        const hop = () => p.$eval(HOP, (e) => [e.innerHTML !== '', e.classList.contains('kd-show')]);
        if (!(await hop())[0]) await T.bam(p, o(9, 'npp'));
        const truoc = await hop();
        await p.evaluate(() => { location.hash = '#/them'; });
        await cho(100); await T.yen(p);
        T.same('rời màn khi hộp còn mở: hộp đóng theo', [truoc, await hop()], [[true, true], [false, false]]);
        await p.context().close();

        // Sửa một ô đã có chỉ tiêu: chia nhóm có số lẻ (nhập trên Desk), lưu chậm, người khác vừa sửa, máy chủ bản cũ
        const LE = [{ item_group: 'Hàng Tết', chi_tieu: 333_333_333.4 }, { item_group: 'Bánh đậu xanh', chi_tieu: 566_666_666.6 }], BI = 'Chỉ tiêu này vừa được người khác sửa. Đóng hộp nhập, xem số mới rồi nhập lại.';
        let dau = '2026-12-24 08:00:00.000001', tai = 0, tra = null;
        const gui = [], q = await w.mo('#/chitieu', { chan: async (ten, a, that) => {
            if (ten === 'save_target') {
                gui.push(JSON.parse(a.data));
                await new Promise((ok) => { tha = ok; setTimeout(ok, 5000); });
                return tra;
            }
            if (ten !== 'get_targets') return undefined;
            tai++;
            const d = await that(), c = d.cells.find((x) => x.thang === 9 && x.kenh === 'npp');
            Object.assign(c, { name: 'X', chi_tieu_thang: 9e8, items: LE, modified: dau });
            d.cells = [...d.cells.filter((x) => x.thang !== 8 || x.kenh !== 'npp'), { thang: 8, kenh: 'npp', name: 'Y', chi_tieu_thang: 1.5, items: [{ item_group: 'Hàng Tết', chi_tieu: 1.5 }], modified: dau }];
            if (!dau) d.cells.forEach((x) => { delete x.modified; });
            return d;
        } });
        const luuCham = async () => { await q.click('#kd-tg-save'); await cho(100); const kh = await q.$$eval(`${HOP} .kd-modal-body :is(input, select, button)`, (l) => l.every((e) => e.matches(':disabled'))); tha(); await cho(200); await T.yen(q); return kh; };
        await T.bam(q, o(9, 'npp'));
        T.same('chia nhóm có số lẻ: mở ra là lưu lại được ngay', [await chu(q, '#kd-tg-warn'), await q.$eval('#kd-tg-save', (e) => e.disabled), await q.$$eval('.kd-tg-amt', (l) => l.map((e) => e.value))], ['', false, ['333.333.333', '566.666.667']]);
        await q.locator('#kd-tg-total').press('End'); await q.keyboard.type('0');
        const them = await chu(q, '#kd-tg-warn');
        await q.keyboard.press('Backspace'); await q.keyboard.press('Tab');
        T.same('… thêm chữ số vào chỉ tiêu đang có: đọc đúng, không chê dấu chấm của màn', [them, await triCua(q, '#kd-tg-total'), await chu(q, '#kd-tg-warn')], ['Tổng chi tiết 900.000.000 ≠ chỉ tiêu tháng 9.000.000.000', '900.000.000', '']);
        await T.bam(q, '#kd-modal-close'); await T.bam(q, o(8, 'npp'));
        const so = () => q.$$eval('#kd-tg-total, .kd-tg-amt', (l) => l.map((e) => e.value)), le = [await so(), await chu(q, '#kd-tg-warn')];
        for (const sel of ['#kd-tg-total', '.kd-tg-amt']) { await q.locator(sel).press('End'); await q.keyboard.type(' tỷ'); await q.keyboard.press('Tab'); }
        T.same('chỉ tiêu lẻ dưới 1.000đ (bản trước đọc "1.500.000.000" thành 1,5): hiện cả phần lẻ, thêm "tỷ" thì ra đúng số lúc đầu', [...le, await so(), await chu(q, '#kd-tg-warn')], [['1,5', '1,5'], `Chỉ tiêu tháng: ${QUA_NHO}`, ['1.500.000.000', '1.500.000.000'], '']);
        await T.bam(q, '#kd-modal-close'); await T.bam(q, o(9, 'npp'));
        tra = hong(417, { _server_messages: J([J({ message: BI })]) });
        const khoa1 = await luuCham();
        T.same('đang lưu thì chưa sửa được gì trong hộp; người khác vừa sửa ô này: nói ra, hộp và số đã gõ còn nguyên, lưới phía sau tải lại', [khoa1, await toast(q), await triCua(q, '#kd-tg-total'), await q.$eval('#kd-tg-total', (e) => e.matches(':disabled')), tai],
            [true, `Lỗi lưu chỉ tiêu NPP T9/2026: ${BI}`, '900.000.000', false, 2]);
        const moi = '2026-12-24 09:30:00.000002';
        tra = { modified: moi };
        await luuCham();
        dau = null;   // máy chủ chưa khởi động lại: không cho biết dấu giờ
        await T.bam(q, '#kd-btn-refresh');
        await T.bam(q, o(9, 'npp'));
        await luuCham();
        T.same('gửi kèm dấu giờ của ô lúc mở; máy chủ bản cũ không cho biết thì không gửi', [gui.map((x) => ('modified' in x ? x.modified : 'không gửi')), gui[0].items.map((x) => x.chi_tieu)], [['2026-12-24 08:00:00.000001', '2026-12-24 08:00:00.000001', 'không gửi'], [333333333, 566666667]]);
        T.same('nút làm mới ở đầu trang nói đang tải, chưa nói đã xong', await (async () => { await q.click('#kd-btn-refresh'); return toast(q); })(), 'Đang tải lại dữ liệu…');
        await q.context().close();

        // Tổng quan giữ số 2 phút trong trang: vừa lưu chỉ tiêu thì phải đọc lại
        const goi = [], x = await w.mo('#/', { chan: async (ten) => { goi.push(ten); return ten === 'save_target' ? { ok: 1 } : undefined; } });
        const sang = async (r) => { goi.length = 0; await x.evaluate((h) => { location.hash = h; }, r); await cho(100); await T.yen(x); return goi.filter((t) => t === 'get_overview').length; };
        await sang('#/chitieu');
        const chuaLuu = await sang('#/');
        await sang('#/chitieu'); await T.bam(x, o(9, 'npp')); await go(x, '#kd-tg-total', '77 tr'); await T.bam(x, '#kd-tg-save');
        T.same('lưu chỉ tiêu xong về Tổng quan là số mới; không lưu gì thì không đọc lại', [chuaLuu, await sang('#/')], [0, 1]);
        await x.context().close();

        // Mạng chậm: câu trả lời của lần mở trước về sau lúc lưu là số cũ, không được giữ lại
        let tha1, lan = 0;
        const giu = new Promise((ok) => { tha1 = ok; setTimeout(ok, 12000); });
        const y = await w.mo('#/them', { chan: async (ten, a, that) => {
            if (ten === 'save_target') return { ok: 1 };
            if (ten !== 'get_overview') return undefined;
            const d = await that(), cu = !lan++;
            d.total.attainment_pct = cu ? 12 : 57;
            if (cu) await giu;
            return d;
        } });
        await y.evaluate(() => { location.hash = '#/'; }); await y.waitForSelector('#kd-ov-kpis'); await cho(300);
        await y.evaluate(() => { location.hash = '#/chitieu'; });
        await y.click(o(9, 'npp')); await go(y, '#kd-tg-total', '77 tr'); await y.click('#kd-tg-save');
        await y.waitForFunction(() => !document.getElementById('kd-tg-save'));
        tha1(); await cho(200); await T.yen(y);
        await y.evaluate(() => { location.hash = '#/'; }); await cho(100); await T.yen(y);
        T.same('… kể cả khi câu trả lời của lần mở trước về sau lúc lưu', [(await oSo(y, '% Đạt chỉ tiêu'))[0].split(' ')[0], lan], ['57%', 2]);
        await y.context().close();
    },

    /** Mỗi lời gọi của mỗi màn hỏng riêng lẻ, rồi cả màn hỏng: phải báo lỗi ở đúng chỗ, bấm Thử lại (Làm mới) thì màn đủ như mở lúc bình thường. */
    async loi() {
        const IM = { get_npp_payment: '/', get_item_groups: null };   // chỉ là phần phụ của màn: hỏng thì màn không báo thành khối
        const motMan = async (r) => {
            const goi = new Set(), hash = `#${r}`;
            // Máy chủ thử chạy vai thường: màn Quản trị cho trang tưởng là quản trị, danh sách tài khoản là phản hồi thay.
            const them = (ten) => (ten === 'list_portal_users' ? { users: [], levels: [] } : undefined);
            const truoc = r !== '/quan-tri' ? null : (x) => x.addInitScript(() => { let v; Object.defineProperty(window, 'PKD_CONTEXT', { get: () => v, set: (y) => { v = { ...y, isAdmin: true }; } }); });
            const mau = await w.mo(hash, { truoc, chan: async (ten) => { goi.add(ten); return them(ten); } }), dung = await man(mau);
            await mau.context().close();
            for (const ten of [...goi, null]) {
                if (ten in IM && (IM[ten] === null || IM[ten] === r)) continue;
                let hu = true;
                const p = await w.mo(hash, { truoc, chan: async (t) => (hu && (!ten || t === ten) ? hong(500) : them(t)) });
                const bao = await p.$$eval('#kd-view .kd-error', (l) => l.map((e) => e.innerText)), hop = await p.evaluate(() => window.__hopFrappe), con = p.loi.filter((x) => !x.startsWith('500 '));
                hu = false;
                await T.bam(p, ten ? '.kd-retry' : '#kd-btn-refresh');   // cả màn hỏng thì thử nút làm mới ở đầu trang
                await p.evaluate(() => { document.getElementById('kd-toast-mount').innerHTML = ''; });
                const lai = await man(p), khac = p.loi.filter((x) => !x.startsWith('500 '));
                T.check(`${decodeURIComponent(r)}: ${ten || 'mọi lời gọi'} hỏng → báo lỗi, ${ten ? 'Thử lại' : 'Làm mới'} thì đủ`, bao.length && bao.every((x) => x.includes('Máy chủ gặp lỗi (mã 500).')) && !hop.length && !khac.length && J(lai) === J(dung),
                    J({ bao: bao.slice(0, 2), hop, loi: [...con, ...khac].slice(0, 2), lech: lai.chu !== dung.chu ? [lai.chu.slice(0, 200), dung.chu.slice(0, 200)] : J(lai.chon) !== J(dung.chon) ? [lai.chon, dung.chon] : J(lai.ve) !== J(dung.ve) ? 'biểu đồ' : '' }));
                await p.context().close();
            }
        };
        /** Màn đang có số, một thao tác sau đó mới hỏng: [màn, thao tác, lời gọi nào hỏng, khối nào phải biến mất, phản hồi thay]. */
        const bam = (sel) => (p) => p.click(sel), chon = (sel, v) => (p) => p.selectOption(sel, v), la = (t, k, v) => (ten, a) => ten === t && (!k || a[k] === v);
        const SAU = [['/mt', bam('.kd-mt-chain'), (ten, a) => ten === 'get_mt_dashboard' && a.chain, '#kd-mt-outlets table', coSieuThi], ['/ql-sp?k=npp', bam('.kd-sp-cov-drill'), la('sku_white_space'), '#kd-sp-cov-detail table'],
            [`/ql-khach?k=mt&c=${E(D)}`, bam('.kd-ot-drill'), la('mt_outlet_detail'), '#kd-ot-detail table', haiSieuThi], ['/khampha', async (p) => { await p.selectOption('#kd-ex-dim', 'customer'); await p.click('#kd-ex-run'); }, la('get_revenue_breakdown', 'dimension', 'customer'), '#kd-ex-result table, #kd-ex-chart-card'],
            ['/ql-ov?k=npp', chon('#kd-ql-period', '12'), la('overview'), '.kd-ql-dep, #kd-ql-kpis .kd-kpi-card'], ['/ql-sp?k=npp', chon('#kd-sp-period', '12'), la('products'), '#kd-sp-main, #kd-sp-old'], ['/ql-target?k=npp', chon('#kd-tg2-period', '12'), la('targets'), '#kd-tg2-totals .kd-kpi-card, #kd-tg2-table table'],
            [`/ql-khach?k=npp&c=${E(A)}`, chon('#kd-d-period', '3'), la('customer_detail'), '#kd-d-body .kd-card'], ['/ql-ds?k=npp', chon('#kd-ds-year', '2024-2025'), la('sales_matrix'), 'table'], ['/theongay', chon('#kd-dd-channel', 'mt'), la('get_daily_sales'), '#kd-dd-body .kd-stat-tile'],
            ['/chitieu', chon('#kd-tg-year', '2025'), la('get_targets'), 'table'], ['/', chon('#kd-bc-channel', 'mt'), la('get_business_report'), '#kd-bc-body .kd-card'], ['/', chon('#kd-gov-channel', 'mt'), la('get_governance'), '#kd-gov-body .kd-card'], ['/tet', chon('#kd-tet-channel', 'mt'), la('get_tet_business'), '#kd-tb-body .kd-card'],
            ['/lichsu', chon('#kd-ls-k', 'mt'), la('get_overview'), '#kd-ls-body .kd-ls-kpis'],
            [`/congno/${E(A)}`, (p) => p.click('[data-period="all"]'), la('get_ledger'), '#kd-no-ledger table, #kd-no-ledger .kd-no-flow']];
        const motViec = async ([r, lam, trung, cu, nen]) => {
            const xong = async (p) => { await lam(p); await cho(50); await T.yen(p); };
            const mau = await w.mo(`#${r}`, { chan: nen }); await xong(mau);
            const dung = await man(mau); await mau.context().close();
            let hu = false;
            const p = await w.mo(`#${r}`, { chan: async (ten, a, that) => (hu && trung(ten, a) ? hong(500) : nen?.(ten, a, that)) });
            hu = true;
            await xong(p);
            const bao = await p.$$eval('#kd-view .kd-error', (l) => l.map((e) => e.innerText)), con = await p.$$eval(cu, (l) => l.filter((e) => e.offsetParent).length);
            hu = false;
            await T.bam(p, '.kd-retry');
            const lai = await man(p), khac = p.loi.filter((x) => !x.startsWith('500 '));
            T.check(`${decodeURIComponent(r)}: đang có số, ${lam.toString().match(/click\(sel/) ? 'bấm xem chi tiết' : 'đổi lựa chọn'} thì hỏng (${cu}) → số cũ không ở lại, Thử lại thì đủ`, bao.length === 1 && !con && !khac.length && J(lai) === J(dung),
                J({ bao, con, loi: khac.slice(0, 2), lech: lai.chu !== dung.chu ? [lai.chu.slice(0, 200), dung.chu.slice(0, 200)] : J(lai.chon) !== J(dung.chon) ? [lai.chon, dung.chon] : '' }));
            await p.context().close();
        };
        const viec = [...MAN.map((r) => () => motMan(r)), ...SAU.map((x) => () => motViec(x))];
        await Promise.all([0, 1, 2, 3].map(async () => { while (viec.length) await viec.shift()(); }));
    },

    /** Từng kiểu lỗi: câu nói gì, nút gì. */
    async cauloi() {
        const noi = (...cau) => ({ _server_messages: J(cau.map((message) => J({ message }))) });
        const CAU = [[500, 'Máy chủ gặp lỗi (mã 500). Thử lại mà vẫn lỗi thì báo quản trị.'], [502, 'Máy chủ đang bận hoặc đang khởi động lại (mã 502). Thử lại sau ít phút.'],
            [429, 'Gửi quá nhiều yêu cầu. Chờ một phút rồi thử lại.'], [0, 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'], [200, 'Máy chủ trả về nội dung không đọc được.', '<html>trang của nhà mạng</html>'],
            [417, 'Kênh không hợp lệ: x', noi('Kênh không hợp lệ: x')], [417, 'Máy chủ chưa cập nhật xong. Thử lại sau ít phút.', noi("Failed to get method for command pkd.api.manager.receivables with module 'pkd.api.manager' has no attribute 'receivables'")], [417, 'Lỗi một Lỗi & hai', noi('<p>Lỗi <b>một</b></p>', 'Lỗi<br>&amp; hai<img src=x onerror="window.__xss=1">')], [417, 'Máy chủ gặp lỗi (mã 417). Thử lại mà vẫn lỗi thì báo quản trị.'],
            [403, 'Chỉ Phòng Kinh doanh truy cập được.', noi('Chỉ Phòng Kinh doanh truy cập được.')], [403, 'Tài khoản này không có quyền dùng phần này.'], [401, 'Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập.', { session_expired: 1 }],
            [403, 'Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập.', noi('Login to access'), 'Guest'], [400, 'Trang mở đã lâu, máy chủ không nhận nữa. Tải lại trang rồi làm tiếp.', noi('Invalid Request')]], ra = [];
        for (const [ma, , than, ai = 'kd@thu.local'] of CAU) {
            const p = await w.mo('#/ql-debt?k=npp', { chan: async () => hong(ma, than), truoc: (x) => x.context().addCookies([{ name: 'user_id', value: E(ai), url: w.goc }]) });
            ra.push([ma, await chu(p, '.kd-error .kd-text-sm'), await chu(p, '.kd-retry'), await p.evaluate(() => [...window.__hopFrappe, ...(window.__xss ? ['mã lạ đã chạy'] : [])]), p.loi.filter((x) => /^(JS|console|màn)/.test(x))]);
            await p.context().close();
        }
        T.same('mỗi kiểu lỗi một câu, một nút; Frappe không bật thêm hộp thoại', ra, CAU.map(([ma, cau]) => [ma, cau, [400, 401, 403].includes(ma) ? 'Tải lại trang' : 'Thử lại', [], []]));

        const x = await w.mo('#/them');
        await fetch(`${w.goc}/bc`);
        await x.evaluate(() => { location.hash = '#/npp'; }); await cho(50); await T.yen(x);
        T.same('mở /kd trước, mở cổng khác của cùng phiên sau: thẻ /kd vẫn gọi được', [await x.$$eval('.kd-error', (l) => l.map((e) => e.innerText)), await x.$$eval('.kd-kpi-card', (l) => l.length > 0), x.loi], [[], true, []]);
        await x.context().close();

        let hu = true;
        const p = await w.mo('#/ql-debt?k=npp', { dt: true, chan: async () => (hu ? hong(401) : undefined) }), khung = await p.$('.kd-error');
        await T.sach(Object.assign(p, { loi: p.loi.filter((x) => !x.startsWith('401 ')) }), 'khối báo lỗi trên điện thoại');
        T.check('nút trong khối báo lỗi đủ to cho ngón tay', (await (await p.$('.kd-retry')).boundingBox()).height >= 44);
        hu = false;
        await Promise.all([p.waitForNavigation(), p.click('.kd-retry')]); await T.yen(p);
        T.check('hết phiên: nút tải lại cả trang', khung && !await p.$('.kd-error') && await p.$('.kd-kpi-card'));
        await p.context().close();

        // Khám phá: lượt chạy hỏng, bộ lọc đang sai mà bấm Thử lại
        let chet = true;
        const k = await w.mo('#/khampha', { chan: async (ten) => (chet && ten === 'get_revenue_breakdown' ? hong(500) : undefined) });
        const thay = () => k.evaluate(() => [document.getElementById('kd-ex-stale').hidden, document.querySelectorAll('#kd-ex-result .kd-skeleton').length, document.getElementById('kd-ex-result').innerText.trim()]);
        await k.selectOption('#kd-ex-preset', 'custom'); await k.fill('#kd-ex-from', '2026-12-20'); await k.fill('#kd-ex-to', '2026-12-01');
        const chuaCo = (await thay())[0];
        await T.bam(k, '#kd-ex-result .kd-retry');
        const nguoc = [await thay(), await toast(k)];
        chet = false;
        await k.fill('#kd-ex-from', '2026-11-20'); await T.bam(k, '#kd-ex-run');
        T.same('Khám phá: chạy hỏng rồi đổi bộ lọc thì không nói "số bên dưới"; Thử lại lúc ngày ngược thì nhắc, không để khung chờ', [chuaCo, nguoc, (await thay()).slice(0, 2), !!await k.$('#kd-ex-result table')],
            [true, [[true, 0, 'Chọn bộ lọc rồi bấm "Chạy".'], 'Khoảng ngày bị ngược: ngày bắt đầu sau ngày kết thúc'], [true, 0], true]);
        await k.context().close();

        const banDo = [];
        for (const xu of [(r) => r.abort(), (r) => r.fulfill({ status: 503, body: 'x' })]) {
            const m = await w.mo('#/', { truoc: (x) => x.route(/vn34\.geo\.json/, xu) });
            banDo.push(await m.$$eval('#kd-view .kd-text-muted', (l) => l.map((e) => e.innerText.trim()).find((x) => /bản đồ:/.test(x))));
            await m.context().close();
        }
        T.same('không tải được bản đồ: nói bằng tiếng Việt', banDo, ['Không vẽ được bản đồ: không kết nối được máy chủ. Kiểm tra mạng rồi tải lại trang.', 'Không vẽ được bản đồ: máy chủ báo lỗi (mã 503).']);

        const q = await w.mo('#/them', { truoc: (x) => x.route((u) => u.pathname.endsWith('/views/npp.js'), (r) => (hu ? r.abort() : r.continue())) });
        hu = true;
        await q.evaluate(() => { location.hash = '#/npp'; }); await cho(100); await T.yen(q);
        const bao = [await chu(q, '.kd-error .kd-empty-title'), await chu(q, '.kd-retry')];
        hu = false;
        await Promise.all([q.waitForNavigation(), q.click('.kd-retry')]); await T.yen(q);
        T.same('file của màn tải hỏng: báo, tải lại trang thì mở được', [bao, !!await q.$('#kd-npp-body .kd-kpi-card, #kd-npp-body .kd-stat-tile, #kd-npp-body .kd-card')], [['Không mở được màn này', 'Tải lại trang'], true]);
        await q.context().close();
    },

    /** Lưu hỏng, danh mục nhóm hàng hỏng, đăng xuất. */
    async luuhong() {
        const noi = (cau) => ({ _server_messages: J([J({ message: cau })]) });
        const p = await w.mo(QL, { chan: async (ten) => (ten === 'set_target' ? hong(417, noi('Khách này đang bị khoá.')) : ten === 'set_targets_bulk' ? hong(500) : undefined) });
        await go(p, oTien(A), '88.000.000');
        await T.bam(p, nutLuu(A));
        const mot = await toast(p);
        await T.bam(p, '#kd-tg2-saveall');
        T.same('Mục tiêu: lưu hỏng thì nói lý do của máy chủ, số vừa gõ còn nguyên', [mot, await toast(p), await triCua(p, oTien(A)), await p.evaluate(() => window.__hopFrappe)],
            ['Lỗi lưu: Khách này đang bị khoá.', 'Lỗi lưu: Máy chủ gặp lỗi (mã 500). Thử lại mà vẫn lỗi thì báo quản trị.', '88.000.000', []]);
        await p.context().close();

        // Danh mục nhóm hàng hỏng: ba màn dùng nó vẫn chạy, và nói ra
        const o = (t, k) => `td[data-thang="${t}"][data-kenh="${k}"]`;
        let hu = true;
        const chan = async (ten, a, that) => {
            if (ten === 'get_item_groups') return hu ? hong(403) : undefined;
            if (ten === 'save_target') return hong(500);
            if (ten !== 'get_targets') return undefined;
            const d = await that();
            d.cells = [{ nam: 2026, thang: 10, kenh: 'npp', chi_tieu_thang: 9e8, items: [{ item_group: 'Hàng Tết', chi_tieu: 9e8 }] }];
            return d;
        };
        const c = await w.mo('#/chitieu', { chan });
        await T.bam(c, o(10, 'npp'));
        T.same('Chỉ tiêu, danh mục nhóm hàng hỏng: ma trận vẫn có, nhóm đã lưu còn nguyên, nói vì sao thiếu danh mục', [await c.locator('#kd-tg-grid .kd-matrix-cell').count(), await triCua(c, '.kd-tg-ig'), await chu(c, '#kd-tg-nogroups')],
            [36, 'Hàng Tết', 'Chưa tải được danh mục nhóm hàng: Tài khoản này không có quyền dùng phần này.']);
        await T.bam(c, '#kd-tg-save');
        T.same('Chỉ tiêu: lưu hỏng thì hộp còn mở, bấm Lưu lại được', [await toast(c), await c.$eval('#kd-tg-save', (e) => e.disabled)], ['Lỗi lưu chỉ tiêu NPP T10/2026: Máy chủ gặp lỗi (mã 500). Thử lại mà vẫn lỗi thì báo quản trị.', false]);
        hu = false;
        await T.bam(c, '#kd-modal-close'); await T.bam(c, o(10, 'npp'));
        T.check('… mở lại hộp thì tự tải lại danh mục', await c.locator('.kd-tg-ig option').count() > 2 && await chu(c, '#kd-tg-nogroups') === '');
        await c.context().close();
        const nhom = (await w.api('pkd.api.explore.get_item_groups')).map((g) => [g.name, false]), CHUA = [['Tất cả', false], ['Chưa tải được danh mục, bấm nút làm mới', true]];
        for (const [r, sel, cham, nut] of [['#/khampha', '#kd-ex-ig', '#kd-ex-result table', '#kd-ex-run'], ['#/tet', '#kd-tet-ig', '#kd-tb-body .kd-card', '#kd-tet-run']]) {
            let hu2 = true;
            const k = await w.mo(r, { chan: async (ten) => (ten === 'get_item_groups' && hu2 ? hong(403) : undefined) }), o2 = () => k.$eval(sel, (e) => [...e.options].map((x) => [x.text, x.disabled]));
            T.same(`${r}: danh mục nhóm hàng hỏng → màn vẫn chạy, ô chọn nói chưa tải được`, [!!await k.$(cham), await o2(), await k.locator('.kd-error').count()], [true, CHUA, 0]);
            await T.bam(k, nut);
            const vanHong = await o2();
            hu2 = false;
            await T.bam(k, nut);
            const co = await o2();
            await k.selectOption(sel, nhom[0][0]);
            await T.bam(k, nut);
            T.same(`${r}: nút ngay trong màn tải lại danh mục; bấm nhiều lần không lặp dòng, nhóm đang chọn còn nguyên`, [vanHong, co, await o2(), await triCua(k, sel)], [CHUA, [['Tất cả', false], ...nhom], [['Tất cả', false], ...nhom], nhom[0][0]]);
            await k.context().close();
        }

        // Đăng xuất
        for (const [ma, cau] of [[200, null], [401, null], [500, 'Chưa đăng xuất được: Máy chủ gặp lỗi (mã 500). Thử lại mà vẫn lỗi thì báo quản trị.']]) {
            const x = await w.mo('#/them', { chan: async (ten) => (ten === 'logout' ? (ma === 200 ? {} : hong(ma)) : undefined), truoc: (t) => t.route((u) => u.pathname === '/login', (r) => r.fulfill({ body: 'trang đăng nhập' })) });
            await x.click('#kd-btn-account'); await x.click('#kd-acct-logout'); await cho(400);
            T.same(`đăng xuất, máy chủ trả ${ma}`, [new URL(x.url()).pathname, cau && await toast(x)], [cau ? '/kd' : '/login', cau]);
            await x.context().close();
        }
    },

    /** Không tải được thư viện biểu đồ: mọi số, mọi bảng y nguyên, chỗ biểu đồ ghi một câu. */
    async bieudo() {
        const CAU = 'Không tải được biểu đồ. Kiểm tra mạng rồi bấm nút làm mới ở đầu trang.', viec = MAN.filter((r) => r !== '/quan-tri');
        await Promise.all([0, 1, 2, 3].map(async () => {
            while (viec.length) {
                const r = viec.shift(), co = await w.mo(`#${r}`), dung = await man(co), khong = await w.mo(`#${r}`, { truoc: (x) => x.route(/jsdelivr/, (y) => y.abort()) }), nay = await man(khong);
                T.same(`${decodeURIComponent(r)}: không có thư viện biểu đồ → chữ và số y nguyên, ${dung.ve.length} biểu đồ ghi một câu`, [nay.chu.replaceAll(` ${CAU}`, ''), nay.chu.split(CAU).length - 1, nay.chon, khong.loi], [dung.chu, dung.ve.length, dung.chon, []]);
                await co.context().close(); await khong.context().close();
            }
        }));
    },

    /** Bảng phân trang, nút chọn kiểu xem. */
    async bang() {
        const p = await w.mo('#/theongay'), trang = () => chu(p, '#kd-dd-days .kd-pager-info');
        await p.evaluate(() => { const o = document.getElementById('kd-dd-q'); for (let i = 0; i < 260; i++) { o.value = i % 2 ? 'a' : ''; o.dispatchEvent(new Event('input', { bubbles: true })); } });
        const truoc = await trang();
        await p.click('#kd-dd-days [data-pt-next]');
        T.same('gõ tìm khách 260 lần rồi sang trang ở bảng theo ngày: nút còn chạy', [truoc, await trang()], ['Trang 1/3 · 24 dòng', 'Trang 2/3 · 24 dòng']);
        await p.context().close();

        const q = await w.mo('#/ql-sp?k=npp'), xem = async () => [await q.$$eval('.kd-sp-upmode', (l) => l.filter((b) => getComputedStyle(b).color === 'rgb(255, 255, 255)').map((b) => b.textContent.trim())), await chu(q, '#kd-sp-up')];
        const gia = await xem();
        await T.bam(q, '.kd-sp-upmode[data-mode="pct"]');
        const pt = await xem();
        await q.evaluate(() => { location.hash = '#/them'; }); await cho(100); await T.yen(q);
        await q.evaluate(() => { location.hash = '#/ql-sp?k=npp'; }); await cho(100); await T.yen(q);
        const moi = await xem();
        await q.evaluate(() => history.go(-2)); await cho(100); await T.yen(q);
        T.same('Tăng mạnh: mở lại màn thì xếp theo Giá trị, Quay lại thì theo % như lúc rời; nút đang tô khớp với bảng', [gia[0], pt[0], moi, await xem()], [['Giá trị'], ['%'], gia, pt]);
        await q.context().close();

        // Bảng chuỗi MT dài hơn một trang: bấm tên chuỗi ở trang sau
        const m = await w.mo('#/mt', { chan: async (ten, a, that) => {
            const d = await coSieuThi(ten, a, that);
            if (d && !a.chain) d.chains = Array.from({ length: 24 }, (_, i) => ({ ...d.chains[i % d.chains.length], customer: `CH-${i}`, customer_name: `Siêu thị thử ${i}` }));
            return d;
        } }), mo = [];
        for (const trang2 of [false, true, true]) {
            if (trang2) await m.click('#kd-mt-chains [data-pt-next]');
            const o = m.locator('.kd-mt-chain').nth(3), ten = await o.innerText();
            await o.click(); await cho(50); await T.yen(m);
            mo.push([ten, await m.evaluate(() => location.hash), (await chu(m, '#kd-mt-outlets h3'))?.replace('🏬 Siêu thị của: ', ''), (await chu(m, '#kd-mt-outlets tbody'))?.split(' 5')[0]]);
        }
        T.same('chuỗi MT: bấm tên chuỗi ở trang 1, 2, 3 đều ra siêu thị của đúng chuỗi đó, vẫn ở màn MT', [mo, m.loi], [[3, 13, 23].map((i) => [`Siêu thị thử ${i}`, '#/mt', `Siêu thị thử ${i}`, `Điểm giao của CH-${i}`]), []]);
        await m.context().close();
    },

    /** Đổi kỳ thì ô chọn khác trên màn giữ nguyên. */
    async giuchon() {
        const p = await w.mo('#/ql-sp?k=npp'), O = '#kd-sp-ws', co = await p.$$eval(`${O} option`, (l) => l.map((e) => e.value)), sau = [];
        await T.chonO(p, O, co[1]);
        for (const n of ['3', '6']) { await T.chonO(p, '#kd-sp-period', n); sau.push([await triCua(p, O), await chu(p, '#kd-sp-ws-list')]); }
        const dung = []; for (const n of [3, 6]) dung.push((await w.api('pkd.api.manager.white_space', { channel: 'npp', item_group: co[1], months: n })).length);
        T.same('Phân tích sản phẩm: đổi kỳ vẫn xem nhóm hàng đang chọn, danh sách của đúng nhóm đó', [co.length > 1, sau.map(([v]) => v), sau.map(([, c], i) => (dung[i] ? !c.includes('đều đã có') : c.includes(`đều đã có "${co[1]}"`)))], [true, [co[1], co[1]], [true, true]]);
        await p.context().close();
    },

    /** Sang kênh khác, phản hồi của kênh mới chưa về mà đã gõ tìm, chọn lọc, bấm nút: không được hiện bảng của kênh trước. */
    async dangtai() {
        const VIEC = [['ql-ov', 'overview', '#kd-ql-table', async (p) => { await p.fill('#kd-ql-search', 'npp'); await p.selectOption('#kd-ql-f-rank', 'C'); await p.selectOption('#kd-ql-f-rank', ''); }],
            ['ql-sp', 'products', '#kd-sp-skutable', async (p) => { await p.fill('#kd-sp-skusearch', 'b'); await p.click('.kd-sp-upmode[data-mode="pct"]'); await p.click('.kd-sp-upmode[data-mode="abs"]'); }]];
        for (const [man_, ham, cham, viec] of VIEC) {
            let giu = false, tha;
            const cua = new Promise((ok) => { tha = ok; });
            const p = await w.mo(`#/${man_}?k=npp`, { chan: async (ten) => { if (ten === ham && giu) await cua; return undefined; } }), truoc = await p.locator(`${cham} tbody tr`).count();
            giu = true;
            await p.evaluate((r) => { location.hash = r; }, `#/${man_}?k=mt`);
            await p.waitForFunction(() => /MT/.test(document.querySelector('.kd-view-banner')?.innerText));
            await viec(p); await cho(100);
            const giua = await p.evaluate(() => [document.querySelectorAll('#kd-view tbody tr').length, /NPP Thử Nghiệm|Không có/.test(document.getElementById('kd-view').innerText)]);
            tha(); await cho(50); await T.yen(p);
            const o = man_ === 'ql-ov' ? '#kd-ql-search' : '#kd-sp-skusearch', chu1 = await triCua(p, o), tim = await chu(p, cham), q = await w.mo(`#/${man_}?k=mt`);
            await q.fill(o, chu1); await cho(50);
            T.same(`${man_}: kênh MT chưa tải xong thì chưa có bảng nào, tải xong thì lọc theo chữ đã gõ`, [truoc > 0, giua, tim === await chu(q, cham) && tim.length > 10, p.loi], [true, [0, false], true, []]);
            await p.context().close(); await q.context().close();
        }
    },

    /** Quản trị người dùng: mật khẩu và mã QR chỉ có một lần, về lúc người tạo đã sang màn khác thì cũng không được mất. */
    async taikhoan() {
        const KQ = { user: '0900000001@pkd.local', full_name: 'Người Thử', mobile: '0900000001', password: 'mk-thu-<b>1', level: 'quan_ly_kenh', level_label: 'Quản lý kênh', quick_url: `${w.goc}/dang-nhap?token=abc`, expires_days: 7 };
        let tha, tra = KQ;
        const p = await w.mo('#/quan-tri', {
            truoc: (x) => x.addInitScript(() => { let c; Object.defineProperty(window, 'PKD_CONTEXT', { get: () => c, set: (v) => { c = { ...v, isAdmin: 1 }; } }); }),
            chan: async (ten) => {
                if (ten === 'list_portal_users') return { users: [{ user: 'a@x', full_name: 'Tài khoản cũ', level: 'truong_phong', level_label: 'Trưởng phòng', enabled: 1 }] };
                if (!['create_portal_user', 'renew_qr'].includes(ten)) return undefined;
                await new Promise((ok) => { tha = ok; });
                return ten === 'renew_qr' ? { user: 'a@x', full_name: 'Tài khoản cũ', quick_url: 'https://thu.local/qr-moi' } : tra;
            },
        });
        const sang = async (r) => { await p.evaluate((h) => { location.hash = h; }, r); await cho(100); await T.yen(p); }, loi = () => p.loi.filter((x) => /^(JS|console)/.test(x));
        const tao = async () => { await p.fill('#kd-adm-name', 'Người Thử'); await p.fill('#kd-adm-mobile', '0900000001'); await p.click('#kd-adm-create'); await cho(100); };
        const xongRoi = async () => { tha(); await cho(150); await T.yen(p); };
        const thay = () => p.evaluate(() => ['#kd-adm-pw', '#kd-adm-url'].map((s) => document.querySelector(s)?.innerText ?? null));
        T.same('màn Quản trị: không chữ của người viết phần mềm', (await chu(p, '#kd-view')).match(/\b(portal|user|server|site|toggle)\b/gi), null);
        await tao(); await xongRoi();
        T.same('… nút chép ghi tiếng Việt', await p.locator('#kd-adm-copy-pw, #kd-adm-copy').allInnerTexts(), ['📋 Chép', '📋 Chép đường dẫn']);
        T.same('tạo tài khoản, ở nguyên màn: hiện mật khẩu và đường dẫn, ô nhập trống lại', [await thay(), await triCua(p, '#kd-adm-name'), await toast(p)], [[KQ.password, KQ.quick_url], '', 'Đã tạo tài khoản cho 0900000001']);
        await p.setViewportSize({ width: 1280, height: 600 });   // bảng mật khẩu nằm dưới ô nhập: màn mở từ đầu trang, phải tự cuộn tới
        await tao(); await sang('#/them'); await xongRoi();
        const bao = await toast(p);
        await sang('#/quan-tri');
        const thayNgay = async () => { await cho(900); return p.evaluate(() => { const r = document.getElementById('kd-adm-pw').getBoundingClientRect(); return scrollY > 0 && r.top > 60 && r.bottom < innerHeight; }); };
        const moLai = await thay(), trongMan = await thayNgay();
        await sang('#/them'); await sang('#/quan-tri');
        T.same('sang màn khác lúc đang tạo: báo đã tạo, mở lại màn thì thấy ngay mật khẩu, còn đủ đường dẫn, chỉ một lần', [bao, moLai, trongMan, await thay(), loi()],
            ['Đã tạo tài khoản: Người Thử. Mở lại màn Quản trị người dùng để lấy mật khẩu và mã QR.', [KQ.password, KQ.quick_url], true, [null, null], []]);
        await tao(); await sang('#/npp'); await xongRoi();
        await p.evaluate(() => { window.scrollTo(0, 300); setTimeout(() => { location.hash = '#/quan-tri'; }, 60); });
        T.same('… trang đang trôi mà mở lại màn: vẫn thấy ngay mật khẩu', await thayNgay(), true);
        await T.yen(p);
        await tao(); await sang('#/them'); await sang('#/quan-tri');
        await p.fill('#kd-adm-name', 'Người Khác'); await xongRoi();
        T.same('… mở lại màn trước khi tạo xong: hiện ngay ở đó, tên đang nhập cho người sau còn nguyên', [await thay(), await triCua(p, '#kd-adm-name')], [[KQ.password, KQ.quick_url], 'Người Khác']);
        await p.click('[data-adm-qr]'); await sang('#/them'); await xongRoi();
        const baoQr = await toast(p);
        await sang('#/quan-tri');
        T.same('mã QR mới cũng vậy', [baoQr, await thay()], ['QR đăng nhập mới: Tài khoản cũ. Mở lại màn Quản trị người dùng để lấy mã QR.', [null, 'https://thu.local/qr-moi']]);
        tra = hong(417, { _server_messages: J([J({ message: 'Số điện thoại đã có tài khoản: 0900000001' })]) });
        await tao(); await sang('#/them'); await xongRoi();
        T.same('tạo hỏng lúc đã sang màn khác: nói rõ tài khoản nào', [await toast(p), loi()], ['Lỗi tạo tài khoản 0900000001: Số điện thoại đã có tài khoản: 0900000001', []]);
        await p.context().close();
    },

    /** Thanh dưới trên điện thoại: màn nào cũng sáng đúng một mục; màn mở từ "Thêm" thì sáng "Thêm". */
    async thanhduoi() {
        const p = await w.mo('#/them', { dt: true }), thay = [], dung = [];
        const MUC = { '/': 'Tổng quan', '/theongay': 'Theo ngày', '/npp': 'NPP', '/mt': 'MT', '/dulich': 'Du lịch', '/congno': 'Công nợ', [`/congno/${E(A)}`]: 'Công nợ' };
        for (const r of MAN.filter((x) => !x.startsWith('/khach/'))) {
            // đi từ một màn sáng mục khác: mục của màn trước còn sáng thì lộ ra
            for (const h of [MUC[r] ? '#/them' : '#/npp', `#${r}`]) { await p.evaluate((x) => { location.hash = x; }, h); await cho(60); }
            thay.push([r, await p.$$eval('#kd-bottom-nav .kd-active', (l) => l.map((e) => e.innerText.trim()))]);
            dung.push([r, [MUC[r] || 'Thêm']]);
        }
        T.same('thanh dưới: mỗi màn sáng đúng một mục', thay, dung);
        await p.context().close();
    },

    /** Mã khách có "/", "%", "?" nằm thẳng trong đường dẫn máy chủ trả về (route = "/khach/<mã>"): bấm tên khách vẫn mở đúng trang. */
    async duongdan() {
        const KH = ['Đại lý thử A/B', 'Đại lý thử 100% C', 'Đại lý thử D? E', 'Đại lý thử %20 F'], hoi = [], cuaA = await w.api('pkd.api.customer.get_customer_detail', { customer: A }), nhu = (k) => ({ customer: k, customer_name: k, route: `/khach/${k}` });
        const nhieu = (l) => KH.map((k) => ({ ...l[0], ...nhu(k) }));
        const chan = async (ten, a, that) => {
            if (ten === 'get_customer_detail') { hoi.push(a.customer); return { ...cuaA, profile: { ...cuaA.profile, name: a.customer, customer_name: a.customer } }; }
            const d = ['get_npp_dashboard', 'get_mt_dashboard', 'get_tourism_dashboard', 'get_governance'].includes(ten) ? await that() : undefined;
            if (ten === 'get_npp_dashboard') d.debt.top = nhieu(d.debt.top);
            if (ten === 'get_mt_dashboard') d.chains = nhieu(d.chains);
            if (ten === 'get_tourism_dashboard') { d.new_customers = { ...d.new_customers, count: KH.length, list: KH.map(nhu) }; }
            if (ten === 'get_governance') d.movers.down = KH.map((k) => ({ ...nhu(k), prev90: 9e6, cur90: 1e6, delta: -8e6, pct: -88.9 }));
            return d;
        };
        for (const r of ['/npp', '/mt', '/dulich', '/']) {
            const p = await w.mo(`#${r}`, { chan }), mo = [], ten = (k) => p.locator(`#kd-view a[href^="#/khach/"]`, r === '/mt' ? { hasText: '👤' } : { hasText: k });
            hoi.length = 0;
            for (const [i, k] of KH.entries()) {
                await (r === '/mt' ? ten(k).nth(i) : ten(k).first()).click(); await cho(50); await T.yen(p);
                mo.push(await chu(p, '.kd-view-banner-title'));
                await p.goBack(); await cho(50); await T.yen(p);
            }
            T.same(`${r}: bấm tên khách có "/", "%", "?" trong mã: mở đúng khách`, [hoi, mo, p.loi], [KH, KH, []]);
            await p.context().close();
        }
        const q = await w.mo('#/ql-khach?k=npp&c=Quà 5% A&x=%E1');
        T.check('dấu "%" viết thẳng sau dấu "?": màn vẫn mở', await q.$('#kd-d-pick') && !q.loi.some((x) => /^(JS|console)/.test(x)), J(q.loi));
        await q.context().close();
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
