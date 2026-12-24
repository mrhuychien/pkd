// Wrapper quanh frappe.call() + helper cho whitelisted method của pkd.
// Mọi method server-side có _guard() → quyền kiểm ở server, không chỉ ẩn nút.

import * as store from './store.js';

function call(method, args = {}) {
    return new Promise((resolve, reject) => {
        if (typeof window.frappe?.call !== 'function') {
            return reject(new Error('Frappe API không khả dụng — bạn đã đăng nhập chưa?'));
        }
        window.frappe.call({
            method,
            args,
            callback: (r) => resolve(r?.message),
            error: (xhr) => {
                const msg = xhr?.responseJSON?.exc || xhr?.statusText || 'API error';
                reject(new Error(String(msg).slice(0, 500)));
            },
        });
    });
}

/** Báo cáo có ghép số hệ thống cũ. hist: 1 = trang này biết vẽ phần đó; tab mở từ bản trước không gửi → nhận đúng số như trước. */
const report = (method, args) => call(method, { ...args, hist: 1 });

// ─── Standard CRUD (đọc list phục vụ filter Khám phá / Chỉ tiêu) ────────────
export const list = (doctype, opts = {}) => call('frappe.client.get_list', {
    doctype,
    fields:            opts.fields || ['name'],
    filters:           opts.filters || [],
    order_by:          opts.order_by || 'name asc',
    limit_page_length: opts.limit ?? 0,
    limit_start:       opts.start ?? 0,
});

// ─── pkd.api.* whitelisted methods ─────────────────────────────────────────
export const getOverview        = ()          => report('pkd.api.overview.get_overview');
export const getActionQueues    = (channel)   => report('pkd.api.actions.get_action_queues', { channel });
export const getRevenueBreakdown = (args)     => report('pkd.api.explore.get_revenue_breakdown', args);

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
export const cached = {
    overview() { return store.ensure('overview', () => getOverview(), store.TTL.SHORT); },
    itemGroups() { return store.ensure('item_groups', () => list('Item Group', { fields: ['name'], order_by: 'name asc' }), store.TTL.LONG); },
};

export { call };  // escape hatch
