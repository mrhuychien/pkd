// Kiểm số hệ thống cũ trên các màn kênh (NPP, MT, Du lịch), trang Khách, Quản lý kênh và Khám phá của cổng /kd. Trang + view thật, API thật trên MariaDB.
//
//	node tests/ui_channels.mjs [màn …]     màn = npp mt dulich khach ql-ov ql-sp ql-khach ql-target ql-alert ql-ds khampha; không ghi = tất cả
//
// Bốn thế giới thử: 24/12/2026 số cũ bật · 24/12/2026 số cũ tắt · 10/06/2026 (vừa chuyển hệ thống, nhiều chỗ chưa so được) · 15/03/2027.
// Chữ và số trên màn được so với cái TÍNH LẠI Ở ĐÂY từ phản hồi thật của API (không nhập mã của view); MAU là vài câu chép tay, để chắc cách
// tính lại ở đây cũng đúng. Ca không có trong seed (tháng hở, chuỗi có địa chỉ giao, phản hồi về muộn…): sửa phản hồi thật trên đường về.
// DB = BC_TEST_DB (mặc định pkd_test_ui_b) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS (ba cổng), mặc định 8210,8211,8212.
import { spawnSync } from 'child_process';
import { bieuDo, cap, chay, cho, chu, chuCua, dauVet, doan, dongBang, khoi, oSo, phanTram, so, sq, tang, thangNgan, tien } from './ui_lib.mjs';

const CONG = (process.env.UI_PORTS || '8210,8211,8212').split(','), CHON = process.argv.slice(2), thu = (man) => !CHON.length || CHON.includes(man);
const DON_VI = { npp: 'NPP', mt: 'Chuỗi', dulich: 'Khách' }, A = 'NPP Thử Nghiệm A', C = 'NPP Thử Nghiệm C', E = encodeURIComponent;
const dong_ = (n) => `${so(n)} ₫`, ngay = (s) => s.split('-').reverse().join('/'), bo = (...a) => a.filter(Boolean);
let T;
/** Ca phải gặp thật ít nhất một lần: chữ chờ tính từ phản hồi, dữ liệu thử thiếu ca nào thì phép kiểm vẫn đạt mà chẳng thử gì. */
const CA = new Map(), ca = (ten, co) => CA.set(ten, CA.get(ten) || !!co);

// ─── Đọc màn ─────────────────────────────────────────────────────────────────
const chiCot = (rows, cot) => rows.map((r) => cot.map((c) => r[c]));
const lien = (s) => s.replace(/\s/g, '').toUpperCase();   // đầu cột: CSS đổi chữ hoa, có chỗ xuống dòng
/** Những tên cột KHÔNG thấy ở đầu bảng (máy tính đọc tên cột ở đây, không đọc data-label). */
const thieuCot = async (khung, ...ten) => { const l = (await khung.locator('thead th').allInnerTexts()).map(lien); return bo(...ten).filter((t) => !l.some((x) => x.startsWith(lien(t)))); };
const ngayTB = (v) => (v < 0.5 ? 'dưới 1 ngày' : `${so(v)} ngày`);   // chu kỳ đặt hàng
/** Biểu đồ + chú giải khi trỏ vào: chữ của từng đường (tháng 5 triệu), chữ cuối của từng tháng. */
const bieuDoCu = async (p, id) => ({ ...await bieuDo(p, id), ...await p.evaluate((i) => {
    const c = window.Chart.getChart(i), f = c.options.plugins.tooltip.callbacks;
    return { tro: c.data.datasets.map((d) => f.label({ dataset: d, parsed: { y: 5e6 } }).replaceAll('\u00a0', ' ')), chan: c.data.labels.map((_, k) => f.footer([{ dataIndex: k }])) };
}, id) });
const chanCu = (rows) => rows.map((r) => (r.old ? 'Số của hệ thống cũ' : ''));

// ─── Chữ chờ, tính từ phản hồi của máy chủ ───────────────────────────────────
const nhanCu = (ai) => `Nhãn “hệ thống cũ”: ${ai} chưa nối với khách trên ERPNext, có thể vẫn đang mua dưới tên khác.`, NHAN_KHACH = nhanCu('khách');
const NHAN_MA = 'Nhãn “hệ thống cũ”: mã chưa nối với mã trên ERPNext, có thể vẫn đang bán dưới mã khác.';
const nguon = (h, them = '') => `🕰 Số đến hết ${h.label} lấy từ hệ thống cũ, sau đó là hoá đơn trên ERPNext.${them && ` ${them}`}`;
/** Ô tăng trưởng của bảng: phần trăm rồi cặp số; khách / mã chỉ có ở hệ thống cũ thì không có phần trăm. */
const oTang = (c, chiCu = false) => (!c || (!c[0] && !c[1]) ? '—' : chiCu && !c[0] ? `— / ${tien(c[1])}` : `${chiCu ? '—' : tang(c)} ${cap(c)}`);
const nhanTruoc = (c) => (c?.label === 'cùng kỳ' ? 'cùng số ngày' : c?.label);   // so với kỳ liền trước, không phải cùng kỳ năm trước
const vs = (c, ten, nhan) => `${tang(c && [c.cur, c.prev])} so ${ten}${c && (c.cur || c.prev) ? ` (${nhan}) ${cap([c.cur, c.prev])}` : ''}`;
const motNam = (g) => !!g.prev && !!g.ly && g.prev.prev_start === g.ly.prev_start;   // kỳ 12 tháng: kỳ trước chính là năm trước
/** Các dòng dưới ô Doanh số. */
function dongSo(g, h) {
    const full = !h.gap?.length && g.ly_full?.reached_pct != null ? g.ly_full : null;
    return bo(!motNam(g) && vs(g.prev, 'kỳ trước', nhanTruoc(g.prev)), (g.ly || !full) && vs(g.ly, 'năm trước', g.ly?.label),
        full && `Bằng ${phanTram(full.reached_pct)} cả ${full.label} (${tien(full.revenue)})`);
}
const kyTron = (c, l) => `“${c.label}”: chỉ so các tháng đã trọn, ${doan(c.start, c.end)} với ${l.map((x) => doan(x.prev_start, x.prev_end)).join(' và ')}; hai số nhỏ là của hai kỳ đó.`;
const CHUA_TRUOC = 'Chưa so được với kỳ trước: kỳ đó thiếu số, hoặc chỉ có số cả tháng của hệ thống cũ.';
/** Các câu dưới lưới ô số: "hết T11" là những tháng nào, vì sao chưa so được. */
function cauSo(g, man) {
    const tron = bo(g.prev, !motNam(g) && g.ly).filter((c) => c.closed);
    ca(`${man}: kỳ trước so thẳng cùng số ngày`, g.prev && !g.prev.closed); ca(`${man}: năm trước chỉ so tháng đã trọn`, g.ly?.closed); ca(`${man}: kỳ 12 tháng, kỳ trước là năm trước`, motNam(g));
    ca(`${man}: chưa so được với kỳ trước`, !g.prev);
    return bo(tron.length && kyTron(tron[0], tron), !g.prev && CHUA_TRUOC, !g.ly && !g.ly_full && 'Chưa so được với năm trước: không hệ thống nào có đủ số của kỳ đó.');
}
/** Bảng mã hàng so với kỳ liền trước: câu nói đem kỳ nào so với kỳ nào, và nhãn cột. */
const cauMa = (c) => (!c ? CHUA_TRUOC : c.closed ? kyTron(c, [c]) : `Kỳ trước là ${doan(c.prev_start, c.prev_end)}, tính cùng số ngày; hai số nhỏ là kỳ này / kỳ trước.`);
const cotMa = (c, cu) => (c ? `So kỳ trước (${nhanTruoc(c)})` : cu);
function caMa(c, rows, man) {
    ca(`${man}: hai kỳ đều trên ERPNext`, !c && !rows.some((r) => 'compare' in r)); ca(`${man}: mã hàng chưa so được`, !c && rows.some((r) => 'compare' in r)); ca(`${man}: mã hàng so tháng đã trọn`, c?.closed);
    ca(`${man}: mã hàng so cùng số ngày`, c && !c.closed); ca(`${man}: mã chỉ có ở hệ thống cũ`, rows.some((r) => r.old_only)); ca(`${man}: mã không có số thùng`, rows.some((r) => r.qty === null && !r.old_only));
}
const phan = (v, le, cach = '') => (v == null ? '—' : `${v >= 0 ? '▲' : '▼'}${cach}${phanTram(Math.abs(v), le)}`);   // phần trăm máy chủ đã tính
/** Dòng "mã đang tăng / giảm": tên, chênh lệch, phần trăm (hoặc dau), hai số đem so. */
const dongMa = (x, c, dau = '') => sq(`${x.item_name}${x.old_only ? ' hệ thống cũ' : ''} ${x.delta >= 0 ? '+' : ''}${tien(x.delta)}${x.growth_pct == null ? dau && ` · ${dau}` : ` · ${phan(x.growth_pct, 0)}`} ${c ? cap(c) : ''}`);
/** Trọn chữ của khối mã tăng / giảm: các dòng, không có dòng nào thì vì sao. Nhãn "hệ thống cũ" giải thích một lần, dưới cả hai khối. */
const duoiMa = (dongs, l, chuaSo) => [...dongs, ...bo(!l.length && (chuaSo ? 'Chưa so được với kỳ trước' : 'Không có'))].join(' ');
const nhanMa = (...l) => bo(l.flat().some((x) => x.old_only) && NHAN_MA);

const API = { npp: 'channel.get_npp_dashboard', mt: 'channel.get_mt_dashboard', dulich: 'channel.get_tourism_dashboard', khach: 'customer.get_customer_detail', 'ql-ov': 'manager.overview',
    'ql-sp': 'manager.products', 'ql-khach': 'manager.customer_detail', 'ql-target': 'manager.targets', 'ql-alert': 'manager.action_center', 'ql-ds': 'manager.sales_matrix' };
