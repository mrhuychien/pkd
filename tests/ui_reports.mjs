// Kiểm phần "số hệ thống cũ" trên bốn màn báo cáo của cổng /kd: Tổng quan (Kinh doanh chung, Nhịp hôm nay, Các kênh, Giám sát),
// Theo ngày, Tết (Kinh doanh Tết, Nhịp mùa), Chỉ tiêu. Trang + view thật, API thật trên MariaDB.
//
//	node tests/ui_reports.mjs [nhóm…]   tự seed, tự mở và tự dừng máy chủ thử; không nêu nhóm = chạy hết
//	  tongquan theongay tet chitieu     "hôm nay" 24/12/2026, số cũ bật rồi tắt
//	  2026-06-10                        mới chuyển sang ERPNext: 90 ngày trước nằm ở hệ thống cũ, chưa vào cửa sổ Tết
//	  2027-03-15                        đã qua Tết, cặp so sang năm mới ("hết T2")
//
// DB = BC_TEST_DB, mặc định pkd_test_ui_a (mỗi máy chủ một DB <tên>_<cổng>, bị XOÁ và dựng lại); cổng = UI_PORTS, mặc định 8203,8204.
// Cần thêm như ui_lib.mjs. Chữ và số trên màn được so với cái TÍNH LẠI Ở ĐÂY từ chính phản hồi trang đã nhận (không nhập mã của view).
// Ca không có trong seed (tháng hở giữa hai hệ thống, giữa tháng đầu trên ERPNext…): sửa phản hồi thật trước khi trả cho trang.
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { J, sq, cho, so, tien, tang, phanTram, cap, doan, chu, bieuDo, dauVet, chay } from './ui_lib.mjs';

const NHOM = process.argv.slice(2), HOM_NAY = '2026-12-24', NGAY_KHAC = { '2026-06-10': moiChuyen, '2027-03-15': quaTet };
const MAN = { tongquan, theongay, tet, chitieu }, HASH = { tongquan: '#/', theongay: '#/theongay', tet: '#/tet', chitieu: '#/chitieu' };
let T, trang;   // sân thử, trang đang mở
/** Ca phải gặp thật ít nhất một lần: chữ chờ tính từ phản hồi, nên dữ liệu thử thiếu ca nào thì phép kiểm đạt mà chẳng thử gì. */
const CA = {}, ca = (o) => Object.entries(o).forEach(([k, v]) => { CA[k] ||= !!v; });

// ─── Bộ định dạng ────────────────────────────────────────────────────────────
const pt = (v, le = 1) => (v == null ? '—' : phanTram(v, le)), dem = (v) => (v == null ? '—' : so(v)), trieu = (v) => so((v || 0) / 1e6), ngay = (v) => v.split('-').reverse().join('/');
const tangSan = (v) => (v == null ? '—' : `${v >= 0 ? '▲' : '▼'} ${phanTram(Math.abs(v))}`);   // phần trăm máy chủ đã tính sẵn
const uoc = (v, e) => `${e ? '≈ ' : ''}${tien(v)}`, bo = (...l) => l.filter(Boolean);
/** Ô tăng trưởng: phần trăm + cặp số; khách / mã chưa nối mà kỳ này đã sang ERPNext (chuaRo): không phần trăm, số 0 là chưa biết. */
const oTang = (two, chuaRo) => (!two || (!two[0] && !two[1]) ? '—' : chuaRo && !two[0] ? `— / ${tien(two[1])}` : `${chuaRo ? '—' : tang(two)} ${cap(two)}`);
const cu = (r) => !!r.old_only, NHAN = ' hệ thống cũ', ten = (r) => sq(r.customer_name) + (cu(r) ? NHAN : ''), duong = (r) => (cu(r) ? null : `#/khach/${encodeURIComponent(r.route.slice(7))}`);
/** Hai số của cặp so, đơn vị triệu, giữ dấu như số lớn ngay trên. */
const capTrieu = (two) => `${trieu(two[0])} / ${trieu(two[1])}`;
/** Nhãn "hệ thống cũ" nghĩa là gì (như oldTagNote của old-figures.js, với khách). */
const NHAN_LA = 'Nhãn “hệ thống cũ”: khách chưa nối với khách trên ERPNext, có thể vẫn đang mua dưới tên khác.';
const tenHang = (r) => sq(cu(r) ? r.item_name : r.item_code);
/** ["2026-03", "2026-04", "2026-09"] → "T3–T4/2026, T9/2026" */
const dsThang = (l) => [...new Set(l)].sort().reduce((r, m) => {
    const [y, t] = (r.at(-1)?.[1] || '0-0').split('-').map(Number), sau = `${t === 12 ? y + 1 : y}-${String(t % 12 + 1).padStart(2, '0')}`;
    return sau === m ? [...r.slice(0, -1), [r.at(-1)[0], m]] : [...r, [m, m]];
}, []).map(([a, b]) => doan(a, b)).join(', ');
/** Tháng không hệ thống nào có đủ số; k = cur | prev, bỏ trống = cả hai. */
const ho = (d, k) => { const g = d.history?.gap || []; return Array.isArray(g) ? g : k ? g[k] || [] : [...(g.cur || []), ...(g.prev || [])]; };
/** Dòng nguồn số: mỗi khối đúng một dòng ở cuối; số cũ tắt thì không có. */
const nguon = (d, them = '') => (d.history ? [sq(`🕰 Số đến hết ${d.history.label} lấy từ hệ thống cũ, sau đó là hoá đơn trên ERPNext. ${ho(d).length
    ? `Thiếu số ${dsThang(ho(d))}: không hệ thống nào có đủ, nên kỳ có tháng đó thấp hơn thực tế và không tính tăng trưởng. ` : ''}${them}`)] : []);

// ─── Cách đọc màn ────────────────────────────────────────────────────────────
/** Chữ của mọi phần tử khớp sel. "-0" (số âm nhỏ làm tròn, có sẵn ở formatNumber) đọc như "0". */
const cacChu = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ').trim().replace(/^-0$/, '0')), sel);
/** Khối .kd-card có tiêu đề chứa chữ → bộ chọn của khối | null. */
const the = (p, tieuDe) => p.evaluate((t) => {
    const k = [...document.querySelectorAll('#kd-view .kd-card :is(h3, h4)')].find((h) => h.textContent.replace(/\s+/g, ' ').includes(t))?.closest('.kd-card');
    if (k && !k.id) k.id = `thu-${window.__thu = (window.__thu || 0) + 1}`;
    return k ? `#${k.id}` : null;
}, tieuDe);
/** Bảng trong khung, gộp mọi trang: [tiêu đề, …[chữ từng ô, link của dòng | null], dòng tổng?]; không có bảng → []. */
async function bang(p, khung) {
    const doc = () => p.evaluate((s) => {
        const t = document.querySelector(`${s} table`), o = (r, k = 'innerText') => [...r.cells].map((e) => e[k].replace(/\s+/g, ' ').trim());
        return t && [o(t.tHead.rows[0], 'textContent'), [...t.tBodies[0].rows].map((r) => [...o(r), r.querySelector('a')?.getAttribute('href') ?? null]),
            [...(t.tFoot?.rows || [])].map((r) => o(r))];
    }, khung);
    const ra = await doc(), nut = `${khung} [data-pt-next]:not([disabled])`;
    while (ra && await p.$(nut)) { await p.$eval(nut, (b) => b.click()); ra[1].push(...(await doc())[1]); }
    return ra ? [ra[0], ...ra[1], ...ra[2]] : [];
}
/** Mở màn (đóng trang trước), giữ lại phản hồi trang đã nhận: p.nhan[tên hàm]. sua(tên, args, lấy phản hồi thật) → phản hồi thay | undefined. */
async function moMan(m, man, { dt = false, sua = () => undefined } = {}) {
    await trang?.context().close();
    const nhan = {}, chan = async (h, a, that) => (nhan[h === 'get_target_attainment' && a.thang ? 'nhom_hang' : h] = await sua(h, a, that) ?? await that());
    return trang = Object.assign(await m.mo(HASH[man], { dt, chan }), { nhan });
}
const xem = async (p, nhan, ...kiem) => { await T.sach(p, nhan); for (const k of kiem) await k(p, nhan); };   // kiểm chung, rồi các phép kiểm số

