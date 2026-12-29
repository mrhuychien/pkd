// Chỗ cuộn của /kd (lib/scroll-place.js): mở màn khác thì từ đầu trang; Quay lại, Tiến, tải lại trang, Làm mới, đổi tham số thì vẫn ở chỗ đang xem.
// Lựa chọn của người xem (lib/kept.js): năm, kênh, kỳ, ngày, chữ tìm, trang của bảng cũng vậy; mở từ menu thì như mới.
//	node ui_cuon.mjs [man|cham|giu|doc|chon|quen|nho|bang|muc|the …]     chỉ chạy các nhóm này
// Trang + view thật, API thật trên MariaDB; chỗ nào cần chậm, cần lỗi thì chặn ở trình duyệt. DB = BC_TEST_DB (mặc định pkd_test_ui_cuon) + "_<cổng>",
// bị XOÁ và dựng lại; cổng = UI_PORTS, mặc định 8221.
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { chay, cho, chu, coSieuThi, haiSieuThi, hong, J, man } from './ui_lib.mjs';

const CHON = process.argv.slice(2), KHO = [1280, 390];
const MAN = ['/', '/theongay', '/lichsu', '/npp', '/mt', '/dulich', '/congno', '/them', '/trungbay', '/tet', '/chitieu', '/khampha',
    '/ql-ov', '/ql-sp', '/ql-khach', '/ql-target', '/ql-alert', '/ql-debt', '/ql-ds', '/npp-tt'];

// Ô nhập số liệu, họ tên, mật khẩu: không phải lựa chọn của người xem
const NHAP = '.kd-tg2-input, #kd-tg2-paste, #kd-adm-name, #kd-adm-mobile, #kd-adm-pass, #kd-adm-email';
// Nút chọn kiểu xem, tiêu đề để sắp xếp, dòng mở chi tiết ngay trong màn
const NUT = ['.kd-sp-upmode[aria-pressed="false"]', '[data-sk]', '.kd-sp-cov-drill', '.kd-mt-chain', '.kd-ot-drill', '[data-dd-day]', '[data-tet-year]', '[data-tet-window]', '[data-st-sort]', '#kd-ex-run'];

const o = (p) => p.evaluate(() => Math.round(window.scrollY));
/** Các tiêu đề của màn và chỗ của chúng trên màn hình: hai lần giống nhau tức là người xem thấy đúng khối cũ ở đúng chỗ cũ. */
const canh = (p) => p.evaluate(() => [...document.querySelectorAll('#kd-view :is(h1, h2, h3, th, .kd-kpi-label, .kd-menu-item)')].filter((e) => e.offsetParent)
    .map((e) => [e.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), Math.round(e.getBoundingClientRect().top)]));
function lech(a, b) {
    if (a.length !== b.length) return `${a.length} tiêu đề ≠ ${b.length}`;
    const i = a.findIndex(([t, y], k) => t !== b[k][0] || Math.abs(y - b[k][1]) > 2);
    return i < 0 ? '' : `${J(a[i])} ≠ ${J(b[i])}`;
}

/** Mọi thứ người xem thấy: chỗ cuộn, các tiêu đề nằm đâu, ô chọn, ô tìm, nút đang bật, chữ (có trang của từng bảng), số liệu của biểu đồ. */
const anh = async (p) => ({ y: await o(p), canh: await canh(p), ve: (await man(p)).ve, chu: await chu(p, '#kd-view'), dang: await p.evaluate(() =>
    [...document.querySelectorAll('#kd-view :is(select, input, [aria-pressed="true"], [aria-selected="true"], [aria-sort], .kd-active)')].map((e) => [e.id || e.className,
        e.type === 'checkbox' ? e.checked : e.value || e.getAttribute('aria-sort') || e.textContent.trim()])) });
/** Hai lần xem khác nhau ở đâu, '' = y như nhau. */
function khacAnh(a, b) {
    let i = 0;
    while (i < a.chu.length && a.chu[i] === b.chu[i]) i++;
    const quanh = (t) => t.slice(Math.max(0, i - 40), i + 60), k = a.dang.findIndex((x, n) => J(x) !== J(b.dang[n]));
    return [Math.abs(a.y - b.y) < 3 ? '' : `cuộn ${a.y} ≠ ${b.y}`, lech(b.canh, a.canh), J(a.dang) === J(b.dang) ? '' : `${J(a.dang[k])} ≠ ${J(b.dang[k])}`,
        a.chu === b.chu ? '' : `"${quanh(a.chu)}" ≠ "${quanh(b.chu)}"`, J(a.ve) === J(b.ve) ? '' : 'biểu đồ khác'].filter(Boolean).join(' · ');
}

