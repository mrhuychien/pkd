// Thay cho frappe-web.bundle.js (máy chủ thử không dựng bundle): đúng cách gọi của frappe/website/js/website.js —
// thêm cmd và đổi mọi giá trị không phải chữ thành JSON NGAY TRONG args của người gọi, null / undefined gửi thành chuỗi rỗng; trả về như
// jqXHR. Mã 200 → callback, 417 → error(thân), 403 và 404 → hộp thoại, còn 400, 401, 500, 50x, mất mạng thì IM LẶNG; statusCode của người
// gọi thay cho cả bảng đó.
window.$ = window.$ || Object.assign(() => ({}), { extend: Object.assign });
window.__hopFrappe = [];   // chữ của từng hộp thoại mà Frappe thật sẽ bật lên
window.frappe.call = (opts) => {
    const b = new URLSearchParams(), xhr = { status: 0 }, xong = [], hong = [], hop = (chu) => window.__hopFrappe.push(chu);
    const args = opts.args = opts.args || {};
    args.cmd = opts.method;
    for (const k of Object.keys(args)) if (typeof args[k] !== 'string' && args[k] !== null) args[k] = JSON.stringify(args[k]);
    for (const [k, v] of Object.entries(args)) b.append(k, v ?? '');
    fetch('/', { method: 'POST', headers: { 'X-Frappe-CSRF-Token': window.frappe.csrf_token || '', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' }, body: b })
        .then(async (r) => { xhr.status = r.status; xhr.responseText = await r.text(); xhr.responseJSON = JSON.parse(xhr.responseText); })
        .catch(() => { /* mất mạng: status 0; thân không phải JSON: responseJSON trống */ })
        .then(() => {
            const d = xhr.responseJSON;
            if (xhr.status !== 200) (window.__loiApi = window.__loiApi || []).push(`${xhr.status} ${opts.method} ${String(d?.exception || d?.exc_type || '').slice(0, 200)}`);
            if (d?._server_messages && !opts.error_msg) hop(JSON.parse(d._server_messages).map((m) => JSON.parse(m).message).join(' '));
            (xhr.status === 200 && d ? xong : hong).forEach((f) => f(xhr.status === 200 && d ? d : xhr));
            const bang = opts.statusCode || { 200: () => opts.callback?.(d), 403: () => hop('Not permitted'), 404: () => hop('Not found'), 417: () => opts.error?.(d) };
            bang[xhr.status]?.(d);
        });
    return Object.assign(xhr, { done(f) { xong.push(f); return xhr; }, fail(f) { hong.push(f); return xhr; } });
};
