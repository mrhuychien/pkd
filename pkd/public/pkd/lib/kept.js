// Lựa chọn của người xem ở từng màn: năm, kênh, kỳ, ngày đang xem, chữ đang tìm, trang của bảng. Cất theo mục lịch sử, trong history.state.kdKept của
// đúng mục đó: Quay lại, Tiến, Làm mới, tải lại trang thì còn nguyên như lúc rời đi; mở từ menu là mục mới, chưa có gì.
//
// Tệp này không nhập gì của tệp khác: tab mở từ trước lần cập nhật giữ các mô-đun cũ mà vẫn xin tệp này khi mở một màn.

const WAIT = 500;         // Safari chỉ cho ghi lịch sử chừng 100 lần trong 30 giây: gõ từng chữ, lật trang liên tiếp thì gộp thành một lần ghi
const KEY = 'kd_kept';
const entries = load();   // số của mục (history.state.kdPlace, lib/scroll-place.js đặt) → {tên: giá trị}. Đây là bản đang dùng, history.state chép theo sau
let timer = 0;            // lần chép sắp tới; 0: không còn gì phải chép

function load() {
    try { return new Map(JSON.parse(sessionStorage.getItem(KEY) || '[]')); } catch { return new Map(); }
}

const place = () => history.state?.kdPlace;

function put(id, all) {
    entries.delete(id);   // mục vừa dùng xuống cuối sổ: đầy thì bỏ mục lâu không dùng nhất, history.state của mục đó vẫn còn
    entries.set(id, all);
    if (entries.size > 100) entries.delete(entries.keys().next().value);
}

/** Các lựa chọn của mục lịch sử đang xem. */
function here() {
    const id = place();
    if (!id) return {};   // Safari vừa từ chối ghi số của mục này: thôi không nhớ
    if (!entries.has(id)) put(id, { ...history.state.kdKept });
    return entries.get(id);
}

function save() {
    clearTimeout(timer);
    timer = 0;
    const all = entries.get(place());
    if (!all || JSON.stringify(all) === JSON.stringify(history.state.kdKept || {})) return;
    try { history.replaceState({ ...history.state, kdKept: all }, ''); } catch { /* quá 100 lần trong 30 giây: còn bản ở `entries` */ }
}
function saveSoon() {
    clearTimeout(timer);
    timer = setTimeout(save, WAIT);
}
// Chép nốt trước khi rời đi: bấm một liên kết, ẩn trang. Bấm nút Quay lại của trình duyệt thì không có gì báo trước: khi nào về lại mục đó thì chép.
const saveNow = () => { if (timer) save(); };
document.addEventListener('click', (e) => { if (e.target.closest?.('a[href]')) saveNow(); }, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
window.addEventListener('popstate', saveSoon);
// Trang đang đóng, đang tải lại thì trình duyệt không nhận thay đổi của history.state nữa: gửi qua sessionStorage cho lần tải sau. Trang đã hiện ra thì chép
// vào history.state rồi bỏ bản gửi đi, kẻo nhân đôi thẻ, hay trang bị sập, thì lần tải đó lại nhận một bản cũ.
window.addEventListener('pagehide', () => { try { sessionStorage.setItem(KEY, JSON.stringify([...entries])); } catch { /* bị chặn: chỉ mất lựa chọn của nửa giây cuối */ } });
window.addEventListener('pageshow', () => { saveSoon(); try { sessionStorage.removeItem(KEY); } catch { /* bị chặn thì cũng chưa cất gì */ } });

/** Người xem đã chọn gì ở mục lịch sử này; chưa chọn (vừa mở từ menu) thì undefined. */
export const kept = (name) => here()[name];

/** Nhớ một lựa chọn của mục lịch sử đang xem; undefined: quên đi. Gọi theo từng phím gõ cũng được. */
export function remember(name, value) {
    const all = here();
    if (JSON.stringify(all[name]) === JSON.stringify(value)) return;
    if (value === undefined) delete all[name];
    else all[name] = value;
    saveSoon();
}

/** Các ô của màn (chọn, ngày, chữ tìm), theo id: đặt lại như lúc rời mục lịch sử này; từ đây người xem đổi thì nhớ. Gọi khi vừa dựng khung màn, trước lần
 *  tải đầu. Mã tự đổi một ô thay người xem thì phải bắn sự kiện change ở ô đó. */
export function keepFields(...ids) {
    ids.forEach((id) => {
        const e = document.getElementById(id), [was, text] = kept(id) || [], has = () => [...e.options].some((o) => o.value === was);
        if (was !== undefined) {
            // Danh sách của ô còn phải tải thì thêm tạm mục đó. Danh sách có sẵn mà nay không còn mục đó thì thôi, để mặc định.
            if (e.options?.length < 2 && !has()) e.add(new Option(text, was));
            if (!e.options || has()) e.value = was;
        }
        ['input', 'change'].forEach((type) => e.addEventListener(type, () => remember(id, [e.value, e.selectedOptions?.[0]?.text])));
    });
}

/** Bảng lần trước để ở trang nào, sắp theo cột nào. key: [tên bảng, không trùng trong màn; ...bảng đang hiện gì: năm, kênh, chữ tìm]. Dựng lại mà vẫn hiện
 *  đúng thứ đó thì was là thứ đã save(); hiện thứ khác thì quên, bắt đầu như mới. */
export function keptTable([name, ...what]) {
    const of = JSON.stringify(what), last = kept(`table:${name}`);
    if (last?.[0] !== of) forgetTable(name);
    return { was: last?.[0] === of ? last[1] : undefined, save: (now) => remember(`table:${name}`, [of, now]) };
}
/** Bảng nay không có dòng nào (tìm không ra gì): khi có lại thì từ trang đầu. */
export const forgetTable = (name) => remember(`table:${name}`, undefined);

/** lib/scroll-place.js gọi khi có mục mới `to`: nhận các lựa chọn của mục `from`, không có `from` thì bắt đầu trống. */
export function carry(to, from) {
    put(to, { ...entries.get(from) });
    saveSoon();
}
/** Mục đang xem có lựa chọn khác với mục `id`. */
export const unlike = (id) => JSON.stringify(here()) !== JSON.stringify(entries.get(id) || {});