await chay({ ten: 'ui_cuon', db: process.env.BC_TEST_DB || 'pkd_test_ui_cuon', cong: (process.env.UI_PORTS || '8221').split(',') }, async (T) => {
    const { check } = T, w = await T.mayChu({ kieu: 'reports' });
    const nay = await w.api('pkd.api.report.get_business_report', { fiscal_year: '' }), { rows: [no] } = await w.api('pkd.api.congno.get_debt_list');
    const khach = nay.top_customers.find((r) => r.route).route, congNo = `/congno/${encodeURIComponent(no.customer)}`;

    /** Mở trang. q.may.tre: mỗi lời gọi phải đợi thêm bao lâu: mi-li-giây, hay hàm (tên) → mi-li-giây hoặc Promise; q.may.hong: mã lỗi, hay hàm (tên) → mã lỗi, 0 = không hỏng;
     *  q.may.thay: hàm (tên, tham số, câu trả lời thật()) → câu trả lời thay, undefined = để nguyên. */
    const mo = async (duong, rong, truoc) => {
        const may = { tre: 0, hong: 0, thay: () => undefined };
        const q = await w.mo(`#${duong}`, { dt: rong < 768, rong, chan: async (ten, a, that) => {
            const doi = typeof may.tre === 'function' ? may.tre(ten) : may.tre;
            await (doi?.then ? doi : cho(doi));
            const ma = typeof may.hong === 'function' ? may.hong(ten) : may.hong;
            return ma ? hong(ma) : may.thay(ten, a, that);
        }, truoc: async (t) => {
            // __dau: chỗ cuộn ở khung hình đầu tiên sau mỗi lần đổi địa chỉ (không được thấy màn mới ở giữa trang dù chỉ một chớp).
            // __chan: tin rời trang mà trình duyệt không báo; phải nghe trước app thì mới chặn được.
            // __truot: màn cũ đang trượt êm thì trình duyệt cộng thêm chừng này vào khung hình đầu của màn mới, đúng lúc màn đó vẽ thêm một thứ.
            // __giam: máy bận, mọi khung hình để dành tới lúc gọi __hien(). __ban trong sessionStorage: bận ngay từ lúc tải lại trang.
            await t.addInitScript(() => {
                const that = window.requestAnimationFrame.bind(window), danh = [];
                let giam = false;
                window.__giam = () => { giam = true; window.requestAnimationFrame = (f) => (giam ? danh.push(f) : that(f)); };
                window.__hien = () => { giam = false; sessionStorage.removeItem('__ban'); danh.splice(0).forEach((f) => that(f)); };
                if (sessionStorage.getItem('__ban')) window.__giam();
                window.addEventListener('hashchange', () => { if (window.__truot) requestAnimationFrame(() => {
                    window.scrollBy(0, window.__truot);
                    document.getElementById('kd-view').append(Object.assign(document.createElement('i'), { hidden: true }));
                }); });
                window.addEventListener('hashchange', () => requestAnimationFrame(() => { window.__dau = Math.round(window.scrollY); window.__giu = !!document.querySelector('.kd-hold'); }));
                ['pagehide', 'visibilitychange'].forEach((x) => window.addEventListener(x, (e) => { if (window.__chan === x) e.stopImmediatePropagation(); }, true));
            });
            // iPhone không tự neo cuộn: phần phía trên dài ngắn đi thì trang trôi theo.
            if (rong < 768) await t.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
                document.head.append(Object.assign(document.createElement('style'), { textContent: '* { overflow-anchor: none !important; }' }));
            }));
            await truoc?.(t);
        } });
        q.may = may;
        await q.setViewportSize({ width: rong, height: 620 });
        await xong(q);
        return q;
    };
    const xong = async (q) => { await T.yen(q); await q.waitForFunction(() => !document.querySelector('.kd-hold') && document.fonts.status === 'loaded'); await T.yen(q); };
    const cuon = async (q, phan) => {
        await q.evaluate((x) => window.scrollTo(0, Math.round((document.documentElement.scrollHeight - innerHeight) * x)), phan);
        await cho(60);
        // Hai màn công nợ tự cất chỗ sau khi ngừng cuộn 0,2 giây, máy bận thì lâu hơn.
        await q.waitForFunction(() => !location.hash.startsWith('#/congno') || Math.abs(((history.state?.kdDebt || history.state?.kdDebtOne)?.y || 0) - window.scrollY) < 1,
            null, { polling: 30, timeout: 5000 }).catch(() => {});
        return o(q);
    };
    /** Bấm mục của menu đang thấy trên màn hình (thanh dưới; thanh ngang ở máy tính trôi theo trang). Không thấy, hay trang đang trượt nên mục menu còn
     *  chạy, thì bấm một đường dẫn trong trang. Trả về chỗ cuộn ở khung hình đầu tiên. */
    const bam = async (q, duong, dangTruot = false) => {
        const thay = await q.evaluate(([r, dangTruot]) => {
            window.__dau = null;
            const a = [...document.querySelectorAll(`:is(#kd-desktop-nav, #kd-bottom-nav) a[data-route="${r}"]`)].find((e) => e.offsetParent !== null || e.getClientRects().length);
            const b = a?.getBoundingClientRect(), trong = !dangTruot && b && b.top >= 0 && b.bottom <= innerHeight && a.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
            if (trong) return [b.x + b.width / 2, b.y + b.height / 2];
            const moi = document.createElement('a');
            moi.href = `#${r}`;
            document.body.append(moi);
            moi.click();
            moi.remove();
            return null;
        }, [duong, dangTruot]);
        if (thay) { menu++; await q.mouse.click(...thay); }
        const dau = await (await q.waitForFunction(() => (window.__dau === null ? null : [window.__dau]))).evaluate((x) => x[0]);
        return dau;
    };
    let menu = 0;
    const di = async (q, duong, dangTruot) => { const dau = await bam(q, duong, dangTruot); await xong(q); return [dau, await o(q)]; };
    const lui = async (q) => { await q.goBack(); await xong(q); return o(q); };
    const tien = async (q) => { await q.goForward(); await xong(q); return o(q); };
    const lamMoi = async (q) => { await q.click('#kd-btn-refresh'); await cho(50); await xong(q); return o(q); };
    const taiLai = async (q) => { await q.reload(); await xong(q); return o(q); };
    const tri = (q, s) => q.evaluate((x) => document.querySelector(x)?.value, s);
    /** Tổng quan: xem một năm khác. */
    const chonNam = async (q) => { await T.chonO(q, '#kd-bc-fy', await q.evaluate(() => [...document.getElementById('kd-bc-fy').options].find((x) => !x.selected).value)); await xong(q); };
    /** Đổi ô chọn khi màn còn đang tải. */
    const doiO = async (q, s, v) => {
        await q.waitForSelector(s, { state: 'attached' });
        await q.evaluate(([x, v]) => { const e = document.querySelector(x); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [s, v]);
    };
    /** Trang quên hết lựa chọn khi vẽ lại, như lúc trình duyệt không cho ghi lịch sử nữa: khi đó chỗ cuộn phải đưa người xem tới ô chọn. */
    const quenHet = (t) => t.route(/lib\/kept\.js/, async (r) => {
        const tra = await r.fetch(), cu = await tra.text(), nay = cu.replace('kept = (name) => here()[name]', 'kept = () => undefined');
        await r.fulfill({ response: tra, body: nay === cu ? 'throw new Error("không thay được lib/kept.js")' : nay });
    });
    const sach = async (q, nhan, bo = () => false) => {
        const loi = q.loi.filter((x) => !bo(x));
        check(`${nhan}: không lỗi JS, không lỗi HTTP`, !loi.length, J(loi.slice(0, 3)));
        await q.context().close();
    };

    /** Mọi màn nối đuôi nhau: cuộn xuống, sang màn kế, Quay lại, Tiến. */
    const nhomMan = async (rong, phan, tong) => {
        const het = [...MAN, khach, congNo], n = Math.ceil(het.length / tong), man = [...het, het[0]].slice(phan * n, (phan + 1) * n + 1);
        const q = await mo(man[0], rong);
        let sau = 0;
        for (let i = 0; i + 1 < man.length; i++) {
            const [a, b] = [man[i], man[i + 1]], yA = await cuon(q, 0.6), cA = await canh(q), moi = await di(q, b), yB = await cuon(q, 0.4), cB = await canh(q);
            const ve = [await lui(q), lech(await canh(q), cA)];
            await q.goForward();
            await xong(q);
            const toi = [await o(q), lech(await canh(q), cB)];
            if (yA > 100) sau++;
            check(`${rong}px: ${decodeURIComponent(a)} đang ở ${yA}px → ${decodeURIComponent(b)} mở từ đầu trang; Quay lại về ${yA}px, Tiến về ${yB}px`,
                moi.every((y) => y === 0) && Math.abs(ve[0] - yA) < 2 && !ve[1] && Math.abs(toi[0] - yB) < 2 && !toi[1], J({ moi, ve, toi }));
        }
        await sach(q, `${rong}px, khúc ${phan + 1}/${tong}`);
        return sau;
    };

    /** Mọi màn, quay lại đúng lúc máy chủ hỏng hết: phải thấy câu báo và nút; bấm Thử lại từng khối tới khi đủ số thì khối đang đọc về đúng chỗ cũ trên màn hình. */
    const nhomHongHet = async (rong, phan, tong) => {
        const q = await mo('/dulich', rong), sai = [], ds = [...MAN, khach, '/lichsu?t=hang'].filter((m) => !m.startsWith('/congno') && m !== '/them').flatMap((m) => (['/npp', '/ql-ov', '/mt'].includes(m) ? [[m, 0], [m, -250]] : [[m, 0]]));
        const doc = () => q.evaluate(() => { const o1 = (x) => Math.round(x.getBoundingClientRect().top), e = [...document.querySelectorAll('#kd-view, #kd-view [id]')].reverse().find((x) => x.offsetHeight && o1(x) < innerHeight / 2); return [e.id, o1(e)]; });
        let luot = 0;
        for (const [m, vuot] of ds.filter((_, i) => i % tong === phan)) {
            const nha = m === '/dulich' ? '/tet' : '/dulich';
            if (await q.evaluate((x) => location.hash !== `#${x}`, nha)) await di(q, nha);
            await di(q, m);
            if (await cuon(q, 0.7) < 60) continue;
            luot++;
            const [khoi, cho1] = await doc();
            await di(q, nha);
            await q.reload();
            await xong(q);
            Object.assign(q.may, { hong: 500, tre: vuot ? 700 : 0 });
            await q.goBack();
            if (vuot) { await cho(300); await q.evaluate((v) => window.scrollBy(0, v), vuot); await cho(150); }   // vuốt một đoạn dài trong lúc chờ
            await xong(q);
            const thay = await q.evaluate(() => [...document.querySelectorAll('.kd-error')].some((e) => ['.kd-empty-title', '.kd-retry'].every((c) => {
                const r = e.querySelector(c).getBoundingClientRect(), x = r.height && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return !!x && e.contains(x);
            })));
            Object.assign(q.may, { hong: 0, tre: 0 });
            let lan = 0;
            for (; lan < 8 && await q.evaluate(() => { const e = document.querySelector('.kd-error .kd-retry'); e?.click(); return !!e; }); lan++) { await cho(50); await xong(q); }
            const ve = await q.evaluate((i) => Math.round(document.getElementById(i)?.getBoundingClientRect().top ?? 1e6), khoi);
            if (!thay || !lan || lan > 7 || Math.abs(ve - cho1 + vuot) > 2) sai.push([m.slice(0, 16), vuot, khoi, cho1, thay, lan, ve]);
        }
        check(`${rong}px, khúc ${phan + 1}/${tong}: ${luot} lượt quay lại đúng lúc máy chủ hỏng hết, có lượt còn vuốt 250px trong lúc chờ → thấy câu báo và nút; Thử lại từng khối, đủ số thì khối đang đọc về đúng chỗ cũ`, luot > 5 && !sai.length, J(sai));
        await sach(q, `${rong}px, khúc ${phan + 1}/${tong}, máy chủ hỏng hết`, (x) => x.startsWith('500'));
    };

    /** Câu "Đang tải…" lúc giữ chỗ: [chữ, đậm nhạt, chờ bao lâu mới hiện]; null = không giữ. */
    const nhan = (q) => q.evaluate(() => { const v = document.getElementById('kd-view'), s = getComputedStyle(v, '::after');
        return v.classList.contains('kd-hold') ? [s.content, Number(s.opacity), s.animationDelay] : null; });
    /** Trang nhớ câu trả lời trong ít phút nên quay lại là có ngay; tải lại trang rồi mới quay lại thì phải hỏi máy chủ. */
    const nhomCham = async (rong) => {
        const q = await mo('/mt', rong), ten = `${rong}px, máy chủ chậm`, y = await cuon(q, 0.7), c = await canh(q);
        await di(q, '/theongay');
        await q.reload();
        await xong(q);
        q.may.tre = 2500;
        await q.goBack();
        await cho(200);
        const som = [await o(q), await nhan(q)];
        await q.waitForFunction(() => Number(getComputedStyle(document.getElementById('kd-view'), '::after').opacity) > 0.5, null, { polling: 30, timeout: 2000 }).catch(() => {});
        const muon = [await o(q), await nhan(q)];
        await xong(q);
        check(`${ten}: tải lại trang rồi Quay lại: đứng ngay ở ${y}px trong lúc chờ, chờ lâu mới hiện "Đang tải…", tải xong vẫn ở đó`,
            y > 200 && som[0] === y && som[1]?.[2] === '0.5s' && muon[0] === y && muon[1]?.[0].includes('Đang tải') && muon[1][1] > 0.5 && await o(q) === y && await nhan(q) === null
            && await q.evaluate(() => document.getElementById('kd-view').style.minHeight) === '' && !lech(await canh(q), c), J([som, muon, await o(q), lech(await canh(q), c)]));

        q.may.tre = 1500;
        await q.reload();
        await cho(400);
        await q.mouse.move(rong / 2, 300);
        await q.mouse.wheel(0, -400);
        await cho(500);
        const tuCuon = await o(q);
        await xong(q);
        check(`${ten}: người xem tự cuộn trong lúc chờ (${y} → ${tuCuon}px) thì tải xong không kéo về`, tuCuon < y - 200 && await o(q) === tuCuon, `${await o(q)}`);
        await di(q, '/theongay');
        check(`${ten}: sau đó đi rồi về thì về chỗ họ đã tự cuộn tới (${tuCuon}px)`, await lui(q) === tuCuon, `${await o(q)}`);

        const y2 = await cuon(q, 0.7);
        await q.reload();
        await cho(400);
        const boDi = await bam(q, '/dulich');
        await xong(q);
        const den = await o(q);
        check(`${ten}: bỏ đi giữa lúc chờ → màn kia vẫn mở từ đầu trang, quay lại vẫn về ${y2}px`, boDi === 0 && den === 0 && await lui(q) === y2, J([boDi, den, await o(q)]));

        // Chỗ đang đọc nằm trong báo cáo, có số mới vẽ ra; các khối nằm dưới báo cáo đã xong, còn ở tít phía trên. Tự cuộn lúc trước mắt còn trống trơn
        // thì vẫn là nhắm chỗ đang đọc, cộng thêm đoạn vừa cuộn; không được chạy theo các khối kia khi báo cáo đẩy chúng xuống
        q.may.tre = 0;
        await di(q, '/');
        const yTrong = await viecKhoi(q).dua('#kd-bc-sprev', 200);
        q.may.tre = (t) => (['get_business_report', 'get_governance'].includes(t) ? 1800 : 0);
        q.may.hong = (t) => (t === 'get_npp_payment' ? 500 : 0);
        await q.reload();
        await q.waitForFunction(() => document.getElementById('kd-ov-queues')?.offsetHeight && !document.querySelector('#kd-ov-queues .kd-skeleton'));
        await cho(300);
        await q.mouse.wheel(0, -400);
        await cho(300);
        const trong = await q.evaluate(() => ![...document.querySelectorAll('#kd-view [id]')].some((e) => { const r = e.getBoundingClientRect(); return r.height && r.bottom > 60 && r.top < innerHeight; }));
        const tuCuon2 = await o(q);
        await xong(q);
        const denDau = [await o(q), await viecKhoi(q).dinh('#kd-bc-sprev')];
        check(`${ten}: trang còn trống mà người xem tự cuộn lên 400px (${yTrong} → ${tuCuon2}px) thì tải xong thấy đúng chỗ cao hơn chỗ đang đọc 400px, dù có khối ở đầu trang hỏng nên ngắn đi`,
            trong && tuCuon2 === yTrong - 400 && Math.abs(denDau[0] - tuCuon2) > 50 && Math.abs(denDau[1] - 600) < 3, J([trong, denDau]));
        q.may.hong = 0;
        await lui(q);

        // Quay lại hai lần liền: màn ở giữa trả lời trước cũng không được thả chỗ của màn đang chờ
        q.may.tre = 0;
        await di(q, '/npp');
        await cuon(q, 0.5);
        await di(q, '/dulich');
        await q.reload();
        await xong(q);
        q.may.tre = (t) => (t === 'get_mt_dashboard' ? 2000 : 600);
        await q.goBack();
        await cho(150);
        await q.goBack();
        await xong(q);
        check(`${ten}: Quay lại hai lần liền, màn ở giữa trả lời trước: vẫn về ${y2}px`, await o(q) === y2 && await q.evaluate(() => location.hash) === '#/mt', `${await o(q)}`);

        // … màn sau cùng chưa hỏi máy chủ câu nào vì còn đợi tệp mã của nó (vừa tải lại trang, mạng chậm)
        q.may.tre = 0;
        await di(q, '/npp');
        await cuon(q, 0.5);
        await di(q, '/dulich');
        await q.reload();
        await xong(q);
        await q.route(/views\/mt\.js/, async (r) => { await cho(2000); await r.fallback(); });
        await q.goBack();
        await cho(150);
        await q.goBack();
        await xong(q);
        await q.unroute(/views\/mt\.js/);
        check(`${ten}: … màn sau cùng còn đợi tệp mã của nó cũng vậy: vẫn về ${y2}px`, await o(q) === y2 && await q.evaluate(() => location.hash) === '#/mt', `${await o(q)}`);

        // Tổng quan gồm nhiều khối tải riêng: khối ở TRÊN chỗ đang xem về sau cùng cũng không được đẩy trang đi
        q.may.tre = 0;
        await di(q, '/');
        const y3 = await cuon(q, 0.8), c3 = await canh(q);
        q.may.tre = (t) => ({ get_business_report: 1600, get_summary: 1200 }[t] || 300);
        await q.reload();
        await xong(q);
        check(`${ten}: Tổng quan, khối trên về sau cùng: vẫn ở ${y3}px, đúng khối cũ`, y3 > 300 && await o(q) === y3 && !lech(await canh(q), c3), J([await o(q), lech(await canh(q), c3)]));

        // Quản lý sản phẩm: màn vẽ xong rồi ba khối dưới mới về, trang tới lúc đó mới đủ dài
        q.may.tre = 0;
        await di(q, '/ql-sp');
        const y4 = await cuon(q, 1), c4 = await canh(q);
        q.may.tre = (t) => (/white_space|slow_skus|catalog_depth/.test(t) ? 1500 : 0);
        await q.reload();
        await xong(q);
        check(`${ten}: khối về sau khi màn đã vẽ xong: Quản lý sản phẩm vẫn ở ${y4}px, đúng khối cũ`, y4 > 300 && await o(q) === y4 && !lech(await canh(q), c4),
            J([await o(q), lech(await canh(q), c4)]));

        // Lời gọi của màn đã rời còn dở thì màn đang xem không phải chờ theo
        q.may.tre = 0;
        await di(q, '/theongay');
        const y5 = await cuon(q, 0.5);
        await q.reload();
        await xong(q);
        let traLoi, daGoi = false;
        const treo = new Promise((r) => { traLoi = r; });   // chỉ trả lời khi phép kiểm này xong
        q.may.tre = (t) => { daGoi = daGoi || t === 'get_mt_dashboard'; return t === 'get_mt_dashboard' ? treo : 0; };
        await bam(q, '/mt');
        for (let n = 0; n < 200 && !daGoi; n++) await cho(50);
        await q.goBack();
        await cho(100);
        const tha = await q.waitForFunction(() => location.hash.startsWith('#/theongay') && document.querySelector('#kd-view table') && !document.querySelector('.kd-hold'), null, { timeout: 25000 })
            .then(() => true, () => false);
        check(`${ten}: lời gọi của màn đã rời còn dở thì màn đang xem thôi giữ chỗ ngay khi nó xong, vẫn ở ${y5}px`, y5 > 200 && tha && q.dangGoi > 0 && await o(q) === y5, J([tha, q.dangGoi, await o(q)]));
        traLoi();
        q.may.tre = 0;
        await xong(q);
        await sach(q, ten, (x) => /^500 .*get_npp_payment/.test(x));

        // Lời gọi không bao giờ có câu trả lời (bên trung gian giữ kết nối): không giữ chỗ và báo đang tải mãi
        const s = await mo('/ql-sp', rong, (t) => t.clock.install({ time: new Date('2026-12-24T10:00:00') }));
        const y6 = await cuon(s, 0.3);
        s.may.tre = (t) => (/catalog_depth/.test(t) ? 1e6 : 0);
        await s.reload();
        await s.waitForFunction(() => document.querySelectorAll('#kd-view tbody tr').length > 3);
        await cho(1000);
        const luc = [!!await nhan(s), await o(s)];
        await s.clock.runFor(61_000);
        check(`${rong}px: một lời gọi không bao giờ được trả lời → sau một phút trang thôi báo đang tải, vẫn ở ${y6}px`, y6 > 100 && J(luc) === J([true, y6]) && await nhan(s) === null && await o(s) === y6
            && await s.evaluate(() => document.getElementById('kd-view').style.minHeight) === '', J([luc, await nhan(s), await o(s)]));
        await sach(s, `${rong}px, lời gọi treo`);

        // Một khối treo, một khối hỏng, người xem đã tự cuộn tới khung còn trống: hết một phút cũng không bị kéo tới câu báo lỗi ở chỗ khác
        const r = await mo('/ql-sp', rong, (t) => t.clock.install({ time: new Date('2026-12-24T10:00:00') }));
        await r.setViewportSize({ width: rong, height: 300 });
        await r.evaluate(() => window.scrollBy(0, document.getElementById('kd-sp-coverage').getBoundingClientRect().top - 100));
        await cho(100);
        r.may.tre = (t) => (/catalog_depth/.test(t) ? 1e6 : 0);
        r.may.hong = (t) => (/slow_skus/.test(t) ? 500 : 0);
        await r.reload();
        await r.waitForFunction(() => document.querySelector('#kd-sp-slow .kd-error') && document.querySelector('#kd-sp-ws-list') && !document.querySelector('#kd-sp-ws-list .kd-skeleton'));
        await cho(400);
        const [cao, yTreo] = await r.evaluate(async () => {
            const e = document.getElementById('kd-sp-depth');
            window.scrollBy(0, e.getBoundingClientRect().top - 90);
            await new Promise((ok) => { setTimeout(ok, 300); });
            return [e.offsetHeight, Math.round(window.scrollY)];
        }), nhanTreo = !!await nhan(r);
        await r.clock.runFor(61_000);
        check(`${rong}px: một khối không bao giờ có câu trả lời, khối khác hỏng, người xem đã tự cuộn tới khung còn trống (${yTreo}px) → sau một phút trang vẫn đứng yên ở đó`,
            yTreo > 200 && cao >= 110 && nhanTreo && await nhan(r) === null && await o(r) === yTreo, J([yTreo, cao, nhanTreo, await nhan(r), await o(r)]));
        await sach(r, `${rong}px, một khối treo, một khối hỏng`, (x) => /^500 .*slow_skus/.test(x));

        // Bản đồ tỉnh ở Tổng quan tải tệp riêng, về sau mọi lời gọi, và cao hơn khung chờ của nó
        const b = await mo('/', rong, (t) => t.route('**/vn34.geo.json*', async (r) => { await cho(2500); await r.continue().catch(() => {}); }));
        const y7 = await cuon(b, 0.5), c7 = await canh(b);
        await di(b, '/npp');
        await b.reload();
        await xong(b);
        check(`${rong}px: Quay lại Tổng quan mà bản đồ tỉnh nằm trên chỗ đang đọc về chậm: vẫn ở ${y7}px`, y7 > 200 && await lui(b) === y7 && !lech(await canh(b), c7), J([await o(b), lech(await canh(b), c7)]));
        await sach(b, `${rong}px, bản đồ chậm`);
    };

    const nhomGiu = async (rong) => {
        const q = await mo('/theongay', rong), ten = `${rong}px`;
        let y = await cuon(q, 0.5), c = await canh(q);
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        check(`${ten}: Làm mới thì vẫn ở ${y}px`, y > 200 && await o(q) === y && !lech(await canh(q), c), `${await o(q)}`);
        await q.reload();
        await xong(q);
        check(`${ten}: tải lại trang thì vẫn ở ${y}px`, await o(q) === y && !lech(await canh(q), c), `${await o(q)}`);
        // Safari cũ rời trang mà không báo trang đã ẩn; điện thoại bỏ trang nằm nền thì chỉ kịp báo trang đã ẩn: có một trong hai tin cũng phải kịp cất chỗ
        for (const [mat, phan] of [['visibilitychange', 0.3], ['pagehide', 0.7]]) {
            y = await cuon(q, phan);
            await q.evaluate((s) => { sessionStorage.clear(); window.__chan = s; }, mat);
            await q.reload();
            await xong(q);
            check(`${ten}: trình duyệt không báo ${mat} thì tải lại trang vẫn ở ${y}px`, y > 100 && await o(q) === y, `${await o(q)}`);
        }

        // Màn tự ghi lại đường dẫn khi đổi kênh, đổi khách, đổi mục: đi rồi về phải đúng lựa chọn đó, đúng chỗ
        const TU_GHI = [
            ['/ql-khach?k=npp', 'Phân tích khách đang chọn một khách', async () => T.chonO(q, '#kd-d-pick', await q.evaluate(() => document.getElementById('kd-d-pick').options[1].value)), /&c=/],
            ['/lichsu', 'Lịch sử bán hàng đang ở mục Sản phẩm', () => T.bam(q, '.kd-ls-tab[data-tab="hang"]'), /t=hang/],
            ['/theongay', 'Theo ngày đang chọn kênh NPP', () => T.chonO(q, '#kd-dd-channel', 'npp'), /k=npp/],
        ];
        for (const [man, nhan, chon, dau] of TU_GHI) {
            await di(q, man);
            await chon();
            y = await cuon(q, 0.55);
            c = await canh(q);
            const duong = await q.evaluate(() => location.hash);
            await di(q, '/npp');
            const ve = await lui(q);
            check(`${ten}: ${nhan}, sang màn khác rồi quay lại: đúng lựa chọn đó, vẫn ở ${y}px`, dau.test(duong) && y > 100 && ve === y && !lech(await canh(q), c)
                && await q.evaluate(() => location.hash) === duong, J([ve, duong, lech(await canh(q), c)]));
        }
        const duong = await q.evaluate(() => location.hash), cung = await di(q, '/theongay?k=mt');
        check(`${ten}: vẫn màn đó, chỉ đổi tham số (${duong} → #/theongay?k=mt) thì không nhảy về đầu trang`, cung[0] === y && cung[1] > 200, J([y, cung]));
        const lai = await di(q, '/theongay');   // bấm lại mục menu của màn đang xem: địa chỉ không kèm gì
        await lui(q);
        check(`${ten}: đang xem ${duong} mà bấm lại mục Theo ngày của menu thì mở lại từ đầu trang; Quay lại thì về kênh đó, vẫn ở ${y}px`, J(lai) === '[0,0]' && await lui(q) === y
            && await q.evaluate(() => location.hash) === duong && !lech(await canh(q), c), J([lai, await o(q), await q.evaluate(() => location.hash)]));

        // Quay lại đúng lúc máy chủ lỗi: thấy ngay khối báo lỗi; Thử lại, hay tải lại cả trang, được thì về chỗ cũ
        for (const [nhan, lam] of [['bấm Thử lại', () => q.click('.kd-error .kd-retry')], ['tải lại trang', () => q.reload()]]) {
            y = await cuon(q, 0.5);
            await di(q, '/npp');
            await q.reload();
            await xong(q);
            q.may.hong = 500;
            const luc = await lui(q);
            const thay = await q.evaluate(() => { const r = document.querySelector('.kd-error')?.getBoundingClientRect(); return r ? [Math.round(r.top), innerHeight] : null; });
            q.may.hong = 0;
            await lam();
            await cho(50);
            await xong(q);
            check(`${ten}: quay lại đúng lúc máy chủ lỗi → thấy ngay khối báo lỗi; ${nhan} khi máy chủ đã chạy → về ${y}px`,
                thay && thay[0] > 0 && thay[0] < thay[1] && luc < y - 200 && await o(q) === y, J([thay, luc, await o(q)]));
        }
        await q.setViewportSize({ width: rong, height: 1400 });   // trang báo lỗi không cuộn được: chỗ về tới được (0) trùng với đầu trang của màn kế
        y = await cuon(q, 0.5);
        await di(q, '/npp');
        await q.reload();
        await xong(q);
        q.may.hong = 500;
        await lui(q);
        q.may.hong = 0;
        await di(q, '/tet');
        await di(q, '/npp');
        const veLoi = [await lui(q), await lui(q)];
        check(`${ten}: quay lại đúng lúc máy chủ lỗi rồi bỏ đi: màn kế đi và về vẫn ở đầu trang, màn lỗi vẫn về ${y}px`, y > 200 && J(veLoi) === J([0, y]), J(veLoi));
        await q.setViewportSize({ width: rong, height: 620 });

        y = await cuon(q, 0.6);
        await di(q, '/npp');
        await q.reload();
        await xong(q);
        q.may.hong = 500;
        const oLoi = await lui(q);
        q.may.hong = 0;
        await q.evaluate(() => { location.hash = '#/theongay?k=mt'; });
        await cho(50);
        await xong(q);
        check(`${ten}: đang ở trang báo lỗi ngắn (${oLoi}px) mà đổi kênh thì đứng yên, không bị kéo xuống chỗ đọc dở`, oLoi < y - 200 && await o(q) === oLoi, `${await o(q)}`);

        // Đang ở đúng chỗ đọc, chỉ một khối nằm ngoài màn hình hỏng: bấm Thử lại ở khối đó thì trang đứng yên, không báo đang tải cả trang
        await di(q, '/');
        y = await cuon(q, 0.2);
        await di(q, '/npp');
        await q.reload();
        await xong(q);
        q.may.hong = (t) => (t === 'get_governance' ? 500 : 0);
        const dung = [await lui(q)];
        q.may.hong = 0;
        dung.push(await q.evaluate(() => { document.querySelector('.kd-error .kd-retry').click(); return !!document.querySelector('.kd-hold'); }));
        await cho(50);
        await xong(q);
        check(`${ten}: Tổng quan đang ở đúng chỗ đọc (${y}px), Thử lại ở bộ giám sát nằm dưới: trang đứng yên, không giữ chỗ cả trang`, y > 200
            && J([...dung, await o(q), await q.locator('.kd-error').count()]) === J([y, false, y, 0]), J([dung, await o(q)]));
        await sach(q, `${ten}, giữ chỗ`, (x) => x.startsWith('500'));

        const s = await mo('/npp', rong, (r) => r.addInitScript(() => {
            Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('bị chặn', 'SecurityError'); } }); }));
        y = await cuon(s, 0.6);
        await di(s, '/tet');
        check(`${ten}: trình duyệt chặn bộ nhớ của trang, Quay lại vẫn về ${y}px`, await lui(s) === y && y > 200, `${await o(s)}`);
        await sach(s, `${ten}, chặn bộ nhớ`);
    };

    /** Chỉ tiêu: chọn năm cũ nhất, cuộn xuống, Làm mới lúc máy chủ nhanh và lúc chậm → mỗi lần [đang ở đâu, sau đó ở đâu, năm đã chọn, năm sau đó]. */
    const chiTieu = async (q) => {
        const kq = [];
        await q.setViewportSize({ width: q.viewportSize().width, height: 800 });
        await di(q, '/chitieu');
        for (const tre of [0, 700]) {
            const nam = await q.evaluate(() => [...document.getElementById('kd-tg-year').options].pop().value);
            await T.chonO(q, '#kd-tg-year', nam);
            await xong(q);
            const y = await cuon(q, 0.8);
            q.may.tre = tre;
            kq.push([y, await lamMoi(q), nam, await tri(q, '#kd-tg-year')]);
        }
        q.may.tre = 0;
        return kq;
    };

    const viecKhoi = (q) => ({
        dinh: (s) => q.evaluate((x) => Math.round(document.querySelector(x).getBoundingClientRect().top), s),
        /** Cuộn cho mép trên của khối cách mép trên màn hình chừng này. */
        dua: async (s, cach) => { await q.evaluate(([x, c]) => window.scrollBy(0, document.querySelector(x).getBoundingClientRect().top - c), [s, cach]); await cho(60); return o(q); },
        /** Sang màn khác rồi tải lại trang: lúc quay lại phải hỏi máy chủ. */
        diTai: async () => { await di(q, '/npp'); await q.reload(); await xong(q); },
        thuLai: async (s = '#kd-view') => { await q.evaluate((x) => document.querySelector(`${x} .kd-error .kd-retry`).click(), s); await cho(50); await xong(q); },
        /** Có câu báo lỗi nào nằm trọn giữa hai thanh cố định không. */
        thayLoi: () => q.evaluate(() => [...document.querySelectorAll('.kd-error')].some((e) => { const r = e.getBoundingClientRect(); return r.height && r.top >= 99 && r.bottom <= innerHeight - 99; })),
    });

    /** Quay lại mà màn tải dở dang: khối đang đọc hỏng, thử lại vẫn hỏng, người xem vuốt trong lúc chờ, câu trả lời chính tới rất muộn. */
    const nhomDoDang = async (rong) => {
        const q = await mo('/', rong), ten = `${rong}px`, { dinh, dua, diTai, thuLai, thayLoi } = viecKhoi(q), TREN = 'get_business_report', DOC = 'get_action_queues', KHOI = '#kd-ov-queues';
        const hong = (...goi) => { q.may.hong = (t) => (goi.includes(t) ? 500 : 0); };

        let y = await dua(KHOI, 150);
        await diTai();
        hong(TREN);
        const y1 = await lui(q), con = [await dinh(KHOI)];
        await thuLai();
        con.push(await dinh(KHOI));
        q.may.hong = 0;
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        con.push(await dinh(KHOI));
        check(`${ten}: Quay lại Tổng quan, báo cáo phía trên hỏng: khối đang đọc đứng yên trên màn hình (${y} → ${y1}px); Thử lại vẫn hỏng thì vẫn vậy; Làm mới, đủ số → về ${y}px`,
            y1 < y - 1000 && con.every((x) => Math.abs(x - 150) < 3) && Math.abs(await o(q) - y) < 2, J([y, y1, con, await o(q)]));

        y = await dua(KHOI, -200);
        await diTai();
        hong(TREN, DOC);
        const hai = [await lui(q), await thayLoi()];
        await thuLai(KHOI);
        hai.push(await o(q));
        hong(TREN);
        q.may.tre = 600;
        await q.evaluate((x) => document.querySelector(`${x} .kd-retry`).click(), KHOI);
        await cho(120);
        await q.evaluate((x) => document.querySelector(x).click(), KHOI);   // chạm thêm vào khung đó trong lúc chờ
        await cho(130);
        hai.push(await o(q));
        q.may.tre = 0;
        await xong(q);
        const khoi1 = await dinh(KHOI);
        q.may.hong = 0;
        await thuLai();
        check(`${ten}: Quay lại Tổng quan, khối đang đọc và báo cáo phía trên cùng hỏng → thấy câu báo; Thử lại vẫn hỏng thì trang đứng yên; Thử lại, đang chờ thì vẫn đứng ở nút vừa bấm; được khối đang đọc thì về đúng chỗ trong khối, dù phần trên còn hỏng; đủ số → ${y}px`,
            hai[0] < y - 1000 && hai[1] && hai[2] === hai[0] && hai[3] === hai[0] && Math.abs(khoi1 + 200) < 3 && Math.abs(await o(q) - y) < 2, J([y, hai, khoi1, await o(q)]));

        // Câu báo chỉ ló một phần dưới thanh đầu trang thì người xem chưa đọc được
        y = await dua(KHOI, 40);
        await diTai();
        hong(DOC);
        await lui(q);
        const lo = await thayLoi();
        q.may.hong = 0;
        await thuLai(KHOI);
        check(`${ten}: Quay lại Tổng quan, khối đang đọc hỏng, câu báo của nó bị thanh đầu trang che mất phần trên → đưa cả câu và nút vào màn hình; Thử lại thì về ${y}px`,
            lo && Math.abs(await o(q) - y) < 2 && Math.abs(await dinh(KHOI) - 40) < 3, J([y, lo, await o(q)]));

        // Khối đang đọc hỏng nhưng nằm xa, màn hình đứng ở câu báo gần nhất: bấm Thử lại ở đó mà được thì đứng yên cho người xem đọc khối vừa bấm
        y = await dua('#kd-bc-body', -2500);
        await diTai();
        hong(TREN, DOC);
        await lui(q);
        const xa = [await o(q), await dinh(KHOI), await thayLoi()];
        hong(TREN);
        await thuLai(KHOI);
        xa.push(await o(q), await dinh(KHOI));
        q.may.hong = 0;
        await thuLai();
        check(`${ten}: hai khối cùng hỏng, bấm Thử lại ở khối đang thấy mà được → trang đứng yên ở khối đó, không nhảy tới câu báo của khối kia; Thử lại nốt khối kia thì về ${y}px`,
            xa[2] && xa[1] > 99 && xa[1] < 400 && xa[3] === xa[0] && xa[4] === xa[1] && Math.abs(await o(q) - y) < 2, J([y, xa, await o(q)]));

        // Số của Tổng quan còn nhớ trong trang hai phút: khối vẽ bằng số đó vẫn là chỗ để về, dù mọi lời gọi mới đều hỏng
        y = await dua('#kd-ov-kpis', 150);
        await di(q, '/npp');
        q.may.hong = 500;
        const y2 = await lui(q), kpi = await dinh('#kd-ov-kpis');
        q.may.hong = 0;
        check(`${ten}: Quay lại Tổng quan trong vòng hai phút, máy chủ hỏng hết: khối còn số nhớ sẵn vẫn đúng chỗ đang đọc (${y} → ${y2}px)`, y2 < y - 1000 && Math.abs(kpi - 150) < 3, J([y, y2, kpi]));

        // Máy bận: có số, trang đã theo khối đang đọc tới chỗ mới rồi khung hình mới tới → không được bị kéo về chỗ lúc còn chờ
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        y = await dua(KHOI, 150);
        await diTai();
        hong(TREN);
        const het = async () => { for (let n = 0; n < 150 && await q.evaluate(() => !!document.querySelector('.kd-hold')); n++) await cho(100); };
        const co = () => q.waitForFunction(() => document.querySelector('.kd-hold'), null, { polling: 30 });
        await q.evaluate(() => window.__giam());
        await q.goBack();
        await co();
        await het();
        const ban = [await dinh(KHOI)];
        await q.evaluate(() => window.__hien());
        await cho(400);
        ban.push(await dinh(KHOI));
        const yBan = await o(q);
        q.may.hong = 0;
        await xong(q);
        check(`${ten}: Quay lại Tổng quan (${y}px) đúng lúc báo cáo phía trên hỏng, máy bận nên khung hình tới sau khi có số → khối đang đọc vẫn đứng yên trên màn hình`,
            Math.abs(y - yBan) > 500 && ban.every((x) => Math.abs(x - 150) < 3), J([y, yBan, ban]));

        // Vừa tải lại trang, khung hình đầu chưa tới mà người xem đã tự cuộn: không kéo ngược họ
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        y = await dua(KHOI, 150);
        await q.evaluate(() => sessionStorage.setItem('__ban', '1'));
        q.may.tre = 400;
        await q.reload({ waitUntil: 'commit' });
        await co();
        const tuCuon = await q.evaluate(() => { window.scrollBy(0, -80); return Math.round(window.scrollY); });
        await het();
        await q.evaluate(() => window.__hien());
        await cho(300);
        q.may.tre = 0;
        check(`${ten}: tải lại Tổng quan (${y}px) ở máy bận, khung hình đầu chưa tới đã tự cuộn lên 80px → không bị kéo ngược`,
            y > 200 && tuCuon === y - 80 && Math.abs(await dinh(KHOI) - 230) < 3, J([y, tuCuon, await o(q), await dinh(KHOI)]));

        // Đang chờ thì vuốt nhẹ một đoạn: hỏng hết thì vẫn phải thấy câu báo, Thử lại rồi về chỗ vừa vuốt tới
        await di(q, '/npp');
        y = await cuon(q, 0.7);
        const veVuot = async (ma) => {
            await di(q, '/tet');
            q.may.tre = 900;
            q.may.hong = ma;
            await q.goBack();
            await cho(250);
            const y0 = await o(q);
            await q.mouse.move(rong / 2, 300);
            await q.mouse.wheel(0, -80);
            await cho(300);
            return [y0, await o(q)];
        };
        const v1 = await veVuot(500);
        await xong(q);
        const thay = await thayLoi();
        Object.assign(q.may, { tre: 0, hong: 0 });
        await thuLai();
        const y3 = await o(q);
        check(`${ten}: quay lại (${y}px), đang chờ thì vuốt nhẹ lên 80px, rồi máy chủ báo lỗi → vẫn thấy câu báo và nút; Thử lại thì về chỗ vừa vuốt tới`, J(v1) === J([y, y - 80]) && thay && y3 === y - 80, J([v1, thay, y3]));
        const v2 = await veVuot(0);
        q.may.tre = 0;
        await di(q, '/dulich');
        check(`${ten}: đang chờ thì vuốt nhẹ rồi bỏ đi luôn; quay lại lần nữa thì về chỗ vừa vuốt tới`, J(v2) === J([y - 80, y - 160]) && await lui(q) === y - 160, J([v2, await o(q)]));

        // Không vuốt thì không được khoá cuộn, dù chỉ một thoáng: người xem vuốt ngay sau khi bấm Quay lại là mất cú vuốt đó
        const khoa = [];
        for (const r of ['/theongay', '/npp', '/congno']) {
            await di(q, r);
            await cuon(q, 0.5);
            await di(q, '/tet');
            await cho(300);
            await q.evaluate(() => {
                window.__khoa = 0;
                new MutationObserver(() => { window.__khoa += document.documentElement.style.overflow === 'hidden'; }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
                window.addEventListener('popstate', () => window.dispatchEvent(new Event('scroll')), { once: true });   // trình duyệt tự trả chỗ cuộn, có khi trước hashchange
            });
            await lui(q);
            khoa.push(await q.evaluate(() => window.__khoa));
        }
        check(`${ten}: trang đứng yên mà bấm Quay lại thì cuộn được ngay, không lúc nào bị khoá`, J(khoa) === J([0, 0, 0]), J(khoa));

        const nam = await chiTieu(q);
        check(`${ten}: Chỉ tiêu đang xem năm khác mà Làm mới: vẫn năm đó, đúng chỗ đang đọc, máy chủ nhanh hay chậm cũng vậy`,
            nam.every(([y0, y1, chon, con]) => y0 > 300 && y1 === y0 && con === chon), J(nam));
        await sach(q, `${ten}, dở dang`, (x) => x.startsWith('500'));

        // Lời gọi chính hơn một phút mới có câu trả lời: màn chưa vẽ thì còn phải chờ, vẽ xong là về đúng chỗ
        const s = await mo('/npp', rong, (t) => t.clock.install({ time: new Date('2026-12-24T10:00:00') }));
        y = await cuon(s, 0.6);
        await di(s, '/tet');
        let traLoi;
        const treo = new Promise((r) => { traLoi = r; });
        s.may.tre = () => treo;
        await s.goBack();
        await cho(800);
        await s.clock.runFor(70_000);
        const lau = [!!await nhan(s), await o(s)];
        traLoi();
        s.may.tre = 0;
        await xong(s);
        check(`${ten}: lời gọi chính của màn hơn một phút mới được trả lời → vẫn giữ chỗ và báo đang tải, vẽ xong thì ở đúng ${y}px`, y > 200 && lau[0] && Math.abs(lau[1] - y) < 100 && await nhan(s) === null && await o(s) === y, J([lau, await o(s)]));
        await sach(s, `${ten}, trả lời muộn`);
    };

    /** Tổng quan đang xem năm khác; Quay lại, trong lúc chờ thì lỡ tay nhích trang 40px → [đang ở đâu, sau đó ở đâu, năm đã chọn, năm sau đó]. */
    const nhichNam = async (q) => {
        await chonNam(q);
        const y = await cuon(q, 0.4), nam = await tri(q, '#kd-bc-fy');
        await viecKhoi(q).diTai();
        q.may.tre = 1200;
        await q.goBack();
        await cho(500);
        await q.evaluate(() => window.scrollBy(0, 40));
        await cho(150);
        q.may.tre = 0;
        await xong(q);
        return [y, await o(q), nam, await tri(q, '#kd-bc-fy')];
    };

    /** Khối đang đọc đứng yên trên màn hình: khi khối khác về sớm hay về muộn, khi khối ở xa hỏng, khi người xem nhích trang hay xoay điện thoại trong lúc chờ. */
    const nhomDoc = async (rong) => {
        const q = await mo('/', rong), ten = `${rong}px`, { dinh, dua, diTai, thuLai } = viecKhoi(q), gan = (a, b) => Math.abs(a - b) < 3, TREN = 'get_business_report', KHOI = '#kd-ov-queues';
        /** Chặn câu trả lời của một lời gọi. Trả về hàm thả ra. */
        const chan = (goi) => { let tha; const p = new Promise((r) => { tha = r; }); q.may.tre = (t) => (t === goi ? p : 0); return async () => { q.may.tre = 0; tha(); await xong(q); }; };
        /** Từ lúc này, ở mọi khung hình hiện ra, khối đó xê dịch nhiều nhất bao nhiêu px. Trả về hàm đọc số đó. */
        const xeDich = async (s) => {
            await q.evaluate((x) => {
                const o1 = () => document.querySelector(x).getBoundingClientRect().top, goc = o1();
                const xem = () => { window.__lech = Math.max(window.__lech, Math.abs(o1() - goc)); window.__xem = requestAnimationFrame(xem); };
                window.__lech = 0;
                xem();
            }, s);
            return () => q.evaluate(() => { cancelAnimationFrame(window.__xem); return Math.round(window.__lech); });
        };
        const coSo = (s) => q.waitForFunction((x) => document.querySelector(x)?.innerText.trim().length > 40 && !document.querySelector(`${x} .kd-skeleton`), s).then(() => cho(300));

        // Khối đang đọc bao cả một khối con ở tít phía dưới: khối con hỏng thì khối đang đọc vẫn còn số
        let y = await dua('#kd-bc-body', 150);
        await diTai();
        q.may.hong = (t) => (t === 'get_province_sales' ? 500 : 0);
        await lui(q);
        q.may.hong = 0;
        const bao = [await dinh('#kd-bc-body'), await q.locator('#kd-bc-body .kd-error').count()];
        check(`${ten}: đang đọc đầu báo cáo của Tổng quan (${y}px), quay lại mà chỉ bảng tỉnh ở xa bên dưới hỏng → vẫn ở chỗ đang đọc, không bị kéo tới câu báo`, y > 200 && gan(bao[0], 150) && bao[1] === 1, J([bao, await o(q)]));

        await thuLai();
        await dua('#kd-bc-topkh', 200);
        await diTai();
        let tha = chan(TREN);
        await q.goBack();
        await coSo(KHOI);
        await dua(KHOI, 80);
        await cho(300);
        const sang = [await dinh(KHOI), await o(q)], dich = await xeDich(KHOI);
        await tha();
        sang.push(await dinh(KHOI), await o(q), await dich());
        await di(q, '/npp');
        await lui(q);
        check(`${ten}: quay lại, báo cáo phía trên chưa về, người xem đã cuộn sang đọc khối khác: báo cáo hiện ra thì khối đó vẫn đứng yên trên màn hình, không giật ở khung hình nào; đi rồi về cũng về đúng khối đó`,
            gan(sang[0], 80) && gan(sang[2], 80) && sang[4] < 3 && sang[3] > sang[1] + 1000 && gan(await dinh(KHOI), 80), J([sang, await dinh(KHOI)]));

        await diTai();
        tha = chan(TREN);
        await bam(q, '/');
        await coSo(KHOI);
        await dua(KHOI, 100);
        await bam(q, '/dulich');
        await tha();
        await lui(q);
        check(`${ten}: lần đầu mở Tổng quan, báo cáo phía trên chưa về đã đọc khối nằm dưới nó rồi bấm sang màn khác; Quay lại vẫn thấy khối đó ở chỗ cũ`, gan(await dinh(KHOI), 100), J([await dinh(KHOI), await o(q)]));

        // Có thứ vẽ thêm liên tục (mảnh bản đồ) thì vẫn nhận ra người xem đã cuộn sang khối khác
        await dua('#kd-gov-body', 150);
        await diTai();
        tha = chan('get_action_queues');
        await q.goBack();
        await coSo('#kd-gov-body');
        await q.evaluate(() => { const v = document.getElementById('kd-view'), e = Object.assign(document.createElement('i'), { hidden: true });
            window.__ve = setInterval(() => (e.parentNode ? e.remove() : v.append(e)), 30); });
        await dua('#kd-ov-kenh', 80);
        await cho(300);
        const lien = [await dinh('#kd-ov-kenh'), await q.evaluate(() => document.getElementById('kd-ov-queues').offsetHeight)];
        const ve = tha();
        await coSo(KHOI);
        lien.push(await dinh('#kd-ov-kenh'), await q.evaluate(() => document.getElementById('kd-ov-queues').offsetHeight));
        await q.evaluate(() => clearInterval(window.__ve));
        await ve;
        lien.push(await dinh('#kd-ov-kenh'));
        check(`${ten}: … màn còn vẽ thêm liên tục mà người xem đã cuộn lên đọc phần Các kênh: phần Hàng đợi hành động hiện ra ở dưới thì phần đó đứng yên`,
            [0, 2, 4].every((i) => gan(lien[i], 80)) && lien[3] > lien[1] + 50, J(lien));

        // Còn đang tải mà bấm mở một phần ngay trong trang (có khi nửa giây sau mới mở ra): phần đó đẩy khối đang đọc xuống, trang không đi theo mà để yên chỗ vừa bấm
        const NUT = '#kd-view details summary', moPhan = async (s, doi) => {
            const ra = [await dinh(s)];
            await q.click(s);
            await cho(doi);
            ra.push(await dinh(s));
            await tha();
            return [...ra, await dinh(s)];
        };
        await di(q, '/ql-target');
        await dua('#kd-tg2-table', 280);
        await diTai();
        tha = chan('targets');
        await q.goBack();
        await q.waitForSelector(NUT);
        await cho(300);
        const mo1 = [await moPhan(NUT, 300), await q.evaluate(() => document.querySelector('#kd-view details').open)];
        await di(q, '/');
        await dua('#kd-bc-topkh', 200);
        await diTai();
        tha = chan(TREN);
        await q.goBack();
        await coSo(KHOI);
        await dua(KHOI, 280);
        await q.evaluate(() => {
            const nut = Object.assign(document.createElement('button'), { className: 'thu-mo', textContent: 'Mở thêm' }), hop = document.createElement('div');
            hop.style.cssText = 'height:200px;display:none';
            nut.onclick = () => setTimeout(() => { hop.style.display = ''; }, 500);
            document.getElementById('kd-ov-kenh').append(nut, hop);
        });
        await cho(300);
        const mo2 = await moPhan('.thu-mo', 900);
        await diTai();
        tha = chan(TREN);
        await q.goBack();
        await coSo(KHOI);
        await dua('#kd-ov-kenh', 200);
        await cho(300);
        await q.evaluate(() => { window.scrollBy(0, 30); document.getElementById('kd-ov-kenh').click(); });   // vừa cuộn vừa bấm
        await cho(300);
        const mo3 = [await dinh('#kd-ov-kenh')];
        await q.evaluate(() => document.getElementById('kd-bc-fy').click());   // bấm một chỗ nằm trên phần còn đang tải
        await dua(KHOI, 180);
        await cho(300);
        await tha();
        mo3.push(await dinh(KHOI));
        check(`${ten}: quay lại, còn đang tải mà bấm mở phần Dán hàng loạt ở màn Mục tiêu → chỗ vừa bấm đứng yên, tải xong cũng vậy; đã cuộn sang chỗ khác, phần đó nửa giây sau mới mở ra cũng thế`,
            mo1[1] && [mo1[0], mo2].every((x) => x[0] > 80 && gan(x[1], x[0]) && gan(x[2], x[0])), J([mo1, mo2]));
        check(`${ten}: … vừa cuộn vừa bấm thì tính từ chỗ vừa cuộn tới; bấm xong lại cuộn sang đọc khối khác thì khối đó đứng yên khi báo cáo phía trên về`, gan(mo3[0], 170) && gan(mo3[1], 180), J(mo3));

        // Khối phía trên hỏng, báo cáo đầu trang còn đang tải mà bấm Thử lại ngay ở khối hỏng: vẫn về khối đang đọc, không phải khối vừa bấm
        y = await dua(KHOI, 280);
        await diTai();
        tha = chan(TREN);
        q.may.hong = (t) => (t === 'get_overview' ? 500 : 0);
        await q.goBack();
        await coSo(KHOI);
        q.may.hong = 0;
        const mo4 = [await dinh(KHOI)];
        await q.evaluate(() => document.querySelector('#kd-ov-kpis .kd-retry').click());
        await coSo('#kd-ov-kpis');
        mo4.push(await dinh(KHOI));
        await tha();
        mo4.push(await dinh(KHOI));
        check(`${ten}: quay lại, các ô số hỏng, báo cáo đầu trang còn đang tải mà bấm Thử lại ở các ô số → khối đang đọc vẫn ở chỗ cũ trên màn hình, đủ số thì về ${y}px`,
            y > 200 && mo4.every((x) => gan(x, 280)) && Math.abs(await o(q) - y) < 2, J([y, mo4, await o(q)]));

        // Bảng Độ phủ nay dài hơn lúc rời: bảng SKU nằm dưới nó phải được đưa về chỗ cũ
        const BANG = '#kd-sp-skutable';
        await di(q, '/ql-sp');
        const docBang = async () => {
            q.may.thay = async (t, a, that) => { if (t !== 'products') return undefined; const d = await that(); return { ...d, coverage: d.coverage.slice(0, 1) }; };
            await lamMoi(q);
            q.may.thay = () => undefined;
            const y0 = await dua(BANG, 150);
            await diTai();
            return y0;
        };
        y = await docBang();
        tha = chan('white_space');
        await q.goBack();
        await coSo(BANG);
        const som = [await dinh(BANG), await o(q), q.dangGoi];
        await tha();
        check(`${ten}: khối đang đọc và phần phía trên đã có số thì về đúng khối ngay (${y} → ${som[1]}px), không đợi khối nằm dưới; khối đó về rồi thì vẫn đứng yên`,
            gan(som[0], 150) && Math.abs(som[1] - y) > 100 && som[2] > 0 && gan(await dinh(BANG), 150), J([y, som, await dinh(BANG)]));
        await docBang();
        q.may.tre = 1200;
        await q.goBack();
        await cho(500);
        await q.evaluate(() => window.scrollBy(0, 6));
        await cho(150);
        q.may.tre = 0;
        await xong(q);
        check(`${ten}: … đang chờ mà lỡ tay nhích trang 6px: vẫn về khối đang đọc, cộng thêm 6px đó`, gan(await dinh(BANG), 144), J([await dinh(BANG), await o(q)]));

        // Ô kỳ không đổi bảng bán chậm: chọn 6 tháng rồi đọc bảng đó thì đi rồi về vẫn ở đó
        q.may.thay = (t) => (t === 'slow_skus' ? Array.from({ length: 24 }, (_, i) => ({ item_code: `THU-${i}`, item_name: `Hàng thử ${i}`, last_sold: '2026-08-01', days_since: 145, qty: 5 })) : undefined);
        await T.chonO(q, '#kd-sp-period', '6');
        await lamMoi(q);
        y = await dua('#kd-sp-slow', 90);
        await di(q, '/npp');
        await lui(q);
        check(`${ten}: Quản lý sản phẩm chọn kỳ 6 tháng rồi đọc bảng bán chậm (${y}px): đi rồi về vẫn kỳ đó, vẫn ở bảng đó`, y > 1000 && gan(await dinh('#kd-sp-slow'), 90)
            && await tri(q, '#kd-sp-period') === '6', J([await dinh('#kd-sp-slow'), await o(q)]));
        q.may.thay = () => undefined;

        await di(q, '/');
        const [yNam, yNhich, namDau, namSau] = await nhichNam(q);
        check(`${ten}: Tổng quan đang xem năm khác (${yNam}px), quay lại, đang chờ thì lỡ tay nhích 40px: vẫn năm đó, vẫn chỗ đang đọc cộng thêm 40px đó`,
            yNam > 200 && gan(yNhich, yNam + 40) && namSau === namDau, J([yNam, yNhich, namDau, namSau]));

        await di(q, '/npp');
        y = await cuon(q, 0.7);
        await di(q, '/tet');
        await q.reload();
        await xong(q);
        q.may.hong = 500;
        await lui(q);
        q.may.hong = 0;
        await q.setViewportSize({ width: rong, height: 300 });
        const nhich = await q.evaluate(() => { const y0 = scrollY; window.scrollBy(0, 15); return Math.round(scrollY - y0); });
        await cho(100);
        await thuLai();
        check(`${ten}: quay lại đúng lúc hỏng, trang lỗi còn ngắn, lỡ tay nhích ${nhich}px rồi mới bấm Thử lại → vẫn về chỗ đang đọc`, y > 200 && nhich > 0 && Math.abs(await o(q) - y - nhich) < 2, J([y, nhich, await o(q)]));

        // Ô ngày của Khám phá đã ẩn đi thì không phải là ô chọn của người xem
        await q.setViewportSize({ width: rong, height: 620 });
        await di(q, '/khampha');
        await T.chonO(q, '#kd-ex-preset', 'custom');
        await T.chonO(q, '#kd-ex-preset', 'mtd');
        await q.setViewportSize({ width: rong, height: 260 });
        y = await cuon(q, 0.8);
        await di(q, '/npp');
        check(`${ten}: Khám phá chọn kỳ Tuỳ chọn rồi thôi, đi rồi về vẫn ở ${y}px`, y > 100 && await lui(q) === y, `${await o(q)}`);
        await q.setViewportSize({ width: rong, height: 620 });

        // Sổ nhớ 100 chỗ: đầy thì bỏ chỗ lâu không dùng nhất, không phải chỗ ghi vào sổ trước nhất
        await di(q, '/npp');
        y = await cuon(q, 0.6);
        await di(q, '/tet');
        await q.evaluate(() => {
            const so = JSON.parse(sessionStorage.getItem('kd_places') || '[]'), cua = history.state.kdPlace;
            window.dispatchEvent(new Event('pagehide'));   // cất sổ như lúc rời trang
            const nay = JSON.parse(sessionStorage.getItem('kd_places')).slice(-2);   // hai mục cuối: màn vừa rời, màn đang xem
            sessionStorage.setItem('kd_places', JSON.stringify([...nay, ...Array.from({ length: 98 }, (_, i) => [`gia.${i}`, [0, [], null]])]));
            Storage.prototype.setItem = () => {};
            return [so.length, cua];
        });
        await q.reload();
        await xong(q);
        const day = [await lui(q)];
        await di(q, '/dulich');
        await di(q, '/them');
        day.push(await lui(q), await lui(q));
        check(`${ten}: sổ nhớ chỗ đã đầy: màn vừa dùng không bị quên, Quay lại vẫn về ${y}px`, y > 200 && J(day) === J([y, 0, y]), J(day));

        if (rong < 768) {
            await di(q, '/dulich');
            await q.setViewportSize({ width: 844, height: 340 });
            await di(q, '/npp');
            y = await dua('#kd-npp-12m', -100);
            await di(q, '/tet');
            await q.reload();
            await xong(q);
            q.may.tre = 1300;
            await q.goBack();
            await cho(300);
            await q.setViewportSize({ width: 390, height: 740 });
            await cho(200);
            q.may.tre = 0;
            await xong(q);
            check(`${ten}: xoay điện thoại từ ngang sang dọc trong lúc chờ → vẫn thấy khối đang đọc ở chỗ cũ trên màn hình`, y > 200 && gan(await dinh('#kd-npp-12m'), -100), J([y, await o(q), await dinh('#kd-npp-12m')]));
        }
        await sach(q, `${ten}, khối đang đọc`, (x) => x.startsWith('500'));
    };

    /** data-drives ghi sai thì người xem đọc số của kỳ khác, kênh khác mà không được đưa tới ô chọn: đổi từng ô, các khối đã ghi phải vẽ lại, khối khác phải y nguyên. */
    const nhomO = async () => {
        const sai = [], thu = [];
        for (const r of ['/', '/tet', '/ql-ov', '/ql-sp']) {
            const q = await mo(r, 1280);
            for (const id of await q.$$eval('#kd-view [data-drives]', (l) => l.map((e) => e.id))) {
                const moi = await q.evaluate((x) => {
                    const oChon = document.getElementById(x), chon = oChon.dataset.drives.split(',').map((s) => s.trim()), khoi = chon.map((s) => [...document.querySelectorAll(`#kd-view ${s}`)]);
                    const dinh = (e) => khoi.flat().some((k) => k.contains(e) || e.contains(k));
                    window.__o = { thieu: chon.filter((_, i) => !khoi[i].length), ve: 0, ngoai: [...document.querySelectorAll('#kd-view [id]:not(select)')].filter((e) => !dinh(e)).map((e) => [e.id, e.textContent]) };
                    new MutationObserver((l) => { window.__o.ve += l.filter((m) => khoi.flat().some((k) => k.contains(m.target))).length; }).observe(document.getElementById('kd-view'), { childList: true, subtree: true });
                    return [...oChon.options].find((e) => !e.selected && e.value)?.value;
                }, id);
                if (!moi) { sai.push([r, id, 'không có lựa chọn nào khác']); continue; }
                await T.chonO(q, `#${id}`, moi);
                await xong(q);
                const kq = await q.evaluate(() => ({ thieu: window.__o.thieu, ve: window.__o.ve, doi: window.__o.ngoai.filter(([i, t]) => document.getElementById(i)?.textContent !== t).map(([i]) => i) }));
                thu.push(id);
                if (kq.thieu.length || !kq.ve || kq.doi.length) sai.push([r, id, kq]);
            }
            await sach(q, `các ô chọn của ${r}`);
        }
        check(`ô chọn chỉ đổi đúng các khối ghi ở data-drives của nó (${thu.length} ô: ${thu.join(', ')})`, thu.length >= 11 && !sai.length, J(sai));
    };

    /** Màn vẽ lại mà quên ô chọn: chỉ khi số của khối đang đọc theo ô đó thì mới đưa người xem tới ô, còn thì về đúng khối đang đọc. */
    const nhomQuen = async (rong) => {
        const q = await mo('/ql-ov?k=npp', rong, quenHet), ten = `${rong}px, trang quên lựa chọn`, { dinh, dua, diTai, thuLai } = viecKhoi(q), BANG = '#kd-ql-matrix', KHOI = '#kd-ov-queues';
        // Bảng doanh số từng khách nằm sát giữa hai thẻ theo ô kỳ mà không theo ô đó
        const choBang = [];
        for (const cach of [130, 200, 290]) {
            await T.chonO(q, '#kd-ql-period', '12');
            await xong(q);
            await dua(BANG, cach);
            await di(q, '/npp');
            await lui(q);
            choBang.push(await dinh(BANG) - cach);
        }
        check(`${ten}: Quản lý kênh đổi kỳ 12 tháng rồi đọc bảng doanh số từng khách, đi rồi về: bảng vẫn đúng chỗ đó trên màn hình, dù thẻ sát trên nó theo ô kỳ`,
            choBang.every((x) => Math.abs(x) < 3), J([choBang, await o(q)]));
        await T.chonO(q, '#kd-ql-period', '12');
        await xong(q);
        await dua('#kd-ql-top', 200);
        await di(q, '/npp');
        await lui(q);
        const oKy = await dinh('#kd-ql-period');
        check(`${ten}: … đọc biểu đồ theo ô kỳ thì đi rồi về thấy ô kỳ, nay về 3 tháng`, oKy > 50 && oKy < 480 && await q.inputValue('#kd-ql-period') === '3', J([oKy, await o(q)]));

        // Tổng quan: đang đọc báo cáo của năm khác ở chỗ mà lúc báo cáo chưa về thì đứng trước Hàng đợi hành động
        await di(q, '/');
        /** Giữ câu trả lời của các lời gọi này (không ghi tên: mọi lời gọi) tới khi gọi hàm trả về. */
        const giuLai = (...goi) => { let tha; const cua = new Promise((r) => { tha = r; }); q.may.tre = (t) => (!goi.length || goi.includes(t) ? cua : 0); return () => { q.may.tre = 0; tha(); }; };
        const quayLai = async () => {
            const tha = giuLai('get_business_report');
            await q.goBack();
            await q.waitForFunction((x) => { const e = document.querySelector(x); return e && !e.querySelector('.kd-skeleton') && document.querySelector('.kd-hold'); }, KHOI, { polling: 30 });
            while (q.dangGoi > 1) await cho(30);   // các khối khác đều đã có số
            await cho(250);
            return tha;
        };
        await cuon(q, 0.4);
        await diTai();
        const ve1 = await quayLai(), yKhoi = await dinh(KHOI) + await o(q);   // khối đó ở đâu khi báo cáo phía trên còn là khung chờ
        ve1();
        await xong(q);
        await chonNam(q);
        await q.evaluate((y) => window.scrollTo(0, y), yKhoi - 200);
        await cho(60);
        const doc = await o(q);
        await diTai();
        const ve2 = await quayLai(), thay = [await dinh(KHOI)];
        await q.evaluate((x) => { const e = document.querySelector(x); e.dispatchEvent(new MouseEvent('click', { bubbles: true })); }, `${KHOI} h4`);
        await cho(400);
        ve2();
        await xong(q);
        thay.push(await dinh(KHOI));
        check(`${ten}: Quay lại Tổng quan (${doc}px) đang đọc báo cáo của năm khác, báo cáo về chậm; đã bấm vào Hàng đợi hành động đang thấy thì khối đó đứng yên, không bị đưa lên ô chọn năm`,
            Math.abs(thay[0] - 200) < 3 && Math.abs(thay[1] - 200) < 3, J([thay, await o(q)]));

        // Trước mắt còn trống trơn mà vuốt một đoạn thì chưa phải đã sang đọc chỗ khác
        for (const vuot of [-150, 150]) {
            await chonNam(q);
            const y = await dua('#kd-bc-topkh', 200);
            await diTai();
            const ve3 = giuLai();
            await q.goBack();
            await q.waitForSelector('#kd-bc-body > .kd-skeleton', { state: 'attached' });
            await cho(250);
            const trong = await q.evaluate(() => ![...document.getElementById('kd-view').children].some((e) => { const r = e.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight; }));
            await q.evaluate((b) => window.scrollBy(0, b), vuot);
            await cho(400);
            ve3();
            await xong(q);
            check(`${ten}: Quay lại Tổng quan (${y}px) đang đọc báo cáo của năm khác, còn trống trơn đã vuốt ${vuot}px: số về theo năm hiện tại thì trang về đầu, thấy ô chọn năm`,
                y > 1000 && trong && await o(q) === 0, J([trong, await o(q)]));
        }

        // … hay đã cuộn lên tới khung chờ của chính báo cáo đó, ô chọn năm còn nằm khuất phía trên
        await chonNam(q);
        await dua('#kd-bc-topkh', 200);
        await diTai();
        const ve4 = giuLai();
        await q.goBack();
        await q.waitForSelector('#kd-bc-body > .kd-skeleton', { state: 'attached' });
        await cho(250);
        const yKhung = await dua('#kd-bc-body', -150), oNam = [await dinh('#kd-bc-fy'), await q.evaluate(() => !!document.querySelector('#kd-bc-body > .kd-skeleton'))];
        await cho(400);
        ve4();
        await xong(q);
        check(`${ten}: … hay đã cuộn lên tới khung chờ của báo cáo (${yKhung}px, ô chọn năm khuất phía trên): số về theo năm hiện tại thì trang cũng về đầu`,
            yKhung > 100 && oNam[0] < 0 && oNam[1] && await o(q) === 0, J([yKhung, oNam, await o(q)]));

        // Báo cáo về trước, dài hơn lúc đọc (kênh về mặc định) nên trang đã theo xuống; rồi khối ô số hỏng, hai khối đi kèm ẩn đi: trang ngắn hơn chỗ đang cuộn
        await T.chonO(q, '#kd-bc-channel', 'mt');
        await xong(q);
        await dua(KHOI, -200);
        await diTai();
        const cham = { get_business_report: 200, get_overview: 1500, get_action_queues: 2300, get_governance: 3200 };
        q.may.tre = (t) => cham[t] || 0;
        q.may.hong = (t) => (t === 'get_overview' ? 500 : 0);
        await q.evaluate(() => { (function ghi() { if (document.querySelector('#kd-view .kd-error')) return; window.__truoc = [Math.round(scrollY), document.documentElement.scrollHeight - innerHeight]; requestAnimationFrame(ghi); })(); });
        await q.goBack();
        await q.waitForFunction(() => document.querySelector('#kd-view .kd-error'), null, { polling: 30 });
        await cho(50);
        const tut = await o(q), [dai, cao] = await q.evaluate(() => window.__truoc);   // chỗ cuộn ở khung hình cuối trước khi câu báo hiện ra
        await xong(q);
        const cuoi = [await dinh(KHOI)];
        q.may.tre = 0;
        q.may.hong = 0;
        await thuLai();
        cuoi.push(await dinh(KHOI));
        check(`${ten}: Quay lại Tổng quan, đang tải thì trang tự ngắn lại vì một khối hỏng (từ ${dai}px tụt về ${tut}px): tải xong vẫn đúng chỗ đang đọc trong Hàng đợi hành động, bấm Thử lại xong cũng vậy`,
            dai < cao && tut < dai - 100 && cuoi.every((x) => Math.abs(x + 200) < 3), J([dai, cao, tut, cuoi, await o(q)]));

        const [yNam, yNhich, namDau, namSau] = await nhichNam(q);
        check(`${ten}: Tổng quan đang xem năm khác (${yNam}px), quay lại, đang chờ thì lỡ tay nhích 40px: năm về mặc định thì vẫn đưa về đầu trang`, yNam > 200 && yNhich === 0 && namSau !== namDau, J([yNhich, namDau, namSau]));
        const nam = await chiTieu(q);
        check(`${ten}: Chỉ tiêu đang xem năm khác mà Làm mới: năm về mặc định, trang về đầu, máy chủ nhanh hay chậm cũng vậy`, nam.every(([y0, y1, chon, con]) => y0 > 300 && y1 === 0 && con !== chon), J(nam));
        await sach(q, ten, (x) => /^500 .*get_overview/.test(x));
    };

    /** Quay lại, trang còn đang giữ chỗ mà người xem chạm vào ô xám, bấm Thử lại, bấm chỗ khác. */
    const nhomBam = async (rong) => {
        const q = await mo('/', rong), ten = `${rong}px Tổng quan`, { dinh, dua, diTai } = viecKhoi(q), KHOI = '#kd-ov-queues', TREN = '#kd-ov-channels';
        /** Bấm bằng chuột vào phần đang thấy của phần tử đầu tiên khớp `chon` mà không phải nút hay liên kết. */
        const cham = async (chon) => {
            const p = await q.evaluate((s) => {
                for (const e of document.querySelectorAll(s)) {
                    const r = e.getBoundingClientRect(), x = r.left + r.width / 2;
                    for (let y = Math.max(r.top, 80) + 6; y < Math.min(r.bottom, innerHeight - 90); y += 8) {
                        const t = document.elementFromPoint(x, y);
                        if (t && e.contains(t) && !t.closest('a, button, select, input')) return [x, y];
                    }
                }
                return null;
            }, chon);
            if (p) await q.mouse.click(...p);
            return !!p;
        };
        const hongRoi = async () => {   // quay lại đúng lúc khối đang đọc hỏng
            await diTai();
            q.may.hong = (t) => (t === 'get_action_queues' ? 500 : 0);
            const y = await lui(q);
            q.may.hong = 0;
            return y;
        };

        // Đọc phần đầu của báo cáo: lúc chờ thì bên dưới nó còn ô xám của các khối khác, chạm vào đó thì không mở gì
        let y = await dua('#kd-bc-body', 90);
        await diTai();
        q.may.tre = 1500;
        await q.goBack();
        let xam = false;
        for (let i = 0; i < 60 && !xam; i++) { await cho(50); xam = await cham('#kd-view [id]:not(#kd-bc-body) .kd-skeleton'); }
        await xong(q);
        q.may.tre = 0;
        check(`${ten}: quay lại, số chưa về đã chạm vào ô xám của khối bên dưới → tải xong vẫn ở ${y}px, đúng khối đang đọc`, y > 200 && xam && Math.abs(await o(q) - y) < 3 && Math.abs(await dinh('#kd-bc-body') - 90) < 3,
            J([y, xam, await o(q), await dinh('#kd-bc-body')]));

        // Khối đang đọc hỏng, bấm Thử lại, trong lúc chờ bấm sang khối trên
        const thu = async (bamThem) => {
            y = await dua(KHOI, -300);
            await hongRoi();
            q.may.tre = 900;
            await q.evaluate((x) => document.querySelector(`${x} .kd-retry`).click(), KHOI);
            await cho(150);
            const kq = [await dinh(TREN), bamThem ? await cham(TREN) : null];
            await xong(q);
            q.may.tre = 0;
            return [...kq, await dinh(TREN), await dinh(KHOI)];
        };
        const them = await thu(true), thoi = await thu(false);
        check(`${ten}: quay lại (${y}px) đúng lúc Hàng đợi hành động hỏng, bấm Thử lại, trong lúc chờ bấm sang khối phía trên → chỗ vừa bấm đứng yên; không bấm gì thêm thì số về là về chỗ đọc dở`,
            them[1] && Math.abs(them[2] - them[0]) < 3 && Math.abs(them[3] + 300) > 100 && Math.abs(thoi[3] + 300) < 3, J([them, thoi]));

        // Cuộn đi rồi mới bấm Thử lại: trang dài ra, chỗ đọc dở cũ thôi không tính nữa
        y = await dua(KHOI, -300);
        const toi = await hongRoi();
        await q.evaluate(() => window.scrollBy(0, -160));
        await cho(60);
        await q.evaluate((x) => document.querySelector(`${x} .kd-retry`).click(), KHOI);
        await cho(50);
        await xong(q);
        await q.evaluate((v) => window.scrollTo(0, v - 60), toi);
        await cho(60);
        const roi = await o(q);
        await diTai();
        const ve = await lui(q);
        check(`${ten}: quay lại (${y}px) đúng lúc Hàng đợi hành động hỏng, trang dừng ở ${toi}px; cuộn lên, bấm Thử lại, xem tới ${roi}px rồi đi → quay lại lần nữa thì về ${roi}px, không phải chỗ đọc trước đó`,
            Math.abs(toi - y) > 60 && Math.abs(roi - toi + 60) < 3 && Math.abs(ve - roi) < 3, J([y, toi, roi, ve]));

        // Khối đang đọc vốn đã hỏng lúc rời đi, quay lại nó vẫn hỏng: người xem đọc câu báo đó rồi, về đúng chỗ cũ. Dưới nó chừa khoảng trống dài để không có
        // khối nào khác nằm trên giữa màn hình
        const coLoi = (x) => q.evaluate((s) => [...document.querySelectorAll(`${s} .kd-error`)].some((e) => e.offsetHeight), x);
        q.may.hong = (t) => (t === 'get_action_queues' ? 500 : 0);
        await diTai();
        await lui(q);
        const chua = await q.addStyleTag({ content: `${KHOI} { margin-bottom: 600px !important; }` });
        const cu = [await dua(KHOI, 30), await dinh(KHOI)];
        await di(q, '/npp');
        await lui(q);
        cu.push(await o(q), await dinh(KHOI), await coLoi(KHOI));
        await chua.evaluate((e) => e.remove());
        check(`${ten}: Hàng đợi hành động đang báo lỗi, đọc quanh đó rồi đi; quay lại mà nó vẫn hỏng → vẫn ở đúng chỗ cũ, không bị kéo tới câu báo`,
            cu[0] > 100 && Math.abs(cu[2] - cu[0]) < 3 && Math.abs(cu[3] - cu[1]) < 3 && cu[4], J(cu));

        // … cả màn hỏng, khối đang đọc chỉ là cái khung trống; hay còn ở đầu trang, chưa tới khối nào, mà bảng bên dưới hỏng
        const nguyen = [];
        for (const [m, cach, hong] of [['/khampha', 70, 500], ['/ql-sp', 15, (t) => (t === 'products' ? 500 : 0)]]) {
            q.may.hong = hong;
            await di(q, m);
            await q.evaluate((v) => window.scrollTo(0, v), cach);
            await cho(80);
            const luc = await o(q);
            await di(q, '/npp');
            nguyen.push([cach, luc, await lui(q), await coLoi('#kd-view')]);
        }
        q.may.hong = 0;
        check(`${rong}px: Khám phá hỏng cả màn, Sản phẩm hỏng bảng số mà còn ở đầu trang: đi rồi quay lại vẫn hỏng như thế → trang không xê dịch`,
            nguyen.every(([a, b, c, loi]) => a === b && Math.abs(b - c) < 3 && loi), J(nguyen));

        // Hai khối hỏng, bấm Thử lại ở khối trên, trong lúc chờ chạm vào câu báo của khối kia (không trúng nút): có mở gì đâu, vẫn nhớ chỗ đọc dở
        await di(q, '/');
        await dua(KHOI, -300);
        await diTai();
        q.may.hong = (t) => (/get_business_report|get_action_queues/.test(t) ? 500 : 0);
        await lui(q);
        q.may.hong = 0;
        q.may.tre = 900;
        await q.evaluate(() => document.querySelector('#kd-bc-body .kd-retry').click());
        await cho(150);
        const chamLoi = [await cham(`${KHOI} .kd-error`)];
        await xong(q);
        q.may.tre = 0;
        chamLoi.push(await dinh(KHOI));
        await q.evaluate((x) => document.querySelector(`${x} .kd-retry`).click(), KHOI);
        await cho(50);
        await xong(q);
        chamLoi.push(await dinh(KHOI));
        check(`${ten}: quay lại mà hai khối hỏng, bấm Thử lại ở khối trên, trong lúc chờ chạm vào câu báo lỗi của khối kia → Thử lại nốt khối kia thì vẫn về chỗ đọc dở`,
            chamLoi[0] && Math.abs(chamLoi[1] + 300) > 100 && Math.abs(chamLoi[2] + 300) < 3, J(chamLoi));

        // Báo cáo phía trên hỏng, bấm Thử lại ở đó, trong lúc chờ bấm vào khối bên dưới: báo cáo vừa hiện ra là khối đó đã phải đứng yên, không đợi tải xong hết
        const bamDuoi = async (goi, tren, khoi) => {
            await diTai();
            q.may.hong = (t) => (t === goi ? 500 : 0);
            await lui(q);
            q.may.hong = 0;
            q.may.tre = 900;
            await q.evaluate((x) => document.querySelector(`${x} .kd-retry`).click(), tren);
            await cho(150);
            const kq = [await dinh(khoi), await cham(khoi)];
            await q.waitForFunction((x) => document.querySelector(`${x} table`), tren, { polling: 30 });
            kq.push(await dinh(khoi));
            await xong(q);
            q.may.tre = 0;
            return [...kq, await dinh(khoi)];
        }, dungYen = (x) => x[0] > 80 && x[1] && [2, 3].every((i) => Math.abs(x[i] - x[0]) < 3);
        await dua(KHOI, 150);
        const duoi = await bamDuoi('get_business_report', '#kd-bc-body', KHOI);
        check(`${ten}: quay lại đúng lúc báo cáo phía trên hỏng, bấm Thử lại, trong lúc chờ bấm vào Hàng đợi hành động → báo cáo vừa hiện ra, Hàng đợi hành động vẫn đứng yên`,
            dungYen(duoi), J(duoi));
        // … phần phía trên chỉ dài hơn câu báo lỗi vài chục px thì cũng thế
        q.may.thay = (t) => (t === 'slow_skus' ? Array.from({ length: rong < 768 ? 1 : 4 }, (_, i) => ({ item_code: `THU-${i}`, item_name: `Hàng thử ${i}`, last_sold: '2026-08-01', days_since: 145, qty: 5 })) : undefined);
        await di(q, '/ql-sp');
        await dua('#kd-sp-depth', 250);
        const sat = await bamDuoi('slow_skus', '#kd-sp-slow', '#kd-sp-depth');
        q.may.thay = () => undefined;
        check(`${rong}px Quản lý sản phẩm: quay lại đúng lúc bảng bán chậm hỏng, bấm Thử lại, trong lúc chờ bấm vào Chiều sâu danh mục → bảng bán chậm vừa hiện ra, phần vừa bấm vẫn đứng yên`, dungYen(sat), J(sat));
        await sach(q, `${ten}, bấm trong lúc giữ chỗ`, (x) => /^500 /.test(x));
    };

    /** Quay lại Tổng quan, đang tải thì đổi kênh, chưa tải xong đã đi, rồi lại Quay lại → [đang ở đâu, sau đó ở đâu, kênh]. */
    const doiRoiDi = async (q) => {
        const y = await cuon(q, 0.15);
        await viecKhoi(q).diTai();
        q.may.tre = 1000;
        await q.goBack();
        await cho(300);
        await doiO(q, '#kd-bc-channel', 'npp');
        await q.goForward();
        q.may.tre = 0;
        await xong(q);
        return [y, await lui(q), await tri(q, '#kd-bc-channel')];
    };

    /** Trang quên lựa chọn mà đang đọc số của năm khác, kênh khác: về màn phải thấy ngay ô chọn đó, không để đọc nhầm số. */
    const nhomChonQuen = async (rong) => {
        const q = await mo('/', rong, quenHet), ten = `${rong}px, trang quên lựa chọn`, { dinh, dua, diTai } = viecKhoi(q);
        let y;
        const docNam = async () => { await chonNam(q); return cuon(q, 0.5); };
        const namNao = () => q.evaluate(() => { const e = document.getElementById('kd-bc-fy'); return [e.selectedIndex, Math.round(window.scrollY)]; }), quen = [];
        for (const lam of [
            async () => { await di(q, '/npp'); await lui(q); },
            async () => { await q.click('#kd-btn-refresh'); await cho(50); await xong(q); },
            async () => { await q.reload(); await xong(q); },
            async () => { await di(q, '/npp'); await q.reload(); await xong(q); q.may.hong = 500; await lui(q); q.may.hong = 0; await q.click('#kd-btn-refresh'); await cho(50); await xong(q); },
            // Quay lại, chưa tải xong đã Tiến, rồi lại Quay lại
            async () => { await di(q, '/npp'); await q.reload(); await xong(q); q.may.tre = 700; await q.goBack(); await cho(300); await q.goForward(); await cho(300); q.may.tre = 0; await lui(q); },
        ]) {
            const luc = await docNam(), truoc = await namNao();
            await lam();
            quen.push([luc > 200, truoc[0] !== (await namNao())[0], await o(q)]);
        }
        check(`${ten}: Tổng quan đang xem năm khác mà rời đi rồi về, Làm mới, tải lại trang, gặp lỗi rồi thử lại, hay bấm Quay lại liền tay: màn về năm hiện tại thì trang về đầu, thấy ô chọn năm`,
            quen.every((x) => J(x) === '[true,true,0]'), J(quen));
        const cho1 = await docNam();
        await di(q, '/npp');
        await lui(q);
        await q.evaluate((x) => window.scrollTo(0, x), cho1);
        await cho(60);
        await di(q, '/npp');
        check(`${ten}: … về năm hiện tại rồi, cuộn xuống đúng ${cho1}px đó đọc tiếp: đi rồi về vẫn ở đó`, cho1 > 200 && await lui(q) === cho1, `${await o(q)}`);
        y = await docNam();
        await diTai();
        q.may.tre = (t) => (t === 'get_governance' ? 5000 : 0);
        await q.goBack();
        await q.evaluate(() => { window.__cho = []; (function ghi() { const s = Math.round(scrollY), c = window.__cho; if (s !== c[c.length - 1]) c.push(s); if (s) requestAnimationFrame(ghi); })(); });
        const som = await q.waitForFunction(() => scrollY === 0, null, { timeout: 3500 }).then(() => q.dangGoi > 0, () => false), qua = await q.evaluate(() => window.__cho);
        q.may.tre = 0;
        await xong(q);
        check(`${ten}: … khối khác còn đang tải cũng về đầu trang ngay, không để đọc nhầm số ở ${y}px, cũng không nhảy theo khối đó trước khi về đầu`,
            J(qua) === J([y, 0]) && som && await o(q) === 0, J([qua, som, await o(q)]));

        // Đọc khối không theo ô đó
        await doiO(q, '#kd-bc-channel', 'mt');
        await xong(q);
        y = await dua('#kd-ov-queues', 150);
        await di(q, '/npp');
        const khoiKhac = [Math.abs(await lui(q) - y) > 210, Math.abs(await dinh('#kd-ov-queues') - 150) < 3, await tri(q, '#kd-bc-channel')];
        check(`${ten}: Tổng quan chọn kênh MT ở báo cáo trên cùng rồi đọc Hàng đợi hành động, đi rồi về: kênh về mặc định, báo cáo dài ngắn khác trước, vẫn thấy đúng khối đang đọc`,
            J(khoiKhac) === J([true, true, '']), J([y, await o(q), khoiKhac, await dinh('#kd-ov-queues')]));
        y = await cuon(q, 0.15);
        await di(q, '/npp');
        const veDung = await lui(q);
        await doiO(q, '#kd-gov-channel', 'npp');   // vừa về đúng chỗ xong mới đổi, không cuộn thêm
        await xong(q);
        await di(q, '/npp');
        check(`${ten}: … đổi kênh của bộ giám sát ở dưới mà đang đọc ở ${y}px thì đi rồi về vẫn ở đó`, y > 100 && veDung === y && await lui(q) === y && await tri(q, '#kd-gov-channel') === '',
            J([veDung, await o(q)]));
        await doiO(q, '#kd-gov-channel', 'npp');
        await xong(q);
        y = await cuon(q, 1);
        await diTai();
        q.may.tre = (t) => (t === 'get_business_report' ? 1200 : 0);
        const veO = [await lui(q), await dinh('#kd-gov-channel'), await tri(q, '#kd-gov-channel')];
        q.may.tre = 0;
        check(`${ten}: … đang đọc bộ giám sát của kênh NPP (${y}px) thì đi rồi về, kênh về mặc định: trang đưa tới ô chọn kênh đó, dù báo cáo phía trên về muộn`,
            veO[0] < y - 300 && veO[0] > 1000 && veO[1] > 100 && veO[1] < 480 && veO[2] === '', J(veO));
        await dua('#kd-gov-channel', 250);
        await doiO(q, '#kd-gov-channel', 'npp');
        await xong(q);
        y = await o(q);
        await di(q, '/npp');
        check(`${ten}: … ô kênh của bộ giám sát đang thấy trên màn hình thì kênh về mặc định trang cũng đứng yên ở ${y}px`, await lui(q) === y && await tri(q, '#kd-gov-channel') === '' && await dinh('#kd-gov-channel') === 250,
            J([await o(q), await dinh('#kd-gov-channel')]));
        const mat = await doiRoiDi(q);
        check(`${ten}: … Quay lại, đang tải thì đổi kênh, chưa tải xong đã đi, rồi lại Quay lại: kênh vừa chọn đã mất thì trang về đầu`, mat[0] > 200 && mat[1] === 0 && mat[2] === '', J(mat));
        await sach(q, `${ten}, ô chọn`, (x) => x.startsWith('500'));
    };

    const nhomChon = async (rong) => {
        const q = await mo('/', rong), ten = `${rong}px`, { dinh, dua, diTai, thayLoi } = viecKhoi(q);
        let y;
        // Quay lại mà vài khối hỏng
        for (const [nhan, goi, doc, cach, con] of [
            ['báo cáo phía trên hỏng', ['get_business_report'], '#kd-ov-queues', 150, true],
            ['khối báo tin thấp ở đầu trang hỏng nên không hiện', ['get_npp_payment'], '#kd-ov-queues', 150, true],
            ['khối phía trên và khối phía dưới cùng hỏng', ['get_business_report', 'get_governance'], '#kd-ov-queues', 150, true],
            ['đang đọc giữa báo cáo mà chính nó hỏng', ['get_business_report'], '#kd-bc-topkh', 200, false],
            ['đang đọc phần đầu của khối mà chính nó hỏng, câu báo thay ngay vào chỗ đó', ['get_action_queues'], '#kd-ov-queues', 150, true],
            ['đang đọc phần cuối của khối mà chính nó hỏng', ['get_action_queues'], '#kd-ov-queues', -300, false]]) {
            y = await dua(doc, cach);
            await diTai();
            q.may.hong = (t) => (goi.includes(t) ? 500 : 0);
            await lui(q);
            const luc = con ? Math.abs(await dinh(doc) - cach) < 3 : await thayLoi(), buoc = [];
            q.may.hong = 0;
            for (let n = await q.locator('.kd-error').count(); n; n--) {
                await q.evaluate(() => [...document.querySelectorAll('.kd-error .kd-retry')].pop().click());
                await cho(50);
                await xong(q);
                buoc.push([await q.locator('.kd-error').count(), !con || Math.abs(await dinh(doc) - cach) < 3]);
            }
            if (!buoc.length) { await di(q, '/npp'); await lui(q); }
            check(`${ten}: Quay lại Tổng quan, ${nhan}: ${con ? 'khối đang đọc vẫn đúng chỗ đó trên màn hình' : 'thấy ngay câu báo lỗi'}; ${buoc.length ? 'bấm Thử lại từng khối' : 'lần sau tải được'} → về đúng ${y}px`,
                y > 1000 && luc && J(buoc) === J(goi.length > 1 ? [[1, true], [0, true]] : buoc.length ? [[0, true]] : []) && Math.abs(await o(q) - y) < 2 && Math.abs(await dinh(doc) - cach) < 3,
                J([luc, buoc, await o(q), await dinh(doc)]));
        }

        // Người xem tự đổi ô chọn trong lúc đang chờ: không phải màn quên
        y = await cuon(q, 0.15);
        await diTai();
        q.may.tre = 1000;
        await q.goBack();
        await cho(300);
        await doiO(q, '#kd-bc-channel', 'npp');
        q.may.tre = 0;
        await xong(q);
        check(`${ten}: Quay lại Tổng quan, còn đang tải đã đổi kênh: tải xong trang vẫn ở ${y}px, đúng kênh vừa chọn`, y > 200 && await o(q) === y && await tri(q, '#kd-bc-channel') === 'npp', J([await o(q), await tri(q, '#kd-bc-channel')]));
        await doiO(q, '#kd-bc-channel', '');
        await xong(q);
        const con = await doiRoiDi(q);
        check(`${ten}: … đổi xong chưa tải xong đã đi, rồi lại Quay lại: vẫn kênh vừa chọn, vẫn ở ${con[0]}px`, con[0] > 200 && con[1] === con[0] && con[2] === 'npp', J(con));
        await doiO(q, '#kd-bc-channel', '');
        await xong(q);
        // Rời đi lúc danh sách năm chưa về thì không phải là đã đổi năm
        y = await cuon(q, 0.5);
        await di(q, '/npp');
        await q.reload();
        await xong(q);
        q.may.tre = 1200;
        await q.goBack();
        await cho(300);
        await q.waitForSelector('#kd-bc-fy', { state: 'attached' });
        const chuaCo = await q.evaluate(() => document.getElementById('kd-bc-fy').options.length);
        await q.goForward();
        await cho(300);
        q.may.tre = 0;
        check(`${ten}: Quay lại Tổng quan, danh sách năm chưa về đã đi tiếp, rồi lại Quay lại: vẫn về ${y}px`, y > 200 && chuaCo === 0 && await lui(q) === y, J([chuaCo, await o(q)]));
        // Phân tích khách: danh sách khách hỏng một lần
        await di(q, '/ql-khach?k=npp');
        await T.chonO(q, '#kd-d-pick', await q.evaluate(() => document.getElementById('kd-d-pick').options[1].value));
        await T.chonO(q, '#kd-d-period', '6');
        y = await cuon(q, 0.5);
        await di(q, '/npp');
        q.may.hong = (t) => (t === 'customer_list' ? 500 : 0);
        const lucHong = await lui(q);
        q.may.hong = 0;
        await q.click('.kd-error .kd-retry');
        await cho(50);
        await xong(q);
        check(`${ten}: Phân tích khách, quay lại đúng lúc danh sách khách hỏng; bấm Thử lại → đúng kỳ 6 tháng, về ${y}px`, y > 200 && lucHong < y && await o(q) === y && await tri(q, '#kd-d-period') === '6', J([lucHong, await o(q)]));

        // Tải hỏng nên trang còn ngắn mà người xem đã xem sang khách khác, mục khác: thôi nhớ chỗ đọc dở
        await di(q, '/npp');
        q.may.hong = (t) => (t === 'customer_detail' ? 500 : 0);
        await lui(q);
        q.may.hong = 0;
        await T.chonO(q, '#kd-d-pick', await q.evaluate(() => document.getElementById('kd-d-pick').options[2].value));
        const khachKhac = await o(q);
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        check(`${ten}: … lần này hỏng thì chọn khách khác (${khachKhac}px), rồi Làm mới: trang đứng yên, không kéo xuống chỗ đọc của khách trước`, khachKhac < y && await o(q) === khachKhac, `${await o(q)}`);
        await di(q, '/lichsu?t=hang');
        y = await cuon(q, 0.6);
        await diTai();
        q.may.hong = 500;
        const lucMuc = await lui(q);
        q.may.hong = 0;
        await T.bam(q, '.kd-ls-tab[data-tab="khach"]');
        const mucKhac = await o(q);
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        check(`${ten}: Lịch sử bán hàng, quay lại đúng lúc hỏng (${lucMuc}px) rồi bấm sang mục Khách hàng, rồi Làm mới: trang đứng yên`, y > 300 && lucMuc < y && mucKhac < y && await o(q) === mucKhac,
            J([y, mucKhac, await o(q)]));
        await sach(q, `${ten}, ô chọn`, (x) => x.startsWith('500'));
        // Mở Tổng quan lần đầu, danh sách năm chưa về đã cuộn xuống rồi đi tiếp: ô năm còn trống không phải là đã chọn năm khác. Chưa có số nào để đọc thì nhớ theo chỗ cuộn
        const d = await mo('/npp', rong);
        d.may.tre = 1500;
        await bam(d, '/');
        await d.waitForSelector('#kd-bc-fy', { state: 'attached' });
        const luc = [await d.evaluate(() => { window.scrollTo(0, 260); return Math.round(window.scrollY); }), await d.evaluate(() => document.getElementById('kd-bc-fy').options.length)];
        await bam(d, '/npp');
        d.may.tre = 0;
        await xong(d);
        check(`${ten}: lần đầu mở Tổng quan, đang tải đã cuộn tới ${luc[0]}px rồi sang màn khác; Quay lại vẫn ở chỗ đó`, J(luc) === J([260, 0]) && await lui(d) === 260, J([luc, await o(d)]));
        await di(d, '/npp');
        await d.reload();
        await xong(d);
        d.may.tre = 1500;
        await bam(d, '/');
        await d.waitForSelector('#kd-bc-body .kd-skeleton');
        const duoi = await d.evaluate(() => { window.scrollTo(0, 700); return document.getElementById('kd-ov-kpis').getBoundingClientRect().top < window.innerHeight / 2 && Math.round(window.scrollY); });
        await bam(d, '/npp');
        d.may.tre = 0;
        await xong(d);
        check(`${ten}: … cuộn qua cả khung chờ của báo cáo (${duoi}px) rồi đi; Quay lại vẫn ở chỗ đó, không bị đưa xuống tận khối nằm dưới`, duoi > 400 && await lui(d) === duoi, J([duoi, await o(d)]));
        await sach(d, `${ten}, đi lúc đang tải`);

        // Thư viện biểu đồ không bao giờ tải xong: màn Tổng quan vẽ mãi không xong, trang vẫn phải thôi báo đang tải
        let treo = false;
        const g = await mo('/', rong, async (t) => {
            await t.clock.install({ time: new Date('2026-12-24T10:00:00') });
            await t.route(/chart\.umd/, (r) => (treo ? undefined : r.fallback()));
        });
        const topKhach = () => g.evaluate(() => Math.round(document.getElementById('kd-bc-topkh').getBoundingClientRect().top));
        await g.evaluate((x) => window.scrollBy(0, x), await topKhach() - 200);
        await cho(60);
        y = await o(g);
        treo = true;
        await g.reload({ waitUntil: 'commit' });
        await g.waitForFunction(() => document.querySelectorAll('#kd-bc-body tbody tr').length > 3);
        await cho(1000);
        const lucTreo = [!!await nhan(g), await topKhach()];   // khung biểu đồ, bản đồ còn trống nên thấp hơn: trang đi theo khối đang đọc
        await g.clock.runFor(61_000);
        check(`${ten}: thư viện biểu đồ không tải xong → sau một phút Tổng quan thôi báo đang tải, vẫn thấy bảng Top khách hàng đang đọc ở ${y}px`, y > 200 && J(lucTreo) === J([true, 200]) && await nhan(g) === null
            && Math.abs(await topKhach() - 200) < 3, J([lucTreo, await nhan(g), await o(g), await topKhach()]));
        await sach(g, `${ten}, thư viện biểu đồ treo`);
    };

    const nhomMuc = async (rong) => {
        const q = await mo('/npp', rong), ten = `${rong}px`;
        const y1 = await cuon(q, 0.3), m1 = await di(q, '/theongay'), y2 = await cuon(q, 0.5), m2 = await di(q, '/npp'), y3 = await cuon(q, 0.8), m3 = await di(q, '/dulich');
        const ve = [await lui(q), await lui(q), await lui(q)];
        await q.evaluate(() => history.go(2));
        await cho(100);
        await xong(q);
        check(`${ten}: NPP mở hai lần, mỗi lần một chỗ (${y1}, ${y3}px), giữa là Theo ngày (${y2}px): lùi từng bước, nhảy hai bước đều đúng chỗ`,
            [...m1, ...m2, ...m3].every((y) => y === 0) && new Set([y1, y2, y3]).size === 3 && J(ve) === J([y3, y2, y1]) && await o(q) === y3, J([m1, m2, m3, [y1, y2, y3], ve, await o(q)]));
        const ySau = await cuon(q, 0.55);   // nhảy hai bước vừa rồi tới mục trùng địa chỉ nên màn không vẽ lại
        await di(q, '/dulich');
        const veSau = await lui(q);
        await q.click('#kd-btn-refresh');
        await cho(50);
        await xong(q);
        check(`${ten}: cuộn tiếp tới ${ySau}px, sang màn khác rồi quay lại, rồi Làm mới: vẫn ở đó`, ySau !== y3 && veSau === ySau && await o(q) === ySau, J([veSau, await o(q)]));
        await q.reload();
        await xong(q);
        const nhay = [];
        for (const n of [-2, 2]) { await q.evaluate((x) => history.go(x), n); await cho(100); await xong(q); nhay.push(await o(q)); }
        nhay.push(await lui(q));
        check(`${ten}: tải lại trang rồi mới nhảy hai bước, mới lùi: vẫn về ${y1}, ${ySau}, ${y2}px`, J(nhay) === J([y1, ySau, y2]), J(nhay));

        // Máy bận: bấm liền hai màn, màn giữa chưa kịp hiện nên không có chỗ nào để nhớ
        await di(q, '/theongay');
        const yDau = await cuon(q, 0.5);
        await q.evaluate(() => { location.hash = '#/npp'; location.hash = '#/tet'; });
        await cho(50);
        await xong(q);
        const lien = [await o(q), await lui(q), await lui(q)];
        check(`${ten}: bấm liền hai màn khi máy bận: màn cuối ở đầu trang; lùi lại, màn giữa cũng ở đầu trang, màn đầu về ${yDau}px`, yDau > 200 && J(lien) === J([0, 0, yDau]), J(lien));

        // Quản lý kênh: đổi kênh trên cùng một màn (#/ql-ov?k=…) không nhảy; Công nợ tự giữ chỗ của nó
        await di(q, '/ql-ov');
        const kenh = q.locator('#kd-view a[href^="#/ql-ov?k="]').locator('visible=true').last();
        await kenh.scrollIntoViewIfNeeded();
        await q.evaluate(() => window.scrollBy(0, 20));
        const y4 = await o(q);
        await q.evaluate(() => { window.__dau = null; });
        await kenh.click();
        const dau = await (await q.waitForFunction(() => (window.__dau === null ? null : [window.__dau]))).evaluate((x) => x[0]);
        await xong(q);
        check(`${ten}: Quản lý kênh đổi kênh ngay trên màn thì đứng yên ở ${y4}px, tải xong cũng vậy`, y4 > 0 && dau === y4 && await o(q) === y4, J([y4, dau, await o(q)]));

        await di(q, '/congno');
        const y5 = await cuon(q, 0.5);
        // Mục lịch sử do bản trước để lại: có chỗ của màn công nợ mà chưa có số. Máy bận thì khung hình đầu tới sau câu trả lời của máy chủ
        const boSo = () => q.evaluate(() => { const { kdPlace, ...con } = history.state; history.replaceState(con, ''); });
        await boSo();
        await q.evaluate(() => sessionStorage.setItem('__ban', '1'));
        await q.reload();
        await T.yen(q);
        const cu = [await o(q)];
        await q.evaluate(() => window.__hien());
        await cho(200);
        await xong(q);
        cu.push(await o(q));
        await boSo();
        const m5 = await di(q, congNo);
        cu.push(await lui(q));   // danh sách còn sẵn trong trang nên vẽ ngay khung hình đầu
        check(`${ten}: danh sách công nợ mở từ trước lần cập nhật, tải lại trang, hay xem một khách rồi quay lại, đều vẫn ở ${y5}px`, J(cu) === J([y5, y5, y5]), J(cu));
        await q.goForward();
        await xong(q);
        const y6 = await cuon(q, 0.5);
        await boSo();
        await q.reload();
        await xong(q);
        check(`${ten}: công nợ một khách mở từ trước lần cập nhật, tải lại trang vẫn ở ${y6}px`, y6 > 100 && await o(q) === y6, `${await o(q)}`);
        const m6 = await di(q, '/tet');
        const giu = () => q.evaluate(() => window.__giu), veNo = [await lui(q), await giu(), await lui(q), await giu()];
        check(`${ten}: Công nợ và công nợ một khách mở từ đầu trang, quay lại đúng chỗ (${y5}, ${y6}px), khung chung không giữ thay`, [...m5, ...m6].every((y) => y === 0) && y5 > 100
            && J(veNo) === J([y6, false, y5, false]), J([m5, m6, y5, y6, veNo]));
        await q.evaluate(() => history.go(2));
        await cho(100);
        await xong(q);
        q.may.hong = 500;
        const luc = await lui(q);
        q.may.hong = 0;
        await q.click('.kd-error .kd-retry');
        await cho(50);
        await xong(q);
        check(`${ten}: về trang công nợ một khách đúng lúc máy chủ lỗi (${luc}px), bấm Thử lại khi máy chủ đã chạy → về ${y6}px`, luc < y6 && await o(q) === y6, `${await o(q)}`);
        await sach(q, `${ten}, nhiều mục`, (x) => x.startsWith('500'));

        // Vỏ mở từ trước lần cập nhật chưa biết màn mới: tự tải lại trang rồi mở màn đó từ đầu trang
        const v = await mo('/theongay', rong, (t) => t.route('**/shell.js*', async (r) => {
            const tra = await r.fetch();
            await r.fulfill({ response: tra, body: (await tra.text()).replace("'/npp', '/mt'", "'/mt'") });
        }, { times: 1 }));
        const yV = await cuon(v, 0.6), biet = await v.evaluate(() => { window.__cu = true; return !!document.querySelector('#kd-desktop-nav a[data-route="/npp"]'); });
        await v.evaluate(() => { location.hash = '#/npp'; });
        await v.waitForFunction(() => !window.__cu && !!document.querySelector('#kd-view > *'));
        await xong(v);
        const oMoi = [await o(v), await v.evaluate(() => location.hash)];
        check(`${ten}: đang ở ${yV}px của một màn, bấm đường dẫn tới màn có sau lần cập nhật → tự tải lại, màn đó từ đầu trang; Quay lại về ${yV}px`, yV > 200
            && J(oMoi) === J([0, '#/npp']) && await lui(v) === yV, J([biet, oMoi, await o(v)]));
        await sach(v, `${ten}, màn có sau lần cập nhật`);
    };

    /** Điện thoại: vuốt mạnh, trang còn trôi theo đà thì đã bấm Quay lại, hay đã sang màn khác. */
    const nhomVuot = async () => {
        const q = await mo('/congno', 390), cdp = await q.context().newCDPSession(q), sai = [];
        await q.setViewportSize({ width: 390, height: 740 });
        const cham = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 190, y }] });
        const vuot = async (ms) => {
            await cham('touchStart', 640);
            for (let i = 1; i <= 8; i++) { await cham('touchMove', 640 - i * 70); await cho(6); }
            await cham('touchEnd');
            await cho(ms);
        };
        let troi = 0, luot = 0;
        // Máy bận thì có lượt trang dừng trước khi kịp bấm: vuốt lại tới khi đủ bốn lượt còn trôi.
        for (let vong = 0; vong < 4 && troi < 4; vong++) for (const [a, b] of [['/npp', '/theongay'], ['/congno', congNo]]) for (const ms of [30, 70, 110, 150, 190]) {
            luot++;
            await di(q, a);
            const y = await cuon(q, 0.5);
            await di(q, b);
            await vuot(ms);
            troi += await q.evaluate(async () => { const y0 = scrollY; await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }); const d = scrollY - y0; history.back(); return d > 3; });
            await cho(100);
            await xong(q);
            await cho(300);
            const ve = [await o(q), await q.evaluate(() => document.documentElement.style.overflow)];
            await vuot(ms);
            await q.evaluate(() => { location.hash = '#/tet'; });
            await cho(50);
            await xong(q);
            await cho(300);
            if (Math.abs(ve[0] - y) > 1 || ve[1] || await o(q)) sai.push([a, ms, y, ...ve, await o(q)]);
        }
        check(`390px: vuốt mạnh, trang còn trôi (${troi}/${luot} lượt) thì Quay lại vẫn về đúng chỗ, sang màn khác vẫn từ đầu trang, xong thì trang cuộn được như thường`, troi >= 4 && !sai.length, J([troi, sai]));
        await sach(q, '390px, đà vuốt');
    };

    /** Màn đang tự trượt êm tới một khối (Theo ngày: bấm một ngày) thì người xem đã sang màn khác: màn mới vẫn phải ở đầu trang. */
    const nhomTruot = async (rong) => {
        const q = await mo('/theongay', rong), ten = `${rong}px`, sau = [];
        await q.setViewportSize({ width: rong, height: 320 });
        const y = await cuon(q, 0.4);
        await q.evaluate(() => { window.__truot = 100; });
        const [, moi] = await di(q, '/npp');
        check(`${ten}: trình duyệt còn đẩy thêm một bước trượt sau khi sang màn khác → màn mới vẫn ở đầu trang, quay lại vẫn về ${y}px`, y > 200 && moi === 0 && await lui(q) === y,
            J([moi, await o(q)]));
        await q.evaluate(() => { window.__truot = 0; });
        await di(q, '/npp');
        for (const ms of [40, 80, 160, 320, 480]) {
            await di(q, '/theongay');
            await q.evaluate(() => document.querySelector('[data-dd-day]').click());
            await cho(ms);
            sau.push((await di(q, '/npp', true))[1]);
        }
        check(`${ten}: Theo ngày đang trượt tới danh sách khách của ngày vừa bấm thì sang màn khác → màn mới ở đầu trang (5 lượt)`, sau.every((x) => x === 0), J(sau));
        await sach(q, `${ten}, trượt êm`);
    };

    /** Trang mở từ bản trước lần cập nhật giữ tệp chung cũ; màn mở sau đó là tệp của bản mới (pkd/asset_renderer.py trả bản hiện hành). Tệp chung mới mà
     *  đòi một tên mới ở tệp chung cũ thì màn không mở được. thuLai: thử cả lúc máy chủ lỗi (lib/api.js trước 25/12/2026 không báo lỗi về màn). */
    const nhomThe = async (commit, nhan, thuLai) => {
        const kho = fs.mkdtempSync(path.join(os.tmpdir(), 'kd_the_')), goc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
        const lay = spawnSync('bash', ['-c', 'set -o pipefail; git -C "$1" archive "$2" pkd/public/pkd | tar -x -C "$3"', '_', goc, commit, kho], { encoding: 'utf8' });
        if (lay.status) { console.log(`  – bỏ qua "trang mở từ ${nhan}": bản chép này của repo không có commit ${commit}`); return; }
        let capNhat = false;
        const q = await mo('/', 1280, (r) => r.route('**/kd-assets/**', (x) => {
            const f = path.join(kho, 'pkd/public/pkd', new URL(x.request().url()).pathname.split('/').slice(3).join('/'));
            return capNhat || !fs.existsSync(f) ? x.continue() : x.fulfill({ path: f });
        }));
        capNhat = true;
        const ban = await q.evaluate(() => window.PKD.build), man = await q.$$eval('#kd-desktop-nav a[data-route]', (l) => l.map((a) => a.dataset.route).filter((x) => x !== '/')), sai = [];
        for (const [i, r] of man.entries()) {
            const loiTruoc = thuLai && !i;
            q.may.hong = loiTruoc ? 500 : 0;
            await q.evaluate((d) => { location.hash = `#${d}`; }, r);
            await cho(80);
            await T.yen(q);
            q.may.hong = 0;
            if (loiTruoc) { await q.click('.kd-error .kd-retry'); await cho(50); await T.yen(q); }
            const t = await chu(q, '#kd-view'), loi = q.loi.filter((x) => /^(JS|console):/.test(x) && !x.includes('SHELL BUILD MISMATCH'));
            if (loi.length || t.length < 80 || /Lỗi tải trang|does not provide|Không tải được/.test(t)) sai.push([r, loi.slice(0, 2), t.slice(0, 120)]);
            q.loi.length = 0;
        }
        check(`trang mở từ ${nhan} (${ban}), máy chủ vừa cập nhật: ${man.length} màn trên menu đều mở được${thuLai ? ', Thử lại chạy được' : ''}`, man.length > 8 && !sai.length, J(sai));
        await sach(q, `trang mở từ ${nhan}`);
        fs.rmSync(kho, { recursive: true });
    };

    // ─── Nhớ lựa chọn (lib/kept.js) ──────────────────────────────────────────
    const MAN_CHON = [...MAN.filter((r) => !['/congno', '/them'].includes(r)), '/ql-ov?k=mt', '/ql-ov?k=dulich', '/ql-sp?k=mt', ...[['npp', 'A'], ['mt', 'D']].map(([k, x]) => `/ql-khach?k=${k}&c=${encodeURIComponent(`NPP Thử Nghiệm ${x}`)}`),
        khach, ...['khach', 'hang', 'tinh', 'tet'].map((t) => `/lichsu?t=${t}`)];
    /** Dữ liệu thử có màn quá ít dòng, chưa có siêu thị để mở, chưa cài phần mềm trưng bày: ở đây thì có đủ. */
    const dong = (n) => Array.from({ length: n }, (_, i) => ({ customer: `KH-${i}`, customer_name: `Khách ${i}`, route: `/khach/KH-${i}`, full_name: `Người ${i}`, territory: `Tỉnh ${i}`, from: 'Mới', to: 'Ổn định', drop: 0,
        approved: i, invoices: i, growth_pct: i, amount: i * 1e6, revenue_mtd: i * 1e6, days_since: 40 + i, avg_cycle: 7, groups_bought: 1 }));
    const duDong = async (ten, a, that) => {
        if (ten === 'get_display_summary') return { available: true, programs: [], rank_npp: dong(4), rank_staff: dong(5) };
        if (ten === 'get_tourism_dashboard') return { ...await that(), territory_clean: true, by_territory: dong(4), quiet_regulars: dong(5), new_customers: { count: 6, list: dong(6) }, returning_customers: { count: 7, list: dong(7) } };
        if (ten === 'get_npp_dashboard') { const d = await that(); return { ...d, segment_changes: dong(4), overdue_reorder: dong(5), sku_mix: { ...d.sku_mix, thieu: dong(6) } }; }
        return await coSieuThi(ten, a, that) ?? haiSieuThi(ten, a, that);
    };
    /** Rời màn rồi Quay lại, bấm Làm mới, tải lại trang: lần nào khác lúc rời thì khác ở đâu. */
    const diVe = async (q, roi) => {
        const kq = [];
        for (const [viec, lam] of [['Quay lại', async () => { await di(q, '/them'); await lui(q); }], ['Làm mới', () => lamMoi(q)], ['F5', () => taiLai(q)]]) {
            await lam();
            const khac = khacAnh(roi, await anh(q));
            if (khac) kq.push(`${viec}: ${khac}`);
        }
        return kq;
    };
    /** Đổi lần lượt mọi thứ chọn được của màn, mỗi thứ một lần (đổi kênh xong thì màn vẽ lại, có ô mới hiện ra), rồi sang trang sau ở mọi bảng → tên những thứ đã đổi. */
    const doiHet = async (q) => {
        for (const da = []; ;) {
            const ten = await q.evaluate(([cu, nhap, nut]) => {
                const thay = (e, v) => { e.value = v; ['input', 'change'].forEach((x) => e.dispatchEvent(new Event(x, { bubbles: true }))); };
                for (const e of document.querySelectorAll('#kd-view :is(select, input)[id]')) {
                    if (cu.includes(e.id) || !e.offsetParent || e.disabled || e.matches(nhap)) continue;
                    const sau = e.options && (e.options[e.selectedIndex + 1] || e.options[e.selectedIndex - 1]);
                    if (e.type === 'checkbox') e.click();
                    else if (e.id === 'kd-ex-preset') thay(e, 'custom');   // để hai ô ngày hiện ra
                    else if (e.type === 'date') thay(e, `2026-11-${e.value.slice(8)}`);
                    else if (!e.options) thay(e, 'a');
                    else if (sau) thay(e, sau.value);
                    else continue;
                    return e.id;
                }
                for (const x of nut) {
                    const hien = [...document.querySelectorAll(`#kd-view ${x}`)].filter((e) => e.offsetParent);
                    if (cu.includes(x) || !hien.length) continue;
                    (hien[1] || hien[0]).click();
                    return x;
                }
                const trang = [...document.querySelectorAll('#kd-view :is([data-pt-next], [data-st-page][data-dir="1"]):not([disabled])')];
                if (cu.includes('sang trang') || !trang.length) return '';
                trang.forEach((e) => e.click());
                return 'sang trang';
            }, [da, NHAP, NUT]);
            if (!ten) return da;
            da.push(ten);
            await cho(ten === 'kd-ls-q' ? 250 : 50);   // ô tìm ở Lịch sử bán hàng đợi ngừng gõ rồi mới lọc
            await xong(q);
        }
    };
    /** Từng màn: đổi hết rồi đi, về, Làm mới, tải lại trang. Mở lại từ menu thì như lần mở đầu, trừ Phân tích khách mở bằng đường dẫn tới một khách: vẫn theo kỳ vừa xem. */
    const nhomNho = async (rong, phan, tong) => {
        const q = await mo('/them', rong);
        q.may.thay = duDong;
        for (const r of MAN_CHON.filter((_, i) => i % tong === phan)) {
            await di(q, r);
            const dau = await anh(q), doi = await doiHet(q);
            await cuon(q, 0.6);
            const roi = await anh(q), kq = await diVe(q, roi);
            await di(q, '/them');
            await di(q, r);
            const moi = r.includes('&c=') ? '' : khacAnh(dau, await anh(q));
            soDoi += doi.length;
            check(`${rong}px ${decodeURIComponent(r)}: ${doi.length ? `đổi ${doi.join(', ')} → ` : ''}Quay lại, Làm mới, F5 y như lúc rời; mở lại từ menu thì như mới`,
                (!doi.length || J(dau.dang) !== J(roi.dang) || dau.chu !== roi.chu) && !kq.length && !moi, J([kq, moi]));
        }
        await sach(q, `${rong}px, nhớ lựa chọn, khúc ${phan + 1}/${tong}`);
    };
    let soDoi = 0, soBang = 0;

    /** Dữ liệu thử ít dòng: ở đây một trang chỉ có một dòng để bảng nào cũng có trang sau. Mỗi bảng sang một trang khác nhau: hai bảng trùng tên trong một màn, hay bảng chưa đặt tên, thì lộ. */
    const nhomBang = async (rong, phan, tong) => {
        const q = await mo('/them', rong, (t) => t.route(/components\/(data|sort)-table\.js/, async (r) => {
            const tra = await r.fetch(), cu = await tra.text(), nay = cu.replace('pageSize: Math.max(1, pageSize)', 'pageSize: 1')
                .replace('pageSize: opts.pageSize || 10', 'pageSize: opts.key || (opts.pageSize || 10) <= 10 ? 1 : opts.pageSize');
            await r.fulfill({ response: tra, body: nay === cu ? 'throw new Error("không rút ngắn được trang của bảng")' : nay });
        }));
        q.may.thay = duDong;
        for (const r of MAN_CHON.filter((_, i) => i % tong === phan)) {
            await di(q, r);
            const dau = await anh(q);
            const so = await q.evaluate(() => [...document.querySelectorAll('#kd-view :is([data-pt], [data-st])')].map((e, i) => {
                const nut = () => e.querySelector(':is([data-pt-next], [data-st-page][data-dir="1"]):not([disabled])');
                if (!nut()) return 0;
                for (let n = 0; n <= i % 3; n++) nut()?.click();
                return 1;
            }).reduce((a, x) => a + x, 0));
            if (!so) continue;
            await xong(q);
            await cuon(q, 0.6);
            const roi = await anh(q), kq = await diVe(q, roi);
            await di(q, '/them');
            await di(q, r);
            const moi = khacAnh(dau, await anh(q));
            soBang += so;
            check(`${rong}px ${decodeURIComponent(r)}: ${so} bảng, mỗi bảng sang một trang khác nhau → Quay lại, Làm mới, F5 vẫn đúng trang; mở lại từ menu thì về trang đầu`, dau.chu !== roi.chu && !kq.length && !moi, J([kq, moi]));
        }
        await sach(q, `${rong}px, trang của bảng, khúc ${phan + 1}/${tong}`);
    };

    /** Từng tình huống của lịch sử: mỗi mục giữ lựa chọn của riêng nó. */
    const nhomMucNho = async (rong) => {
        const goi = [], ten = `${rong}px`, q = await mo('/', rong, (t) => t.addInitScript(() => {
            const goc = history.replaceState;
            window.__ghi = 0;   // số lần ghi lịch sử; __camGhi: Safari từ chối ghi
            history.replaceState = function ghi(...a) { window.__ghi++; if (window.__camGhi) throw new DOMException('quá 100 lần', 'SecurityError'); return goc.apply(this, a); };
        }));
        q.may.thay = (t, a) => { goi.push([t, a]); };
        const nhay = async (n) => { await q.evaluate((x) => history.go(x), n); await cho(100); await xong(q); };
        const la = async (...s) => [...await Promise.all(s.map((x) => tri(q, x))), await o(q)], TQ = ['#kd-bc-fy', '#kd-bc-channel'];

        const goc = await la(...TQ);
        await chonNam(q);
        await cuon(q, 0.4);
        const a1 = await la(...TQ);
        await di(q, '/npp');
        await di(q, '/');
        const moi = await la(...TQ);
        await T.chonO(q, '#kd-bc-channel', 'mt');
        await xong(q);
        await cuon(q, 0.7);
        const b1 = await la(...TQ), kq = [];
        await di(q, '/tet');
        for (const n of [-1, -2, 2]) { await nhay(n); kq.push(await la(...TQ)); }
        await taiLai(q);
        kq.push(await la(...TQ));
        await nhay(-2);
        kq.push(await la(...TQ));
        check(`${ten}: Tổng quan mở hai lần, lần đầu xem năm khác, lần sau xem kênh MT: Quay lại, nhảy hai bước, F5 thì mỗi mục đúng năm, kênh và chỗ của nó`,
            a1[0] !== b1[0] && a1[2] > 200 && b1[2] > 200 && J(moi) === J(goc) && J(kq) === J([b1, a1, b1, b1, a1]), J({ goc, moi, a1, b1, kq }));

        // Máy chủ chậm: chọn năm xong đã sang màn khác khi số chưa về
        await di(q, '/chitieu');
        const nam = await q.evaluate(() => [...document.getElementById('kd-tg-year').options].pop().value);
        q.may.tre = 1200;
        await q.selectOption('#kd-tg-year', nam);
        await cho(80);
        q.may.tre = 0;
        await di(q, '/tet');
        goi.length = 0;
        await lui(q);
        const hoi = goi.filter(([t]) => t === 'get_targets').map(([, a]) => Object.values(a).includes(nam));
        check(`${ten}: Chỉ tiêu chọn năm ${nam}, số chưa về đã sang màn khác: Quay lại thì xem đúng năm đó`, await tri(q, '#kd-tg-year') === nam && J(hoi) === '[true]', J([await tri(q, '#kd-tg-year'), hoi]));

        // Máy bận, bấm liền hai màn: màn giữa chưa vẽ ra thì không được nhận lựa chọn của màn trước, dù hai màn cùng có ô đó
        await di(q, '/ql-ov?k=npp');
        await T.chonO(q, '#kd-ql-period', '12');
        await xong(q);
        await q.evaluate(() => { location.hash = '#/ql-ov?k=mt'; location.hash = '#/tet'; });
        await cho(50);
        await xong(q);
        await lui(q);
        const giua = [await q.evaluate(() => location.hash), await tri(q, '#kd-ql-period')];
        await lui(q);
        check(`${ten}: Quản lý kênh NPP đang xem 12 tháng, bấm liền kênh MT rồi Tết: lùi về kênh MT thấy 3 tháng như mới mở, lùi nữa thì kênh NPP vẫn 12 tháng`,
            J(giua) === J(['#/ql-ov?k=mt', '3']) && await tri(q, '#kd-ql-period') === '12', J([giua, await tri(q, '#kd-ql-period')]));

        // Tìm không ra gì rồi xoá chữ: danh sách từ trang đầu, không nhảy lại trang đang xem lúc trước. Dữ liệu thử ít NPP: mỗi NPP chép thành bốn cho có trang 2
        q.may.thay = async (t, a, that) => { if (t !== 'overview') return undefined; const d = await that(); return { ...d, customers: [1, 2, 3, 4].flatMap((i) => d.customers.map((c) => ({ ...c, customer: `${c.customer}-${i}` }))) }; };
        await lamMoi(q);
        const trang = () => chu(q, '#kd-ql-table .kd-pager-info'), t0 = await trang();
        await T.bam(q, '#kd-ql-table [data-pt-next]');
        const t1 = await trang();
        await q.fill('#kd-ql-search', 'zzzz');
        const khong = await trang();
        await q.fill('#kd-ql-search', '');
        check(`${ten}: … sang trang 2 của danh sách, tìm không ra ai rồi xoá chữ: về trang đầu`, /^Trang 1/.test(t0) && /^Trang 2/.test(t1) && khong === null && await trang() === t0, J([t0, t1, khong, await trang()]));
        q.may.thay = () => undefined;

        await q.fill('#kd-ql-search', 'a');
        await di(q, '/lichsu?t=khach');   // đi ngay, chưa hết nửa giây chờ ghi
        await q.fill('#kd-ls-q', 'b');
        await di(q, '/theongay');
        const go = await q.evaluate(async () => {
            const e = document.getElementById('kd-dd-q');
            let truoc = performance.now(), nghi = 0;   // nghi: máy bận nên có lúc dừng lâu giữa hai phím, dừng thì được ghi một lần
            window.__ghi = 0;
            for (const x of 'npp thu nghiem so mot hai ba') {
                e.value += x;
                e.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise((ok) => { setTimeout(ok, 20); });
                const nay = performance.now();
                if (nay - truoc > 400) nghi++;
                truoc = nay;
            }
            return [e.value, window.__ghi, nghi];
        });
        await q.waitForFunction((n) => window.__ghi > n, go[1], { timeout: 5000 }).catch(() => {});
        await cho(700);
        go.push(await q.evaluate(() => window.__ghi));
        await taiLai(q);
        const conChu = [await tri(q, '#kd-dd-q')];
        await lui(q);
        conChu.push(await tri(q, '#kd-ls-q'));
        await lui(q);
        conChu.push(await tri(q, '#kd-ql-search'));
        await nhay(2);
        conChu.push(await tri(q, '#kd-dd-q'));
        check(`${ten}: gõ tìm ở Quản lý kênh, ở Lịch sử bán hàng rồi đi ngay, gõ tìm ở Theo ngày rồi F5: Quay lại, Tiến thì ba ô tìm đều còn chữ`, J(conChu) === J([go[0], 'b', 'a', go[0]]), J(conChu));
        check(`${ten}: gõ liền 28 chữ chỉ ghi lịch sử một lần, khi đã ngừng gõ (Safari chỉ cho khoảng 100 lần trong 30 giây)`, go[0] === 'npp thu nghiem so mot hai ba' && go[1] <= go[2] && go[3] === go[1] + 1, J(go));

        // Nút Quay lại của trình duyệt ngay sau phím cuối: không có cú bấm liên kết nào để kịp ghi
        await q.fill('#kd-dd-q', 'xyz');
        await lui(q);
        await tien(q);
        const xyz = [await tri(q, '#kd-dd-q')];
        await taiLai(q);
        xyz.push(await tri(q, '#kd-dd-q'));
        // Vừa gõ đã tải lại trang, trong cùng một nhịp: chưa hết nửa giây chờ ghi
        await Promise.all([q.waitForEvent('load'), q.evaluate(() => { const e = document.getElementById('kd-dd-q'); e.value = 'moi'; e.dispatchEvent(new Event('input', { bubbles: true })); location.reload(); }).catch(() => {})]);
        await xong(q);
        await q.waitForFunction(() => JSON.stringify(history.state.kdKept).includes('moi'), null, { timeout: 5000 }).catch(() => xyz.push('không vào history.state'));
        xyz.push(await tri(q, '#kd-dd-q'));
        // Điện thoại bỏ trang nằm nền mà không báo: vừa chuyển sang app khác là phải ghi ngay. Bản gửi cho lần tải lại thì dùng xong đã bỏ
        xyz.push(await q.evaluate(() => {
            const e = document.getElementById('kd-dd-q');
            e.value = 'nam nen';
            e.dispatchEvent(new Event('input', { bubbles: true }));
            Object.defineProperty(document, 'hidden', { value: true, configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.hidden;
            return [JSON.stringify(history.state.kdKept).includes('nam nen'), sessionStorage.getItem('kd_kept')];
        }));
        await di(q, '/tet');
        await di(q, '/theongay');
        xyz.push(await tri(q, '#kd-dd-q'));
        check(`${ten}: gõ xong bấm ngay Quay lại của trình duyệt rồi Tiến vẫn còn chữ, F5 cũng còn, gõ xong F5 ngay hay chuyển ngay sang app khác cũng còn; mở từ menu thì ô tìm trống`,
            J(xyz) === J(['xyz', 'xyz', 'moi', [true, null], '']), J(xyz));

        // Theo ngày: chọn một ngày, bỏ chọn, sang tháng khác
        const ngay = () => q.$$eval('#kd-dd-days .kd-active', (l) => l.map((e) => e.dataset.ddDay)), vong = async () => { await di(q, '/tet'); await lui(q); return ngay(); };
        await T.bam(q, '[data-dd-day]');
        const nn = [await ngay(), await vong()];
        await T.bam(q, '#kd-dd-days .kd-active');
        nn.push(await vong());
        await T.bam(q, '[data-dd-day]');
        await T.chonO(q, '#kd-dd-month', '2026-11');
        nn.push(await vong(), [await tri(q, '#kd-dd-month')]);
        check(`${ten}: Theo ngày chọn một ngày, đi rồi về vẫn ngày đó; bỏ chọn, hay sang tháng khác, thì về cũng không còn ngày nào được chọn`,
            nn[0].length === 1 && J(nn) === J([nn[0], nn[0], [], [], ['2026-11']]), J(nn));

        // Theo ngày ghi tháng lên địa chỉ. Bấm lại mục menu của màn đang xem thì có hai mục trùng địa chỉ: trình duyệt không báo là đã sang mục khác
        const mucNgay = async () => [await q.evaluate(() => location.hash), await ngay(), await tri(q, '#kd-dd-q')];
        await di(q, '/theongay');
        await T.bam(q, '[data-dd-day]');
        await q.fill('#kd-dd-q', 'a');
        const trung = [await mucNgay()];
        await di(q, '/theongay');
        trung.push(await mucNgay());
        for (const n of [-1, 1, -1]) { await nhay(n); trung.push(await mucNgay()); }
        check(`${ten}: Theo ngày bấm lại mục menu, hai mục lịch sử trùng địa chỉ: mục sau như mới mở, Quay lại thì còn ngày và chữ tìm của mục trước, Tiến thì lại trống`,
            trung[0][0] === trung[1][0] && trung[0][1].length === 1 && trung[0][2] === 'a' && J(trung[1].slice(1)) === J([[], '']) && J(trung) === J([0, 1, 0, 1, 0].map((i) => trung[i])), J(trung));

        // Bấm mục menu của đúng màn đang xem: mục cũ bị thay, màn hình đứng yên. Theo chuẩn thì trình duyệt xoá history.state của mục đó.
        await di(q, '/tet');
        await T.chonO(q, '#kd-tet-channel', 'mt');
        await xong(q);
        const y9 = await cuon(q, 0.5), KENH = '#kd-tet-channel';
        await q.evaluate(() => { const a = document.createElement('a'); a.href = '#/tet'; document.body.append(a); a.click(); a.remove(); });
        await cho(100);
        await q.evaluate(() => { history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')); });
        await xong(q);
        const lai = [await la(KENH)];
        await di(q, '/npp');
        await lui(q);
        lai.push(await la(KENH));
        await taiLai(q);
        lai.push(await la(KENH));
        check(`${ten}: Tết đang xem kênh MT mà bấm lại đúng đường dẫn đó: màn đứng yên; sang màn khác rồi Quay lại, F5 vẫn kênh MT, vẫn ở ${y9}px`, y9 > 200 && lai.every((x) => J(x) === J(['mt', y9])), J([y9, lai]));

        // Safari không cho ghi lịch sử nữa: lựa chọn vẫn còn trong trang
        await q.evaluate(() => { window.__camGhi = true; });
        await T.chonO(q, KENH, 'dulich');
        await di(q, '/npp');
        await q.evaluate(() => { window.__camGhi = false; });
        await lui(q);
        const cam = [await tri(q, KENH)];
        await cho(700);
        await taiLai(q);
        cam.push(await tri(q, KENH));
        check(`${ten}: trình duyệt từ chối ghi lịch sử lúc đổi kênh: Quay lại vẫn đúng kênh, ghi lại được rồi thì F5 cũng còn`, J(cam) === J(['dulich', 'dulich']), J(cam));

        // Khám phá: bộ lọc đã đổi mà chưa bấm Chạy
        await di(q, '/khampha');
        await T.chonO(q, '#kd-ex-dim', 'territory');
        await T.bam(q, '#kd-ex-run');
        await T.chonO(q, '#kd-ex-channel', 'mt');
        const kp = async () => [await tri(q, '#kd-ex-dim'), await tri(q, '#kd-ex-channel'), await q.evaluate(() => document.getElementById('kd-ex-stale').hidden), await chu(q, '#kd-ex-result')], do1 = await kp();
        await di(q, '/tet');
        await lui(q);
        const do2 = await kp();
        await taiLai(q);
        check(`${ten}: Khám phá đổi kênh mà chưa bấm Chạy: Quay lại, F5 vẫn thấy số của lần chạy trước và câu báo bộ lọc đã đổi`, J(do1.slice(0, 3)) === J(['territory', 'mt', false]) && do1[3].length > 50
            && [do2, await kp()].every((x) => J(x) === J(do1)), J([do1, do2, await kp()]));

        // Phân tích khách: bấm tên khách khác thì theo kỳ đang xem, nhưng mỗi mục vẫn nhớ khách và kỳ của nó
        await di(q, '/ql-khach?k=npp');
        const [k1, k2] = await q.evaluate(() => [...document.getElementById('kd-d-pick').options].slice(1, 3).map((x) => x.value)), KH = ['#kd-d-pick', '#kd-d-period'], xem = async () => (await la(...KH)).slice(0, 2);
        await T.chonO(q, KH[0], k1);
        await T.chonO(q, KH[1], '6');
        await di(q, `/ql-khach?k=npp&c=${encodeURIComponent(k2)}`);
        const kk = [await xem()];
        await T.chonO(q, KH[1], '3');
        await lui(q);
        kk.push(await xem());
        await tien(q);
        kk.push(await xem());
        await di(q, '/them');
        await di(q, '/ql-khach?k=npp');
        kk.push(await xem());
        check(`${ten}: Phân tích khách xem hai khách, mỗi khách một kỳ: Quay lại, Tiến đúng khách, đúng kỳ; mở từ menu thì 12 tháng`, J(kk) === J([[k2, '6'], [k1, '6'], [k2, '3'], ['', '12']]), J(kk));
        await sach(q, `${ten}, lựa chọn theo mục`);

        // Quản trị: chỉ nhớ mức quyền đang chọn và trang của danh sách; điều đang gõ về một người thì không cất vào lịch sử
        const v = await mo('/them', rong, (t) => t.addInitScript(() => { let c; Object.defineProperty(window, 'PKD_CONTEXT', { get: () => c, set: (x) => { c = { ...x, isAdmin: true }; } }); }));
        v.may.thay = (t) => (t === 'list_portal_users' ? { users: Array.from({ length: 24 }, (_, i) => ({ user: `nguoi${i}@example.com`, full_name: `Người thử ${i}`, level: 'truong_phong', level_label: 'Trưởng phòng', enabled: 1 })) } : undefined);
        await di(v, '/quan-tri');
        const muc = () => v.evaluate(() => { const s = document.getElementById('kd-adm-level'); return [s.selectedIndex, document.querySelector('#kd-view .kd-pager-info').textContent.trim().slice(0, 9)]; }), mucDau = await muc(),
            KIN = { '#kd-adm-name': 'Họ Tên Thử', '#kd-adm-mobile': '0900000009', '#kd-adm-pass': 'mat-khau-thu', '#kd-adm-email': 'thu@example.com' };
        await T.chonO(v, '#kd-adm-level', await v.evaluate(() => document.getElementById('kd-adm-level').options[1].value));
        for (const [s, x] of Object.entries(KIN)) await v.fill(s, x);
        await T.bam(v, '#kd-view [data-pt-next]');
        await cho(700);
        const mucNay = await muc(), cat = await v.evaluate(() => JSON.stringify([history.state, { ...sessionStorage }, { ...localStorage }]));
        await di(v, '/them');
        await lui(v);
        const mucVe = await muc();
        await di(v, '/them');
        await di(v, '/quan-tri');
        check(`${ten}: Quản trị nhớ mức quyền đang chọn và trang của danh sách; họ tên, số điện thoại, mật khẩu, email đang gõ không nằm trong lịch sử; mở từ menu thì như mới`,
            J(mucNay) === J([1, 'Trang 2/3']) && J(mucVe) === J(mucNay) && J(await muc()) === J(mucDau) && cat.includes('kd-adm-level') && Object.values(KIN).every((x) => !cat.includes(x)), J([mucDau, mucNay, mucVe, await muc(), cat]));
        await sach(v, `${ten}, Quản trị nhớ lựa chọn`);
    };

    const KHUC = 2, sau = [], VIEC = [
        ...KHO.flatMap((r) => Array.from({ length: KHUC }, (_, i) => ['man', async () => { sau.push(await nhomMan(r, i, KHUC)); }])),
        ...KHO.flatMap((r) => Array.from({ length: KHUC }, (_, i) => ['man', () => nhomHongHet(r, i, KHUC)])),
        ...KHO.flatMap((r) => [['cham', () => nhomCham(r)], ['giu', () => nhomGiu(r)], ['giu', () => nhomDoDang(r)], ['doc', () => nhomDoc(r)], ['chon', () => nhomChon(r)], ['quen', () => nhomChonQuen(r)], ['quen', () => nhomQuen(r)], ['doc', () => nhomBam(r)], ['giu', () => nhomTruot(r)], ['muc', () => nhomMuc(r)], ['muc', () => nhomMucNho(r)]]), ['giu', nhomVuot], ['doc', nhomO],
        ...KHO.flatMap((r) => Array.from({ length: 4 }, (_, i) => ['nho', () => nhomNho(r, i, 4)])),
        ...KHO.flatMap((r) => Array.from({ length: 2 }, (_, i) => ['bang', () => nhomBang(r, i, 2)])),
        ['the', () => nhomThe('c3717bd', 'bản 24/12/2026')], ['the', () => nhomThe('be21a8a', 'bản 26/12/2026', true)], ['the', () => nhomThe('472cf83', 'bản sáng 28/12/2026', true)], ['the', () => nhomThe('90c1b2d', 'bản tối 28/12/2026', true)],
    ].filter(([t]) => !CHON.length || CHON.includes(t));
    let i = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
        while (i < VIEC.length) { const [t, viec] = VIEC[i++]; try { await viec(); } catch (e) { check(`nhóm ${t} chạy hết`, false, e.stack); } }
    }));
    if (soDoi) check(`đã đổi ${soDoi} lựa chọn ở ${MAN_CHON.length} màn`, soDoi >= 150, `${soDoi}`);
    if (soBang) check(`đã sang trang ${soBang} bảng`, soBang >= 110, `${soBang}`);
    if (sau.length) check(`phần lớn màn đủ dài để cuộn (${sau.reduce((s, x) => s + x, 0)} lượt), ${menu} lượt bấm ở menu`, sau.reduce((s, x) => s + x, 0) >= 30 && menu > 5, J([sau, menu]));
});