/** Biểu đồ 12 tháng (NPP, Du lịch, Khách): cột năm nay + đường cùng kỳ năm trước. */
async function haiDuong(p, id, rows, nhan) {
    const b = await bieuDoCu(p, id), nay = rows.map((r) => r.amount), trang = id === 'kd-kh-12m' && !rows.some((r) => r.ly);   // khách mới / mã cũ chưa nối: không vẽ đường số 0
    if (id === 'kd-kh-12m') ca('khach: không có số năm trước', trang);
    T.same(`${nhan}: biểu đồ 12 tháng có đường năm trước, chú giải nói tháng nào của hệ thống cũ`, [b.labels, b.sets.map((s) => [s.label, s.data]), b.tro, b.chan],
        [rows.map((r) => thangNgan(r.month)), trang ? [[null, nay]] : [['Doanh số', nay], ['Cùng kỳ năm trước', rows.map((r) => r.ly)]], trang ? ['5,0 tr'] : ['Doanh số: 5,0 tr', 'Cùng kỳ năm trước: 5,0 tr'], chanCu(rows)]);
}
/** Biểu đồ xu hướng của Quản lý kênh: tháng không có số thùng / không có số năm trước thì để trống. */
async function xuHuong(p, id, rows, h, nhan, them = '') {
    const b = await bieuDoCu(p, id);
    ca(`${id}: tháng năm trước không có số`, rows.some((r) => r.revenue_ly === null));
    T.same(`${nhan}: biểu đồ xu hướng, nguồn số`, [b.sets.map((s) => [s.label, s.data]), b.chan, await chuCua(khoi(p, 'Xu hướng doanh số').locator('.kd-old-note'))],
        [[['Số thùng', 'qty'], ['Doanh số', 'revenue'], ['Cùng kỳ năm trước', 'revenue_ly']].map(([ten, k]) => [ten, rows.map((r) => r[k])]), chanCu(rows), h.linked === false ? [] : [nguon(h, `Số thùng chỉ tính hoá đơn trên ERPNext.${them}`)]]);
}
/** Bảng doanh số từng khách theo tháng: ql-ds, và ql-ov (nguonSo = false: màn đã có câu nguồn số ở biểu đồ, không nhắc lại). */
const demKhach = (d, k) => { const cu = d.rows.filter((r) => r.old_only).length; return `${d.rows.length - cu} ${DON_VI[k]}${cu ? ` + ${cu} của hệ thống cũ` : ''}`; };
async function bangThang(khung, d, k, nhan, nguonSo = true) {
    const dangChay = d.fiscal_year === d.fiscal_years[0], tong = dangChay ? 'Từ đầu năm' : 'Cả năm', c = d.compare, cot = c && `Tăng trưởng (${c.label})`, h = d.history;
    const hut = h.gap?.cur || [], thieu = hut.length || h.gap?.prev?.length;
    const chuaRo = (r) => r.old_only && !r.total && d.months.at(-1).key > h.cutover;   // năm đã sang ERPNext: khách cũ chưa nối thì chưa biết, không phải 0
    if (thu('ql-ds')) {   // ql-ov cũng vẽ bảng này nhưng chỉ có năm đang chạy
        ca('bảng tháng: so tháng đã trọn', c?.closed); ca('bảng tháng: so cả năm', c && !c.closed); ca('bảng tháng: chưa so được', !c);
        ca('bảng tháng: khách của hệ thống cũ', d.rows.some((r) => r.old_only)); ca('bảng tháng: tháng thiếu số', hut.length);
        ca('bảng tháng: khách cũ chưa nối, năm nay chưa biết', d.rows.some(chuaRo)); ca('bảng tháng: khách cũ chưa nối, nghỉ hẳn từ hệ thống cũ', d.rows.some((r) => r.old_only && !r.total && !chuaRo(r)));
    }
    const cuoi = (r, t) => ({ [tong]: chuaRo(r) ? '—' : tien(t), ...(cot && { [cot]: oTang(r.compare, r.old_only && c.end.slice(0, 7) > h.cutover) }) });   // cả hai kỳ ở hệ thống cũ: có phần trăm
    T.same(`${nhan}: từng khách từng tháng, tổng, tăng trưởng; khách cũ có nhãn, không link`, await dongBang(khung), d.rows.map((r, i) => ({
        [DON_VI[k]]: `${i + 1}. ${r.customer_name}${r.old_only ? ' hệ thống cũ' : ''}`, ...Object.fromEntries(d.months.map((m) => [m.label, r.monthly[m.key] ? tien(r.monthly[m.key]) : '—'])),
        ...cuoi(r, r.total), $: r.old_only ? '' : `#/ql-khach?k=${k}&c=${E(r.customer)}` })));
    if (!nguonSo) T.same(`${nhan}: dòng dưới tên bảng`, await chuCua(khung.locator('.kd-card > div.kd-text-muted')), [`Năm tài chính ${d.fiscal_year} · từ ${ngay(d.fy_start)} đến nay · Tổng ${tien(d.totals.grand_total)} · ${demKhach(d, k)}`]);
    T.same(`${nhan}: đủ tên cột`, await thieuCot(khung, ...d.months.map((m) => m.label), tong, cot), []);
    T.same(`${nhan}: dòng tổng`, await dongBang(khung, 'tfoot'), [{ '': 'Tổng cộng (toàn bộ)',
        ...Object.fromEntries(d.months.map((m) => [m.label, !d.totals.monthly[m.key] && hut.includes(m.key) ? '—' : tien(d.totals.monthly[m.key])])), ...cuoi(d.totals, d.totals.grand_total), $: '' }]);
    if (!thieu) T.same(`${nhan}: câu so sánh, nguồn số`, await chuCua(khung.locator('.kd-old-note')), bo(!c ? 'Chưa tính tăng trưởng: chưa có tháng nào trọn để so với năm trước.'
        : c.closed && `Tăng trưởng chỉ so các tháng đã trọn: ${doan(c.start, c.end)} với ${doan(c.prev_start, c.prev_end)}; dưới phần trăm là hai số đó.`,
        ...(nguonSo ? [(h.cur || h.prev) && nguon(h, d.rows.some((r) => r.old_only) ? NHAN_KHACH : '')] : [d.rows.some((r) => r.old_only) && NHAN_KHACH])));
}
/** Khối "Thực bán từng năm" của trang Khách và Chi tiết khách. */
async function tungNam(p, years, h, nhan) {
    const khung = khoi(p, 'Thực bán từng năm');
    ca('từng năm: số cũ bắt đầu giữa năm', years.some((y) => y.since)); ca('từng năm: khách không có số cũ', !h.linked);
    T.same(`${nhan}: thực bán từng năm`, [await chuCua(khung.locator('.kd-old-year')), await chuCua(khung.locator('.kd-mt-2'))],
        [years.map((y) => `${y.label} ${tien(y.net)} ${y.running ? 'đang chạy' : y.since ? `từ ${y.since}` : y.gap ? 'thiếu số' : phan(y.pct, 1, ' ')}`), [`Năm tài chính${years.some((y) => y.pct != null) ? '; % so với năm liền trước' : ''}. ${h.linked
            ? h.first ? `Mua ở hệ thống cũ từ ${h.first} đến ${h.last}.` : 'Hệ thống cũ không ghi lần mua nào của khách này.' : 'Chưa có số cũ (khách mới, hoặc tên cũ chưa nối).'}`]]);
}

