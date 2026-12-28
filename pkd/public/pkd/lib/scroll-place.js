// Chỗ cuộn của trang: mở màn khác thì từ đầu trang; Quay lại, Tiến, tải lại trang, Làm mới, đổi tham số thì vẫn ở chỗ đang xem.
//
// Màn vẽ lại từ khung chờ nên trình duyệt không tự lo được: mở màn mới thì nó để nguyên chỗ cuộn của màn vừa rời; quay lại thì nó trả chỗ cũ lúc
// trang còn ngắn nên lại tụt về đầu. Ở đây mỗi mục lịch sử có một số (history.state.kdPlace), chỗ cuộn cất theo số đó, lựa chọn của
// người xem cũng vậy (lib/kept.js). Về chỗ cũ thì giữ sẵn chiều cao của trang tới khi tải xong, và khối đang đọc đứng yên trên màn hình dù các khối phía
// trên nó tới trước hay tới sau.

import * as api from './api.js';
import { carry, unlike } from './kept.js';

// EDGE: thanh đầu trang, thanh menu dưới (cả phần chừa ở đáy iPhone) che nhiều nhất chừng này; trang nhích ít hơn thế thì chưa phải là sang đọc chỗ khác
const KEY = 'kd_places', EDGE = 100;
const places = load();   // số của mục → now() khi rời nó; cất vào sessionStorage để tải lại trang vẫn còn
let id = null, count = 0;
let shown = null;        // số của mục đã vẽ ra màn hình
let lent = null;         // mục mới đang mang tạm các lựa chọn của mục trước (take)
let hold = null;         // lần về chỗ cũ của màn đang xem: {y: chỗ phải về, picks, mark: ô chọn, khối đang đọc lúc ở chỗ đó, got: chỗ về tới được, owed: đã
                         // tải xong mà vẫn chưa đúng chỗ, hay khối đó hỏng, tapped: mark là khối vừa bấm}
let repeat = 0;          // khung hình kế của goAgain(), 0: trang đã dừng
let moved = 0;           // lúc trang cuộn gần nhất
let glide = 0;           // như trên, tính tới lúc đổi mục lịch sử: sau đó trình duyệt tự trả chỗ cuộn, không phải người xem cuộn

// Vừa tải lại trang mà có chỗ đã cất: ở đây tự về. Trình duyệt mà cũng về thì nó đè lên bằng chỗ của trang trước đó, có khi là một trang báo lỗi ngắn.
if (places.has(history.state?.kdPlace) && document.readyState !== 'complete') {
    history.scrollRestoration = 'manual';
    window.addEventListener('load', () => setTimeout(() => { history.scrollRestoration = 'auto'; }));
}

function load() {
    try { return new Map(JSON.parse(sessionStorage.getItem(KEY) || '[]')); } catch { return new Map(); }
}

const topOf = (e) => e.getBoundingClientRect().top;
const inSight = (e) => topOf(e) + e.offsetHeight > EDGE && topOf(e) < window.innerHeight - EDGE;
const whole = (e) => topOf(e) >= EDGE && topOf(e) + e.offsetHeight <= window.innerHeight - EDGE;
const waiting = (e) => [...e.querySelectorAll('.kd-skeleton')].some((x) => x.offsetHeight);
/** Tab mở từ trước lần cập nhật giữ lib/api.js cũ, chưa có busy. Bản đồ tải tệp riêng nên phải nhìn cả khung chờ. */
const loading = () => api.busy?.() || waiting(document.getElementById('kd-view'));
/** Các ô chọn năm, kỳ, kênh… */
const fields = () => [...document.querySelectorAll('#kd-view select[id], #kd-view input[type="date"][id]')];
const ready = (e) => e.offsetHeight && (!e.options || e.options.length > 1);   // mới có một lựa chọn là danh sách chưa về
/** Những ô quyết định số của khối đang đọc (chưa đọc khối nào thì của các khối đang thấy): [[id, giá trị, cách đầu trang bao xa]]. data-drives: ô chỉ đổi các
 *  khối này, không ghi là đổi cả màn. was: các ô đang nhớ, số của khối đó chưa về thì người xem chưa thấy gì khác nên vẫn nhớ như thế. */
