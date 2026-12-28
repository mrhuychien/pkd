// Wrapper quanh frappe.call() + helper cho whitelisted method của pkd.
// Mọi method server-side có _guard() → quyền kiểm ở server, không chỉ ẩn nút.

import * as store from './store.js';

/** Câu máy chủ nói với người dùng (frappe.throw), đã bỏ thẻ HTML. '' = không nói gì. */
function said(body) {
    const plain = (m) => new DOMParser().parseFromString(String(JSON.parse(m).message || '').replace(/<(br|\/p|\/li|\/div|\/tr)\b/gi, ' $&'), 'text/html').body.textContent;
    try {
        const text = JSON.parse(body._server_messages).map(plain).join(' ').replace(/\s+/g, ' ').trim();
        // Trang mới, máy chủ chưa khởi động lại: Frappe báo tên hàm nó chưa có, "Failed to get method for command pkd.api…".
        return /\bpkd\.api\./.test(text) ? 'Máy chủ chưa cập nhật xong. Thử lại sau ít phút.' : text.slice(0, 500);
    } catch (e) { return ''; }
}

/** Lời gọi hỏng → Error có câu người dùng hiểu được. status: mã HTTP, 0 = không tới được máy chủ. */
function failure(xhr) {
    const status = xhr?.status || 0;
    const out = status === 401 || (status === 403 && /(^|; )user_id=Guest(;|$)/.test(document.cookie));   // đăng xuất ở tab khác thì mã là 403
    const text = out ? 'Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập.'
        : status === 400 ? 'Trang mở đã lâu, máy chủ không nhận nữa. Tải lại trang rồi làm tiếp.'
        : (status < 500 && said(xhr?.responseJSON)) || {
            0: 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.',
            200: 'Máy chủ trả về nội dung không đọc được.',
            403: 'Tài khoản này không có quyền dùng phần này.',
            429: 'Gửi quá nhiều yêu cầu. Chờ một phút rồi thử lại.',
        }[status] || ([502, 503, 504].includes(status) ? `Máy chủ đang bận hoặc đang khởi động lại (mã ${status}). Thử lại sau ít phút.`
            : `Máy chủ gặp lỗi (mã ${status}). Thử lại mà vẫn lỗi thì báo quản trị.`);
    return Object.assign(new Error(text), { status });
}

let round = { open: 0, ok: 0 };   // các lời gọi của lượt vẽ màn hiện tại
/** Sắp vẽ màn: thôi tính lời gọi của lượt trước, có cái rất lâu, có cái không bao giờ có câu trả lời. */
export const newRound = () => { round = { open: 0, ok: 0 }; };
/** Còn lời gọi nào chưa có câu trả lời không. */
export const busy = () => round.open > 0;
/** Mấy lời gọi đã có số. Xong hết mà vẫn 0: cả màn chỉ có câu báo lỗi và các khung trống. */
export const answered = () => round.ok;

function call(method, args = {}) {
    const my = round;
    my.open++;
    return new Promise((resolve, reject) => {
        if (typeof window.frappe?.call !== 'function') {
            return reject(new Error('Trang chưa tải xong. Tải lại trang rồi thử lại.'));
        }
        // frappe.call của trang web chỉ gọi callback khi mã 200 và error khi 417; mã khác hay mất mạng thì im, nên nghe thẳng jqXHR.
        // statusCode, error_msg: thay hộp thoại của Frappe, vì màn tự báo lỗi ở đúng chỗ (template: nội dung nhận vào không chạy).
        window.frappe.call({ method, args, statusCode: {}, error_msg: document.createElement('template') })
            .done((r) => { my.ok++; resolve(r?.message); })
            .fail((xhr) => reject(failure(xhr)));
    }).finally(() => { my.open--; });
}

/** Báo cáo có ghép số hệ thống cũ. hist: 1 = trang này biết vẽ phần đó; tab mở từ bản trước không gửi → nhận đúng số như trước. */
const report = (method, args) => call(method, { ...args, hist: 1 });

// ─── pkd.api.* whitelisted methods ─────────────────────────────────────────
export const getOverview        = ()          => report('pkd.api.overview.get_overview');
export const getActionQueues    = (channel)   => report('pkd.api.actions.get_action_queues', { channel });
export const getRevenueBreakdown = (args)     => report('pkd.api.explore.get_revenue_breakdown', args);
export const getItemGroups      = ()          => call('pkd.api.explore.get_item_groups');

// P1
export const getNppDashboard     = ()         => report('pkd.api.channel.get_npp_dashboard');
export const getMtDashboard      = (chain)    => report('pkd.api.channel.get_mt_dashboard', { chain });
export const getTourismDashboard = ()         => report('pkd.api.channel.get_tourism_dashboard');
export const getDebtAging        = (channel)  => report('pkd.api.debt.get_debt_aging', { channel });
export const getTargets          = (nam)      => call('pkd.api.targets.get_targets', { nam });
export const saveTarget          = (data)     => call('pkd.api.targets.save_target', { data });
export const getTargetAttainment = (nam, thang) => report('pkd.api.targets.get_target_attainment', { nam, thang });

