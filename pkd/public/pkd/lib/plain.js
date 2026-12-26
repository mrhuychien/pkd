// Chữ đưa về một dạng để tìm.
// File riêng: trang mở từ bản trước giữ các file chung cũ, view mới đòi thêm tên ở đó thì màn không mở được.

/** Bỏ dấu, chữ thường, nhiều khoảng trắng coi như một: "da nang" khớp "Đà Nẵng". */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
    .replace(/\s+/g, ' ').trim();