function picksFor(mark, was = []) {
    const at = mark && document.querySelector(`#kd-view [id="${mark[0]}"]`), seen = at && !waiting(at);
    const drives = (to) => !to || (at ? at.closest(to) || at.querySelector(to) : [...document.querySelectorAll(to)].some(inSight));
    return fields().filter((e) => drives(e.dataset.drives))
        .map((e) => (!seen && was.find(([key]) => key === e.id)) || (ready(e) && [e.id, e.value, Math.round(topOf(e) + window.scrollY)])).filter(Boolean);
}
/** Ô đầu tiên khác với lúc ở chỗ đó, tức là màn quên nó khi vẽ lại: [ô, lúc đó cách đầu trang bao xa]. */
function lost(picks) {
    for (const e of fields().filter(ready)) {
        const was = picks.find(([key]) => key === e.id);
        if (was && was[1] !== e.value) return [e, was[2]];
    }
    return null;
}
const errors = () => [...document.querySelectorAll('#kd-view .kd-error')].filter((x) => x.offsetHeight);
/** Chính khối đó hỏng; khối con của nó hỏng thì vẫn còn số để đọc. */
const broken = (key) => errors().some((x) => x.closest('[id]').id === key);
/** [id của khối, nó cách mép trên màn hình bao xa, lúc đó nó đang báo lỗi hay cả màn không có số nào] */
const markOf = (e) => [e.id, topOf(e), broken(e.id) || (!api.busy?.() && api.answered?.() === 0)];
/** Khối đang đọc: phần tử có id, đã có số hay đã báo lỗi, nằm sát phía trên giữa màn hình; đang ở phần giới thiệu đầu trang thì là cả trang. Còn đang tải mà
 *  trong màn hình chưa có khối nào như thế thì chưa đọc gì. */
function markNow() {
    const all = [...document.querySelectorAll('#kd-view, #kd-view [id]')].reverse(), read = (x) => x.offsetHeight && topOf(x) < window.innerHeight / 2 && !waiting(x);
    const e = all.find(read);
    return e && (!loading() || all.some((x) => inSight(x) && read(x))) ? markOf(e) : null;
}
/** Cuộn thêm `by` px thì khối đó ở đâu. */
const shift = (mark, by) => mark && [mark[0], mark[1] - by, mark[2]];
/** [chỗ đang xem, các ô chọn, khối đang đọc ở chỗ đó] */
function now() {
    const y = Math.round(window.scrollY), by = hold ? y - hold.got : NaN;
    // Đang tải, hay báo lỗi, thì trang ngắn nên chưa về tới nơi: người xem chưa cuộn đi đâu thì chỗ của họ vẫn là chỗ phải về.
    if (Math.abs(by) <= EDGE) return [hold.y + by, hold.picks, shift(hold.mark, by)];
    const mark = markNow();
    return [y, picksFor(mark, hold?.picks), mark];
}
/** Bấm Thử lại ở một khối: còn chỗ đọc dở chưa về được không. Đã cuộn đi chỗ khác rồi mới bấm thì thôi nhớ chỗ đó. */
export function away() {
    if (hold?.owed !== undefined && Math.abs(window.scrollY - hold.got) > EDGE) hold = null;
    return !!hold?.owed;
}

function keep() {
    if (!id || id !== shown) return;   // máy bận, bấm liền hai màn: màn giữa chưa kịp vẽ, trang còn đứng ở chỗ của màn trước
    const at = now();
    places.delete(id);   // mục vừa dùng xuống cuối sổ: đầy thì bỏ mục lâu không dùng nhất
    places.set(id, at);
    if (places.size > 100) places.delete(places.keys().next().value);
}

/** Nhận mục lịch sử hiện tại. Mục vừa mở chưa có số. */
function take() {
    if (lent && lent !== shown) carry(lent);   // máy bận, bấm liền hai màn: màn giữa chưa vẽ ra thì chưa ai chọn gì ở đó
    const before = id;
    id = history.state?.kdPlace;
    if (id) return;
    id = `${Date.now().toString(36)}.${++count}`;
    try { history.replaceState({ ...history.state, kdPlace: id }, ''); } catch { /* Safari: quá 100 lần trong 30 giây */ }
    // Bấm một liên kết trỏ tới chính địa chỉ đang xem thì mục cũ bị thay mà màn hình vẫn y nguyên: các lựa chọn đang thấy là của mục này. Lúc này chưa
    // biết có phải thế không, cứ mang theo; enter() vẽ mới thì bỏ.
    carry(id, before);
    lent = id;
}