// Quản lý kênh (port từ npp.api.manager — channel-aware)
export const mgr = {
    overview:        (k, months)          => report('pkd.api.manager.overview', { channel: k, months }),
    products:        (k, months)          => report('pkd.api.manager.products', { channel: k, months }),
    skuWhiteSpace:   (k, item_code, months) => call('pkd.api.manager.sku_white_space', { channel: k, item_code, months }),
    whiteSpace:      (k, item_group, months) => call('pkd.api.manager.white_space', { channel: k, item_group, months }),
    targets:         (k, months)          => report('pkd.api.manager.targets', { channel: k, months }),
    setTarget:       (customer, amount)   => call('pkd.api.manager.set_target', { customer, amount }),
    setTargetsBulk:  (data)               => call('pkd.api.manager.set_targets_bulk', { data }),
    receivables:     (k)                  => call('pkd.api.manager.receivables', { channel: k }),
    insights:        (k)                  => call('pkd.api.manager.insights', { channel: k }),
    actionCenter:    (k)                  => report('pkd.api.manager.action_center', { channel: k }),
    slowSkus:        (k, days)            => call('pkd.api.manager.slow_skus', { channel: k, days }),
    catalogDepth:    (k, months)          => call('pkd.api.manager.catalog_depth', { channel: k, months }),
    customerList:    (k)                  => call('pkd.api.manager.customer_list', { channel: k }),
    customerDetail:  (k, customer, months) => report('pkd.api.manager.customer_detail', { channel: k, customer, months }),
    salesMatrix:     (k, fiscal_year)     => report('pkd.api.manager.sales_matrix', { channel: k, fiscal_year }),
    mtChainOutlets:  (customer, months)   => call('pkd.api.manager.mt_chain_outlets', { customer, months }),
    mtOutletDetail:  (customer, outlet, months) => call('pkd.api.manager.mt_outlet_detail', { customer, outlet, months }),
};

// Kinh doanh chung (báo cáo quản trị năm tài chính)
export const getBusinessReport   = (fiscal_year, channel) => report('pkd.api.report.get_business_report', { fiscal_year, channel });

// Giám sát & sức khoẻ kinh doanh (roster; channel null = toàn công ty)
export const getGovernance       = (channel) => report('pkd.api.governance.get_governance', { channel });

// Doanh số theo tỉnh cho bản đồ toàn quốc (chuẩn hoá 34 tỉnh mới)
export const getProvinceSales    = (fiscal_year, channel) => report('pkd.api.geo.get_province_sales', { fiscal_year, channel });

// Doanh số theo ngày trong tháng (Tổng quan) — kênh lọc tổng/bảng/khách
export const getDailySales       = (nam, thang, channel) => report('pkd.api.daily.get_daily_sales', { nam, thang, channel });

// Lịch sử bán hàng (số hệ thống cũ nối với ERPNext) — channel '' = mọi kênh; refresh = 1 → máy chủ tính lại, bỏ bản nhớ
export const history = {
    overview: (channel, refresh)      => call('pkd.api.history.get_overview', { channel, refresh }),
    matrix:   (dim, channel, refresh) => call('pkd.api.history.get_matrix', { dim, channel, refresh }),
};

// Công nợ của một khách và sổ chi tiết; danh sách mọi khách: cached.debtList. from, to: "YYYY-MM-DD", '' = không giới hạn
export const debt = {
    customer: (customer)           => call('pkd.api.congno.get_customer_debt', { customer }),
    ledger:   (customer, from, to) => call('pkd.api.congno.get_ledger', { customer, from_date: from, to_date: to }),
};

// Chính sách thanh toán NPP — danh sách cảnh báo cho kế toán
export const getNppPayment       = (nam, thang) => call('pkd.api.npp_payment.get_npp_payment', { nam, thang });

// Quản trị người dùng portal (chỉ System Manager — guard ở server)
export const admin = {
    listUsers:  ()                              => call('pkd.api.admin.list_portal_users'),
    createUser: (full_name, mobile, level, email, password) => call('pkd.api.admin.create_portal_user', { full_name, mobile, level, email, password }),
    renewQr:    (user)                          => call('pkd.api.admin.renew_qr', { user }),
    setEnabled: (user, enabled)                 => call('pkd.api.admin.set_enabled', { user, enabled }),
};

// P2
export const getDisplaySummary   = ()          => call('pkd.api.display.get_display_summary');
export const getTetDashboard     = (args)      => report('pkd.api.tet.get_tet_dashboard', args);
export const getTetBusiness      = (args)      => report('pkd.api.tet_business.get_tet_business', args);
export const getCustomerDetail   = (customer)  => report('pkd.api.customer.get_customer_detail', { customer });

// ─── Cached variants (dashboard nhịp ngày → TTL ngắn) ──────────────────────
const ensure = (...args) => { const my = round; return store.ensure(...args).then((value) => { my.ok++; return value; }); };   // còn nhớ thì cũng là đã có số
export const cached = {
    overview() { return ensure('overview', () => getOverview(), store.TTL.SHORT); },
    itemGroups() { return ensure('item_groups', () => getItemGroups(), store.TTL.LONG); },
    debtList() { return ensure('debt_list', () => call('pkd.api.congno.get_debt_list'), store.TTL.SHORT); },
};

export { call };  // escape hatch
