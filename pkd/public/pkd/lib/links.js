// Đường dẫn tới trang một khách, đặt thẳng vào href="…" được.
// File riêng: trang mở từ bản trước giữ các file chung cũ, view mới đòi thêm tên ở đó thì màn không mở được.

import { escapeHtml } from './format.js';

export const customerHref = (customer) => `#/khach/${encodeURIComponent(customer)}`;

/** route của máy chủ là "/khach/<mã>", mã chưa mã hoá: để nguyên thì mã có dấu "?" bị cắt từ đó, có "%20" bị đọc thành dấu cách. */
export const routeHref = (route) => (String(route || '').startsWith('/khach/') ? customerHref(route.slice(7)) : `#${escapeHtml(route || '')}`);