// popstate tới trước khi trình duyệt đổi chỗ cuộn: lúc này vẫn đọc được chỗ của màn vừa rời.
window.addEventListener('popstate', () => {
    glide = moved;
    keep();
    take();
    setTimeout(() => { if (!differs()) shown = id; });   // hai mục liền nhau trùng địa chỉ thì không có lượt vẽ nào
});
/** Mục vừa tới đã từng xem, lúc đó chọn khác với mục trên màn hình. */
const differs = () => places.has(id) && unlike(shown);
/** Như trên mà mục đó vẫn chưa vẽ ra: hai mục trùng địa chỉ, phải vẽ lại. */
export const stale = () => id !== shown && differs();

window.addEventListener('scroll', () => { moved = Date.now(); }, { passive: true });

function store() {
    try { sessionStorage.setItem(KEY, JSON.stringify([...places, [id, now()]])); } catch { /* bị chặn: chỉ mất chỗ khi tải lại trang */ }
}
window.addEventListener('pagehide', store);
document.addEventListener('visibilitychange', () => { if (document.hidden) store(); });   // điện thoại bỏ trang nằm nền mà không báo

/** Tải xong mà còn thiếu, người xem lại đã sang thẻ khác, chọn khách khác: số mới là chuyện khác, thôi nhớ chỗ đọc dở. */
const moveOn = (e) => { if (hold && hold.owed !== undefined && e.target.closest?.('#kd-view') && !e.target.closest('.kd-retry')) hold = null; };
/** Còn đang tải mà bấm mở một phần ngay trong trang: chỗ vừa bấm đứng yên, phần mở ra đẩy khối đọc dở xuống thì trang không đi theo khối đó. Chạm vào ô xám,
 *  vào câu báo lỗi thì có gì để mở đâu. */
const tap = (e) => {
    const b = hold && hold.owed === undefined && e.target.closest?.('#kd-view [id]'), y = window.scrollY;
    if (!b || e.target.closest('.kd-retry') || ((waiting(b) || b.querySelector('.kd-error')) && !e.target.closest('a, button, select, input, summary, label, tr'))) return;
    const mark = markOf(b);
    Object.assign(hold, { y, got: y, mark, picks: picksFor(mark, hold.picks), tapped: true });
};
document.addEventListener('click', (e) => { if (e.target.closest?.('button')) moveOn(e); tap(e); }, true);
document.addEventListener('change', (e) => {
    moveOn(e);
    const was = hold?.picks.find(([key]) => key === e.target.id);
    if (was) was[1] = e.target.value;   // đang chờ mà người xem tự đổi: không phải màn quên
}, true);

/** Đưa khối đang đọc về đúng chỗ của nó trên màn hình: phần phía trên nay dài ngắn khác lúc đó (còn đang tải, có khối hỏng, ô chọn của nó về mặc định,
 *  bảng mở thêm đã thu lại). Trả về: khối đó còn không. */
function toMark(mark) {
    const e = mark && document.getElementById(mark[0]);
    if (!e?.offsetHeight) return false;
    const by = topOf(e) - mark[1];
    if (Math.abs(by) >= 1) window.scrollBy(0, by);   // đang đúng chỗ thì không gọi, kẻo ngắt cú vuốt của người xem
    return true;
}
/** Tải xong: về khối đang đọc. Khối đó vừa hỏng, nay trống không, hay cả màn chỉ còn câu báo lỗi (some: không) và các khung trống, thì đưa câu báo gần nhất
 *  và nút của nó vào màn hình (stand: thôi, để nguyên). Đã hỏng từ lúc ở chỗ đó thì câu báo ấy họ đọc rồi. Trả về: khối đó còn không. */
