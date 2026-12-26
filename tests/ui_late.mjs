// Phản hồi về muộn trên cổng /kd: rời màn, đổi kênh, đổi khách, đổi kỳ khi lượt trước CHƯA tải xong. Trang + view thật, API thật trên MariaDB.
//
//	node tests/ui_late.mjs [chữ …]     chỉ chạy các ca có tên chứa một trong các chữ này
//
// Mỗi ca: giữ phản hồi của lượt trước lại, làm lựa chọn sau cùng, đợi màn đúng rồi mới thả. Màn phải y nguyên: giống hệt lúc mở thẳng, không
// báo lỗi đè lên, không số của kênh / khách / kỳ kia. Có ca giữ thư viện biểu đồ (lần tải đầu, mạng chậm) thay vì phản hồi. DB = BC_TEST_DB (mặc định pkd_test_ui_late) + "_<cổng>", bị XOÁ và dựng lại;
// cổng = UI_PORTS, mặc định 8216.
import { chay, cho, coSieuThi, haiSieuThi, J, man } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8216').split(','), CHON = process.argv.slice(2);
const E = encodeURIComponent, A = 'NPP Thử Nghiệm A', C = 'NPP Thử Nghiệm C', B = 'NPP Thử Nghiệm B', D = 'NPP Thử Nghiệm D';
let T, w;

const toi = (hash) => (p) => p.evaluate((h) => { location.hash = h; }, hash);
const chon = (sel, v) => (p) => p.selectOption(sel, v);
/** Mỗi khách, mỗi kỳ một siêu thị bịa mang tên khách và kỳ đó: bảng tháng của lượt trước đè lên thì thấy ngay. */
const sieuThiRieng = async (ten, a, that) => (ten !== 'mt_chain_outlets' ? undefined
    : { ...await that(), outlets: [{ outlet: 'DC', title: `Siêu thị của ${a.customer}, ${a.months} tháng`, revenue: 1e6, monthly: {} }] });
const DICH = new Map();
/** Màn đúng của ca: mở `dau` rồi làm thẳng việc sau cùng. */
function dung(khoa, dau, sau, chan) {
    if (!DICH.has(khoa)) {
        DICH.set(khoa, (async () => {
            const p = await w.mo(dau, { chan });
            await sau(p); await cho(50); await T.yen(p);
            const ra = await man(p);
            await p.context().close();
            return ra;
        })());
    }
    return DICH.get(khoa);
}

/** dau: màn mở sẵn; truoc: việc có phản hồi bị giữ; sau: lựa chọn sau cùng. loi: phản hồi muộn là lỗi máy chủ. file: giữ file này thay vì phản hồi;
 *  ham: chỉ giữ phản hồi của hàm này. muon: còn giữ thì màn chưa thể đúng, chỉ so sau khi thả. mo: màn mở thẳng để lấy màn đúng, nếu khác dau.
 *  them: việc làm sau khi thả, màn đang xem phải còn bấm được như thường. */