// ─── Kinh doanh chung ────────────────────────────────────────────────────────
async function kiemBaoCao(p, nhan) {
    const d = p.nhan.get_business_report, v = p.nhan.get_province_sales, c = d.compare, t = d.totals, pv = d.prev.totals, B = '#kd-bc-body';
    const caNam = c?.label === 'cả năm', thieu = ho(d, 'prev').length, cot = c ? [`Tăng trưởng (${c.label})`] : [], rk = d.ref_customers || [];
    const chuaRo = (r) => cu(r) && c.end.slice(0, 7) > d.history.cutover, lo = (r) => chuaRo(r) && !r.compare[0];   // chưa nối, số 0 sau ngày chuyển = chưa biết
    const goc = (r) => sq(r.customer_name).toLowerCase(), trung = (r) => cu(r) && d.top_customers.some((x) => !cu(x) && goc(x) === goc(r)), dt = p.viewportSize().width < 768;
    ca({ 'so các tháng đã trọn': c?.closed, 'so cả năm': caNam, 'kỳ đem so thiếu tháng': !c && thieu, 'năm nay thiếu tháng': ho(d, 'cur').length,
        'khách chưa nối trong top 20': c && d.top_customers.some(cu), 'mã chỉ có ở hệ thống cũ': c && d.top_products_revenue.some(cu), 'khách lớn năm trước chưa nối': rk.some(lo),
        'khách lớn năm trước nghỉ mua': rk.some((r) => !r.compare[0] && !lo(r)), 'khách lớn năm trước còn mua': rk.some((r) => r.compare[0]),
        'khách lớn năm trước trùng tên một khách trong top 20': rk.some(trung), 'khách lớn năm trước trên điện thoại': dt && rk.length > 3 });
    T.same(`${nhan}: một câu nói rõ kỳ đem so`, (await cacChu(p, `${B} > .kd-text-muted`)).slice(1), c ? (c.closed ? [`Tăng trưởng chỉ so các tháng đã trọn: ${
        doan(c.start, c.end)} với ${doan(c.prev_start, c.prev_end)}; dưới phần trăm là hai số đó.`] : [])
        : [`Chưa tính tăng trưởng: ${ho(d).length ? `thiếu số ${dsThang(ho(d))}` : 'chưa có tháng nào trọn để so với năm trước'}.`]);
    const truoc = (x) => (!x || caNam ? '' : thieu ? ` năm trước ${x} (thiếu ${thieu} tháng)` : ` cả năm trước ${x}`), lon = (x) => (Math.abs(x) >= 1e6 ? trieu(x) : '');
    const thieuSo = !c && ho(d, 'cur').length ? `thiếu số ${dsThang(ho(d, 'cur'))}` : '';
    const o = (k) => (c ? `${tang(c.totals[k])} (${c.label}) ${capTrieu(c.totals[k])}` : thieuSo || '— so với năm trước') + truoc(lon(pv[k]));
    const tyLe = [0, 1].map((i) => (c?.totals.gross[i] ? pt(-c.totals.returns[i] / c.totals.gross[i] * 100, 2) : '—'));
    T.same(`${nhan}: bốn ô lớn`, await cacChu(p, `${B} .kd-stat-tile > :not(.kd-stat-label)`), [trieu(t.gross), o('gross'),
        trieu(t.returns), sq((c ? `${c.label}: ${capTrieu(c.totals.returns)}` : thieuSo) + truoc(lon(pv.returns))), trieu(t.net), o('net'),
        pt(t.return_rate_pct, 2), sq((c ? `${c.label}: ${tyLe.join(' / ')}` : thieuSo) + truoc(pv.return_rate_pct == null ? '' : pt(pv.return_rate_pct, 2)))]);
    T.same(`${nhan}: 24 ô tháng, tháng thiếu số hay chưa tới là "—"`, await cacChu(p, `${B} .kd-month-value`),
        ['gross', 'returns'].flatMap((k) => d.months.map((x) => (!x[k] && (ho(d, 'cur').includes(x.key) || x.key > d.asof.slice(0, 7)) ? '—' : trieu(x[k])))));
    T.same(`${nhan}: năm kênh so với năm trước`, await cacChu(p, `${B} .kd-old-mini`), d.channels.map((k) => sq(`${c && !caNam ? 'So cùng kỳ' : 'So năm trước'}${
        c ? ` (${c.label})` : ''} ${tang(c?.channels_net[k.key])} ${c ? capTrieu(c.channels_net[k.key]) : ''}`)));
    T.check(`${nhan}: tiêu đề tỷ trọng kênh nói đúng khoảng thời gian`, await the(p, `Tỷ trọng các kênh (thực bán, ${ho(d, 'cur').length ? `thiếu ${dsThang(ho(d, 'cur'))}` : 'cả năm'})`));
    const ds = (tenCot, rows, chuoi) => (c ? [[tenCot, 'Thực bán', ...cot].join(' ')] : []).concat(rows.map((r) => `${chuoi(r)} ${tien(r.net)}${c ? ` ${oTang(r.compare, chuaRo(r))}` : ''}`));
    const docDs = async (tieuDe) => cacChu(p, `${await the(p, tieuDe)} ${c ? '.kd-old-list > div' : '.kd-flex.kd-justify-between'}`);
    T.same(`${nhan}: ngành hàng`, await docDs('Tỷ trọng theo ngành hàng'), ds('Ngành hàng', d.nganh_hang, (r) => sq(r.label)));
    T.same(`${nhan}: 10 mã hàng, mã của hệ thống cũ hiện bằng tên`, await docDs('theo sản phẩm TOP 10'), ds('Mã hàng', d.top_products_revenue, (r) => tenHang(r) + (cu(r) ? NHAN : '')));
    T.same(`${nhan}: top 20 khách đủ mọi trang, khách chưa nối không link`, await bang(p, await the(p, 'Chi tiết top 20 khách')),
        [['Khách', 'Thực bán', '%', ...cot], ...d.top_customers.map((r) => [ten(r), tien(r.net), pt(r.share_pct), ...(c ? [oTang(r.compare, chuaRo(r))] : []), duong(r)])]);
    const chua = caNam ? 'không' : 'chưa', kr = await the(p, `Khách lớn của năm trước ${chua} vào top 20 năm nay`);
    if (rk.length) T.same(`${nhan}: điện thoại chỉ hiện ba khách một trang`, await p.$$eval(`${kr} tbody tr`, (l) => l.length), Math.min(rk.length, dt ? 3 : 10));
    T.same(`${nhan}: khách lớn năm trước ngoài top 20, có câu giải thích dấu "—"`, kr && [await cacChu(p, `${kr} .kd-old-note`), ...await bang(p, kr)], rk.length
        ? [rk.some(lo) ? [NHAN_LA] : [], ['Khách', `Năm trước (${c.label})`, `Năm nay (${c.label})`], ...rk.map((r) => [ten(r) + (trung(r) ? ' trùng tên một khách trong top 20, chưa nối' : ''), tien(r.compare[1]), lo(r) ? '—' : r.compare[0] ? tien(r.compare[0]) : `${chua} mua`, duong(r)])] : null);
    const lac = v.unmatched.find((u) => u.raw === '(số hệ thống cũ, không rõ tỉnh)'), gc = await chu(p, '#kd-bc-map-note'), boDem = v.provinces.some((r) => r.buyers === null);
    ca({ 'không đếm được khách theo tỉnh': boDem, 'số cũ không rõ tỉnh': lac });
    T.same(`${nhan}: bảng tỉnh`, await bang(p, '#kd-bc-prov'), [['Tỉnh/TP', 'Thực bán', '%', 'Khách', ...(v.compare ? cot : [])],
        ...v.provinces.map((r) => [r.province, tien(r.net), pt(r.share_pct), dem(r.buyers), ...(v.compare ? [oTang(r.compare)] : []), null])]);
    T.check(`${nhan}: nói vì sao không đếm được khách; số cũ không rõ tỉnh không bị coi là lỗi nhập`,
        (await chu(p, '#kd-bc-prov')).includes('Số khách chỉ đếm được khi cả năm nằm trên ERPNext.') === boDem
        && gc.includes(lac ? `${tien(lac.net)} của hệ thống cũ không ghi tỉnh.` : 'tô cùng màu).') && /⚠/.test(gc) === v.unmatched.length > (lac ? 1 : 0), gc);
    const trong = (r, x) => !x && (ho(d).includes(r.key) || r.key > d.asof.slice(0, 7)), M = (r, x) => (trong(r, x) ? null : Math.round((x || 0) / 1e6)), nam = (l) => l.map((r) => M(r, r.gross + r.returns));
    const bd = async (id) => (await bieuDo(p, id))?.sets.map((s) => s.data) ?? null;   // luỹ kế: gặp tháng thiếu số hay chưa tới thì dừng hẳn; cộng số đồng rồi mới làm tròn
    const congDon = (l) => l.map((r, i) => (nam(l).slice(0, i + 1).includes(null) ? null : M(r, l.slice(0, i + 1).reduce((a, x) => a + x.gross + x.returns, 0)))), [lkNay, lkTruoc] = [d.months, d.prev.months].map(congDon);
    ca({ 'luỹ kế: năm trước thiếu số từ tháng đầu': lkNay[0] !== null && lkTruoc[0] === null, 'luỹ kế: năm nay thiếu số từ tháng đầu': lkNay[0] === null });
    T.same(`${nhan}: biểu đồ tháng và luỹ kế, tháng thiếu số để trống`, [await bd('kd-bc-inout'), await bd('kd-bc-cum')],
        [[d.months.map((r) => M(r, r.gross)), d.months.map((r) => M(r, r.returns)), nam(d.prev.months)], lkNay[0] === null ? null : lkTruoc[0] === null ? [lkNay] : [lkNay, lkTruoc]]);
    const homNay = d.asof.split('-').map(Number), dang = !ho(d, 'cur').length && homNay[2] < new Date(homNay[0], homNay[1], 0).getDate() && d.months.find((m) => m.key === d.asof.slice(0, 7));
    ca({ 'luỹ kế: tháng đang chạy chưa hết': dang && lkTruoc[0] !== null, 'luỹ kế: năm đã xong': !dang && lkTruoc[0] !== null });
    T.same(`${nhan}: câu dưới biểu đồ luỹ kế`, await cacChu(p, `${await the(p, 'Luỹ kế thực bán')} .kd-text-muted`), [lkNay[0] === null ? `Chưa tính được luỹ kế của năm này: thiếu số ${dsThang(ho(d, 'cur'))}.`
        : lkTruoc[0] === null ? `Không vẽ năm trước: thiếu số ${dsThang(ho(d, 'prev'))}.` : `So cùng tháng của hai năm tài chính, cộng dồn từ ${d.months[0].label}. Khoảng cách hai đường là mức tăng/giảm tích luỹ${dang ? `, trừ ${dang.label}: tháng này mới có ${homNay[2]} ngày, đường năm trước là cả tháng` : ''}.${ho(d).length ? ' Năm có tháng thiếu số thì đường luỹ kế dừng trước tháng đó.' : ''}`]);
    const h = v.history, tronCu = h.cur && v.period.end.slice(0, 7) <= h.cutover;
    ca({ 'bản đồ: năm trọn ở hệ thống cũ': tronCu, 'bản đồ: năm ở cả hai hệ thống': h.cur && !tronCu, 'bản đồ: năm chỉ có hoá đơn trên ERPNext': !h.cur });
    T.check(`${nhan}: nguồn tỉnh của bản đồ`, gc.startsWith(`Nguồn tỉnh: ${tronCu ? 'tỉnh ghi ở khách trong hệ thống cũ' : `${v.source === 'customer' ? 'tỉnh trong hồ sơ khách (hoá đơn trên ERPNext chưa có cột tỉnh)' : 'cột tỉnh trên hoá đơn'}${h.cur ? '; phần của hệ thống cũ theo tỉnh ghi ở khách' : ''}`} · doanh số chưa VAT`), gc);
    T.same(`${nhan}: tên mã trên hai biểu đồ, đơn vị số lượng`, [(await bieuDo(p, 'kd-bc-topsp')).labels.map(sq), (await bieuDo(p, 'kd-bc-spqty')).labels.map(sq),
        !!await the(p, `10 SP bán số lượng nhiều nhất${d.qty_unit ? ` (${d.qty_unit})` : ''}`)], [d.top_products_revenue.map(tenHang), d.top_products_qty.map(tenHang), true]);
    T.same(`${nhan}: một dòng nguồn số ở cuối`, [await cacChu(p, `${B} > .kd-old-note`), await cacChu(p, `${B} > :last-child`)], [nguon(d), nguon(d)]);
}