function settle(y, mark, some, stand) {
    const bad = errors();
    if (mark && (mark[2] || (some && !broken(mark[0]))) && toMark(mark)) return true;
    if (!bad.length) window.scrollTo(0, y);
    else if (!stand && !bad.some(whole)) {
        const off = (x) => topOf(x) + x.offsetHeight / 2 - window.innerHeight / 2;   // tới giữa màn hình
        window.scrollBy(0, off([...bad].sort((a, b) => Math.abs(off(a)) - Math.abs(off(b)))[0]));
    }
    return false;
}

/** Màn vừa rời đang trượt êm tới một khối (scrollIntoView smooth) thì trình duyệt còn đẩy thêm một bước: khung hình sau cuộn lại. gliding: trang còn trôi
 *  theo đà (vuốt mạnh rồi bấm Quay lại), cuộn lại một lần không dừng được, phải khoá cuộn chừng 0,1 giây. Thanh cuộn chiếm chỗ (máy dùng chuột): khoá thì
 *  trang giật ngang, mà máy đó không có đà, nên chỉ cuộn lại. */
function goAgain(go, gliding) {
    const root = document.documentElement;
    let end = 0;
    if (gliding && root.clientWidth === window.innerWidth) root.style.overflow = 'hidden';
    const step = () => {
        go();
        end = end || Date.now() + (gliding ? 120 : 0);   // tính từ khung hình đầu: lượt vẽ màn có khi lâu hơn chừng đó
        repeat = Date.now() < end ? requestAnimationFrame(step) : 0;
        if (!repeat) root.style.overflow = '';
    };
    repeat = requestAnimationFrame(step);
}

/**
 * Gọi ngay trước khi vẽ màn. same: vẫn đường dẫn đang xem. again: vẽ lại đúng mục đang xem (Làm mới, Thử lại). block: chỉ một khối tải lại, trang đứng
 * yên ở nút vừa bấm, khối đó xong mới về chỗ đọc dở. own: màn tự giữ chỗ của nó trong history.state[own], ở đây chỉ đưa về đầu trang khi mới mở.
 * Trả về hàm để gọi khi màn vẽ xong.
 */
