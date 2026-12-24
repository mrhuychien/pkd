// Thay cho frappe-web.bundle.js (máy chủ thử không dựng bundle): đúng cách gọi của frappe/website/js/website.js —
// null / undefined gửi thành chuỗi rỗng, mảng / đối tượng thành JSON, chỉ mã 200 và 417 mới gọi lại (500 thì im lặng như bản thật).
window.$ = window.$ || Object.assign(() => ({}), { extend: Object.assign });
window.frappe.call = (opts) => {
    const b = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.args || {})) b.append(k, v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    b.append('cmd', opts.method);
    return fetch('/', { method: 'POST', headers: { 'X-Frappe-CSRF-Token': window.frappe.csrf_token || '', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' }, body: b })
        .then(async (r) => {
            let d = {};
            try { d = await r.json(); } catch (e) { /* không phải JSON */ }
            if (r.status !== 200) (window.__loiApi = window.__loiApi || []).push(`${r.status} ${opts.method} ${String(d.exception || d.exc_type || '').slice(0, 200)}`);
            if (r.status === 200) opts.callback?.(d); else if (r.status === 417) opts.error?.(d);
        });
};