// ─── Nhịp hôm nay, Các kênh, Giám sát ────────────────────────────────────────
async function kiemNhip(p, nhan) {
    const d = p.nhan.get_overview, t = d.total, l = t.ly_month;
    ca({ 'nhịp: tháng này năm trước ở hệ thống cũ': l, 'các kênh: tháng này năm trước ở hệ thống cũ': d.channels.some((k) => k.ly_month) });
    T.same(`${nhan}: nhịp tháng này so với tháng trước và cả tháng này năm trước`, await cacChu(p, '#kd-ov-kpis .kd-kpi-card:first-child .kd-kpi-sub'), [
        `${tangSan(t.growth_pct)} so tháng trước${l && t.yoy_pct == null ? '' : ` · ${tangSan(t.yoy_pct)} so năm trước`} (${t.prev_mtd == null ? 'tháng trước không có số theo ngày' : 'cùng số ngày'})`,
        ...(l ? [`Bằng ${pt(l.reached_pct)} cả tháng ${l.label} (${tien(l.gross)})`] : []), `Trả về ${tien(t.returns_mtd)} · Thực bán ${tien(t.net_mtd)}`]);
    T.same(`${nhan}: các kênh`, await cacChu(p, '#kd-ov-channels .kd-dash-sub'), d.channels.flatMap((k) => [`${tangSan(k.growth_pct)} · ${so(k.boxes_mtd)} thùng`,
        ...(k.ly_month?.reached_pct != null ? [`bằng ${pt(k.ly_month.reached_pct)} cả ${k.ly_month.label}`] : []),
        ...(k.attainment_pct != null ? [`đạt ${pt(k.attainment_pct, 0)}`] : ['npp', 'mt', 'dulich'].includes(k.key) ? ['chưa đặt chỉ tiêu'] : [])]));
    ca({ 'chỉ tiêu: mới giao cho một phần các kênh': t.target && Math.abs(t.target_net - t.net_mtd) >= 1 });
    T.same(`${nhan}: % đạt chỉ tiêu lấy số nào chia cho số nào`, await cacChu(p, '#kd-ov-kpis .kd-kpi-card:nth-child(3) .kd-kpi-sub'), !t.target ? ['Chưa đặt chỉ tiêu tháng này'] : [`Thực bán ${tien(t.target_net)} / chỉ tiêu ${tien(t.target)}`,
        ...(Math.abs(t.target_net - t.net_mtd) >= 1 ? [`Chỉ tính kênh có chỉ tiêu: ${t.target_channels.join(', ')}`] : [])]);
    T.same(`${nhan}: cơ cấu nhóm hàng: đủ các nhóm bán ra, không câu thừa`, [(await bieuDo(p, 'kd-ov-mix'))?.sets[0].data ?? [], await p.isVisible('#kd-ov-mix-note')], [d.mix_item_group.map((x) => x.amount), !!d.mix_rest]);
    const n = d.aging_total, q = p.nhan.get_action_queues.queues;
    T.same(`${nhan}: tổng nợ, DSO`, await cacChu(p, '#kd-ov-kpis .kd-kpi-card:last-child .kd-kpi-sub'), [`Tổng nợ ${tien(n.total)} · DSO ${d.history && n.dso == null ? '—' : `~${Math.round(n.dso)} ngày`}`,
        ...(n.unknown >= 1 ? [`Chưa kể ${tien(n.unknown)} không rõ tuổi nợ`] : [])]);
    T.same(`${nhan}: hàng đợi, hàng nào chỉ tính hoá đơn trên ERPNext`, await p.evaluate(() => [...document.querySelectorAll('#kd-ov-queues > .kd-card')].map((e) => [...e.querySelectorAll('h4, .kd-badge, .kd-old-note')]
        .map((x) => x.innerText.trim()))), q.map((x) => [x.label, String(x.count), ...(x.erp_only ? [`Chỉ tính hoá đơn trên ERPNext, sau ${d.history.label}.`] : [])]));
}

