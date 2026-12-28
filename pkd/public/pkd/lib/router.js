// Hash-based router with named routes, params, and query string support.
// Routes match the form: '/path/:param/...' against location.hash.

import * as api from './api.js';
import { decodePart, parseQuery } from './format.js';
import { enter, stale } from './scroll-place.js';

const routes = [];     // { regex: RegExp, paramNames: string[], handler, own: tên phần history.state mà màn tự giữ chỗ cuộn (lib/scroll-place.js) }
let currentPath = null;
let onBeforeNavigate = null;

function compile(pattern) {
    const paramNames = [];
    const regexStr = pattern
        .replace(/\//g, '\\/')
        .replace(/:([^/]+)/g, (_, name) => { paramNames.push(name); return '(.+)'; });   // mã khách có thể có "/": "Cửa hàng A/B"
    return { regex: new RegExp(`^${regexStr}$`), paramNames };
}

export function add(pattern, handler, own = '') {
    const { regex, paramNames } = compile(pattern);
    routes.push({ regex, paramNames, handler, own });
}

export function setBeforeNavigate(fn) {
    onBeforeNavigate = fn;
}

export function navigate(path, replace = false) {
    const target = path.startsWith('#') ? path : `#${path}`;
    if (replace) location.replace(target);
    else location.hash = target.slice(1);
}

function parseHash() {
    const raw = location.hash.slice(1) || '/';
    const [path, qs = ''] = raw.split('?');
    return { path: path || '/', query: parseQuery(qs) };
}

async function dispatch(again = false) {
    const { path, query } = parseHash();
    const same = path === currentPath;
    currentPath = path;

    for (const { regex, paramNames, handler, own } of routes) {
        const m = path.match(regex);
        if (!m) continue;
        const params = {};
        paramNames.forEach((name, i) => { params[name] = decodePart(m[i + 1]); });
        if (onBeforeNavigate) {
            try { await onBeforeNavigate({ path, params, query }); } catch (e) { console.error(e); }
        }
        const drawn = enter({ same, again, own });
        api.newRound?.();
        try {
            await handler({ path, params, query });
        } catch (err) {
            console.error('Route handler error:', err);
        }
        drawn();
        return;
    }
    // No match → nhiều khả năng shell đang chạy BẢN CŨ (route mới thêm sau khi
    // trang được tải — deploy giữa phiên). Reload 1 lần để nạp shell mới; nếu
    // sau reload vẫn không match (route thật sự không tồn tại) → về '/'.
    const flag = 'kd_reload:' + path;
    try {
        if (!sessionStorage.getItem(flag)) {
            sessionStorage.setItem(flag, '1');
            enter({ same, again });   // màn mới: tải lại xong thì mở từ đầu trang
            location.reload();
            return;
        }
        sessionStorage.removeItem(flag);
    } catch (e) { /* sessionStorage bị chặn → bỏ qua */ }
    navigate('/', true);
}

export function start() {
    window.addEventListener('hashchange', () => dispatch());
    // Theo ngày, Lịch sử bán hàng ghi tháng, tab lên địa chỉ: bấm lại mục menu của màn đang xem thì có hai mục lịch sử trùng địa chỉ, mà lựa chọn khác nhau.
    window.addEventListener('popstate', () => setTimeout(() => { if (stale()) dispatch(); }, 50));
    // MỘT lần: script module chạy khi readyState = 'interactive', rồi DOMContentLoaded mới bắn — nghe cả hai thì màn đầu dựng hai
    // lần (gọi mọi API hai lần, có lúc biểu đồ nằm lại trên canvas đã bị thay).
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => dispatch(), { once: true });
    else dispatch();
}

/** Re-dispatch route hiện tại (dùng cho nút Làm mới, Thử lại). */
export function reload() {
    return dispatch(true);
}

export function currentRoute() { return parseHash(); }
