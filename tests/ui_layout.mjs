// Bố cục của MỌI màn /kd ở tám bề rộng, và những chỗ chỉ sai ở một bề rộng hay một năm. Số trên màn: ui_reports.mjs, ui_channels.mjs.
//	node ui_layout.mjs
// DB = BC_TEST_DB (mặc định pkd_test_ui_layout) + "_<cổng>", bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8220.
import { boCuc, chay, cho, sq, tang, tien } from './ui_lib.mjs';

const MAN = ['/', '/theongay', '/lichsu', '/npp', '/mt', '/dulich', '/congno', '/them', '/trungbay', '/tet', '/chitieu', '/khampha',
    '/ql-ov', '/ql-sp', '/ql-khach', '/ql-target', '/ql-alert', '/ql-debt', '/ql-ds', '/npp-tt'];
const RONG = [1280, 1024, 820, 768, 390, 360, 344, 320], dt = (r) => r < 768;
/** Phần khuất (px) cho phép ở 768 và 820px: bằng bản chưa có số cũ đo trên cùng dữ liệu; bảng mục tiêu thì ít hơn (bản đó 76) nhờ ô nhập thu hẹp. */
const TRAN = { 'kd-ql-table': 138, 'kd-tg2-table': 60, 'kd-ql-matrix': 369 };

// Số thật dài hơn số của dữ liệu thử: thổi số tiền trong mọi bảng và ô tháng lên cỡ chục, trăm tỷ rồi đo trang rộng hơn màn hình mấy px
const phinh = (p) => p.evaluate(() => {
    const di = document.createTreeWalker(document.getElementById('kd-view'), NodeFilter.SHOW_TEXT);
    while (di.nextNode()) {
        const n = di.currentNode;
        if (n.parentElement.closest('.kd-tet-ch') && /^-?[\d.]+$/.test(n.data)) n.data = `${n.data[0] === '-' ? '-' : ''}88.888`;   // ô không ghi đơn vị (triệu)
        else if (n.parentElement.closest('td')) n.data = n.data.replace(/\d[\d.,]*(?=\s?(tr|tỷ))/g, '188,8').replace(/\d[\d.]{8,}(?=\s?₫)/g, '8.888.888.888');
        else if (n.parentElement.closest('.kd-month-tile') && /^\s*-?[\d.]+\s*$/.test(n.data)) n.data = '88.888';
    }
    return document.scrollingElement.scrollWidth - innerWidth;
});