async function kiemGiamSat(p, nhan) {
    const d = p.nhan.get_governance, h = d.history || {}, B = '#kd-gov-body', tu = new Date(`${d.meta.asof}T00:00:00Z`), back = d.health.back_90;
    tu.setUTCDate(tu.getUTCDate() - 89);   // 90 ngày gần nhất tính cả hôm nay
    ca({ 'giám sát: tháng của hệ thống cũ': d.flow.some((f) => f.old), 'giám sát: khách chưa nối': h.unlinked });
    T.same(`${nhan}: nói rõ khi 90 ngày trước nằm ở hệ thống cũ`, (await cacChu(p, `${B} > .kd-text-muted`)).slice(1), h.partial_90
        ? [`Chưa so được với 90 ngày trước: khoảng đó có phần nằm ở hệ thống cũ, chỉ có số theo tháng.${tu.toISOString().slice(0, 7) <= h.cutover
            ? ` Số 90 ngày bên dưới cũng mới gồm phần sau ${h.label}, trên ERPNext.` : ''}`] : []);
    T.same(`${nhan}: khách mới, khách cũ quay lại`, await cacChu(p, `${B} .kd-stat-tile:nth-child(2) .kd-stat-sub`), [`đơn đầu tiên trong 90 ngày qua${back ? ` · ${so(back)} khách cũ quay lại` : ''}`]);
    for (const [tieuDe, rows] of [['Giảm sút mạnh nhất', d.movers.down], ['Tăng trưởng mạnh nhất', d.movers.up]]) {
        const khung = await the(p, tieuDe), b = await bang(p, khung);
        T.same(`${nhan}: ${tieuDe.toLowerCase()}`, b.length ? b.slice(1).map((r) => r[0]) : (await chu(p, `${khung} .kd-empty`)).replace(/^\W+/, ''), rows.length
            ? rows.map((r) => sq(r.customer_name) + (r.is_new ? ' Mới' : '') + (r.is_back ? ' Quay lại' : '')) : h.partial_90 ? 'Chưa so được với 90 ngày trước' : 'Không có biến động đáng kể');
    }
    T.same(`${nhan}: chú giải ghi tháng nào lấy số từ hệ thống cũ`, await p.evaluate(() => ['kd-gov-flow', 'kd-gov-ret'].map((id) => {
        const c = window.Chart.getChart(id);
        return c.data.labels.map((_, i) => c.options.plugins.tooltip.callbacks.footer?.([{ dataIndex: i }]) || '');
    })), [0, 1].map(() => d.flow.map((f) => (f.old ? 'Số của hệ thống cũ' : ''))));
    T.same(`${nhan}: nguồn số, khách chưa nối không tính`, await cacChu(p, `${B} .kd-old-note`),
        nguon(d, h.unlinked ? `${so(h.unlinked)} khách của hệ thống cũ chưa nối với khách trên ERPNext không tính vào mới / rời bỏ.` : ''));
}

async function tongquan(m) {
    let p = await moMan(m, 'tongquan');
    await xem(p, 'Tổng quan 1280', kiemBaoCao, kiemNhip, kiemGiamSat);
    for (const fy of ['2025-2026', '2023-2024', '2022-2023']) {   // cả năm ở hệ thống cũ; năm trước thiếu tháng; cả hai năm thiếu tháng
        await T.chonO(p, '#kd-bc-fy', fy);
        T.check(`đổi sang năm ${fy}`, (await chu(p, '#kd-bc-body')).startsWith(`Năm tài chính ${fy}`));
        await xem(p, `Tổng quan ${fy}`, kiemBaoCao);
    }
    await p.hover(`#kd-bc-map path[data-n="${p.nhan.get_province_sales.provinces[0].province}"]`, { force: true });
    T.check('bản đồ: không đếm được khách thì ghi "—"', / Khách mua: —$/.test(await chu(p, '.kd-vnmap-tip')), await chu(p, '.kd-vnmap-tip'));
    for (const [o, v] of [['bc-fy', '2026-2027'], ['bc-channel', 'npp'], ['gov-channel', 'mt']]) await T.chonO(p, `#kd-${o}`, v);
    T.check('chọn kênh ở hai khối', p.nhan.get_business_report.channel === 'npp' && p.nhan.get_governance.meta.label !== 'Toàn công ty');
    await xem(p, 'Tổng quan, NPP và giám sát MT', kiemBaoCao, kiemGiamSat);
    const quayLai = (d) => ({ ...d, health: { ...d.health, back_90: 3 }, movers: { ...d.movers, up: d.movers.up.map((r, i) => (i ? r : { ...r, is_back: true })) } });
    const trungTen = (d) => { const ten = d.top_customers.find((r) => !r.old_only)?.customer_name, i = d.ref_customers?.findIndex((r) => r.old_only) ?? -1; return i < 0 ? d
        : { ...d, ref_customers: d.ref_customers.map((r, j) => (j === i ? { ...r, customer_name: ` ${ten.toUpperCase()}` } : r)) }; };
    const traNhieu = (d) => (d.compare ? { ...d, compare: { ...d.compare, channels_net: { ...d.compare.channels_net, khac: [-2.4e6, -11.6e6] } } } : d);   // kênh trả nhiều hơn mua: giữ dấu trừ
    const haiHe = (d) => ({ ...d, history: { ...d.history, cur: true } });   // năm tài chính có tháng ở cả hai hệ thống: seed không có vì ngày chuyển trùng đầu năm
    const thieuGiua = (d) => ({ ...d, months: d.months.map((r, i) => (i === 2 ? { ...r, gross: 0, returns: 0, net: 0 } : r)), history: { ...d.history, gap: { cur: [d.months[2].key], prev: [] } } });
    p = await moMan(m, 'tongquan', { dt: true, sua: async (h, a, that) => (h === 'get_governance' ? quayLai(await that()) : h === 'get_business_report' ? (a.channel === 'dulich' ? thieuGiua(await that()) : traNhieu(trungTen(await that()))) : h === 'get_province_sales' && a.fiscal_year !== '2025-2026' ? haiHe(await that()) : undefined) });
    await xem(p, 'Tổng quan 390, có khách quay lại', kiemBaoCao, kiemNhip, kiemGiamSat);
    await T.chonO(p, '#kd-bc-fy', '2025-2026');
    await xem(p, 'Tổng quan 390, năm của hệ thống cũ');
    for (const [o, v] of [['fy', '2026-2027'], ['channel', 'dulich']]) await T.chonO(p, `#kd-bc-${o}`, v);
    await xem(p, 'Tổng quan 390, năm đang chạy thiếu số một tháng giữa năm', kiemBaoCao);
}

