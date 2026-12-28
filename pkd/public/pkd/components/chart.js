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

// iOS dưới 14.5 không đọc được bản 4 (viết bằng thuộc tính lớp): tệp tải về đủ mà window.Chart vẫn trống. Máy đó dùng bản cuối của
// đời 3; tuỳ chọn nào bản 4 đổi tên thì biểu đồ khai cả hai tên (border.display và grid.drawBorder ở views/lichsu.js).
const SRC = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js';
const SRC_OLD = 'https://cdn.jsdelivr.net/npm/chart.js@3.9.1/dist/chart.min.js';

const loadScript = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
});

export function loadChartLib() {
    chartLib = chartLib || (async () => {
        if (!window.Chart) await loadScript(SRC);
        if (!window.Chart) await loadScript(SRC_OLD);
        if (!window.Chart) throw new Error('Chart.js');
        return window.Chart;
    })().catch(() => { chartLib = null; return NoChart; });   // lần gọi sau nạp lại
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