await chay({ ten: 'ui_layout', db: process.env.BC_TEST_DB || 'pkd_test_ui_layout', cong: (process.env.UI_PORTS || '8220').split(',') }, async (T) => {
    const { check, same } = T;
    const w = await T.mayChu({ kieu: 'reports' });
    const nay = await w.api('pkd.api.report.get_business_report', { fiscal_year: '' });
    const khach = nay.top_customers.find((r) => r.route).route, { rows: [no] } = await w.api('pkd.api.congno.get_debt_list');
    const CA = [...MAN, khach, `/congno/${encodeURIComponent(no.customer)}`];

    console.log('\n── Mọi màn × tám bề rộng ──');
    const di = async (rong) => {
        const p = await w.mo('#/', { dt: dt(rong), rong }), hong = [];
        for (const m of CA) {
            await p.evaluate((h) => { location.hash = h; }, `#${m}`);
            await cho(50);
            await T.yen(p);
            const x = [...await boCuc(p), ...p.loi.splice(0)], du = await phinh(p);
            if (du > 0) x.push(`số lớn: trang rộng thêm ${du}px`);
            x.push(...(await boCuc(p)).map((l) => `số lớn: ${l}`));
            if (x.length) hong.push([m, x]);
        }
        await p.close();
        return hong;
    };
    for (let i = 0; i < RONG.length; i += 2) {
        const hai = RONG.slice(i, i + 2), kq = await Promise.all(hai.map(di));
        hai.forEach((r, j) => check(`${r}px: ${CA.length} màn không tràn ngang, không cắt chữ, không lỗi`, !kq[j].length, kq[j]));
    }

    console.log('\n── Tổng quan trên máy tính bảng ──');
    {
        const p = await w.mo('#/', { rong: 768 });
        await phinh(p);
        const cuon = await p.evaluate(() => [...document.querySelectorAll('#kd-view .kd-paged')].map((e) => e.scrollWidth - e.clientWidth));
        check('768px: cột tăng trưởng của bảng tỉnh, bảng khách thấy ngay, không phải cuộn bảng', cuon.length > 1 && cuon.every((x) => x <= 0), cuon);
        await p.close();
    }

    console.log('\n── Tết: mùa của hệ thống cũ ──');
    for (const rong of [768, 1280]) {
        const p = await w.mo('#/tet', { rong });
        if (rong === 1280) {
            const chuGiai = await p.evaluate(() => Object.values(window.Chart.instances).filter((c) => c.config.type === 'line').flatMap((c) =>
                c.data.datasets.map((ds, i) => [!!ds.spanGaps, c.options.plugins.tooltip.callbacks.label({ dataset: ds, datasetIndex: i, dataIndex: 0, parsed: { x: 0, y: 1234567 } })])));
            check('chú giải của đường Tết: mùa chỉ có số theo tháng ghi "≈", không lẫn thẻ HTML', chuGiai.some(([uoc]) => uoc) && chuGiai.some(([uoc]) => !uoc)
                && chuGiai.every(([uoc, c]) => !/[<>&]/.test(c) && sq(c).endsWith(`: ${uoc ? '≈ ' : ''}1,2 tr`)), chuGiai);
        }
        await T.chonO(p, '#kd-tet-year', '2024');
        const hep = await p.evaluate(() => [...document.querySelectorAll('.kd-donut-name')].filter((e) => e.getBoundingClientRect().width < 60).map((e) => e.innerText));
        check(`${rong}px, mùa 2024: tên cạnh biểu đồ tròn đọc được, bảng khách không đẩy trang cuộn ngang`, !hep.length && !(await boCuc(p)).length, { hep, bc: await boCuc(p) });
        await p.close();
    }

    console.log('\n── Quản lý kênh › Mục tiêu trên điện thoại ──');
    for (const rong of [390, 360]) {
        const p = await w.mo('#/ql-target?k=npp', { dt: true, rong });
        const nut = await p.evaluate(() => [...document.querySelectorAll('.kd-tg2-save')].map((b) => {
            const [n, k] = [b.getBoundingClientRect(), b.closest('tr').getBoundingClientRect()];
            return n.right <= k.right && n.left >= k.left;
        }));
        check(`${rong}px: nút Lưu của từng khách nằm trọn trong thẻ`, nut.length > 0 && nut.every(Boolean), nut);
        await p.close();
    }

    console.log('\n── Chỉ tiêu trên điện thoại ──');
    for (const rong of [390, 360, 320]) {
        const p = await w.mo('#/chitieu', { dt: true, rong });
        await phinh(p);
        const o = await p.evaluate(() => [...document.querySelectorAll('.kd-goal')].map((td) => {
            const [muc, ban, pt] = [':scope > div', '.kd-text-muted', '.kd-cell-light'].map((s) => td.querySelector(s).getBoundingClientRect()), giua = (x) => (x.top + x.bottom) / 2;
            return [Math.abs(muc.right - pt.right) < 2, Math.abs(giua(ban) - giua(pt)) < 4, ban.right < pt.left, muc.bottom < pt.bottom];
        }));
        check(`${rong}px: phần trăm cùng dòng với thực bán, thẳng mép phải với chỉ tiêu`, o.length > 0 && o.flat().every(Boolean), o);
        await p.close();
    }

    console.log('\n── Quản lý kênh: bảng nhiều cột không giấu cột cuối ──');
    {
        const sai = [], doc = () => {   // khung cuộn ngang được, nhưng phần khuất là nút Xem, cột % đạt, cột tổng thì không ai biết mà cuộn
            const t = [...document.querySelectorAll('#kd-ql-table table, #kd-tg2-table table, #kd-ql-matrix table')], ra = {};
            for (const b of t) { const k = b.closest('[id]').id, khung = b.parentElement; ra[k] = Math.max(0, Math.round(b.getBoundingClientRect().left + b.scrollWidth - khung.getBoundingClientRect().right)); }
            return ra;
        };
        const kq = {};
        for (const rong of [1366, 1280, 1180, 1100, 1024, 820, 768]) {
            const p = await w.mo('#/them', { rong });
            for (const k of ['npp', 'mt', 'dulich']) for (const m of ['ql-ov', 'ql-target']) {
                await p.evaluate((h) => { location.hash = h; }, `#/${m}?k=${k}`);
                await cho(50); await T.yen(p);
                if (rong >= 1024) await phinh(p);
                const x = await p.evaluate(doc);
                for (const [bang, du] of Object.entries(x)) {
                    (kq[bang] ||= []).push(rong);
                    if (du > (rong >= 1024 ? 0 : TRAN[bang])) sai.push(`${rong}px ${k} ${bang}: khuất ${du}px`);
                }
            }
            await p.close();
        }
        T.same('từ 1024px: bảng khách, bảng mục tiêu, bảng tháng thấy trọn; máy tính bảng dọc không khuất hơn bản chưa có số cũ', sai, []);
        T.same('đo đủ ba bảng', Object.keys(kq).sort(), ['kd-ql-matrix', 'kd-ql-table', 'kd-tg2-table']);
    }

    console.log('\n── Tên khách (docname) có dấu nháy kép ──');
    {
        const doc = 'NPP "Q" onmouseover="window.__xss=1" x="';   // Frappe chỉ cấm < và > trong tên bản ghi
        const thay = (x) => (Array.isArray(x) ? x.map(thay) : !x || typeof x !== 'object' ? x : Object.fromEntries(Object.entries(x).map(([k, v]) =>
            [k, k === 'route' && /^\/khach\//.test(v) ? `/khach/${doc}` : k === 'customer' && typeof v === 'string' && !v.startsWith('ls:') ? doc : thay(v)])));
        const p = await w.mo('#/them', { chan: async (ten, a, that) => (ten === 'get_display_summary' ? { available: true, programs: [],
            rank_npp: [{ customer_name: 'NPP thử', route: `/khach/${doc}`, approved: 1, revenue_mtd: 1e6, growth_pct: null }] }
            : ten === 'get_tourism_dashboard' ? { ...thay(await that()), quiet_regulars: [{ customer: doc, customer_name: 'Lữ hành thử', route: `/khach/${doc}`, avg_cycle: 7, days_since: 30 }] }
            : /^pkd\./.test(a.cmd) ? thay(await that()) : undefined) });
        const sai = [], coLink = [];
        for (const m of MAN) {
            await p.evaluate((h) => { location.hash = h; }, `#${m}`);
            await cho(50); await T.yen(p);
            const x = await p.evaluate((d) => ({ la: document.querySelectorAll('#kd-app [onmouseover]').length,
                link: [...document.querySelectorAll('#kd-view :is(a[href*="/khach/"], a[href*="/congno/"])')]
                    .map((l) => decodeURIComponent(l.getAttribute('href')).endsWith(d)) }), doc);
            if (x.link.length) coLink.push(m);
            if (x.la || x.link.includes(false)) sai.push([m, x.la, x.link.filter((y) => !y).length]);
        }
        same('mọi màn: tên chỉ là chữ, link vẫn mở đúng khách', sai, []);
        const phaiCo = ['/', '/npp', '/mt', '/dulich', '/congno', '/trungbay', '/tet', '/ql-ov'];
        check('thử được trên các màn có link khách', phaiCo.every((m) => coLink.includes(m)), coLink);
        await p.close();
    }

    console.log('\n── Khách / mã chưa nối: phần trăm chỉ khi cả hai kỳ còn trong hệ thống cũ ──');
    const dong = (p) => p.evaluate(() => [...document.querySelectorAll('#kd-view tr, #kd-view .kd-old-list > div')].filter((r) => r.querySelector('.kd-old-tag') && r.querySelector('.kd-old-cell'))
        .map((r) => [r.querySelector('.kd-old-tag').closest('td, span:not(.kd-old-tag)').innerText.replace(/^[\d.]+\s+|\s*hệ thống cũ\s*$/g, '').trim(), r.querySelector('.kd-old-cell').innerText.replace(/\s+/g, ' ').trim()]));
    const p = await w.mo('#/', {});
    const cu = await w.api('pkd.api.report.get_business_report', { fiscal_year: '2025-2026' });
    await T.chonO(p, '#kd-bc-fy', '2025-2026');
    const doi = [...cu.top_customers.slice(0, 10).filter((r) => r.old_only).map((r) => [r.customer_name, r.compare]),
        ...cu.top_products_revenue.filter((r) => r.old_only).map((r) => [r.item_name, r.compare])];
    same('Tổng quan 2025-2026: có phần trăm', await dong(p), doi.map(([ten, c]) => [ten, `${tang(c)} ${tien(c[0])} / ${tien(c[1])}`]));
    check('Tổng quan 2025-2026: thử được cả khách lẫn mã hàng', cu.top_customers.slice(0, 10).some((r) => r.old_only) && cu.top_products_revenue.some((r) => r.old_only));
    await p.close();
    for (const nam of ['2025-2026', '2026-2027']) {
        const q = await w.mo('#/ql-ds?k=mt', {}), d = await w.api('pkd.api.manager.sales_matrix', { channel: 'mt', fiscal_year: nam });
        await T.chonO(q, '#kd-ds-year', nam);
        same(`DS tháng MT ${nam}: ${nam === '2025-2026' ? 'có phần trăm' : 'không phần trăm, năm nay chưa biết nên ghi "—"'}`, await dong(q),
            d.rows.filter((r) => r.old_only).map(({ customer_name: ten, compare: c }) => [ten, `${nam === '2025-2026' ? `${tang(c)} ${tien(c[0])}` : c[0] ? `— ${tien(c[0])}` : '—'} / ${tien(c[1])}`]));
        await q.close();
    }
});