// ─── Theo ngày ───────────────────────────────────────────────────────────────
async function kiemNgay(p, nhan) {
    const d = p.nhan.get_daily_sales, k = d.period, r = d.ref, old = r?.this, B = '#kd-dd-body', thang = `${k.thang}/${k.nam}`;
    const trong = !!r?.gap && !old && !d.totals.invoices, t = { ...d.totals, ...old };   // trong: không hệ thống nào có số tháng này
    ca({ 'theo ngày: tháng của hệ thống cũ': old && !old.mixed, 'theo ngày: nửa tháng ở hệ thống cũ': old?.mixed, 'theo ngày: tháng không có số': trong, 'theo ngày: tháng thiếu số mà có hoá đơn': r?.gap && !trong });
    const lyDo = old ? '' : r?.gap ? `Không hệ thống nào có đủ số T${thang} nên không so được với tháng trước và năm trước.`
        : t.prev_gross_aligned == null ? `Chưa so được với ${k.prev_label}: ${d.cum.prev ? 'không hệ thống nào có đủ số tháng đó' : 'hệ thống cũ chỉ có số cả tháng'}.` : '';
    const so2 = (v) => (old || trong ? '' : lyDo ? `— so với ${k.prev_label}` : `${tangSan(v)} so với ${k.prev_label} (cùng ${k.cmp_days ?? k.days_passed} ngày đầu)`), x = (v) => (trong ? '—' : tien(v));
    T.same(`${nhan}: bốn ô`, await cacChu(p, `${B} .kd-stat-tile > :not(.kd-stat-label)`), [x(t.gross), so2(t.gross_growth_pct), x(t.returns),
        `tỷ lệ trả ${old ? pt(-old.returns / old.gross * 100, 2) : pt(t.return_rate_pct, 2)}${old || trong ? '' : ` · ${so(t.ret_invoices)} HĐ trả`}`, x(t.net), so2(t.net_growth_pct),
        old ? tien(old.gross / k.days_total) : trong || t.avg_per_day == null ? '—' : tien(t.avg_per_day),
        old ? `chia đều ${k.days_total} ngày` : trong ? '' : t.run_rate != null ? `ước cả tháng ${tien(t.run_rate)}` : `${so(t.selling_days)} ngày có bán`]);
    const hien = !trong && (!old || old.mixed), coDuong = !lyDo && !!d.cum.prev, [dau, ...cau] = await cacChu(p, `${B} > :is(.kd-text-sm, .kd-tet-note, .kd-old-note)`);
    T.check(`${nhan}: câu mở đầu chỉ hứa so cùng số ngày khi so được`, dau.endsWith('so cùng kỳ tháng trước cùng số ngày') === !(old || lyDo), dau);
    const kenh = d.channel ? ` · kênh ${{ npp: 'NPP', mt: 'MT', dulich: 'Du lịch', showroom: 'Showroom', khac: 'Khác' }[d.channel]}` : '';
    T.same(`${nhan}: câu mở đầu nói số của tháng này lấy từ đâu`, old ? dau : /^Tháng \d+\/\d+ · (đã qua \d+\/\d+|đủ \d+) ngày/.test(dau) && !dau.includes('hệ thống cũ'),
        old ? `Tháng ${thang} · số cả tháng${old.mixed ? ', gồm phần ở hệ thống cũ' : ' của hệ thống cũ'}${kenh} · chưa VAT` : true);
    T.same(`${nhan}: cùng tháng năm trước, lý do không so được, nguồn số`, cau.filter((s) => !/hoá đơn bán ·/.test(s)), bo(
        bo(r?.prev && `Cùng tháng năm trước (${r.prev.label}, cả tháng): bán ra ${tien(r.prev.gross)} · trả về ${tien(Math.abs(r.prev.returns))} · thực bán ${tien(r.prev.net)}.`,
            r?.growth_pct != null ? `Bán ra so với tháng đó ${tangSan(r.growth_pct)}.` : r?.reached_pct != null && `Bán ra đến nay bằng ${pt(r.reached_pct)} của cả tháng đó.`, lyDo).join(' '),
        old && (old.mixed ? `Tháng ${thang} có phần nằm ở hệ thống cũ, chỉ có số cả tháng. Biểu đồ và bảng theo ngày bên dưới chỉ gồm hoá đơn trên ERPNext, nên thấp hơn bốn ô ở trên.`
            : `Tháng ${thang} nằm ở hệ thống cũ, chỉ có số cả tháng. Hệ thống đó không ghi từng ngày, từng hoá đơn nên không có biểu đồ và bảng theo ngày.`),
        ...(r || lyDo ? nguon(d) : [])));
    T.same(`${nhan}: ${hien ? 'có' : 'không có'} phần theo ngày`, await p.evaluate(() => ['kd-dd-stack', 'kd-dd-days', 'kd-dd-cust-table'].map((i) => !!document.getElementById(i))), [hien, hien, hien]);
    if (!hien) return;
    ca({ 'theo ngày: tháng đã qua có đường của tháng trước': coDuong && !k.is_current });
    T.same(`${nhan}: đường luỹ kế ${coDuong ? 'có' : 'không có'} tháng trước`, [!!await the(p, `Luỹ kế thực bán ${coDuong ? `— ${k.is_current ? 'tháng này' : `T${thang}`} và ${k.prev_label}` : 'trong tháng'}`), (await bieuDo(p, 'kd-dd-cum')).sets.map((s) => s.data)],
        [true, [d.cum.cur, ...(coDuong ? [d.days.map((_, i) => d.cum.prev[i] ?? null)] : [])]]);
}

async function theongay(m) {
    let p = await moMan(m, 'theongay');
    await xem(p, 'Theo ngày 1280', kiemNgay);
    for (const [o, v, nhan] of [['month', '2026-5', 'tháng đầu trên ERPNext'], ['month', '2026-4', 'tháng của hệ thống cũ'], ['channel', 'mt', 'tháng của hệ thống cũ, kênh MT'], ['month', '2026-12', 'kênh MT'], ['month', '2026-10', 'tháng đã qua, kênh MT']]) {
        await T.chonO(p, `#kd-dd-${o}`, v);
        await xem(p, `Theo ngày 1280, ${nhan}`, kiemNgay);
    }
    await T.bam(p, '#kd-dd-days [data-dd-day]');
    T.check('bấm một ngày vẫn lọc bảng khách', /^Khách hàng ngày \d\d\/\d\d/.test(await chu(p, '#kd-dd-cust-title')));
    const chuaSo = (d, prev) => ({ ...d, cum: { ...d.cum, prev }, totals: { ...d.totals, prev_gross_aligned: null, prev_net_aligned: null, gross_growth_pct: null, net_growth_pct: null } });
    const hoThang = (d) => ({ ...d, history: { cutover: '2026-02', label: 'T2/2026' }, ref: { ...d.ref, this: null, gap: true, growth_pct: null, reached_pct: null } });
    const GIA = {
        '2026-5': ['giữa tháng đầu trên ERPNext', (d) => chuaSo({ ...d, ref: { ...d.ref, growth_pct: null, reached_pct: 5.9 } }, null)],
        '2026-4': ['nửa tháng ở hệ thống cũ', () => m.api('pkd.api.daily.get_daily_sales', { nam: 2024, thang: 8 })],
        '2026-6': ['tháng trước không hệ thống nào có đủ', (d) => chuaSo(d, d.cum.prev.map(() => 0))],
        '2026-3': ['tháng không hệ thống nào có', hoThang], '2026-7': ['tháng thiếu số, có vài hoá đơn', hoThang],
    };
    p = await moMan(m, 'theongay', { dt: true, sua: async (h, a, that) => (h === 'get_daily_sales' ? GIA[`${a.nam}-${a.thang}`]?.[1](await that()) : undefined) });
    await xem(p, 'Theo ngày 390', kiemNgay);
    for (const [v, [nhan]] of Object.entries(GIA)) {
        await T.chonO(p, '#kd-dd-month', v);
        await xem(p, `Theo ngày 390, ${nhan}`, kiemNgay);
    }
}

