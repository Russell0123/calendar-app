// 記帳圖表（SVG）：圓環、直條、折線、水平長條。顏色由呼叫端給，字與線跟著行事曆主題的變數
import { money } from './data.js';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const compact = n => { n = Number(n) || 0; const a = Math.abs(n);
  if (a >= 1e4) return (n / 1e4).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '') + '萬';
  if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n)); };

const NS = 'http://www.w3.org/2000/svg';

function niceMax(v) {
  if (v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function frame(el, h) {
  el.innerHTML = '';
  el.classList.add('chart');
  const w = Math.max(280, el.clientWidth || 320);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', h);
  svg.setAttribute('role', 'img');
  el.appendChild(svg);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  el.appendChild(tip);
  return { svg, w, h, tip };
}

const node = (svg, tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined) n.textContent = text;
  svg.appendChild(n);
  return n;
};

function axes(svg, { w, h, pad, max, ticks = 4 }) {
  for (let i = 0; i <= ticks; i++) {
    const v = max * i / ticks;
    const y = pad.t + (h - pad.t - pad.b) * (1 - i / ticks);
    node(svg, 'line', { x1: pad.l, x2: w - pad.r, y1: y, y2: y, class: i === 0 ? 'axis' : 'grid' });
    node(svg, 'text', { x: pad.l - 6, y: y + 4, class: 'tick', 'text-anchor': 'end' }, compact(v));
  }
}

function showTip(tip, el, x, html) {
  tip.innerHTML = html;
  tip.style.display = 'block';
  const bw = el.clientWidth, tw = tip.offsetWidth;
  tip.style.left = Math.min(Math.max(4, x - tw / 2), bw - tw - 4) + 'px';
}

function legend(el, series) {
  if (series.length < 2) return;
  const lg = document.createElement('div');
  lg.className = 'legend';
  lg.innerHTML = series.map(s => `<span><i style="background:${s.color}${s.dash ? ';height:2px;border-radius:0' : ''}"></i>${esc(s.name)}</span>`).join('');
  el.insertBefore(lg, el.firstChild);
}

/** 分組直條圖 */
export function columns(el, { labels, series, height = 200, onPick, fmt = money, highlight = -1 }) {
  const { svg, w, h, tip } = frame(el, height);
  const pad = { t: 10, r: 6, b: 24, l: 38 };
  const max = niceMax(Math.max(1, ...series.flatMap(s => s.values)));
  axes(svg, { w, h, pad, max });
  const n = labels.length;
  const band = (w - pad.l - pad.r) / n;
  const gap = 2;
  const bw = Math.max(3, Math.min(22, (band * 0.72 - gap * (series.length - 1)) / series.length));
  const groupW = bw * series.length + gap * (series.length - 1);
  const ph = h - pad.t - pad.b;
  const every = Math.ceil(n / Math.floor((w - pad.l) / 34));
  labels.forEach((lb, i) => {
    const x0 = pad.l + band * i + (band - groupW) / 2;
    series.forEach((s, j) => {
      const v = s.values[i] || 0;
      const bh = Math.max(v > 0 ? 1.5 : 0, ph * v / max);
      const x = x0 + j * (bw + gap), y = pad.t + ph - bh;
      const r = Math.min(4, bw / 2, bh);
      // 上方圓角、底部貼齊基線
      node(svg, 'path', { d: `M${x},${y + bh}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${y + bh}Z`,
        fill: s.color, opacity: highlight >= 0 && highlight !== i ? 0.45 : 1 });
    });
    if (i % every === 0 || i === n - 1) node(svg, 'text', { x: pad.l + band * (i + 0.5), y: h - 6, class: 'tick', 'text-anchor': 'middle' }, lb);
    const hit = node(svg, 'rect', { x: pad.l + band * i, y: pad.t, width: band, height: ph + pad.b, fill: 'transparent', class: 'hit' });
    const act = () => {
      svg.querySelectorAll('.hit').forEach(x => x.classList.remove('on'));
      hit.classList.add('on');
      showTip(tip, el, (pad.l + band * (i + 0.5)) / w * el.clientWidth,
        `<b>${esc(lb)}</b>` + series.map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)} ${fmt(s.values[i] || 0)}</div>`).join(''));
      onPick && onPick(i);
    };
    hit.addEventListener('pointerenter', act);
    hit.addEventListener('click', act);
  });
  el.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
  legend(el, series);
}

/** 折線圖（可含負值；dots: 顯示資料點） */
export function lines(el, { labels, series, height = 220, fmt = money, dots = false }) {
  const { svg, w, h, tip } = frame(el, height);
  const pad = { t: 10, r: 12, b: 24, l: 44 };
  const vals = series.flatMap(s => s.values.filter(v => v !== null && v !== undefined));
  const mx = Math.max(0, ...vals), mn = Math.min(0, ...vals);
  const step = niceMax(((mx - mn) || 10) / 4);
  const lo = Math.floor(mn / step) * step;
  const hi = Math.max(lo + step, Math.ceil(mx / step) * step);
  const n = labels.length;
  const ph = h - pad.t - pad.b;
  const X = i => pad.l + (w - pad.l - pad.r) * (n === 1 ? 0.5 : i / (n - 1));
  const Y = v => pad.t + ph * (hi - v) / (hi - lo || 1);
  const ticks = Math.round((hi - lo) / step);
  for (let i = 0; i <= ticks; i++) {
    const v = lo + step * i;
    node(svg, 'line', { x1: pad.l, x2: w - pad.r, y1: Y(v), y2: Y(v), class: Math.abs(v) < 1e-9 ? 'axis' : 'grid' });
    node(svg, 'text', { x: pad.l - 6, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' }, compact(v));
  }
  if (lo < 0 && hi > 0) node(svg, 'line', { x1: pad.l, x2: w - pad.r, y1: Y(0), y2: Y(0), class: 'axis' });
  series.forEach(s => {
    let d = '';
    s.values.forEach((v, i) => { if (v === null || v === undefined) return; d += (d ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); });
    node(svg, 'path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      'stroke-dasharray': s.dash ? '5 4' : 'none' });
    if (dots && n <= 40) s.values.forEach((v, i) => { if (v !== null && v !== undefined) node(svg, 'circle', { cx: X(i), cy: Y(v), r: 4, fill: s.color, stroke: 'var(--paper)', 'stroke-width': 2 }); });
  });
  const every = Math.ceil(n / 6);
  labels.forEach((lb, i) => { if (i % every === 0 || i === n - 1) node(svg, 'text', { x: X(i), y: h - 6, class: 'tick', 'text-anchor': 'middle' }, lb); });
  const cross = node(svg, 'line', { y1: pad.t, y2: pad.t + ph, class: 'cross', style: 'display:none' });
  const hl = series.map(s => node(svg, 'circle', { r: 5, fill: s.color, stroke: 'var(--paper)', 'stroke-width': 2, style: 'display:none' }));
  const move = ev => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) / rect.width * w;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - pad.l) / ((w - pad.l - pad.r) / Math.max(1, n - 1)))));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.style.display = '';
    series.forEach((s, j) => {
      const v = s.values[i];
      if (v === null || v === undefined) { hl[j].style.display = 'none'; return; }
      hl[j].setAttribute('cx', X(i)); hl[j].setAttribute('cy', Y(v)); hl[j].style.display = '';
    });
    showTip(tip, el, X(i) / w * el.clientWidth, `<b>${esc(labels[i])}</b>` +
      series.filter(s => s.values[i] !== null && s.values[i] !== undefined)
        .map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)} ${fmt(s.values[i])}</div>`).join(''));
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  el.addEventListener('pointerleave', () => { tip.style.display = 'none'; cross.style.display = 'none'; hl.forEach(d => { d.style.display = 'none'; }); });
  legend(el, series);
}

/** 水平長條（分類排行）— 純 HTML，可點擊 */
export function hbars(el, rows, { fmt = money, onPick } = {}) {
  const max = Math.max(1, ...rows.map(r => r.value));
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  el.innerHTML = rows.map((r, i) => `
    <button class="hbar" data-i="${i}">
      ${r.color ? `<i class="l-dot" style="background:${r.color}"></i>` : ''}
      <span class="hb-main">
        <span class="hb-top"><span class="hb-name">${esc(r.label)}</span>
          <span class="hb-val">${fmt(r.value)}<small>${Math.round(r.value / total * 100)}%</small></span></span>
        <span class="hb-track"><span class="hb-fill" style="width:${(r.value / max * 100).toFixed(1)}%;${r.color ? 'background:' + r.color : ''}"></span></span>
        ${r.sub ? `<span class="hb-sub">${r.sub}</span>` : ''}
      </span>
    </button>`).join('') || '<div class="empty">沒有資料</div>';
  if (onPick) el.querySelectorAll('.hbar').forEach(b => b.addEventListener('click', () => onPick(rows[Number(b.dataset.i)])));
}

/** 圓環圖：rows = [{label, value, color}]；center = 中間的 HTML */
export function donut(host, rows, { size = 220, thick = 0.3, center = '', fmt = money, onPick, empty = '沒有資料' } = {}) {
  // 畫在內層固定寬度的元素上，外層容器保持原本寬度，才能置中
  host.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'chart donut';
  el.style.width = size + 'px';
  host.appendChild(el);
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('role', 'img');
  el.appendChild(svg);
  const R = size / 2 - 4, r = R * (1 - thick * 2), cx = size / 2, cy = size / 2;
  const tip = document.createElement('div'); tip.className = 'chart-tip'; el.appendChild(tip);
  if (!total) {
    node(svg, 'circle', { cx, cy, r: (R + r) / 2, fill: 'none', stroke: 'var(--soft)', 'stroke-width': R - r });
  } else {
    let a0 = -Math.PI / 2;
    const live = rows.filter(x => x.value > 0);
    live.forEach((row, i) => {
      const frac = row.value / total;
      const a1 = a0 + frac * Math.PI * 2;
      let d;
      if (live.length === 1) {
        d = `M${cx},${cy - R}A${R},${R} 0 1 1 ${cx - 0.01},${cy - R}Z M${cx},${cy - r}A${r},${r} 0 1 0 ${cx + 0.01},${cy - r}Z`;
      } else {
        const big = a1 - a0 > Math.PI ? 1 : 0;
        const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
        d = `M${p(R, a0)}A${R},${R} 0 ${big} 1 ${p(R, a1)}L${p(r, a1)}A${r},${r} 0 ${big} 0 ${p(r, a0)}Z`;
      }
      const seg = node(svg, 'path', { d, fill: row.color, stroke: 'var(--paper)', 'stroke-width': live.length > 1 ? 2 : 0, 'fill-rule': 'evenodd', class: 'dseg' });
      const mid = (a0 + a1) / 2;
      const act = () => {
        svg.querySelectorAll('.dseg').forEach(s => s.classList.remove('on')); seg.classList.add('on');
        tip.innerHTML = `<i style="background:${row.color}"></i>${esc(row.label)} ${fmt(row.value)}・${(frac * 100).toFixed(1)}%`;
        tip.style.display = 'block';
        const x = cx + (R * 0.85) * Math.cos(mid);
        tip.style.left = (x - tip.offsetWidth / 2) + 'px';
        tip.style.top = Math.max(-10, cy + (R * 0.85) * Math.sin(mid) - 36) + 'px';
        onPick && onPick(row);
      };
      seg.addEventListener('click', act);
      a0 = a1;
    });
  }
  const c = document.createElement('div');
  c.className = 'donut-center';
  c.innerHTML = total || center ? center : `<span class="muted small">${esc(empty)}</span>`;
  el.appendChild(c);
  el.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
}