// ─── Từng màn: so cả màn với phản hồi d của API. h = d.history; q = {k: kênh, m: số tháng, c: khách, y: năm} ─────────────────
const KIEM = {
    async npp(p, d, h, q, nhan) {
        await haiDuong(p, 'kd-npp-12m', d.series_12m, nhan);
        const erp = bo(h.partial && 'Chỉ tính hoá đơn trên ERPNext');   // hai ô 90 ngày luôn chỉ đếm hoá đơn
        ca('npp: khách cũ chưa nối', h.unlinked); ca('npp: 90 ngày qua còn tháng của hệ thống cũ', h.partial); ca('npp: 90 ngày qua đều trên ERPNext', !h.partial);
        T.same(`${nhan}: DSO, nguồn số, khách chưa nối`, [(await oSo(p, 'Tổng nợ NPP'))[1], await chuCua(p.locator('#kd-view .kd-old-note'))], [`DSO ${d.debt.dso == null ? '—' : `~${Math.round(d.debt.dso)} ngày`}${d.debt.buckets.advance >= 1 ? ` · đã trừ ${tien(d.debt.buckets.advance)} khách trả trước` : ''}`,
            [...erp, nguon(h, h.unlinked ? `Biểu đồ 12 tháng và ô 5 NPP lớn nhất có cả ${h.unlinked} khách của hệ thống cũ chưa nối với khách trên ERPNext.` : '')]]);
        const du = `${d.sku_mix.min_groups} nhóm hàng`, r = d.pareto;
        T.same(`${nhan}: hai ô 90 ngày nói rõ khoảng ngày, tính trên bao nhiêu NPP; năm NPP lớn nhất`, [(await oSo(p, 'NPP còn mua hàng'))[1], (await oSo(p, `Mua từ ${du} trở lên`))[1], await oSo(p, '5 NPP lớn nhất chiếm')], [
            `${phanTram(d.coverage.pct || 0, 0)} có mua trong 90 ngày qua · tháng này: ${so(d.coverage.bought_mtd)}`, `Trong ${d.sku_mix.buyers} NPP có mua 90 ngày qua · ${so(d.sku_mix.short)} NPP chưa đủ`,
            [phanTram(r.top5_pct, 0), `doanh số 12 tháng · 10 NPP lớn nhất ${phanTram(r.top10_pct, 0)} · ${r.npp_for_80} NPP tạo 80%`]]);
        T.same(`${nhan}: hai ô 90 ngày ${h.partial ? 'nói rõ' : 'không nói thừa'} là chỉ tính hoá đơn trên ERPNext`, [(await oSo(p, 'NPP còn mua hàng')).slice(2), (await oSo(p, `Mua từ ${du} trở lên`)).slice(2),
            await chuCua(khoi(p, `Mua chưa đủ ${du} trong 90 ngày`).locator('.kd-old-note'))], [erp, erp, erp]);
    },
    async mt(p, d, h, q, nhan) {
        const y = d.yoy, g = d.gone, u = g?.unlinked || { count: 0 }, n = (g?.count || 0) + u.count, cot = y ? `So năm trước (${y.label})` : `So ${d.trailing_months} tháng này năm trước`, bangC = khoi(p, 'Chuỗi siêu thị'), the = khoi(p, 'tới nay chưa');
        const erp = y && y.start.slice(0, 7) <= h.cutover, truoc = d.chains.some((r) => r.growth_pct != null);
        ca('mt: so được cả với kỳ trước', y?.ok && truoc && !erp); ca('mt: 3 tháng gần nhất chạm hệ thống cũ', erp); ca('mt: chuỗi chưa mua lại', g?.count); ca('mt: chuỗi cũ chưa nối', u.count); ca('mt: mọi chuỗi chưa mua lại đều đã nối', g?.count && !u.count); ca('mt: năm trước đã ở ERPNext', !y);
        T.same(`${nhan}: bảng chuỗi`, chiCot(await dongBang(bangC), ['3 tháng gần nhất', `So ${d.trailing_months} tháng liền trước`, cot]), d.chains.map((r) => [tien(r.trailing_3m), phan(r.growth_pct, 1, ' '), y ? oTang(r.yoy) : phan(r.yoy_pct, 1, ' ')]));
        T.same(`${nhan}: câu dưới bảng chuỗi`, await chuCua(bangC.locator('.kd-old-note')), y ? [bo(
            y.ok ? `“So năm trước” chỉ so các tháng đã trọn: ${y.label} với ${y.prev_label}; dưới phần trăm là hai số đó.` : `Chưa so được với năm trước: ${y.label} hoặc ${y.prev_label} có tháng chưa đủ số.`,
            erp ? `Cột 3 tháng gần nhất chỉ tính hoá đơn trên ERPNext, sau ${h.label}, nên chưa so được với kỳ trước.` : !truoc && 'Chưa so được với kỳ trước: 3 tháng trước đó chưa có đủ hoá đơn trên ERPNext.').join(' ')] : []);
        T.same(`${nhan}: chuỗi có mua năm trước mà nay chưa mua; chuỗi chưa nối đếm riêng, là chưa rõ`, n ? [(await chuCua(the.locator('h3')))[0], (await chuCua(the.locator('.kd-text-sm.kd-mb-2')))[0],
            await dongBang(the), await chuCua(the.locator('.kd-old-note'))] : await the.count(), n
            ? [`Có mua ${y.prev_label}, từ ${doan(y.start, y.start)} tới nay chưa ${g.count ? `mua (${g.count})` : 'thấy hoá đơn'}`, bo(g.count && `${g.count} chuỗi đã nghỉ: năm trước mua ${tien(g.total)} trong ${y.prev_label}.`,
                u.count && `Chưa rõ: ${u.count} chuỗi của hệ thống cũ chưa nối với khách trên ERPNext, đã mua ${tien(u.total)} trong ${y.prev_label}.`, n > g.rows.length && `Bảng dưới là ${g.rows.length} chuỗi lớn nhất.`).join(' '),
                g.rows.map((r) => ({ Chuỗi: `${r.customer_name}${r.old_only ? ' hệ thống cũ' : ''}`, [`Doanh số ${y.prev_label}`]: tien(r.amount), 'Mua gần nhất': r.last, $: r.old_only ? '' : `#/khach/${E(r.customer)}` })), bo(u.count && `${nhanCu('chuỗi')} Quản trị nối tên ở cổng Báo cáo.`)] : 0);
        T.check(`${nhan}: nguồn số khi có so với hệ thống cũ`, (await chu(p, '#kd-mt-body')).endsWith(nguon(h)) === !!y);
    },
    async dulich(p, d, h, q, nhan) {
        await haiDuong(p, 'kd-dl-12m', d.series_12m, nhan);
        const b = d.returning_customers, the = khoi(p, 'Khách cũ mua lại trong tháng');
        T.same(`${nhan}: đếm lần mua, không đếm đơn`, [await oSo(p, 'Tỷ lệ mua lần thứ 2'), await oSo(p, 'Khách quen im ắng'), await khoi(p, 'Khách quen im ắng').locator('.kd-text-muted').first().innerText()],
            [d.second_order_rate == null ? ['—', 'Chưa có khách mới nào trong 180 ngày qua'] : [phanTram(d.second_order_rate, 0), 'trong số khách mua lần đầu 180 ngày qua'], [so(d.quiet_regulars.length), 'Đã mua từ 3 lần, nay quá nhịp mua'],
                'Mấy hoá đơn cùng một ngày tính là một lần mua.']);
        ca('dulich: khách cũ mua lại', b.count); ca('dulich: bảng khu vực', d.territory_clean && h.territory_partial);
        T.same(`${nhan}: khách cũ mua lại, khu vực, nguồn số`, [b.count ? [await chuCua(the.locator('h3')), await dongBang(the)] : await the.count(), await chuCua(p.locator('#kd-view .kd-old-note'))],
            [b.count ? [[`Khách cũ mua lại trong tháng (${b.count})`], b.list.map((r) => ({ Khách: r.customer_name, $: `#/khach/${E(r.customer)}` }))] : 0, bo(d.territory_clean && h.territory_partial && 'Chỉ gồm hoá đơn trên ERPNext: hệ thống cũ không ghi khu vực.',
                b.count && 'Từng mua ở hệ thống cũ, nghỉ lâu rồi nay mua lại; không tính là khách mới.', nguon(h))]);
    },
    async khach(p, d, h, q, nhan) {
        await haiDuong(p, 'kd-kh-12m', d.series_12m, nhan);
        const sieuThi = (d.outlets || []).length, cham = d.series_12m.some((m) => m.old), y = d.cycle, nghi = !y.last_order && h.last;
        ca('khach: chỉ mua ở hệ thống cũ', nghi); ca('khach: bảng siêu thị', sieuThi && cham); ca('khach: không hoá đơn nào', !d.invoices.length); ca('khach: 12 tháng không mua', !d.top_sku_mix.length);
        T.same(`${nhan}: đơn trên ERPNext, lần mua gần nhất, nguồn số`, [(await oSo(p, 'Doanh số 12 tháng'))[1], (await oSo(p, 'Nhịp tái đặt'))[1], await chuCua(p.locator('#kd-view .kd-old-note'))],
            [`TB tháng ${d.profile.avg_monthly == null ? '—' : tien(d.profile.avg_monthly)} · ${d.profile.orders} đơn trên ERPNext`, nghi ? `Mua gần nhất ${h.last}, ở hệ thống cũ` : `Đơn cuối: ${y.last_order ? `${ngay(y.last_order)} (${so(y.days_since)} ngày trước)` : '— (—)'}`,
                h.linked ? [nguon(h)] : []]);
        T.same(`${nhan}: bảng siêu thị, bảng trống nói đúng`, [await p.locator('#kd-view h3', { hasText: 'Siêu thị (' }).allInnerTexts(), /Chưa có.*$/.exec((await chuCua(khoi(p, '20 hoá đơn gần nhất')))[0])?.[0],
            /(?:Không mua|Chưa có dữ liệu).*$/.exec((await chuCua(khoi(p, 'Cơ cấu nhóm hàng')))[0])?.[0]], [bo(sieuThi && `🏬 Siêu thị (${cham ? `chỉ hoá đơn trên ERPNext, sau ${h.label}` : '12 tháng'})`),
            d.invoices.length ? undefined : 'Chưa có hoá đơn trên ERPNext', d.top_sku_mix.length ? undefined : 'Không mua trong 12 tháng qua.']);
        await tungNam(p, d.years, h, nhan);
    },
    async 'ql-ov'(p, d, h, { k }, nhan) {
        const t = d.totals, g = d.growth, u = t.unlinked, dso = (v) => (v == null ? '—' : `~${Math.round(v)} ngày`);
        ca('ql-ov: khách quay lại', t.back && d.customers.some((r) => r.is_back)); ca('ql-ov: lần mua cuối ở hệ thống cũ', d.customers.some((r) => r.last_old)); ca('ql-ov: khách cũ chưa nối', u?.count);
        ca('ql-ov: tháng này chỉ so với cả tháng năm trước', !g.ly && g.ly_full); ca('ql-ov: kỳ nằm trọn trên ERPNext', !h.partial);
        T.same(`${nhan}: ô Doanh số và câu dưới lưới ô số`, [await oSo(p, 'Doanh số ('), (await chuCua(p.locator('#kd-ql-kpis > .kd-old-note'))).join('')], [[tien(t.revenue), ...dongSo(g, h)],
            bo(...cauSo(g, 'ql-ov'), u?.count && `Doanh số gồm cả ${u.count} khách của hệ thống cũ chưa nối với khách trên ERPNext: ${tien(u.revenue)}, không có ở “Danh sách ${DON_VI[k]}”.`).join(' ')]);
        T.same(`${nhan}: sản lượng, khách vừa có đơn, DSO`, [await oSo(p, 'Sản lượng'), (await oSo(p, `${DON_VI[k]} có đơn trong 14 ngày`))[1], (await oSo(p, 'Tổng công nợ'))[1], /DSO: .*$/.exec(await chu(p, '#kd-ql-risk'))?.[0]],
            [bo(`${so(t.qty)} thùng`, `${so(t.orders)} đơn · TB/đơn ${tien(t.aov)}`, h.partial && 'Chỉ tính hoá đơn trên ERPNext'),
            `😴 ${t.dormant} chưa đặt lại · 🆕 ${t.new} mới${t.back ? ` · 🔁 ${t.back} quay lại` : ''}`, `DSO ${dso(t.dso)} (12 tháng) · theo sổ cái`, `DSO: ${dso(d.risk.dso)}`]);
        const tet = d.policy === 'tet';
        ca('ql-ov: có khách trả trước', t.advance >= 1); ca('ql-ov: không ai trả trước', !(t.advance >= 1)); ca('ql-ov: mùa Tết', tet); ca('ql-ov: ngoài mùa Tết', !tet); ca('ql-ov: khách vừa đặt hôm nay', d.customers.some((r) => r.days_since === 0));
        T.same(`${nhan}: nợ đã trừ khách trả trước, số cần thanh toán tính thế nào: nói rõ`, [(await oSo(p, 'Tổng công nợ')).filter((x) => /^Đã trừ/.test(x)), (await oSo(p, 'Cần trả'))[1]],
            [bo(t.advance >= 1 && `Đã trừ ${tien(t.advance)} khách trả trước`), tet ? 'Mùa Tết: nợ trừ 50% tiền hàng lấy từ 01/11' : 'Bằng số nợ quá hạn']);
        await xuHuong(p, 'kd-ql-trend', d.monthly, h, nhan, ` Doanh số ở đây tính theo khách đang thuộc kênh; màn Kênh ${{ npp: 'NPP', mt: 'MT', dulich: 'Du lịch' }[k]} tính theo kênh lúc bán, nên hai tổng có thể lệch nhau.`);
        const ky = d.months === 1 ? 'tháng này' : `${d.months} tháng`;
        T.same(`${nhan}: doanh số theo kỳ đang chọn, hạng theo 12 tháng: nói rõ`, [await khoi(p, `Mức độ tập trung, ${ky}`).count(), await chuCua(khoi(p, `Danh sách ${DON_VI[k]}`).locator('p').first())],
            [1, [`Doanh số là của kỳ đang chọn, ${ky}. Hạng xếp theo doanh số bình quân một tháng của 12 tháng gần nhất, chọn kỳ nào cũng vậy.`]]);
        T.check(`${nhan}: câu nguồn số chỉ ở biểu đồ xu hướng`, (await chu(p, '#kd-view')).split('🕰').length === 2, await chuCua(p.locator('#kd-view .kd-old-note')));
        T.same(`${nhan}: danh sách khách, nhãn Quay lại, lần mua ở hệ thống cũ`, chiCot(await dongBang(p.locator('#kd-ql-table')), [DON_VI[k], 'Doanh số', 'Chu kỳ']), d.customers.slice().sort((a, b) => b.revenue - a.revenue)
            .map((r) => [`${r.customer_name}${r.is_new ? ' Mới' : ''}${r.is_back ? ' Quay lại' : ''} ${r.customer}`, dong_(r.revenue),
                bo(r.last_old ? `mua ${r.last_old} (hệ thống cũ)` : r.avg_cycle && ngayTB(r.avg_cycle), r.days_since === 0 ? 'đặt hôm nay' : r.days_since && `${so(r.days_since)} ngày chưa đặt`).join(' · ') + (r.overdue_reorder ? ' ⏰' : '') || '—']));
    },
    async 'ql-sp'(p, d, h, q, nhan) {
        const c = d.compare, lan = !!c || d.top.some((r) => 'compare' in r), mv = d.movers, cot = cotMa(c, '%Thay đổi'), co = (l, x) => (l || []).some((r) => r.item_code === x.item_code);
        const doc = async (id) => [await chuCua(p.locator(`${id} .kd-old-mover`)), await chu(p, id)];   // từng dòng, rồi trọn chữ của khối: không được thừa gì
        const ds = (l) => { const ma = l.map((x) => dongMa(x, c && [x.revenue, x.prev_revenue], co(mv.new, x) ? 'mới' : co(mv.back, x) ? 'bán lại' : '')); return [ma, duoiMa(ma, l, lan && !c)]; };
        caMa(c, d.top, 'ql-sp'); ca('ql-sp: mã mới', mv.new.length); ca('ql-sp: mã bán lại', mv.back?.length); ca('ql-sp: nhóm không đếm được khách mua', d.groups.some((g) => g.buyers === null));
        ca('ql-sp: mã cũ đang tăng', mv.up_abs.some((x) => x.old_only)); ca('ql-sp: mã cũ đang giảm', mv.down.some((x) => x.old_only));
        T.same(`${nhan}: câu dưới ô chọn kỳ`, await chuCua(p.locator('#kd-sp-old .kd-old-note')), lan ? [cauMa(c), nguon(h)] : []);
        T.same(`${nhan}: bảng mã hàng`, await dongBang(p.locator('#kd-sp-skutable')), d.top.slice().sort((a, b) => b.revenue - a.revenue).map((r) => ({ SKU: `${r.item_name}${r.old_only ? ' hệ thống cũ' : ''}`, Nhóm: r.item_group || (r.old_only ? '—' : ''),
            DS: dong_(r.revenue), Thùng: r.qty === null ? '—' : so(r.qty), [cot]: c ? oTang(r.compare, r.old_only) : phan(r.growth_pct, 0), $: '' })));
        T.same(`${nhan}: tên cột so sánh; mười mã bán nhiều nhất gọi bằng tên`, [await thieuCot(p.locator('#kd-sp-skutable'), cot), (await bieuDo(p, 'kd-sp-top')).labels], [[], d.top.slice(0, 10).map((r) => r.item_name)]);
        T.same(`${nhan}: mã tăng, mã giảm, giải thích nhãn một lần`, [await doc('#kd-sp-up'), await doc('#kd-sp-down'), await chuCua(p.locator('#kd-sp-hint > *'))], [ds(mv.up_abs), ds(mv.down), nhanMa(mv.up_abs, mv.down)]);
        T.same(`${nhan}: mã mới, mã bán lại`, [await chuCua(p.locator('#kd-sp-new .kd-badge')), await khoi(p, 'Mã mới với kênh này (khách đang thuộc kênh chưa từng mua)').locator('.kd-font-bold', { hasText: 'Mã bán lại (kỳ trước không bán)' }).count()],
            [[...mv.new.map((x) => `${x.item_name} · ${tien(x.revenue)}`), ...(mv.back || []).map((x) => `${x.item_name} · ${tien(x.revenue)} · lần trước ${x.last}`)], mv.back?.length ? 1 : 0]);
        T.same(`${nhan}: nhóm hàng`, chiCot(await dongBang(p.locator('#kd-sp-groups')), ['Nhóm hàng', 'Số thùng', 'Độ phủ']),
            d.groups.map((g) => [g.item_group, g.qty === null ? '—' : so(g.qty), g.buyers === null ? '—' : `${g.buyers}/${g.total_npp} (${phanTram(g.coverage_pct || 0, 0)})`]));
        T.same(`${nhan}: ${h.partial ? 'nói rõ' : 'không nói thừa'} phần chỉ tính hoá đơn trên ERPNext`,
            await Promise.all(['coverage', 'groups', 'skutable', 'depth'].map(async (x) => /chỉ tính hoá đơn trên ERPNext, sau T\d+\/\d{4}/.exec(await chu(p, `#kd-sp-${x}`))?.[0] || '')),
            Array(4).fill(h.partial ? `chỉ tính hoá đơn trên ERPNext, sau ${h.label}` : ''));
    },
    async 'ql-khach'(p, d, h, q, nhan) {
        const s = d.sales, f = d.profile, c = d.products_compare, lan = d.products.some((r) => 'compare' in r), cu = h.linked, thung = cu && h.partial, dau = await chu(p, '#kd-d-body .kd-card');
        caMa(c, d.products, 'ql-khach'); ca('ql-khach: chỉ mua ở hệ thống cũ', f.last_old);
        T.check(`${nhan}: hồ sơ: mua từ bao giờ, đơn trên ERPNext, lần mua gần nhất`, bo(cu && `Mua từ ${h.first} (hệ thống cũ)`, `${f.orders_all} đơn trên ERPNext`,
            f.last_old ? `Mua gần nhất ${f.last_old}, ở hệ thống cũ` : `Đặt gần nhất: ${ngay(f.last_order)} (${so(f.days_since)} ngày trước)`).every((x) => dau.includes(x)), dau);
        T.same(`${nhan}: ô Doanh số, Sản lượng, nhóm hàng, DSO, câu dưới lưới ô số`, [await oSo(p, 'Doanh số'), await oSo(p, 'Sản lượng'),
            (await oSo(p, 'Độ đa dạng'))[1], (await oSo(p, 'Tổng công nợ'))[1], (await chuCua(p.locator('.kd-kpi-grid > .kd-old-note'))).join('')],
            [[tien(s.revenue), ...dongSo(s, h)], bo(`${so(s.qty)} thùng`, `${s.orders} đơn · TB/đơn ${tien(s.aov)}`, thung && 'Chỉ tính hoá đơn trên ERPNext'), `${d.item_groups.bought}/${d.item_groups.total_groups} nhóm hàng kênh bán 12 tháng qua`,
                `${d.finance.debt < 0 ? 'Khách đang trả trước' : `DSO ${d.finance.dso == null ? '—' : `~${Math.round(d.finance.dso)} ngày`}`} · theo sổ cái`, cauSo(s, 'ql-khach').join(' ')]);
        await xuHuong(p, 'kd-d-trend', s.monthly, h, nhan);
        await tungNam(p, d.years, h, nhan);
        const bangSp = khoi(p, 'Sản phẩm (top theo doanh số)'), cot = cotMa(c, '+/-'), mover = async (ten) => [await chuCua(khoi(p, ten).locator('.kd-old-mover')), sq(await khoi(p, ten).locator('.kd-mt-2').first().innerText())];
        const ma = (dau_) => {
            const l = d.products.filter((x) => x.delta * dau_ > 0).sort((x, y) => (y.delta - x.delta) * dau_).slice(0, 10);
            ca(`ql-khach: mã của hệ thống cũ đang ${dau_ > 0 ? 'tăng' : 'giảm'}`, l.some((x) => x.old_only));
            const dongs = l.map((x) => dongMa(x, x.compare || [x.revenue, x.prev_revenue]));
            return [[dongs, duoiMa(dongs, l, lan && !c)], l];
        }, [tangMa, giamMa] = [ma(1), ma(-1)];
        // Bảng mã hàng so cùng hai kỳ với ô Doanh số: câu dưới lưới ô số đã nói thì dưới bảng thôi
        const cau = cauSo(s, 'ql-khach').join(' '), daNoi = c ? c.closed && cau.includes(`“${c.label}”`) && cau.includes(doan(c.prev_start, c.prev_end)) : cau.includes(CHUA_TRUOC);
        ca('ql-khach: cặp kỳ của bảng mã đã nói ở trên', daNoi && c); ca('ql-khach: cặp kỳ của bảng mã chỉ nói dưới bảng', !daNoi && c);
        if (d.products.length) T.same(`${nhan}: bảng mã hàng`, [await thieuCot(bangSp, cotMa(c, '+/- kỳ trước')), ...chiCot(await dongBang(bangSp), ['SKU', 'Nhóm', 'Doanh số', cot])],
            [[], ...d.products.map((r) => [`${r.item_name} ${r.old_only ? 'hệ thống cũ' : `${r.item_code}${r.qty === null ? '' : ` · ${so(r.qty)} thùng`}`}`,
            r.item_group || '—', dong_(r.revenue), c ? oTang(r.compare, r.old_only) : phan(r.growth_pct, 1, ' ')])]);
        T.same(`${nhan}: mã tăng, mã giảm, giải thích nhãn một lần, câu dưới bảng`, [await mover('Mã hàng đang tăng'), await mover('Mã hàng đang giảm'), await chuCua(p.locator('#kd-d-body > .kd-old-note')), await chuCua(bangSp.locator('.kd-old-note'))],
            [tangMa[0], giamMa[0], nhanMa(tangMa[1], giamMa[1]), bo(lan && bo(!daNoi && cauMa(c), thung && `Số thùng chỉ tính hoá đơn trên ERPNext, sau ${h.label}.`).join(' '))]);
        const chua = d.products_not_bought, cham = s.monthly.some((m) => m.old);   // bảng mã chưa nhập luôn xét 12 tháng, dù đang xem kỳ nào
        ca('ql-khach: mã chưa nhập, 12 tháng còn chạm hệ thống cũ', chua.length && cham); ca('ql-khach: mã chưa nhập, 12 tháng đều trên ERPNext', chua.length && !cham);
        ca('ql-khach: đã nhập hết mã, 12 tháng còn chạm hệ thống cũ', !chua.length && cham); ca('ql-khach: đã nhập hết mã, 12 tháng đều trên ERPNext', !chua.length && !cham);
        T.same(`${nhan}: mã chưa nhập, câu dưới bảng`, await chuCua(khoi(p, 'Mã hàng CHƯA nhập').locator('p')), [cham ? chua.length ? `Bảng này chỉ tính hoá đơn trên ERPNext, sau ${h.label}.` : `${DON_VI[q.k || 'npp']} đã nhập mọi mã hàng kênh có hoá đơn trên ERPNext, sau ${h.label}.`
            : `🎉 ${DON_VI[q.k || 'npp']} đã nhập mọi mã hàng kênh đang bán.`].filter((x) => cham || !chua.length && x));
    },
    async 'ql-target'(p, d, h, { k }, nhan) {
        const cot = `Cả ${h.ly_label}`, t = d.totals, u = h.ly_unlinked, nay = h.unlinked;
        const thieu = (so_, x) => x.count && `${so_} chưa gồm ${x.count} khách của hệ thống cũ chưa nối với khách trên ERPNext (${tien(x.revenue)}).`;
        ca('ql-target: khách cũ chưa nối, năm trước', u.count); ca('ql-target: khách cũ chưa nối, kỳ này', nay.count); ca('ql-target: năm trước đủ số', t.ly != null);
        T.same(`${nhan}: số năm trước dưới doanh số kỳ, tổng, khách chưa nối`, [
            chiCot(await dongBang(p.locator('#kd-tg2-table')), [DON_VI[k], 'Doanh số']), await oSo(p, 'Doanh số thực'), await chuCua(p.locator('#kd-tg2-table .kd-old-note'))],
            [d.rows.map((r) => [r.customer_name, `${dong_(r.revenue)} ${cot}: ${r.ly == null ? '—' : tien(r.ly)}`]), [tien(t.revenue), `${cot}: ${t.ly == null ? '—' : tien(t.ly)}`], [nguon(h, bo(thieu('Doanh số kỳ này', nay),
                t.ly == null ? `Chưa có số của ${h.ly_label}: không hệ thống nào có đủ số.` : thieu(`Số của ${h.ly_label}`, u)).join(' '))]]);
    },
    async 'ql-alert'(p, d, h, { k }, nhan) {
        const dv = DON_VI[k], n = d.rows.length, cau = h.stopped ? [`Chưa gồm ${h.stopped} ${dv} ngừng mua từ trước khi dùng ERPNext: xem ở Tổng quan, “Danh sách ${dv}”.`] : [], B = '#kd-ac-body';
        ca('ql-alert: có khách nghỉ từ hệ thống cũ', h.stopped && n); ca('ql-alert: không có khách nghỉ từ hệ thống cũ', !h.stopped); ca('ql-alert: không còn ai cần xử lý', !n); ca('ql-alert: khách đã ngừng còn nợ', d.rows.some((r) => r.closed));
        T.same(`${nhan}: số khách cần xử lý, câu khách nghỉ từ hệ thống cũ, link sang danh sách`, [(await oSo(p, `${dv} cần xử lý`))[0], await chuCua(p.locator(`${B} .kd-old-note`)), await p.locator(`${B} .kd-old-note a`).evaluateAll((l) => l.map((a) => a.getAttribute('href')))],
            [n ? String(n) : undefined, cau, cau.map(() => `#/ql-ov?k=${k}`)]);
        if (n) T.same(`${nhan}: từng khách`, chiCot(await dongBang(p.locator(B)), [dv, 'Phân khúc', 'Giá trị rủi ro', 'Hành động', '$']), d.rows.map((r) => [
            sq(r.customer_name) + (r.overdue > 0 ? ` (nợ quá hạn ${tien(r.overdue)})` : ''), r.closed ? 'đã ngừng' : r.segment, tien(r.risk_value), r.action, `#/ql-khach?k=${k}&c=${E(r.customer)}`]));
        else T.same(`${nhan}: bảng trống`, sq((await chuCua(p.locator(`${B} > .kd-empty`)))[0]), sq(`✅ Không có ${dv} cần xử lý ${cau[0] || 'Kênh đang khỏe.'}`));
    },
    async 'ql-ds'(p, d, h, { k }, nhan) {
        const dangChay = d.fiscal_year === d.fiscal_years[0], m = d.months;
        T.same(`${nhan}: ô chọn năm, hai ô số`, [await p.locator('#kd-ds-year option').allInnerTexts(), await p.locator('#kd-ds-year').inputValue(), await oSo(p, 'Năm tài chính'), await oSo(p, `Tổng doanh số kênh (${dangChay ? 'từ đầu năm' : 'cả năm'})`)],
            [d.fiscal_years, d.fiscal_year, [d.fiscal_year, dangChay ? `Từ ${ngay(d.fy_start)} đến nay` : doan(m[0].key, m.at(-1).key)], [tien(d.totals.grand_total), demKhach(d, k)]]);
        await bangThang(p.locator('#kd-ds-body'), d, k, nhan);
    },
};
/** Vài câu chép tay ở thế giới 24/12/2026 và 10/06/2026: {màn + trạng thái: [khung, chữ phải có]}. */
const MAU_CHUYEN = {
    npp: ['#kd-view', 'Biểu đồ 12 tháng và ô 5 NPP lớn nhất có cả 1 khách của hệ thống cũ chưa nối với khách trên ERPNext.'],
};
const MAU = {
    npp: ['#kd-view', 'MUA TỪ 3 NHÓM HÀNG TRỞ LÊN 100% Trong 4 NPP có mua 90 ngày qua · 0 NPP chưa đủ TỔNG NỢ NPP 25 tr DSO ~2 ngày · đã trừ 9,0 tr khách trả trước'],
    mt: ['#kd-mt-body', 'Có mua T9–T11/2025, từ T9/2026 tới nay chưa thấy hoá đơn Chưa rõ: 3 chuỗi của hệ thống cũ chưa nối với khách trên ERPNext, đã mua 819 tr trong T9–T11/2025.'],
    [`khach ${C}`]: ['.kd-old-years', '2026-2027 0 ₫ đang chạy 2025-2026 2,6 tỷ ▲ 19,9% 2024-2025 2,2 tỷ ▲ 19,4% 2023-2024 1,8 tỷ — 2022-2023 442 tr từ T1/2023'],
    'ql-ov npp 12': ['#kd-ql-kpis', '5,1 tỷ ▼ 57,8% so năm trước (hết T11) 5,0 tỷ / 12 tỷ Bằng 36,2% cả T1–T12/2025 (14 tỷ)'],
    'ql-ov mt 3': ['#kd-ql-kpis', '232 tr ▲ 93,4% so kỳ trước (cùng số ngày) 232 tr / 120 tr ▼ 95,0% so năm trước (hết T11) 145 tr / 2,9 tỷ Bằng 4,4% cả T10–T12/2025 (5,3 tỷ)'],
    'ql-sp mt 6': ['#kd-sp-old', 'Kỳ trước là T1–T6/2026, tính cùng số ngày; hai số nhỏ là kỳ này / kỳ trước.'],
    [`ql-khach npp ${A} 12`]: ['#kd-d-body', '“hết T11”: chỉ so các tháng đã trọn, T1–T11/2026 với T1–T11/2025; hai số nhỏ là của hai kỳ đó.'],
    'ql-target mt 12': ['#kd-tg2-table', 'Doanh số kỳ này chưa gồm 3 khách của hệ thống cũ chưa nối với khách trên ERPNext (1,1 tỷ). Số của T1–T12/2025 chưa gồm 3 khách của hệ thống cũ chưa nối với khách trên ERPNext (3,5 tỷ).'],
    'ql-ds npp': ['#kd-ds-body', '9. NPP Thử Nghiệm E hệ thống cũ — — — — — — — — — — / 258 tr'],
};