export function enter({ same, again, block, own } = {}) {
    const view = document.getElementById('kd-view'), current = now(), here = [Math.round(window.scrollY), [], markNow()];
    if (!id || history.state?.kdPlace !== id) { keep(); take(); }
    if (lent === id && !again) carry(id);
    lent = null;
    const loaded = !shown;
    shown = id;
    const seen = places.has(id) && !again, mine = own && (seen || same || history.state?.[own]);
    // Vẽ lại thì về chỗ đọc dở, dù trang đang ngắn vì tải hỏng. Đổi tham số thì đứng yên ở chỗ đang thấy; bấm lại mục menu của màn đang xem (địa
    // chỉ không kèm gì) là mở lại từ đầu.
    const stay = same && location.hash.includes('?');
    const [y, picks, mark] = mine ? [0] : seen ? places.get(id) : again ? current : stay ? here : [0], at = block ? here[0] : y;
    const pressed = block || (stay && !seen && !again);   // vừa bấm một nút trong màn: đang tải thì để yên nút đó, xong mới đi theo khối đang đọc
    // Màn tự giữ chỗ thì chỉ kéo lại khi đang dừng đà, về chỗ nó đã cất, khi trang đã đủ dài (nó vẽ xong là tự về đó).
    let top = mine ? history.state?.[own]?.y : at;
    const go = () => { if (!mine || top <= document.documentElement.scrollHeight - window.innerHeight) window.scrollTo(0, top); };
    const release = () => { view.style.minHeight = ''; view.classList.remove('kd-hold'); };
    hold = null;
    cancelAnimationFrame(repeat);
    repeat = 0;
    document.documentElement.style.overflow = '';
    release();
    if (y || at) {
        view.style.minHeight = `calc(${Math.max(y, at)}px + 100vh)`;   // vh: đang chờ mà xoay điện thoại thì vẫn đủ dài
        view.classList.add('kd-hold');
    }
    if (!mine) go();
    const gliding = Date.now() - (again ? moved : glide) < 150;
    if (gliding || !(mine || loaded)) goAgain(go, gliding);   // trang vừa tải thì chưa có màn nào để mà trôi, máy bận còn kéo ngược người đã tự cuộn
    if (!y && !at) return () => {};
    const my = hold = { y, got: at, picks, mark };
    let drawn = false, left = false, calm = true;
    // Đang tải mà người xem tự cuộn thì chỗ phải về dời theo; cuộn hẳn đi (left) thì khối đang thấy là khối đang đọc. Trước mắt còn trống trơn, hay màn vừa
    // vẽ thêm (calm: không) mà họ không cuộn, thì vẫn nhắm khối cũ, vẫn nhớ ô chọn của nó.
    const follow = () => {
        if (my !== hold || my.owed !== undefined) { watch.disconnect(); return; }
        if (repeat) return;
        // Trang vừa ngắn lại (một khối hỏng, ẩn đi) thì trình duyệt kéo chỗ cuộn lên theo cuối trang: đó không phải là người xem cuộn.
        const end = document.documentElement.scrollHeight - window.innerHeight, by = Math.min(window.scrollY, end) - Math.min(my.got, end);
        Object.assign(my, { y: my.y + by, mark: shift(my.mark, by), tapped: my.tapped && !by });
        left = left || Math.abs(my.y - y) > EDGE;
        const gone = lost(my.picks);
        if (!gone && (left || my.tapped || !pressed)) toMark(my.mark);
        if (left && (by || (calm && !gone)) && !my.tapped && [...view.children].some(inSight)) {
            const next = markNow();
            Object.assign(my, { y: window.scrollY, picks: picksFor(next, my.picks), mark: next });
        }
        top = my.got = window.scrollY;
    };
    const watch = new MutationObserver(() => { calm = false; follow(); });   // khối nào vừa vẽ xong thì chỉnh ngay, trước khi nó hiện ra
    watch.observe(view, { childList: true, subtree: true });
    // Màn quên ô chọn khi vẽ lại thì chỗ cũ nay là số của năm khác, kênh khác: đưa tới ô đó. Ô ở ngay đầu trang thì về đầu.
    const atTop = (gone) => gone[1] < window.innerHeight - EDGE;
    (async () => {
        // Có màn vẽ xong khung rồi mới tải tiếp từng khối: chờ tới khi không còn lời gọi nào, khung chờ nào trong 0,3 giây. Màn đã vẽ, hay chỉ còn đợi tệp
        // bên ngoài (thư viện biểu đồ), thì chờ một phút thôi, vì có thứ không bao giờ về. Đã rõ là phải về đầu trang thì không chờ nữa, đừng để người
        // xem đọc nhầm số.
        let gone = null;
        for (let quiet = 0, n = 0; quiet < 3 && n < 600;) {
            await new Promise((ok) => { setTimeout(ok, 100); });
            if (my !== hold) return;
            follow();
            calm = true;
            if (drawn || !api.busy?.()) n++;
            gone = lost(my.picks);
            quiet = (drawn && !loading()) || (gone && atTop(gone) && !inSight(gone[0])) ? quiet + 1 : 0;
        }
        const some = api.answered?.() !== 0, far = gone && !inSight(gone[0]);
        release();   // đọc hết ở trên trước: buông ra lúc số chưa về thì trang ngắn lại, chỗ cuộn đổi theo
        hold = null;
        const stays = left && some && !gone;   // người xem đã tự cuộn đi mà vẫn có số để đọc
        if (!stays && gone) {
            if (far) window.scrollTo(0, atTop(gone) ? 0 : topOf(gone[0]) + window.scrollY - window.innerHeight / 3);
        } else if (!stays) {
            const found = settle(my.y, my.mark, some, block), off = Math.abs(window.scrollY - my.y) > 1;
            // Còn thiếu thì nhớ tiếp chỗ này và khối này: Thử lại, Làm mới, đi rồi về là tìm lại.
            if (off || view.querySelector('.kd-error')) hold = Object.assign(my, { got: window.scrollY, owed: off || !found });
        }
        top = window.scrollY;   // máy bận, khung hình của goAgain() tới sau lúc này: nhắc lại chỗ này, không phải chỗ lúc còn chờ
    })();
    return () => { drawn = true; };
}