async function ca({ ten, dau = '#/them', truoc, sau, khoa = ten, loi = false, file = null, ham = null, muon = false, mo = dau, chan = null, them = null }) {
    const p = await w.mo(dau, { chan });
    let giu = true, tha, n = 0;
    const cua = new Promise((ok) => { tha = ok; });
    await p.route((u) => (file ? u.pathname.endsWith(file) : u.pathname === '/'), async (r) => {
        if (!giu || (ham && !(r.request().postData() || '').includes(ham))) return r.fallback();
        n++;
        await cua;
        return loi ? r.fulfill({ status: 500, json: { exception: 'lỗi thử' } }) : r.fallback();
    });
    await truoc(p);
    for (let i = 0, cu = 0; i < 125 && !(n && n === cu); i++) { cu = n; await cho(40); }   // giữ ĐỦ các lượt gọi của việc trước
    giu = false;
    const [, can] = await Promise.all([sau(p), dung(khoa, mo, sau, chan)]);
    let kip = muon;
    for (let i = 0, yen = 0; muon && i < 100 && yen < 4; i++) { yen = p.dangGoi ? 0 : yen + 1; await cho(50); }   // lượt sau đã vẽ xong phần không phải chờ
    for (let i = 0; i < 160 && !kip; i++) { kip = J(await man(p)) === J(can); if (!kip) await cho(50); }
    tha();
    await cho(60); await T.yen(p);
    if (them) { await them(p); await cho(50); await T.yen(p); }
    const dich = them ? await dung(`${khoa}, làm thêm`, mo, async (q) => { await sau(q); await cho(50); await T.yen(q); await them(q); }, chan) : can;
    const cuoi = await man(p), hong = p.loi.filter((x) => !(loi && x.startsWith('500')));
    T.check(ten, n > 0 && kip && J(cuoi) === J(dich) && !hong.length, J({ giu: n, kip, loi: hong.slice(0, 2),
        lech: cuoi.chu !== dich.chu ? [cuoi.chu.slice(0, 160), dich.chu.slice(0, 160)] : J(cuoi.chon) !== J(dich.chon) ? [cuoi.chon, dich.chon]
            : J(cuoi.ve) !== J(dich.ve) ? 'biểu đồ' : '' }));
    await p.context().close();
}

const ROI = ['/', '/theongay', '/lichsu', '/npp', '/mt', '/dulich', '/trungbay', '/tet', '/chitieu', '/khampha', '/npp-tt', `/khach/${E(A)}`,
    '/congno', `/congno/${E(A)}`,
    '/ql-ov?k=npp', '/ql-sp?k=npp', `/ql-khach?k=npp&c=${E(A)}`, '/ql-target?k=npp', '/ql-alert?k=npp', '/ql-debt?k=npp', '/ql-ds?k=npp'];
const QL = (r, k = 'npp') => `#/${r}?k=${k}`, KH = (c) => `${QL('ql-khach')}&c=${E(c)}`, NO = (c) => `#/congno/${E(c)}`;
const chuoi = (i) => (p) => p.evaluate((k) => document.querySelectorAll('.kd-mt-chain')[k].click(), i);
const doiKy = (r, sel, a, b) => ({ ten: `${r}: chọn ${a} tháng rồi ${b} tháng`, dau: QL(r), truoc: chon(sel, a), sau: chon(sel, b) });
/** Màn có ô chọn: [màn, ô chọn, giá trị chọn trước, giá trị chọn sau]. */
const bam = (sel, i = 0) => (p) => p.evaluate(([s, k]) => document.querySelectorAll(s)[k].click(), [sel, i]);
/** Lần đầu mở màn, thư viện biểu đồ chưa về: khối (có canvas ve) đã vẽ chữ, biểu đồ còn chờ, thì làm việc sau. */
const chuaCoBieuDo = (ten, mo, ve, sau) => ({ ten: `thư viện biểu đồ về chậm, ${ten}`, file: '/chart.umd.js', muon: true, mo, sau,
    truoc: async (p) => { await toi(mo)(p); await p.waitForSelector(ve, { state: 'attached' }); } });
const O_CHON = [['#/', '#kd-bc-channel', 'npp', 'mt'], ['#/', '#kd-gov-channel', 'npp', 'mt'], ['#/theongay', '#kd-dd-channel', 'npp', 'mt'], ['#/lichsu', '#kd-ls-k', 'npp', 'mt'],
    ['#/tet', '#kd-tet-channel', 'npp', 'mt'], ['#/chitieu', '#kd-tg-year', '2025', '2027']];