// ─── Đường đi: [màn, #hash, trạng thái đầu, …[ô chọn | nút, giá trị | null, trạng thái đổi]] ─────────────────────────────────
const KY = { 'ql-ov': '#kd-ql-period', 'ql-sp': '#kd-sp-period', 'ql-khach': '#kd-d-period', 'ql-target': '#kd-tg2-period' }, DAU = { 'ql-ov': 3, 'ql-sp': 3, 'ql-khach': 12, 'ql-target': 1 };
const ky = (man, m) => [KY[man], String(m), { m }], kenh = (man, k) => [`.kd-ql-channels a[href="#/${man}?k=${k}"]`, null, { k, m: DAU[man], y: undefined }], nam = (y) => ['#kd-ds-year', y, { y }];
const ql = (man, k, ...buoc) => [man, `#/${man}?k=${k}`, { k, m: DAU[man] }, ...buoc], khach = (c) => ['khach', `#/khach/${E(c)}`, { c }];
const chiTiet = (k, c, ...buoc) => ['ql-khach', `#/ql-khach?k=${k}&c=${E(c)}`, { k, c, m: 12 }, ...buoc], TRANG = ['npp', 'mt', 'dulich'].map((x) => [x, `#/${x}`, {}]);
const DUONG = {
    1280: [...TRANG, khach(A), khach(C), khach('Khách mới thử 2026'), khach('KH-THU-0101'), ql('ql-ov', 'npp', ky('ql-ov', 12), ky('ql-ov', 1), kenh('ql-ov', 'mt'), ky('ql-ov', 6), kenh('ql-ov', 'dulich'), ky('ql-ov', 12)),
        ql('ql-sp', 'npp', ky('ql-sp', 12), kenh('ql-sp', 'mt'), ky('ql-sp', 6)), chiTiet('npp', A, ky('ql-khach', 3), ky('ql-khach', 6)), chiTiet('npp', C), chiTiet('npp', 'Khách mới thử 2026'),
        ql('ql-target', 'npp', ky('ql-target', 3), kenh('ql-target', 'mt'), ky('ql-target', 12)), ql('ql-alert', 'npp', kenh('ql-alert', 'mt'), kenh('ql-alert', 'dulich')), ql('ql-ds', 'npp', nam('2025-2026'), nam('2024-2025'), nam('2022-2023'), kenh('ql-ds', 'mt'))],
    390: [...TRANG, khach(A), ql('ql-ov', 'mt', ky('ql-ov', 12)), ql('ql-sp', 'dulich', ky('ql-sp', 12)), chiTiet('mt', 'KH-THU-0101'), ql('ql-target', 'npp'), ql('ql-alert', 'dulich'), ql('ql-ds', 'npp', nam('2025-2026'))],
    khac: [...TRANG, khach(A), ql('ql-ov', 'npp', ky('ql-ov', 6), ky('ql-ov', 12)), ql('ql-sp', 'npp', ky('ql-sp', 6), ky('ql-sp', 12)), chiTiet('npp', A, ky('ql-khach', 3)), ql('ql-target', 'npp', ky('ql-target', 6)), ql('ql-alert', 'npp'), ql('ql-ds', 'npp', nam('2025-2026'))],
};
/** Đi hết một đường: sau mỗi bước so cả màn, sang trang sau ở mọi bảng, rồi kiểm chung. */
async function di(w, dt, [man, hash, q, ...buoc]) {
    const p = await w.mo(hash, { dt });
    for (const b of [null, ...buoc]) {
        if (b) { q = { ...q, ...b[2] }; if (b[1] === null) await T.bam(p, b[0]); else await T.chonO(p, b[0], b[1]); }
        const o = bo(man, ...Object.values(q)).join(' '), nhan = `${w.ten} · ${o} · ${dt ? 390 : 1280}`;
        const d = await w.api(`pkd.api.${API[man]}`, { ...(q.k && { channel: q.k }), ...(q.m && { months: q.m }), ...(q.c && { customer: q.c }), ...(q.y && { fiscal_year: q.y }) });
        if (T.check(`${nhan}: máy chủ có gộp số cũ`, !!d.history)) await KIEM[man](p, d, d.history, q, nhan);
        if (man === 'ql-ov' && !b) await bangThang(p.locator('#kd-ql-matrix'), await w.api('pkd.api.manager.sales_matrix', { channel: q.k }), q.k, `${nhan}: bảng tháng`, false);
        const mau = w.mau?.[o];
        if (mau) { const c = await chu(p, mau[0]); ca(`${w.ten}: câu mẫu của ${o}`, T.check(`${nhan}: câu mẫu`, c.includes(mau[1]), c)); }
        await p.locator('#kd-view [data-pt-next]:not([disabled])').evaluateAll((l) => l.forEach((n) => n.click()));
        await T.sach(p, nhan);
    }
    await p.context().close();
}
/** Số cũ tắt: đi cùng các đường, không màn nào được có dấu vết phần mới. */
async function diTat(w, dt, [man, hash, , ...buoc]) {
    const p = await w.mo(hash, { dt }), vet = [];
    for (const b of [null, ...buoc.filter((x) => x[0] !== '#kd-ds-year')]) {
        if (b) await (b[1] === null ? T.bam(p, b[0]) : T.chonO(p, b[0], b[1]));
        vet.push(...await dauVet(p), ...await p.locator('#kd-ds-year').count() ? ['ô chọn năm'] : []);
    }
    T.same(`${w.ten} · ${man} ${dt ? 390 : 1280}: không dấu vết phần mới`, [vet, p.loi], [[], []]);
    await p.context().close();
}

