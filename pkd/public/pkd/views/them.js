import { html } from '../lib/dom.js';
import { banner } from '../components/banner.js';

export async function render({ container }) {
    const items = [
        ['#/lichsu', '🕰', 'Lịch sử bán hàng', 'Doanh số các năm, mùa Tết, khách, sản phẩm, tỉnh — số hệ thống cũ nối với ERPNext'],
        ['#/ql-ov?k=npp', '🛠', 'Quản lý kênh', 'Bộ phân tích sâu NPP · MT · Du lịch (tổng quan, sản phẩm, mục tiêu, công nợ...)'],
        ['#/npp-tt', '💳', 'Thanh toán NPP', 'Cảnh báo NPP quá hạn thanh toán + tác động thưởng 2% — kế toán xử lý'],
        ['#/khampha', '🔍', 'Khám phá', 'Bóc tách doanh số/sản lượng linh hoạt + tải CSV'],
        ['#/chitieu', '🎯', 'Chỉ tiêu', 'Chỉ tiêu 12 tháng của từng kênh, nhập ngay tại đây'],
        ['#/trungbay', '🎁', 'Trưng bày', 'Tiến độ và ngân sách các chương trình trưng bày'],
        ['#/tet', '🧧', 'Tết', 'Doanh số hàng Tết theo kênh, khách, sản phẩm; so với cùng mốc mùa trước'],
    ];
    // Chỉ Administrator thấy mục quản trị (server vẫn guard mọi method).
    if (window.PKD_CONTEXT?.isAdmin) {
        items.push(['#/quan-tri', '👤', 'Quản trị người dùng',
            'Tạo tài khoản Trưởng phòng / Quản lý kênh kèm mã QR đăng nhập; chỉ vào được cổng này']);
    }
    container.innerHTML = html`
        ${banner({ title: 'Thêm', subtitle: 'Các chuyên đề khác' })}
        <div class="kd-menu-list">
            ${items.map(([h, e, t, d]) => html`
                <a class="kd-menu-item" href="${h}">
                    <span class="kd-menu-emoji">${e}</span>
                    <span>
                        <div class="kd-font-bold">${t}</div>
                        <div class="kd-text-sm kd-text-muted">${d}</div>
                    </span>
                </a>`).join('')}
        </div>`;
    // Shell cũ (tab mở trước deploy) không có route /ql-* → dùng full-load URL.
    if (!window.PKD?.build) {
        const a = container.querySelector('a[href="#/ql-ov?k=npp"]');
        if (a) a.href = `/kd?r=${Date.now()}#/ql-ov?k=npp`;
    }
}