// ─── Tết ─────────────────────────────────────────────────────────────────────
async function kiemTetBan(p, nhan) {
    const d = p.nhan.get_tet_business, h = d.history || {}, B = '#kd-tb-body', t = d.totals, pv = d.prev?.totals, thieu = ho(d, 'prev'), khong = d.prev?.coverage === 'none';
    const coCu = d.customer_tables.some((c) => c.rows.some(cu)), khongTach = d.products.some((r) => r.customers === null), kh = d.top_customers;
    ca({ 'Tết: khách chưa nối, mùa trên ERPNext': coCu && !h.cur, 'Tết: khách chưa nối, mùa ở hệ thống cũ': coCu && h.cur, 'Tết: khách chưa nối trong 10 khách lớn nhất': kh.rows.some((r) => !r.route),
        'Tết: không tách được số lượng': khongTach, 'Tết: cả mùa trước đủ số': pv, 'Tết: mùa trước thiếu tháng': thieu.length && !khong, 'Tết: không có mùa trước': khong, 'Tết: mùa này thiếu tháng': ho(d, 'cur').length });
    const mua = (chuoi) => (pv ? ` cả năm ${d.prev.fiscal_year}: ${chuoi(pv)}` : '');
    T.same(`${nhan}: bốn ô, cả năm trước`, await cacChu(p, `${B} .kd-stat-tile > :not(.kd-stat-label)`), [trieu(t.gross), `bán ra${mua((x) => trieu(x.gross))}`, trieu(t.returns),
        `hàng Tết khách trả${mua((x) => trieu(x.returns))}`, pt(t.return_rate_pct, 2), `trả lại ÷ bán ra${mua((x) => pt(x.return_rate_pct, 2))}`, trieu(t.net), `bán ra − trả lại${mua((x) => trieu(x.net))}`]);
    T.same(`${nhan}: ô tháng, tháng thiếu số hay chưa tới là "—"`, await cacChu(p, `${B} .kd-month-value`),
        d.months.map((x) => [x.net, String(x.key).replace(/(..)$/, '-$1')]).map(([v, k]) => (!v && (ho(d, 'cur').includes(k) || k > d.asof.slice(0, 7)) ? '—' : trieu(v))));
    const hang = await the(p, 'Số lượng theo mã hàng Tết');
    T.same(`${nhan}: mã hàng, số không tách / không đếm được là "—"`, (await bang(p, hang)).slice(1), d.products.map((r) =>
        [sq(r.item_code) + (cu(r) ? NHAN : ''), sq(r.item_name), r.uom, dem(r.qty_out), r.qty_ret ? so(-r.qty_ret) : dem(r.qty_ret), so(r.qty), so(r.net), dem(r.customers), null]));
    T.check(`${nhan}: nói vì sao không tách được số lượng`, (await chu(p, hang)).includes('Số cũ chưa tách bán / trả, chưa đếm khách theo mã.') === khongTach);
    for (const c of d.customer_tables) {
        const nay = (r, x) => (cu(r) && !h.cur ? '—' : x), truoc = (x) => (khong && d.history ? '—' : so(x || 0));
        const o = (r) => [truoc(r.prev_net), truoc(r.prev_target), truoc(r.prev_gross), nay(r, so(r.net)), nay(r, so(r.gross)), nay(r, so(-r.returns || 0)), pt(r.return_rate_pct, 2), pt(r.attain_pct, 0)];
        T.same(`${nhan}: bảng khách ${c.label}, khách chưa nối không link`, (await bang(p, await the(p, `Tình hình nhập hàng Tết — ${c.label}`))).slice(1),
            c.rows.length ? [...c.rows.map((r) => [ten(r), ...o(r), duong(r)]), ['TỔNG', ...o(c.total)]] : []);
    }
    T.same(`${nhan}: 10 khách lớn nhất`, await cacChu(p, `${await the(p, '10 khách nhập hàng Tết nhiều nhất')} .kd-donut-name`),
        [...kh.rows.map((r) => sq(r.label) + (r.route ? '' : NHAN)), ...(kh.rest?.count ? [`Còn lại (${so(kh.rest.count)} khách)`] : [])]);
    const ban = d.products.filter((r) => r.net > 0), nhieu = d.products.filter((r) => r.qty > 0).sort((x, y) => y.qty - x.qty).slice(0, 10);
    ca({ 'Tết: mã chỉ có ở hệ thống cũ': ban.slice(0, 10).some(cu) && nhieu.some(cu) });
    T.same(`${nhan}: 10 mã hàng, mã của hệ thống cũ gọi bằng tên`, [await cacChu(p, `${await the(p, '10 sản phẩm Tết doanh thu lớn nhất')} .kd-donut-name`), await p.evaluate(() => window.Chart.getChart('kd-tb-qty')?.data.labels || [])],
        [[...ban.slice(0, 10).map((r) => (cu(r) ? sq(r.item_name) + NHAN : `${sq(r.item_code)} ${sq(r.item_name)}`)), ...(ban.length > 10 ? [`Còn lại (${so(ban.length - 10)} mã)`] : [])], nhieu.map(tenHang)]);
    const chuaBan = !d.totals.gross && !d.totals.returns && !ho(d, 'cur').length;
    T.same(`${nhan}: câu báo chưa bán hàng Tết, mùa trước thiếu số`, await cacChu(p, `${B} .kd-tet-note`), bo(
        chuaBan && `ℹ️ Chưa có hoá đơn hàng Tết nào${d.channel ? ' của kênh đã chọn' : ''} trong năm tài chính ${d.period.fiscal_year} (${ngay(d.period.start)} → ${ngay(d.period.end)}).${
            d.prev && d.prev.coverage !== 'none' ? ` Xem mùa Tết ${d.prev.tet_year}` : ''}`,
        d.prev && d.prev.coverage !== 'full' && `ℹ️ ${thieu.length ? `Mùa Tết ${d.prev.tet_year} thiếu số ${dsThang(thieu)} (không hệ thống nào có đủ)` : `Hệ thống chưa có đủ dữ liệu mùa Tết ${d.prev.tet_year}`
            }, nên các cột "Năm trước" chưa dùng để so sánh được và cột "% đạt mục tiêu" để trống.`));
    const tronCu = d.period.end.slice(0, 7) <= h.cutover;   // cả năm đang xem ở hệ thống cũ: khách chưa nối cũng có % đạt
    ca({ 'Tết: năm trọn ở hệ thống cũ, khách chưa nối có % đạt': tronCu && d.customer_tables.some((c) => c.rows.some((r) => cu(r) && r.attain_pct != null)) });
    T.same(`${nhan}: nguồn số`, await cacChu(p, `${B} .kd-old-note`), nguon(d, !coCu ? '' : tronCu ? 'Nhãn “hệ thống cũ”: khách chưa nối với khách trên ERPNext.'
        : `${NHAN_LA} Không tính % đạt cho các khách này.`));
}

async function kiemNhipTet(p, nhan) {
    const d = p.nhan.get_tet_dashboard, c = d.cards, v = d.coverage_npp, a = d.accum, B = '#kd-tet-body', hut = d.history && c.prev_coverage === 'partial' ? ' (thiếu số đầu cửa sổ)' : '', som = d.history && d.phase === 'before_window', khong = c.prev_coverage === 'none';
    const le = (s) => s.points.map((x, i, l) => !!d.history && s.coverage !== 'full' && x.cum != null && l[i - 1]?.cum == null && l[i + 1]?.cum == null);   // điểm đứng một mình
    const ve = d.series.filter((s) => s.coverage !== 'none'), roi = (s) => le(s).includes(true), muaCu = d.series.filter(roi).map((s) => `Tết ${s.year}`);
    const ghi = await cacChu(p, `${B} .kd-tet-note`), e1 = a?.cur_estimated, e2 = a?.prev_estimated;
    ca({ 'nhịp Tết: mùa chỉ có số theo tháng': muaCu.length, 'nhịp Tết: mùa thiếu đầu cửa sổ': ve.some((s) => s.coverage === 'partial'), 'nhịp Tết: bán trước cửa sổ, số ước': d.sold_before_window?.estimated, 'tích luỹ: khách chưa nối, mùa trên ERPNext': a?.rows.some(cu) && !e1,
        'tích luỹ: hai cột ước': e1 && e2, 'tích luỹ: không có năm trước': a?.prev_coverage === 'none', 'NPP: không so được cùng mốc': v && !khong && !som && v.prev_same_offset == null });
    T.same(`${nhan}: báo mùa chỉ có số theo tháng; hai câu không dính nhau`, [ghi.filter((x) => x.startsWith('🕰')), ghi.some((x) => /\d Mùa/.test(x))], [muaCu.length
        ? [`🕰 Mùa ${muaCu.join(', ')} nằm ở hệ thống cũ, chỉ có số theo tháng: mỗi chấm trên biểu đồ là số ước luỹ kế đến cuối tháng hoặc đến mùng 1.`] : [], false]);
    const sb = d.sold_before_window;
    T.same(`${nhan}: báo hàng đã bán trước cửa sổ, số ước có dấu ≈`, ghi.filter((x) => x.startsWith('⚠️ Đã bán')).map((x) => x.split(' — TRƯỚC')[0]), sb ? [`⚠️ Đã bán ${
        uoc(sb.amount, sb.estimated)} ${sb.scope === 'item_group' ? `nhóm ${d.item_group}` : `hàng Tết (${sb.groups.join(', ')})`} từ ${ngay(sb.first_date)}`] : []);
    T.same(`${nhan}: luỹ kế, ước cả mùa, NPP đã lên đơn`, (await cacChu(p, `${B} .kd-kpi-card > :not(.kd-kpi-label)`)).slice(2), [uoc(c.cum_current, c.cur_estimated),
        khong ? `mùa Tết ${c.prev_year} chưa có dữ liệu để so` : som ? 'chưa tới mốc để so với mùa trước' : c.cum_prev_same_offset == null ? 'mùa trước chưa bán tới mốc này'
            : !(c.cur_estimated || c.prev_estimated) ? `${pt(c.vs_prev_pct, 0)} so cùng mốc mùa trước` : `cùng mốc mùa trước ${uoc(c.cum_prev_same_offset, c.prev_estimated)}${c.prev_coverage === 'partial' ? ' (mùa trước thiếu số đầu cửa sổ)' : ''}`,
        c.est_full_season == null ? '—' : uoc(c.est_full_season, c.cur_estimated || c.prev_estimated),
        c.prev_full_season == null ? 'cần mùa trước có dữ liệu để ước' : `${!d.history ? 'Mùa trước cả mùa' : d.item_group ? 'Mùa trước' : 'Mùa trước (mọi hàng)'}: ${uoc(c.prev_full_season, c.prev_estimated)}${hut}`,
        ...(v ? [so(v.current), khong ? 'mùa trước chưa có dữ liệu' : som ? 'chưa vào cửa sổ' : v.prev_same_offset == null ? 'chưa so được tới cùng mốc: số cũ chỉ theo tháng'
            : `cùng mốc mùa trước: ${so(v.prev_same_offset)}${hut}`] : [])]);
    T.same(`${nhan}: đường từng mùa; điểm lẻ của mùa cũ có chấm, nối với nhau, chú giải ghi số ước`, await p.evaluate(() => {
        const c = window.Chart.getChart('kd-tet-chart');
        return c.data.datasets.map((s) => [s.label, s.data, [].concat(s.pointRadius).map((r) => r > 0), !!s.spanGaps, c.options.plugins.tooltip.callbacks.label({ dataset: s, parsed: { y: s.data.findLast((x) => x != null) } }).replaceAll('\u00a0', ' ')]);
    }), ve.map((s) => {
        const n = `Tết ${s.year}${{ partial: ' (thiếu đầu mùa)', month: ' (số theo tháng)' }[s.coverage] || ''}`, l = s.points.map((x) => x.cum), cuoi = l.findLast((x) => x != null);
        return [n, l, roi(s) ? le(s) : [false], roi(s), `${n}: ${cuoi == null ? '—' : uoc(cuoi, roi(s))}`];
    }));
    ca({ 'nhịp Tết: mùa đã qua ở hệ thống cũ, bỏ bảng chuỗi đã / chưa đặt': d.history && c.cur_estimated && !d.mt_status && !d.channel, 'nhịp Tết: có bảng chuỗi đã / chưa đặt': d.mt_status, 'nhịp Tết: lọc nhóm hàng': d.item_group });
    T.same(`${nhan}: bảng chuỗi MT đã / chưa đặt`, !!await the(p, 'Chuỗi MT trong cửa sổ Tết'), !!d.mt_status);
    if (!a) return;
    const o = (x, e) => (e && x ? uoc(x, e) : so(x)), khungA = await the(p, 'Tích luỹ doanh số Tết'), cau = await chu(p, `${khungA} > .kd-text-muted`);
    const o3 = (r) => [cu(r) && !e1 ? '—' : o(r.cur, e1), a.prev_coverage === 'none' && d.history ? '—' : o(r.prev, e2), ...(e1 || e2 ? [] : [r.growth_pct == null ? '—' : `${r.growth_pct >= 0 ? '▲' : '▼'} ${phanTram(Math.abs(r.growth_pct), 0)}`])];
    T.same(`${nhan}: tích luỹ từng khách, số ước có dấu ≈, khách chưa nối không link`, await bang(p, khungA), a.rows.length ? [['Khách hàng', `Năm nay${e1 ? ' (ước)' : ''}`,
        `Năm trước${e2 ? ' (ước)' : ''}`, ...(e1 || e2 ? [] : ['Tăng trưởng'])], ...a.rows.map((r) => [ten(r), ...o3(r), duong(r)]), ['TỔNG', ...o3(a.total)]] : []);
    if (a.rows.length) T.check(`${nhan}: nói vì sao tích luỹ không tính tăng trưởng`, e1 || e2
        ? cau.endsWith(` (hệ thống cũ chỉ có số theo tháng nên ${e1 && e2 ? 'hai cột' : e2 ? 'cột năm trước' : 'cột năm nay'} là số ước${{ none: ', năm trước chưa có dữ liệu', partial: ', năm trước còn thiếu số đầu cửa sổ' }[a.prev_coverage] || ''}, không tính tăng trưởng)`)
        : cau.includes('không tính tăng trưởng') === (a.prev_coverage !== 'full'), cau);
}

