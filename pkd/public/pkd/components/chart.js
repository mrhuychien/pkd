// Chart.js lazy-load 1 lần từ CDN + tiện ích destroy để tránh leak khi re-render.
// (Tập trung ở đây thay vì lặp trong từng view.)

let chartLib = null;   // lời hứa dùng chung: hai khối cùng gọi không nạp thư viện hai lần

/** Đứng thay Chart khi không tải được thư viện (mạng chặn CDN): màn vẫn vẽ đủ số và bảng, chỗ biểu đồ ghi một câu. */
class NoChart {
    constructor(canvas) {
        if (!canvas) return;   // màn đã đổi
        this.canvas = canvas;
        this.note = document.createElement('p');
        this.note.className = 'kd-chart-none';
        this.note.textContent = 'Không tải được biểu đồ. Kiểm tra mạng rồi bấm nút làm mới ở đầu trang.';
        canvas.hidden = true;
        canvas.after(this.note);
    }
    destroy() { if (this.canvas) { this.note.remove(); this.canvas.hidden = false; } }
}

export function loadChartLib() {
    chartLib = chartLib || new Promise((resolve) => {
        if (window.Chart) return resolve(window.Chart);
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js';
        s.onload  = () => resolve(window.Chart);
        s.onerror = () => { chartLib = null; resolve(NoChart); };   // lần gọi sau nạp lại
        document.head.appendChild(s);
    });
    return chartLib;
}

/**
 * Tạo "registry" chart cục bộ cho 1 view. Gọi reg.destroy() ở đầu mỗi lần vẽ lại.
 *   const charts = chartRegistry();
 *   charts.destroy(); charts.add(new Chart(...));
 */
export function chartRegistry() {
    let list = [];
    return {
        add(c) { list.push(c); return c; },
        destroy() { list.forEach((c) => { try { c.destroy(); } catch {} }); list = []; },
    };
}

// Màu kênh CỐ ĐỊNH xuyên mọi chart/view (palette đã validate — màu theo THỰC THỂ kênh,
// không theo thứ hạng). Nguồn duy nhất: Tổng quan, Theo ngày… cùng import từ đây.
export const CH_COLORS = { npp: '#f59e0b', mt: '#10b981', dulich: '#3b82f6', showroom: '#8b5cf6', khac: '#ec4899' };

// Palette top-10 (đã validate CVD; donut luôn kèm danh sách giá trị làm mã hoá phụ).
export const TOP10 = ['#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#06b6d4', '#ec4899', '#84cc16', '#8b5cf6', '#f97316', '#0d9488'];

/** Plugin ghi giá trị ngay trên/dưới cột. Ưu tiên cột lớn; nhãn nào đè nhãn đã vẽ hoặc làm tròn về 0 thì bỏ. */
export const barValueLabels = (fmt) => ({
    id: 'kdBarValues',
    afterDatasetsDraw(chart) {
        const { ctx } = chart;
        ctx.save();
        ctx.font = '700 11px Inter, sans-serif';
        ctx.fillStyle = '#334155';
        ctx.textAlign = 'center';
        const bars = [];
        chart.data.datasets.forEach((ds, i) => {
            if (!chart.isDatasetVisible(i)) return;
            chart.getDatasetMeta(i).data.forEach((bar, j) => { if (Math.round(ds.data[j] || 0)) bars.push({ v: ds.data[j], x: bar.x, y: bar.y }); });
        });
        const drawn = [];
        bars.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).forEach(({ v, x, y }) => {
            const text = fmt(v);
            const half = ctx.measureText(text).width / 2 + 2;
            const top = v < 0 ? y + 4 : y - 16;
            if (drawn.some((d) => Math.abs(d.x - x) < d.half + half && Math.abs(d.top - top) < 13)) return;
            drawn.push({ x, half, top });
            ctx.textBaseline = v < 0 ? 'top' : 'bottom';
            ctx.fillText(text, x, y + (v < 0 ? 4 : -4));
        });
        ctx.restore();
    },
});
