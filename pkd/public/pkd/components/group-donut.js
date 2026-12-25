// Biểu đồ tròn "Cơ cấu nhóm hàng" của Quản lý kênh (Tổng quan, Khách). Hình tròn không có phần âm, mà Chart.js lại vẽ số âm thành một lát
// như thường: nhóm bị trả về nhiều hơn bán ra thì không vẽ, ghi thành câu ở dưới.
import { formatCurrency, formatVNDShort } from '../lib/format.js';
import { some } from './aging.js';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];

/** rows: [{item_group, revenue}]. charts: registry của màn. Vẽ lại trên cùng canvas thì câu ở dưới được thay. */
export function groupDonut(Chart, charts, canvas, rows) {
    const wrap = canvas.parentElement, sold = rows.filter((r) => some(r.revenue)), back = rows.filter((r) => some(-r.revenue));
    if (!wrap.nextElementSibling) wrap.insertAdjacentHTML('afterend', '<div class="kd-text-sm kd-text-muted kd-mt-2"></div>');
    wrap.nextElementSibling.textContent = back.length ? `Không vẽ nhóm ${back.map((r) => `${r.item_group} (${formatVNDShort(r.revenue)})`).join(', ')}: trả về nhiều hơn bán ra.`
        : sold.length ? '' : 'Chưa có doanh số trong kỳ.';
    wrap.hidden = !sold.length;
    if (!sold.length) return;
    charts.add(new Chart(canvas, {
        type: 'doughnut',
        data: { labels: sold.map((r) => r.item_group), datasets: [{ data: sold.map((r) => r.revenue), backgroundColor: COLORS }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => `${c.label}: ${formatCurrency(c.parsed)}` } } } },
    }));
}