const CAC_CA = [
    ...ROI.map((r) => ({ ten: `rời ${decodeURIComponent(r)}`, khoa: 'them', truoc: toi(`#${r}`), sau: toi('#/them'), dau: '#/quan-tri' })),
    { ten: 'rời /npp khi file của màn chưa tải xong', khoa: 'them', truoc: toi('#/npp'), sau: toi('#/them'), dau: '#/quan-tri', file: '/views/npp.js' },
    ...['ql-ov', 'ql-sp', 'ql-target', 'ql-alert', 'ql-debt', 'ql-ds'].map((r) => ({ ten: `${r}: đổi kênh NPP sang MT`, truoc: toi(QL(r)), sau: toi(QL(r, 'mt')) })),
    { ten: 'ql-khach: đang chọn khách ở NPP, sang MT', truoc: toi(KH(A)), sau: toi(QL('ql-khach', 'mt')) },
    { ten: 'ql-khach: mở khách A rồi khách C', truoc: toi(KH(A)), sau: toi(KH(C)) },
    { ten: 'trang khách A rồi khách C', truoc: toi(`#/khach/${E(A)}`), sau: toi(`#/khach/${E(C)}`) },
    doiKy('ql-ov', '#kd-ql-period', '12', '6'), doiKy('ql-sp', '#kd-sp-period', '12', '6'), doiKy('ql-target', '#kd-tg2-period', '12', '3'),
    { ten: 'ql-khach: chọn 3 tháng rồi 6 tháng', dau: KH(A), truoc: chon('#kd-d-period', '3'), sau: chon('#kd-d-period', '6') },
    { ten: 'ql-khach: chọn khách C rồi khách B ở ô chọn', dau: KH(A), truoc: chon('#kd-d-pick', C), sau: chon('#kd-d-pick', B) },
    { ten: 'ql-khach: chọn khách C rồi bỏ chọn', dau: KH(A), truoc: chon('#kd-d-pick', C), sau: chon('#kd-d-pick', '') },
    { ten: 'mt: bấm chuỗi thứ nhất rồi chuỗi thứ hai', dau: '#/mt', chan: coSieuThi, truoc: chuoi(0), sau: chuoi(1) },
    { ten: 'ql-khach MT: siêu thị của khách chọn trước', dau: `${QL('ql-khach', 'mt')}&c=KH-THU-0101`, ham: 'mt_chain_outlets', chan: sieuThiRieng, truoc: chon('#kd-d-pick', D), sau: chon('#kd-d-pick', 'KH-UI-DAI') },
    { ten: 'ql-khach MT: siêu thị của kỳ chọn trước', dau: `${QL('ql-khach', 'mt')}&c=${E(D)}`, ham: 'mt_chain_outlets', chan: sieuThiRieng, truoc: chon('#kd-d-period', '3'), sau: chon('#kd-d-period', '6') },
    { ten: 'ql-khach MT: bấm siêu thị thứ nhất rồi thứ hai', dau: `${QL('ql-khach', 'mt')}&c=${E(D)}`, chan: haiSieuThi, truoc: bam('.kd-ot-drill', 0), sau: bam('.kd-ot-drill', 1) },
    { ten: 'ql-sp: mã bán chậm 90 ngày rồi 60 ngày', dau: QL('ql-sp'), truoc: chon('#kd-sp-slowdays', '90'), sau: chon('#kd-sp-slowdays', '60') },
    { ten: 'ql-sp: chiều sâu danh mục của kỳ chọn trước', dau: QL('ql-sp'), ham: 'catalog_depth', truoc: chon('#kd-sp-period', '12'), sau: chon('#kd-sp-period', '6') },
    { ten: 'ql-sp: khách chưa mua nhóm chọn trước', dau: QL('ql-sp'), truoc: chon('#kd-sp-ws', 'Hàng Tết'), sau: chon('#kd-sp-ws', 'Hàng truyền thống') },
    { ten: 'ql-sp: khách chưa nhập mã bấm trước', dau: QL('ql-sp'), truoc: bam('.kd-sp-cov-drill', 0), sau: bam('.kd-sp-cov-drill', 1) },
    { ten: 'tet: rời màn rồi mở lại khi danh sách nhóm hàng chưa về', mo: '#/them', ham: 'get_item_groups', muon: true, truoc: toi('#/tet'), sau: async (p) => { await toi('#/them')(p); await cho(200); await toi('#/tet')(p); } },
    chuaCoBieuDo('Giám sát: đổi phạm vi', '#/', '#kd-gov-flow', chon('#kd-gov-channel', 'mt')), chuaCoBieuDo('Kinh doanh chung: đổi kênh', '#/', '#kd-bc-cum', chon('#kd-bc-channel', 'mt')),
    chuaCoBieuDo('Tết: đổi kênh', '#/tet', '#kd-tb-kenh', chon('#kd-tet-channel', 'npp')), chuaCoBieuDo('Tết: đổi mùa', '#/tet', '#kd-tb-kenh', chon('#kd-tet-year', '2026')),
    chuaCoBieuDo('Tết: Làm mới', '#/tet', '#kd-tb-kenh', bam('#kd-tet-run')),
    ...O_CHON.map(([dau, sel, a, b]) => ({ ten: `${dau} ${sel}: chọn ${a} rồi ${b}`, dau, truoc: chon(sel, a), sau: chon(sel, b) })),
    ...[...O_CHON, [QL('ql-ov'), '#kd-ql-period', '12'], [QL('ql-sp'), '#kd-sp-period', '12'], [QL('ql-target'), '#kd-tg2-period', '12'], [KH(A), '#kd-d-period', '3'], [KH(A), '#kd-d-pick', C],
        [QL('ql-ds'), '#kd-ds-year', '2024-2025']].map(([dau, sel, a]) => ({ ten: `${dau} ${sel}: chọn ${a} rồi rời màn`, khoa: 'them', dau, truoc: chon(sel, a), sau: toi('#/them') })),
    // tab Công nợ: danh sách, trang một khách (hai lời gọi, sổ chi tiết hỏi sau); đổi kỳ sổ, khách A rồi khách B: ui_congno.mjs
    { ten: 'rời /congno/<mã> khi file của màn chưa tải xong', khoa: 'them', truoc: toi(NO(A)), sau: toi('#/them'), dau: '#/quan-tri',
        file: '/views/congno-khach.js' },
    { ten: 'rời /congno/<mã> khi chỉ còn chờ sổ chi tiết', khoa: 'them', truoc: toi(NO(A)), sau: toi('#/them'), dau: '#/quan-tri', ham: 'get_ledger' },
    { ten: 'congno/<mã>: chọn 12 tháng rồi rời màn', khoa: 'them', dau: NO(A), truoc: bam('[data-period="m12"]'), sau: toi('#/them') },
    { ten: 'congno: danh sách chưa về đã mở một khách', truoc: toi('#/congno'), sau: toi(NO(A)) },
    { ten: 'congno: một khách chưa về đã quay ra danh sách', truoc: toi(NO(A)), sau: toi('#/congno') },
    { ten: 'congno: mở kênh NPP rồi kênh MT, nút chọn kênh vẫn chạy', truoc: toi('#/congno?kenh=npp'), sau: toi('#/congno?kenh=mt'),
        them: bam('[data-channel="dulich"]') },
    { ten: 'congno: khách A chưa về đã sang hồ sơ của họ', truoc: toi(NO(A)), sau: toi(`#/khach/${E(A)}`) },
    { ten: 'congno: sổ chi tiết của khách A chưa về đã sang khách C', truoc: toi(NO(A)), sau: toi(NO(C)), ham: 'get_ledger' },
    // phản hồi muộn là lỗi: không được báo lỗi đè lên màn đang đúng
    ...[['/congno', {}], [`/congno/${E(A)}`, {}], [`/congno/${E(A)}`, { ham: 'get_ledger' }]].map(([r, x]) => ({
        ten: `rời ${decodeURIComponent(r)}, ${x.ham ? 'sổ chi tiết' : 'phản hồi'} là lỗi`, loi: true, khoa: 'them', truoc: toi(`#${r}`), sau: toi('#/them'),
        dau: '#/quan-tri', ...x })),
    { ten: 'congno: danh sách lỗi khi đã mở một khách', loi: true, khoa: 'congno: danh sách chưa về đã mở một khách', truoc: toi('#/congno'), sau: toi(NO(A)) },
    { ten: 'congno: khách A lỗi khi đã quay ra danh sách', loi: true, khoa: 'congno: một khách chưa về đã quay ra danh sách', truoc: toi(NO(A)),
        sau: toi('#/congno') },
    { ten: 'congno: sổ chi tiết của khách A lỗi khi đã sang khách C', loi: true, khoa: 'congno: sổ chi tiết của khách A chưa về đã sang khách C',
        truoc: toi(NO(A)), sau: toi(NO(C)), ham: 'get_ledger' },
    { ten: 'rời Tổng quan, phản hồi là lỗi', loi: true, khoa: 'them', truoc: toi('#/'), sau: toi('#/them'), dau: '#/quan-tri' },
    { ten: 'ql-ov: NPP lỗi khi đã sang MT', loi: true, khoa: 'ql-ov: đổi kênh NPP sang MT', truoc: toi(QL('ql-ov')), sau: toi(QL('ql-ov', 'mt')) },
    { ten: 'ql-alert: NPP lỗi khi đã sang MT', loi: true, khoa: 'ql-alert: đổi kênh NPP sang MT', truoc: toi(QL('ql-alert')), sau: toi(QL('ql-alert', 'mt')) },
    { ten: 'ql-debt: NPP lỗi khi đã sang MT', loi: true, khoa: 'ql-debt: đổi kênh NPP sang MT', truoc: toi(QL('ql-debt')), sau: toi(QL('ql-debt', 'mt')) },
    { ten: 'trang khách A lỗi khi đã sang khách C', loi: true, khoa: 'trang khách A rồi khách C', truoc: toi(`#/khach/${E(A)}`), sau: toi(`#/khach/${E(C)}`) },
    { ...doiKy('ql-sp', '#kd-sp-period', '12', '6'), ten: 'ql-sp: kỳ chọn trước lỗi', khoa: 'ql-sp: chọn 12 tháng rồi 6 tháng', loi: true },
    { ...doiKy('ql-target', '#kd-tg2-period', '12', '3'), ten: 'ql-target: kỳ chọn trước lỗi', khoa: 'ql-target: chọn 12 tháng rồi 3 tháng', loi: true },
    { ten: 'ql-khach: khách chọn trước lỗi', loi: true, khoa: 'ql-khach: chọn khách C rồi khách B ở ô chọn', dau: KH(A), truoc: chon('#kd-d-pick', C), sau: chon('#kd-d-pick', B) },
    { ten: 'ql-khach: danh sách khách của NPP lỗi khi đã sang MT', loi: true, khoa: 'ql-khach: đang chọn khách ở NPP, sang MT', truoc: toi(KH(A)), sau: toi(QL('ql-khach', 'mt')) },
    { ten: 'chitieu: năm chọn trước lỗi', loi: true, khoa: '#/chitieu #kd-tg-year: chọn 2025 rồi 2027', dau: '#/chitieu', truoc: chon('#kd-tg-year', '2025'), sau: chon('#kd-tg-year', '2027') },
    { ten: 'mt: chuỗi bấm trước lỗi', loi: true, khoa: 'mt: bấm chuỗi thứ nhất rồi chuỗi thứ hai', dau: '#/mt', chan: coSieuThi, truoc: chuoi(0), sau: chuoi(1) },
].filter((x) => !CHON.length || CHON.some((c) => x.ten.includes(c)));

await chay({ ten: 'ui_late', db: process.env.BC_TEST_DB || 'pkd_test_ui_late', cong: CONG }, async (san) => {
    T = san;
    w = await T.mayChu({});
    const viec = CAC_CA.slice();
    await Promise.all([0, 1, 2, 3].map(async () => { while (viec.length) await ca(viec.shift()); }));
});