async function tet(m) {
    let p = await moMan(m, 'tet');
    await xem(p, 'Tết 1280', kiemTetBan, kiemNhipTet);
    for (const y of [2026, 2024, 2023]) {   // cả mùa ở hệ thống cũ; mùa trước thiếu tháng; mùa này thiếu tháng, không có mùa trước
        await T.chonO(p, '#kd-tet-year', String(y));
        T.same(`đổi sang Tết ${y}`, [p.nhan.get_tet_business.tet_year, p.nhan.get_tet_dashboard.tet_year], [y, y]);
        await xem(p, `Tết ${y}`, kiemTetBan, kiemNhipTet);
    }
    const nhom = await p.$eval('#kd-tet-ig', (s) => s.options[1].value);
    for (const [o, v] of [['year', '2027'], ['channel', 'mt'], ['window', '60'], ['ig', nhom]]) await T.chonO(p, `#kd-tet-${o}`, v);
    await T.bam(p, '#kd-tet-run');
    T.same('bốn ô chọn và nút Làm mới', ['tet_year', 'channel', 'window_days', 'item_group'].map((k) => p.nhan.get_tet_dashboard[k]), [2027, 'mt', 60, nhom]);
    await xem(p, 'Tết 2027, đủ bốn bộ lọc', kiemTetBan, kiemNhipTet);
    p = await moMan(m, 'tet', { dt: true });
    await xem(p, 'Tết 390', kiemTetBan, kiemNhipTet);
    await T.chonO(p, '#kd-tet-year', '2026');
    await xem(p, 'Tết 390, mùa của hệ thống cũ');
}

// ─── Chỉ tiêu ────────────────────────────────────────────────────────────────
async function kiemChiTieu(p, nhan) {
    const d = p.nhan.get_target_attainment, nam = d.nam, g = ho(d), chua = d.matrix.some((r) => r.ly == null);
    const sau = (r) => r.pace_pct === 0 && !r.actual;   // tháng chưa tới
    ca({ 'chỉ tiêu: tháng chưa tới đã nhập': d.matrix.some((r) => r.target != null && sau(r)), 'chỉ tiêu: năm trước chưa đủ số cả tháng': chua, 'chỉ tiêu: tháng thiếu số': g.length, 'chỉ tiêu: ô đã nhập': d.matrix.some((r) => r.target != null), 'chỉ tiêu: ô chưa nhập': d.matrix.some((r) => r.target == null) });
    T.same(`${nhan}: 36 ô, thực bán cả tháng đó của năm trước`, await p.$$eval('.kd-matrix-cell', (l) => l.map((e) => `${e.dataset.thang} ${e.dataset.kenh} ${e.innerText.replace(/\s+/g, ' ').trim()}`)),
        Array.from({ length: 12 }, (_, i) => i + 1).flatMap((t) => ['npp', 'mt', 'dulich'].map((k) => {
            const r = d.matrix.find((x) => x.thang === t && x.kenh === k), trong = g.includes(`${nam}-${String(t).padStart(2, '0')}`);
            return `${t} ${k} ${r.target == null ? '+ nhập' : `${tien(r.target)} Thực bán ${trong || sau(r) ? '—' : tien(r.actual)} ${sau(r) ? 'chưa tới' : trong ? '—' : pt(r.attainment_pct, 0)}`}${r.ly == null ? '' : ` T${t}/${nam - 1}: ${tien(r.ly)}`}`;
        })));
    T.same(`${nhan}: nguồn số, nghĩa của dòng nhỏ`, await cacChu(p, '#kd-tg-grid .kd-old-note'), nguon(d, `Dòng nhỏ trong mỗi ô: thực bán cả tháng đó của năm trước${
        chua ? ', để trống khi tháng đó chưa xong hoặc không hệ thống nào có đủ số' : ''}.`));
}

async function chitieu(m) {
    const luu = [], MODAL = '#kd-modal-mount', oCua = (t, k) => `td[data-thang="${t}"][data-kenh="${k}"]`, ig = (i) => `.kd-tg-ig[data-i="${i}"]`, amt = (i) => `.kd-tg-amt[data-i="${i}"]`;
    let p = await moMan(m, 'chitieu', { sua: async (h, a, that) => {
        if (h === 'get_target_attainment' && a.nam === '2025') await cho(800);   // năm 2025 về muộn hơn năm chọn sau
        if (h === 'get_item_groups') return [...await that(), { name: 'Nhóm chưa bán' }];
        return h === 'save_target' ? { ok: luu.push(JSON.parse(a.data)) } : undefined;
    } });
    await xem(p, 'Chỉ tiêu 1280', kiemChiTieu);
    await T.bam(p, oCua(12, 'npp'));
    T.same('hộp nhập: cùng tháng năm trước', await chu(p, '#kd-tg-ly'),
        `Cùng tháng năm trước (T12/2025): thực bán ${so(p.nhan.get_target_attainment.matrix.find((r) => r.thang === 12 && r.kenh === 'npp').ly)} ₫`);
    const nhom = p.nhan.nhom_hang.matrix.find((r) => r.kenh === 'npp').by_item_group.filter((g) => g.ly);
    while (await p.$('.kd-tg-del')) await p.click('.kd-tg-del');
    for (const _ of [0, 1]) await p.click('#kd-tg-additem');
    const la = await p.$eval(ig(1), (s, co) => [...s.options].map((x) => x.value).find((x) => x && !co.includes(x)), nhom.map((g) => g.item_group)), sau = [await cacChu(p, '.kd-old-tg')];
    await p.selectOption(ig(0), nhom[0].item_group);
    await p.selectOption(ig(1), la);
    sau.push(await cacChu(p, '.kd-old-tg'));
    T.same('hộp nhập: từng nhóm hàng năm trước, đổi nhóm thì đổi số', sau, [['', ''], [`năm trước ${so(nhom[0].ly)} ₫`, 'năm trước không có doanh số ở đúng nhóm này']]);
    for (const [o, v] of [['#kd-tg-total', '900000000'], [amt(1), '300000000'], [amt(0), '']]) await p.fill(o, v);
    await p.locator(amt(0)).pressSequentially('600000000');   // gõ từng phím: vẽ lại danh sách giữa chừng là mất con trỏ
    await T.sach(p, 'Chỉ tiêu 1280, hộp nhập', MODAL);
    await T.bam(p, '#kd-tg-save');
    T.same('lưu: chỉ gửi nhóm hàng, số tiền và mốc của bản đang mở', luu, [{ nam: 2026, thang: 12, kenh: 'npp', chi_tieu_thang: 9e8, modified: null, items: [{ item_group: nhom[0].item_group, chi_tieu: 6e8 }, { item_group: la, chi_tieu: 3e8 }] }]);
    await p.selectOption('#kd-tg-year', '2025');
    await T.chonO(p, '#kd-tg-year', '2027');
    p.nhan.get_target_attainment = await m.api('pkd.api.targets.get_target_attainment', { nam: 2027 });   // phản hồi cuối cùng trang nhận là của 2025
    await kiemChiTieu(p, 'đổi năm liền hai lần, năm trước về sau');
    const chua = p.nhan.get_target_attainment.matrix.find((r) => r.ly == null);
    await T.bam(p, oCua(chua.thang, chua.kenh));
    T.same('hộp nhập: tháng chưa đủ số', await chu(p, '#kd-tg-ly'), `Cùng tháng năm trước (T${chua.thang}/2026): chưa có đủ số cả tháng`);
    const hoT11 = (d) => ({ ...d, history: { ...d.history, gap: ['2026-11'] }, matrix: d.matrix.map((r) => (r.thang === 10 ? { ...r, ly: null } : r)) });
    p = await moMan(m, 'chitieu', { dt: true, sua: async (h, a, that) => (h === 'get_target_attainment' && !a.thang ? hoT11(await that()) : undefined) });
    await xem(p, 'Chỉ tiêu 390, T11 không hệ thống nào có', kiemChiTieu);
    await T.bam(p, oCua(12, 'mt'));
    await T.sach(p, 'Chỉ tiêu 390, hộp nhập', MODAL);
}

