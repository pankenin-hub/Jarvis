// Grafiken mitten im HUD (bis zu 4 gleichzeitig). Jarvis liefert die Zahlen (aus verlässlichen
// Quellen recherchiert), hier werden sie als schlichte SVG-Diagramme gezeichnet: Linie, Fläche,
// Balken oder Torte. Ohne Daueranimation, damit die Grafikkarte entspannt bleibt.
import { mountMap } from './maps.js';
const MAX = 4;
const COLORS = ['var(--accent)', '#4fc3f7', '#9be36d', '#f78fb3', '#c3b5ff', '#ffd166'];
const open = new Map(); // id → { el, chart }
let box = null;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v) => {
  const a = Math.abs(v);
  const o = a >= 1e9 ? [1e9, ' Mrd.'] : a >= 1e6 ? [1e6, ' Mio.'] : a >= 1e4 ? [1e3, ' Tsd.'] : [1, ''];
  return (v / o[0]).toLocaleString('de-DE', { maximumFractionDigits: o[0] === 1 && a < 10 ? 2 : 1 }) + o[1];
};

function niceTicks(min, max, n = 5) {
  if (min === max) { max = min + 1; min = min - (min ? Math.abs(min) * 0.1 : 1); }
  const span = max - min;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

function draw(el, c) {
  const svg = el.querySelector('svg');
  const W = Math.max(200, svg.clientWidth || 400);
  const H = Math.max(120, svg.clientHeight || 220);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const series = c.series.map((s, i) => ({ ...s, color: COLORS[i % COLORS.length] }));
  let out = '';

  if (c.type === 'pie') {
    // Torte: erste Datenreihe, Stücke = x-Beschriftungen
    const vals = (series[0]?.values || []).map((v) => Math.max(0, +v || 0));
    const sum = vals.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(W * 0.32, H * 0.45);
    const cx = r + 16, cy = H / 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / sum) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
      out += vals.length === 1
        ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${COLORS[0]}" opacity="0.85"/>`
        : `<path d="M${cx},${cy} L${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)} Z" fill="${COLORS[i % COLORS.length]}" opacity="0.85" stroke="rgba(0,0,0,.4)"/>`;
      const ly = 18 + i * 20;
      if (ly < H - 6) out += `<rect x="${cx + r + 24}" y="${ly - 9}" width="10" height="10" rx="2" fill="${COLORS[i % COLORS.length]}"/><text x="${cx + r + 40}" y="${ly}" class="lbl">${esc(c.x[i])}: ${fmt(v)}${esc(c.unit ? ' ' + c.unit : '')} (${Math.round((v / sum) * 100)} %)</text>`;
      a0 = a1;
    });
    svg.innerHTML = out;
    return;
  }

  const all = series.flatMap((s) => s.values).filter((v) => typeof v === 'number' && isFinite(v));
  let min = Math.min(...all), max = Math.max(...all);
  if (c.type === 'bar' || c.type === 'area' || c.from_zero) min = Math.min(0, min);
  const ticks = niceTicks(min, max);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const L = 12 + Math.max(...ticks.map((t) => fmt(t).length)) * 7, R = 14, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const n = c.x.length;
  const X = (i) => L + (c.type === 'bar' ? (pw / n) * (i + 0.5) : n > 1 ? (pw * i) / (n - 1) : pw / 2);
  const Y = (v) => T + ph - ((v - y0) / (y1 - y0 || 1)) * ph;

  ticks.forEach((t) => { out += `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${L - 6}" y="${Y(t) + 4}" class="ax" text-anchor="end">${fmt(t)}</text>`; });
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 46))));
  c.x.forEach((lab, i) => { if (i % every === 0 || i === n - 1) out += `<text x="${X(i)}" y="${H - 8}" class="ax" text-anchor="middle">${esc(lab)}</text>`; });

  if (c.type === 'bar') {
    const gw = (pw / n) * 0.78, bw = gw / series.length;
    series.forEach((s, k) => s.values.forEach((v, i) => {
      if (typeof v !== 'number') return;
      const x = X(i) - gw / 2 + k * bw, y = Y(Math.max(v, 0)), h = Math.abs(Y(v) - Y(0));
      out += `<rect x="${x}" y="${y}" width="${Math.max(1, bw - 1)}" height="${h}" rx="1.5" fill="${s.color}" opacity="0.85"><title>${esc(s.name)} ${esc(c.x[i])}: ${fmt(v)}</title></rect>`;
    }));
  } else {
    series.forEach((s) => {
      // Lücken (null) unterbrechen die Linie
      const segs = [];
      let cur = [];
      s.values.forEach((v, i) => { if (typeof v === 'number') cur.push([X(i), Y(v)]); else if (cur.length) { segs.push(cur); cur = []; } });
      if (cur.length) segs.push(cur);
      segs.forEach((pts) => {
        const d = pts.map((p, j) => (j ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
        if (c.type === 'area') out += `<path d="${d} L${pts[pts.length - 1][0]},${Y(Math.max(y0, 0))} L${pts[0][0]},${Y(Math.max(y0, 0))} Z" fill="${s.color}" opacity="0.18"/>`;
        out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
        if (pts.length === 1) out += `<circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="3" fill="${s.color}"/>`;
      });
      // Letzter Wert als Zahl am Linienende
      const li = s.values.map((v) => typeof v === 'number').lastIndexOf(true);
      if (li >= 0) out += `<circle cx="${X(li)}" cy="${Y(s.values[li])}" r="3.2" fill="${s.color}"/><text x="${X(li) - 6}" y="${Y(s.values[li]) - 8}" class="val" text-anchor="end">${fmt(s.values[li])}</text>`;
    });
  }
  svg.innerHTML = out;
}

function layout() {
  box.dataset.count = String(open.size);
  box.hidden = open.size === 0;
}

export function showChart({ id, name, chart }, onClosed) {
  if (!box) {
    box = document.createElement('div');
    box.className = 'charts';
    document.body.append(box);
  }
  if (open.size >= MAX) {
    const first = [...open.keys()][0];
    closeChart(first);
    onClosed && onClosed(first);
  }
  const el = document.createElement('section');
  el.className = `chart size-${['klein', 'mittel', 'gross'].includes(chart.size) ? chart.size : 'mittel'}`;
  el.innerHTML = `
    <header><span class="dot"></span><span class="c-title"></span>
      <button type="button" class="c-close" title="Schließen" aria-label="Schließen">✕</button></header>
    <div class="c-sub"></div>
    <div class="c-legend"></div>
    <svg class="c-plot" role="img"></svg>
    <footer class="c-src"></footer>`;
  el.querySelector('.c-title').textContent = chart.title || name;
  el.querySelector('.c-sub').textContent = [chart.subtitle, chart.unit && `in ${chart.unit}`].filter(Boolean).join(' · ');
  if (chart.kind === 'map') {
    // Karte statt Diagramm
    const wrap = document.createElement('div');
    wrap.className = 'm-wrap';
    el.querySelector('svg').replaceWith(wrap);
    el.querySelector('.c-src').textContent = `Quelle: ${chart.source}${chart.note ? ' · ' + chart.note : ''} · Karte: ${chart.map.attribution}`;
    el.querySelector('.c-close').onclick = () => { closeChart(id); onClosed && onClosed(id); };
    el.addEventListener('mousedown', (e) => { if (!e.target.closest('canvas')) e.preventDefault(); });
    box.append(el);
    const m = mountMap(wrap, el.querySelector('.c-legend'), chart.map);
    open.set(id, { el, chart, ro: { disconnect: () => m.destroy() } });
    layout();
    requestAnimationFrame(() => el.classList.add('in'));
    return;
  }
  if (chart.type !== 'pie' && chart.series.length > 1) {
    el.querySelector('.c-legend').innerHTML = chart.series.map((s, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(s.name)}</span>`).join('');
  }
  el.querySelector('.c-src').textContent = `Quelle: ${chart.source}${chart.note ? ' · ' + chart.note : ''}`;
  el.querySelector('svg').setAttribute('aria-label', chart.title || name);
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.querySelector('.c-close').onclick = () => { closeChart(id); onClosed && onClosed(id); };
  box.append(el);
  open.set(id, { el, chart });
  layout();
  // Nach dem Layout zeichnen; bei Größenänderung neu
  const ro = new ResizeObserver(() => draw(el, chart));
  ro.observe(el.querySelector('svg'));
  open.get(id).ro = ro;
  requestAnimationFrame(() => el.classList.add('in'));
}

export function closeChart(id) {
  const c = open.get(id);
  if (!c) return false;
  open.delete(id);
  c.ro.disconnect();
  c.el.classList.remove('in');
  setTimeout(() => { c.el.remove(); layout(); }, 350);
  return true;
}
