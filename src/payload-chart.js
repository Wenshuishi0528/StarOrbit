import { stats } from './payload-data.js';
export const palette = ['#78ddff', '#ffbd6b', '#67e5b1', '#cfacff', '#ff8b91'];
export function value(x, n = 2) {
  if (!Number.isFinite(x)) return '—';
  return x !== 0 && (Math.abs(x) < 0.001 || Math.abs(x) >= 1e5)
    ? x.toExponential(n)
    : Number(x.toFixed(n)).toString();
}
export function drawSeries(canvas, lines, result, seek) {
  const ctx = canvas.getContext('2d');
  let w, h, lo, hi;
  const a = 58,
    b = 16,
    top = 10;
  const times = result.times,
    start = times[0],
    span = times.at(-1) - start;
  const x = (i) => a + ((w - a - b) * (times[i] - start)) / span;
  const y = (v) => top + ((h - 26 - top) * (hi - v)) / (hi - lo);
  const ranges = lines.map((l) => stats(l.values)).filter((s) => s.n);
  lo = ranges.length ? Math.min(...ranges.map((s) => s.min)) : 0;
  hi = ranges.length ? Math.max(...ranges.map((s) => s.max)) : 1;
  const margin = hi === lo ? Math.abs(lo) * 0.02 || 1 : (hi - lo) * 0.09;
  hi += margin;
  lo -= margin;
  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = '#253347';
    let from = null;
    for (let i = 0; i < times.length; i++) {
      if (result.sun[i] < 0.5 && from === null) from = x(i);
      if (from !== null && (result.sun[i] >= 0.5 || i === times.length - 1)) {
        ctx.fillRect(from, top, x(i) - from, h - 26 - top);
        from = null;
      }
    }
    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.fillStyle = '#9fb6c6';
    ctx.strokeStyle = '#2a4352';
    ctx.textAlign = 'right';
    for (let j = 0; j <= 4; j++) {
      const v = lo + ((hi - lo) * j) / 4,
        p = y(v);
      ctx.fillText(value(v, 2), a - 7, p + 4, a - 9);
      ctx.beginPath();
      ctx.moveTo(a, p);
      ctx.lineTo(w - b, p);
      ctx.stroke();
    }
    const nt = Math.max(2, Math.min(7, Math.floor(w / 86)));
    ctx.textAlign = 'center';
    for (let i = 0; i <= nt; i++) {
      const u = i / nt;
      ctx.fillText(value((u * span) / 60000, 1), Math.min(w - 23, a + u * (w - a - b)), h - 6);
    }
    lines.forEach(({ values }, j) => {
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = ctx.fillStyle = palette[j];
      let last = null;
      ctx.beginPath();
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (!Number.isFinite(v)) {
          last = null;
          continue;
        }
        const px = x(i),
          py = y(v);
        if (last === null) {
          ctx.moveTo(px, py);
          ctx.fillRect(px - 1, py - 1, 2, 2);
        } else ctx.lineTo(px, py);
        last = i;
      }
      ctx.stroke();
    });
  }
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  draw();
  const scrub = (e) => {
    const u = Math.max(
      0,
      Math.min(1, (e.clientX - canvas.getBoundingClientRect().left - a) / (w - a - b))
    );
    const t = start + u * span;
    let left = 0,
      right = times.length - 1;
    while (right - left > 1) {
      const i = (left + right) >> 1;
      if (times[i] < t) left = i;
      else right = i;
    }
    seek(t - times[left] < times[right] - t ? left : right);
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    scrub(e);
  };
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) scrub(e);
  };
  return {
    position(i) {
      return x(i);
    },
    dispose: () => resize.disconnect(),
  };
}