// ─── Hai "hôm nay" khác ──────────────────────────────────────────────────────
async function moiChuyen(m) {
    let p = await moMan(m, 'tongquan');
    T.check('mới chuyển: đúng ca cần thử', p.nhan.get_governance.history.partial_90 && p.nhan.get_governance.health.back_90 > 0);
    await xem(p, 'Tổng quan, mới chuyển sang ERPNext', kiemBaoCao, kiemNhip, kiemGiamSat);
    T.same('mới chuyển: máy chủ ghi hàng đợi Mua ít nhóm hàng chỉ tính hoá đơn', p.nhan.get_action_queues.queues.filter((q) => q.erp_only).map((q) => [q.id, q.erp_only]), [['thieu_sku', 'T4/2026']]);
    const giuaThang = (d) => ({ ...d, total: { ...d.total, growth_pct: null, prev_mtd: null }, aging_total: { ...d.aging_total, dso: null } });
    p = await moMan(m, 'tongquan', { dt: true, sua: async (h, a, that) => (h === 'get_overview' ? giuaThang(await that()) : undefined) });
    await kiemNhip(p, 'giữa tháng đầu trên ERPNext');
    p = await moMan(m, 'tet', { dt: true });
    T.check('Tết: đúng ca chưa vào cửa sổ, chưa bán hàng Tết', p.nhan.get_tet_dashboard.phase === 'before_window' && !p.nhan.get_tet_business.totals.gross);
    await xem(p, 'Tết 390, chưa vào cửa sổ', kiemTetBan, kiemNhipTet);
}

async function quaTet(m) {
    const p = await moMan(m, 'tongquan');
    T.check('cặp so sang năm mới', p.nhan.get_business_report.compare.end.startsWith('2027-02'));
    await xem(p, 'Tổng quan, sang năm mới', kiemBaoCao, kiemNhip);
    await xem(await moMan(m, 'tet'), 'Tết, đã qua mùng 1', kiemTetBan, kiemNhipTet);
    await xem(await moMan(m, 'chitieu', { dt: true }), 'Chỉ tiêu 390, năm 2027', kiemChiTieu);
}

await chay({ ten: 'ui_reports', db: process.env.BC_TEST_DB || 'pkd_test_ui_a', cong: (process.env.UI_PORTS || '8203,8204').split(',') }, async (san) => {
    T = san;
    if (!NHOM.length) {   // hai "hôm nay" khác chạy trước, ở tiến trình riêng: không lúc nào quá hai máy chủ
        const con = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...Object.keys(NGAY_KHAC)], { encoding: 'utf8' });
        for (const [, dau, chuoi] of con.stdout.matchAll(/^ {2}([✓✗]) (.+)$/gm)) T.check(chuoi, dau === '✓');
        T.check('hai "hôm nay" khác chạy hết', /\d+ đạt, \d+ trượt\s*$/.test(con.stdout), con.stderr);
    }
    for (const n of NHOM.filter((x) => NGAY_KHAC[x])) await NGAY_KHAC[n](await T.mayChu({ ngay: n }));
    const man = Object.keys(MAN).filter((x) => !NHOM.length || NHOM.includes(x));
    if (!man.length) return;
    const bat = await T.mayChu({ ngay: HOM_NAY });
    for (const x of man) await MAN[x](bat);
    T.same('dữ liệu thử có đủ mọi ca cần thử', Object.keys(CA).filter((k) => !CA[k]), []);
    const tat = await T.mayChu({ kieu: 'reports-off', ngay: HOM_NAY });
    for (const x of man) {
        const p = await moMan(tat, x), v = await dauVet(p), nhan = `số cũ tắt, ${x}`;
        T.check(`${nhan}: không dấu vết của phần mới`, !v.length && !p.loi.length, J([v, p.loi]));
        for (const k of { tongquan: [kiemNhip, kiemGiamSat], theongay: [kiemNgay], tet: [kiemTetBan, kiemNhipTet], chitieu: [kiemChiTieu] }[x]) await k(p, nhan);
        if (x === 'tongquan') T.same(`${nhan}: bốn ô lớn ghi như cũ`, await cacChu(p, '#kd-bc-body .kd-stat-sub'), ['— so với cùng kỳ năm trước', 'cùng kỳ năm trước: —', '— so với cùng kỳ năm trước (—)', 'cùng kỳ năm trước: —']);
        if (x === 'tongquan') {   // có hoá đơn năm trước trên ERPNext: năm đang chạy so với năm trước tới cùng ngày, năm đã hết so cả năm
            const nua = (t, r) => ({ gross: t.gross / 2, returns: t.returns / 2, net: t.net / 2, return_rate_pct: r }), thay = [];
            for (const chay of [true, false]) {
                const q = await moMan(tat, x, { sua: async (h, a, that) => {
                    const d = await that();
                    if (h === 'get_business_report') { d.prev.totals = nua(d.totals, 9); if (chay) Object.assign(d.prev.same_days, { totals: nua(d.totals, 3), channels_net: Object.fromEntries(d.channels.map((y) => [y.key, y.net / 2])) }); else delete d.prev.same_days; }
                    return d;
                } }), b = q.nhan.get_business_report, ten = chay ? 'cùng kỳ năm trước' : 'năm trước';
                T.same(`${nhan}: ${chay ? 'năm đang chạy: so với năm trước tới cùng ngày này' : 'năm đã hết: so với cả năm trước'}`, [await cacChu(q, '#kd-bc-body .kd-stat-sub'), / · so sánh với (.*)$/.exec((await cacChu(q, '#kd-bc-body > .kd-text-muted'))[0])[1], [...new Set((await cacChu(q, '#kd-bc-body .kd-mini-row:last-child')))]],
                    [[`▲ 100,0% so với ${ten}`, `${ten}: ${trieu(b.totals.returns / 2)}`, `▲ 100,0% so với ${ten} (${trieu(b.totals.net / 2)})`, `${ten}: ${chay ? 3 : 9},00%`], chay ? '2025-2026, tới 24/12/2025' : '2025-2026', chay ? ['So cùng kỳ ▲ 100,0%'] : ['So năm trước —']]);
            }
        }
        if (x !== 'chitieu') continue;
        await T.bam(p, 'td[data-thang="12"][data-kenh="npp"]');
        T.check(`${nhan}: hộp nhập ghi như cũ`, !await p.$('#kd-modal-mount [class*="kd-old-"]') && !(await chu(p, '#kd-modal-mount')).includes('năm trước'));
    }
});
