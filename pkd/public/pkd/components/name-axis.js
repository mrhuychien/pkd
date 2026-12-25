// Trục tên của biểu đồ thanh ngang (mỗi thanh một khách, một mặt hàng). Chart.js chỉ dành cho tên nửa bề ngang rồi cắt mất phần ĐẦU tên dài,
// lại bỏ bớt tên khi các thanh sát nhau. Ở đây tên xuống dòng, tối đa hai dòng, còn dài nữa thì "…" ở cuối; khung cao theo số thanh.

const SIZE = 11, ROW = 27, TICK = 14;   // ROW: chỗ cho hai dòng chữ (45px: trục số ở dưới); TICK: vạch và khoảng đệm giữa tên và thanh

/** Dùng làm scales.y. Gọi trước khi tạo biểu đồ vì nó nới khung của canvas cho đủ `count` thanh. */
export function nameAxis(canvas, count) {
    canvas.parentElement.style.minHeight = `${count * ROW + 45}px`;
    return { ticks: { autoSkip: false, font: { size: SIZE }, callback(v) { return twoLines(this.chart, String(this.getLabelForValue(v))); } } };
}

function twoLines({ ctx, width, options }, name) {
    ctx.save();
    ctx.font = `${SIZE}px ${options.font?.family || 'sans-serif'}`;
    const fits = (s) => ctx.measureText(s).width <= width / 2 - TICK;
    const words = name.trim().split(/\s+/);
    let first = words.shift();
    if (!fits(first)) {   // một chữ liền đã dài hơn cả dòng (mã hàng): bẻ ngay trong chữ
        let n = first.length;
        while (n > 1 && !fits(first.slice(0, n))) n--;
        words.unshift(first.slice(n));
        first = first.slice(0, n);
    }
    while (words.length && fits(`${first} ${words[0]}`)) first += ` ${words.shift()}`;
    let rest = words.join(' ');
    if (rest && !fits(rest)) {
        while (rest && !fits(`${rest}…`)) rest = rest.slice(0, -1);
        rest = `${rest.trimEnd()}…`;
    }
    ctx.restore();
    return rest ? [first, rest] : first;
}