// ─── Ca riêng: thao tác trên màn, và phản hồi thật được sửa trên đường về ────
/** Tuỳ chọn mở trang: sửa phản hồi của hàm fn. */
const sua = (fn, f) => ({ chan: async (ten, a, that) => { if (ten !== fn) return undefined; const d = await that(); await f(d, a); return d; } });
/** Mở màn (điện thoại) với phản hồi đã sửa, so cả màn với chính phản hồi đó. */
async function voi(w, man, hash, q, ten, f) {
    let d;
    const p = await w.mo(hash, { dt: true, ...sua(API[man].split('.')[1], (x) => { f(x); d = x; }) });
    await KIEM[man](p, d, d.history, q, `${man}, ${ten}`);
    await T.sach(p, `${man}, ${ten}`);
    await p.context().close();
}
const trong = (...k) => (r) => k.forEach((x) => { r[x] = null; });
const RIENG = {
    async mt(w) {
        const p = await w.mo('#/mt', sua('get_mt_dashboard', (d) => { d.hygiene.addr_ok = true; }));
        await T.bam(p, '.kd-mt-chain');
        T.check('mt: bấm tên chuỗi ra bảng siêu thị', /^🏬 Siêu thị của: /.test(await chu(p, '#kd-mt-outlets h3')) && await p.locator('#kd-mt-outlets tbody tr').count() > 0, await chu(p, '#kd-mt-outlets'));
        await T.sach(p, 'mt có bảng siêu thị');
        await voi(w, 'mt', '#/mt', {}, 'có tháng thiếu số', (d) => { d.yoy.ok = false; delete d.gone; d.chains.forEach(trong('yoy', 'yoy_pct', 'growth_pct')); });
        await voi(w, 'mt', '#/mt', {}, 'năm trước đã ở ERPNext', (d) => { d.yoy = null; delete d.gone; });
        await voi(w, 'mt', '#/mt', {}, 'chuỗi chưa mua lại có trang khách, nhiều hơn bảng', (d) => {
            Object.assign(d.gone, { count: 12, total: 2.5e9 }); Object.assign(d.gone.rows[0], { customer: 'KH/1 & "2"', old_only: false, customer_name: 'Chuỗi <b>thử</b>' });
        });
        await voi(w, 'mt', '#/mt', {}, 'bảng bị cắt chỉ vì chuỗi chưa nối', (d) => { Object.assign(d.gone, { count: 1, total: 5e8, unlinked: { count: 12, total: 2.5e9 } }); });
        await voi(w, 'mt', '#/mt', {}, 'mọi chuỗi chưa mua lại đều đã nối', (d) => {
            Object.assign(d.gone, { count: 1, total: 5e8, unlinked: { count: 0, total: 0 }, rows: [{ ...d.gone.rows[0], customer: 'KH-1', old_only: false }] });
        });
    },
    async dulich(w) {
        await voi(w, 'dulich', '#/dulich', {}, 'có khách mua lại, khu vực sạch', (d) => {
            d.territory_clean = true; d.returning_customers = { count: 1, list: [{ customer: 'KH & <b>', customer_name: 'Khách <b>mua</b> lại' }] };
        });
    },
    async khach(w) {
        await voi(w, 'khach', `#/khach/${E(C)}`, {}, 'đã nối mà hệ thống cũ không có tháng nào mua; một năm thiếu tháng giữa', (d) => { d.history.first = d.history.last = null; Object.assign(d.years[0], { running: false, gap: true, since: null }); d.top_sku_mix = []; });
        await voi(w, 'khach', '#/khach/KH-THU-0101', {}, '12 tháng qua đã ở ERPNext cả', (d) => { d.series_12m.forEach((m) => { m.old = false; }); });
        await voi(w, 'khach', `#/khach/${E(A)}`, {}, '12 tháng qua có tháng thiếu số', (d) => { d.profile.avg_monthly = d.profile.hang = null; });
        const p = await w.mo(`#/khach/${E(A)}`, sua('get_customer_detail', (d) => { d.profile.avg_monthly = d.profile.hang = null; }));
        T.check('khach thiếu tháng: hạng để "—"', /Hạng — /.test(await chu(p, '#kd-view')), await chu(p, '#kd-view'));
    },
    async 'ql-ov'(w) {
        const p = await w.mo('#/ql-ov?k=npp', sua('overview', (d) => { d.history.gap = ['2026-11', '2026-12']; Object.assign(d.growth, { prev: null, ly: null }); d.totals.dso = d.risk.dso = null; }));
        T.same('ql-ov thiếu tháng trong kỳ: không phần trăm nào, nói thiếu tháng nào, DSO trống', [(await oSo(p, 'Doanh số (')).slice(1), await chuCua(p.locator('#kd-ql-kpis > .kd-old-note')), (await oSo(p, 'Tổng công nợ'))[1], (await chu(p, '#kd-ql-risk')).slice(-6)],
            [['— so kỳ trước', '— so năm trước'], ['Kỳ này thiếu số T11–T12/2026 nên thấp hơn thực tế, chưa so được với kỳ trước và năm trước.'], 'DSO — (12 tháng) · theo sổ cái', 'DSO: —']);
        await p.fill('#kd-ql-search', 'nghiệm c');
        T.same('ql-ov: ô tìm vẫn lọc danh sách', chiCot(await dongBang(p.locator('#kd-ql-table')), ['NPP', 'Chu kỳ']), [[`${C} ${C}`, 'mua T4/2026 (hệ thống cũ)']]);
        await T.bam(p, '.kd-ql-view');
        T.check('ql-ov: nút Xem mở đúng khách', p.url().endsWith(`#/ql-khach?k=npp&c=${E(C)}`) && await chu(p, '#kd-d-body h2') === C, p.url());
        await voi(w, 'ql-ov', '#/ql-ov?k=npp', { k: 'npp', m: 3 }, 'tháng đầu trên ERPNext, năm trước thiếu tháng', (d) => {
            Object.assign(d.growth, { prev: null, ly: null, ly_full: null }); trong('revenue_ly')(d.monthly[0]);
        });
        const q = await w.mo('#/ql-ov?k=npp', sua('overview', (d) => d.customers.forEach(trong('rank'))));
        T.same('ql-ov thiếu tháng trong kỳ: hạng để "—"', [...new Set(chiCot(await dongBang(q.locator('#kd-ql-table')), ['Hạng']).flat())], ['—']);
    },
    async 'ql-sp'(w) {
        const p = await w.mo('#/ql-sp?k=dulich'), ten = async () => (await dongBang(p.locator('#kd-sp-skutable'))).map((r) => r.SKU || r['']);
        await T.chonO(p, '#kd-sp-period', '12');
        const d = await w.api('pkd.api.manager.products', { channel: 'dulich', months: 12 }), cu = d.top.find((r) => r.old_only);
        const nhom = d.groups.filter((g) => g.buyers !== null).map((g) => g.item_group), tim = async (s) => { await p.fill('#kd-sp-skusearch', s); return ten(); };
        T.same('ql-sp: tìm theo tên ra mã của hệ thống cũ, khoá nội bộ thì không', [await tim(cu.item_name.toUpperCase()), await tim(cu.item_code)], [[`${cu.item_name} hệ thống cũ`], ['Không có SKU']]);
        await tim('');
        await p.click('#kd-sp-skutable th[data-sk="growth_pct"]');
        T.same('ql-sp: xếp theo tăng trưởng', (await ten())[0], d.top.slice().sort((a, b) => (b.growth_pct ?? -Infinity) - (a.growth_pct ?? -Infinity))[0].item_name);
        await T.bam(p, '.kd-sp-upmode[data-mode="pct"]');
        T.same('ql-sp: mã tăng xếp theo %', await chuCua(p.locator('#kd-sp-up .kd-old-mover > span:first-child')), d.movers.up_pct.map((x) => x.item_name));
        T.same('ql-sp: nhóm chỉ có ở hệ thống cũ không nằm trong ô chọn cơ hội bán thêm', [d.groups.length > nhom.length, await p.locator('#kd-sp-ws option').allInnerTexts()], [true, nhom]);
        await T.chonO(p, '#kd-sp-ws', nhom.at(-1)); await T.chonO(p, '#kd-sp-slowdays', '90'); await T.bam(p, '.kd-sp-cov-drill');
        T.check('ql-sp: bấm mã xem khách chưa nhập', /chưa nhập:|đã phủ hết/.test(await chu(p, '#kd-sp-cov-detail')));
        await T.sach(p, 'ql-sp sau khi bấm các nút');
        let hn = null;   // SKU bán chậm luôn xét 12 tháng tới hôm nay (= bán cuối + số ngày): thử hai ngày liền nhau ở mép
        const s = await w.mo('#/ql-sp?k=npp', sua('slow_skus', (l) => { if (hn) l.splice(0, l.length, { item_name: 'Mã thử', qty: 3, last_sold: '2027-04-20', days_since: hn }); }));
        const cham = async (o, n) => { hn = n; if (o) await T.chonO(s, '#kd-sp-slowdays', o); return [await s.locator('#kd-sp-slow tbody tr').count(), await chuCua(s.locator('#kd-sp-slow > p'))]; };
        T.same('ql-sp: SKU bán chậm còn chạm hệ thống cũ thì nói rõ chỉ tính hoá đơn trên ERPNext', [await cham(), await cham('90', 10), await cham('60', 11)],
            [2, 1].map((n) => [n, ['Bảng này chỉ tính hoá đơn trên ERPNext, sau T4/2026; mã ngừng bán từ trước đó không có ở đây.']]).concat([[1, []]]));
        hn = null; await T.chonO(s, '#kd-sp-slowdays', '90');
        T.same('ql-sp: SKU bán chậm: mã chỉ bán theo hộp cũng có mặt, cột thùng để "—"', chiCot(await dongBang(s.locator('#kd-sp-slow')), ['SKU', 'Thùng']), [['Bánh <b onclick=window.__xss=2>thử</b> & "mứt"', '—']]);
        await voi(w, 'ql-sp', '#/ql-sp?k=npp', { k: 'npp', m: 3 }, 'tháng đầu trên ERPNext', (x) => {
            x.compare = null; x.top.forEach(trong('compare', 'prev_revenue', 'growth_pct')); Object.assign(x.movers, { up_abs: [], up_pct: [], down: [] });
        });
    },
    async 'ql-khach'(w) {
        const p = await w.mo('#/ql-khach?k=mt&c=KH-THU-0101', sua('mt_chain_outlets', (d) => { d.outlets = [{ ...d.no_addr, outlet: 'DC-1', title: 'Siêu thị <b>1</b>', growth_pct: 14, yoy_pct: -8 }]; }));
        const o = async () => [chiCot(await dongBang(p.locator('#kd-d-outlets .kd-paged').first()), ['So kỳ trước', 'So năm trước'])[0], await chuCua(p.locator('#kd-d-outlets > .kd-old-note'))];
        const cau = (x) => [`Hệ thống cũ không ghi từng siêu thị. Phần này chỉ tính hoá đơn trên ERPNext, sau T4/2026; chưa so được với ${x}.`];
        T.same('ql-khach MT 12 tháng: siêu thị không so với kỳ của hệ thống cũ', await o(), [['—', '—'], cau('kỳ trước, năm trước')]);
        await T.chonO(p, '#kd-d-period', '3');
        T.same('ql-khach MT 3 tháng: kỳ trước đã ở ERPNext thì so', await o(), [['▲14%', '—'], cau('năm trước')]);
        T.same('ql-khach MT: bảng siêu thị theo tháng nói đúng khoảng của nó', [(await chuCua(p.locator('#kd-ot-matrix .kd-card > div.kd-text-muted')))[0].replace(/[\d.,]+ (tr|tỷ|₫)/, 'X'), (await p.locator('#kd-ot-matrix thead th').allTextContents()).at(-1)], ['3 tháng gần nhất · Tổng X · 1 Siêu thị', 'Tổng']);
        await T.sach(p, 'ql-khach MT có siêu thị');
        await T.chonO(p, '#kd-d-pick', 'NPP Thử Nghiệm D');
        T.check('ql-khach: đổi khách ở ô chọn', await chu(p, '#kd-d-body h2') === 'NPP Thử Nghiệm D', await chu(p, '#kd-d-body h2'));
        await voi(w, 'ql-khach', `#/ql-khach?k=npp&c=${E(C)}`, {}, 'một năm sau khi sang ERPNext', (d) => d.sales.monthly.forEach((m) => { m.old = false; }));
        await voi(w, 'ql-khach', `#/ql-khach?k=npp&c=${E(A)}`, {}, 'tháng đầu trên ERPNext, năm trước thiếu tháng', (d) => {
            trong('revenue_ly')(d.sales.monthly[0]); d.products_compare = d.sales.prev = null; d.products.forEach(trong('compare', 'prev_revenue', 'growth_pct', 'delta')); d.finance.dso = null;
        });
        const het = (d) => { d.products_not_bought = []; };
        await voi(w, 'ql-khach', `#/ql-khach?k=npp&c=${E(A)}`, {}, 'đã nhập hết mã', het);
        await voi(w, 'ql-khach', `#/ql-khach?k=npp&c=${E(A)}`, {}, 'đã nhập hết mã, một năm sau khi sang ERPNext', (d) => { het(d); d.sales.monthly.forEach((m) => { m.old = false; }); });
        const q = await w.mo(`#/ql-khach?k=npp&c=${E(A)}`, sua('customer_detail', (d) => { d.profile.rank = null; }));
        T.check('ql-khach thiếu tháng: hạng để "—"', /Hạng —/.test(await chu(q, '#kd-d-body .kd-card')), await chu(q, '#kd-d-body .kd-card'));
    },
    async 'ql-target'(w) {
        const p = await w.mo('#/ql-target?k=npp', { dt: true, ...sua('targets', (d) => { d.totals.ly = null; d.rows.forEach((r) => { r.ly = null; }); }) });
        T.same('ql-target năm trước không có số: "—" và vì sao', [[...new Set(chiCot(await dongBang(p.locator('#kd-tg2-table')), ['Doanh số']).flat().map((x) => x.replace(/^.*₫ /, '')))], (await oSo(p, 'Doanh số thực'))[1],
            /Chưa có số của T12\/2025: không hệ thống nào có đủ số\.$/.test(await chu(p, '#kd-tg2-table'))],
            [['Cả T12/2025: —'], 'Cả T12/2025: —', true]);
        const trong_ = (await w.api('pkd.api.manager.targets', { channel: 'npp', months: 1 })).rows.filter((r) => !r.monthly_target), co = trong_.filter((r) => r.suggested > 0).length, con = trong_.length - co;
        const bao = () => p.evaluate(() => [...document.querySelectorAll('.kd-toast')].at(-1)?.innerText.replace(/^[✓✕⚠ℹ\s]+/, '').trim());
        ca('ql-target: có khách trống mà không có gợi ý', co && con);
        await T.bam(p, '#kd-tg2-fill');
        const lan1 = await bao(), CON = `Còn ${con} khách chưa có mục tiêu mà cũng không có gợi ý, nhập tay.`;
        await T.bam(p, '#kd-tg2-fill');
        T.same('ql-target: điền gợi ý xong còn khách trống thì nói còn, không nói "đã có đủ"', [lan1, await bao()], [`Đã điền gợi ý cho ${co} khách (mọi trang) — kiểm tra rồi "Lưu tất cả". ${CON}`, CON]);
        T.check('ql-target: nút Điền gợi ý vẫn chạy', (await chuCua(p.locator('#kd-tg2-table .kd-badge-warning'))).includes('nháp') && await p.locator('#kd-tg2-table .kd-old-note').count() === 1);
        await T.sach(p, 'ql-target năm trước không có số');
    },
    async 'ql-alert'(w) {
        await voi(w, 'ql-alert', '#/ql-alert?k=dulich', { k: 'dulich' }, 'không còn ai cần xử lý, có khách nghỉ từ trước', (d) => { d.rows = []; d.history.stopped = 2; });
        await voi(w, 'ql-alert', '#/ql-alert?k=npp', { k: 'npp' }, 'kênh khỏe', (d) => { d.rows = []; d.history.stopped = 0; });
        const p = await w.mo('#/ql-alert?k=dulich', sua('action_center', (d) => { d.history.stopped = 2; }));
        await T.bam(p, '#kd-ac-body .kd-old-note a');
        T.check('ql-alert: bấm câu đó ra danh sách khách của đúng kênh', p.url().endsWith('#/ql-ov?k=dulich') && (await chu(p, '#kd-view')).includes('Danh sách Khách'), p.url());
    },
    /** Khám phá chỉ đọc hoá đơn trên ERPNext: có dòng ngay khi để "Tất cả", kỳ nào chạm hệ thống cũ thì nói ra và không đem so với số 0. */
    async khampha(w) {
        let hoi;
        const p = await w.mo('#/khampha', { chan: async (ten, a) => { if (ten === 'get_revenue_breakdown') hoi = a; } }), CU = 'số đến hết T4/2026 nằm ở hệ thống cũ', XEM = 'Số đủ theo tháng xem ở Lịch sử bán hàng.';
        await p.selectOption('#kd-ex-dim', 'customer');
        await p.selectOption('#kd-ex-preset', 'custom');   // ngày ghi thẳng: ô "Tháng này" theo đồng hồ của máy người xem
        for (const [tu, den, so2, cau] of [
            ['2026-11-01', '2026-12-24', '', ''], ['2026-11-01', '2026-12-24', 'prev', ''],
            ['2026-11-01', '2026-12-24', 'yoy', `Chưa so được: hoá đơn trên ERPNext chưa đủ cả kỳ so sánh (${CU}). ${XEM}`],
            ['2026-01-01', '2026-12-24', '', `Bảng chỉ tính hoá đơn trên ERPNext, chưa đủ cả kỳ này (${CU}), nên thấp hơn thực tế. ${XEM}`],
            ['2026-01-01', '2026-12-24', 'prev', `Bảng chỉ tính hoá đơn trên ERPNext, chưa đủ cả kỳ này (${CU}), nên thấp hơn thực tế và chưa so được. ${XEM}`],
        ]) {
            for (const [o, v] of [['from', tu], ['to', den]]) await p.fill(`#kd-ex-${o}`, v);
            await p.selectOption('#kd-ex-compare', so2);
            await T.bam(p, '#kd-ex-run');
            const nhan = `khampha ${tu} → ${den}${so2 && `, so ${so2}`}`, d = await w.api('pkd.api.explore.get_revenue_breakdown', { dimension: 'customer', date_from: tu, date_to: den, compare: so2 });
            const hut = !!so2 && !!cau, pt = (v) => phan(v, 1, ' '), khung = p.locator('#kd-ex-result');
            T.same(`${nhan}: bộ lọc đã gửi, đủ dòng`, [hoi.dimension, hoi.date_from, hoi.date_to, hoi.item_group, d.rows.length > 5], ['customer', tu, den, '', true]);
            T.same(`${nhan}: từng khách, kỳ chưa đủ số để "—"`, chiCot(await dongBang(khung), ['Khách hàng', 'Doanh số', 'Kỳ so sánh', 'Tăng trưởng']),
                d.rows.map((r) => [sq(r.label), tien(r.value), ...(so2 ? [hut ? '—' : tien(r.prev_value || 0), hut ? '—' : pt(r.growth_pct)] : [undefined, undefined])]));
            T.same(`${nhan}: câu về phần ở hệ thống cũ`, [await chuCua(khung.locator('.kd-old-note')), await khung.locator('.kd-old-note a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))], cau ? [[cau], ['#/lichsu']] : [[], []]);
            await T.sach(p, nhan);
        }
        await T.chonO(p, '#kd-ex-ig', 'Hàng truyền thống');
        await T.bam(p, '#kd-ex-run');
        T.same('khampha: lọc một nhóm hàng', [hoi.item_group, await p.locator('#kd-ex-result tbody tr').count() > 0], ['Hàng truyền thống', true]);
    },
    async 'ql-ds'(w) {
        const p = await w.mo('#/ql-ds?k=npp', sua('sales_matrix', (d, a) => (a.fiscal_year === '2024-2025' ? cho(900) : null)));   // năm chọn trước về SAU năm chọn sau
        await p.focus('#kd-ds-year');
        await p.selectOption('#kd-ds-year', '2024-2025');
        await T.chonO(p, '#kd-ds-year', '2023-2024');
        await cho(1100);
        T.same('ql-ds: phản hồi của năm chọn trước về muộn không đè, ô chọn năm giữ tiêu điểm', [await p.locator('#kd-ds-year').inputValue(), (await oSo(p, 'Năm tài chính'))[0],
            await p.evaluate(() => document.activeElement.id)], ['2023-2024', '2023-2024', 'kd-ds-year']);
        const h = await w.mo('#/ql-ds?k=npp', sua('sales_matrix', (d) => { d.history.gap = { cur: ['2026-05'], prev: [] }; d.compare = d.totals.compare = null; [d.totals, ...d.rows].forEach((r) => { r.compare = null; r.monthly['2026-05'] = 0; }); }));
        T.same('ql-ds tháng không hệ thống nào có số: tổng là "—", nói thiếu tháng nào, không có cột tăng trưởng',
            [(await dongBang(h.locator('#kd-ds-body'), 'tfoot')).map((r) => [r['T5/26'], r['T6/26'] !== '—', Object.keys(r).some((x) => /Tăng trưởng/.test(x))])[0], await chuCua(h.locator('.kd-old-note'))],
            [['—', true, false], [nguon({ label: 'T4/2026' }, `Thiếu số T5/2026: không hệ thống nào có đủ, nên kỳ có tháng đó thấp hơn thực tế và không tính tăng trưởng. ${NHAN_KHACH}`)]]);
        await voi(w, 'ql-ds', '#/ql-ds?k=npp', { k: 'npp' }, 'cả năm nay và năm trước đều ở ERPNext', (d) => { d.history.cur = d.history.prev = false; });
        let tra;
        const cua = new Promise((ok) => { tra = ok; }), ds = () => h.evaluate(() => ({ nam: [...document.querySelectorAll('#kd-ds-year')].map((x) => x.value), cho: document.querySelectorAll('#kd-ds-body .kd-skeleton').length,
            bang: document.querySelectorAll('#kd-ds-body :is(table, .kd-kpi-card, .kd-old-note)').length, loi: document.querySelectorAll('#kd-ds-body .kd-empty').length, dang: document.activeElement?.id }));
        await h.route((u) => u.pathname === '/', async (r) => { await cua; await r.fulfill({ status: 417, json: { exception: 'lỗi thử' } }); });
        await h.focus('#kd-ds-year'); await h.selectOption('#kd-ds-year', '2025-2026'); await cho(150);
        T.same('ql-ds: đang tải năm khác thì không để số của năm cũ', await ds(), { nam: ['2025-2026'], cho: 1, bang: 0, loi: 0, dang: 'kd-ds-year' });
        tra(); await cho(50); await T.yen(h);
        T.same('ql-ds: năm chọn bị lỗi thì vẫn còn ô chọn năm, không còn số của năm cũ', await ds(), { nam: ['2025-2026'], cho: 0, bang: 0, loi: 1, dang: 'kd-ds-year' });
        // Số cũ vừa bị tắt trong lúc đang mở: máy chủ chỉ còn trả năm hiện tại, không có danh sách năm
        const khong = await w.api('pkd.api.manager.sales_matrix', { channel: 'npp', hist: 0 });
        const g = await w.mo('#/ql-ds?k=npp', { chan: async (ten, a) => (ten === 'sales_matrix' && a.fiscal_year ? khong : undefined) });
        await T.chonO(g, '#kd-ds-year', '2024-2025');
        T.same('ql-ds: số cũ vừa bị tắt: bảng về năm hiện tại, không còn ô chọn năm cũ', [await g.locator('#kd-ds-year').count(), await g.locator('#kd-ds-body table').count(),
            (await oSo(g, 'Năm tài chính'))[0], await dauVet(g)], [0, 1, khong.fiscal_year, []]);
        await T.sach(g, 'ql-ds số cũ vừa bị tắt');
    },
};

/** Chạy hết các việc, tối đa n việc cùng lúc. */
async function hang(n, viec) {
    const l = viec.slice();
    await Promise.all(Array.from({ length: n }, async () => { while (l.length) await l.shift()(); }));
}
await chay({ ten: 'ui_channels', db: process.env.BC_TEST_DB || 'pkd_test_ui_b', cong: [...CONG, CONG[2]] }, async (san) => {
    T = san;
    const mo = async (ten, ch) => ({ ten, ...await T.mayChu(ch) }), duong = (w, dt, l) => l.filter(([m]) => thu(m)).map((d) => () => di(w, dt, d));
    const nay = { ...await mo('24/12/2026', {}), mau: MAU }, tat = await mo('số cũ tắt', { kieu: 'reports-off' }), chuyen = { ...await mo('10/06/2026', { ngay: '2026-06-10' }), mau: MAU_CHUYEN };
    for (const w of [nay, chuyen]) Object.keys(w.mau).filter((o) => thu(o.split(' ')[0])).forEach((o) => ca(`${w.ten}: câu mẫu của ${o}`, false));
    await Promise.all([
        hang(2, [...duong(nay, false, DUONG[1280]), ...duong(nay, true, DUONG[390]), ...Object.keys(RIENG).filter(thu).map((m) => () => RIENG[m](nay))]),
        hang(1, [...duong(chuyen, false, DUONG.khac), ...DUONG[1280].filter(([m]) => thu(m)).map((d, i) => () => diTat(tat, i % 2 === 1, d))]),
    ]);
    spawnSync('pkill', ['-P', String(process.pid), '-f', `server.py ${CONG[2]} `]);   // tối đa ba máy chủ cùng lúc: dừng máy chủ của mình ở cổng thứ ba rồi dùng lại cổng
    await cho(300);
    await hang(2, duong(await mo('15/03/2027', { ngay: '2027-03-15' }), true, DUONG.khac));
    T.same('ca nào cũng có thật trong dữ liệu thử', [...CA].filter(([, co]) => !co).map(([ten]) => ten), []);
});
