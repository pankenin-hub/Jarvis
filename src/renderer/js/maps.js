// Interaktive Datenkarten im HUD: Welt (flach oder als sich drehender Globus), Europa,
// Bundesländer, Landkreise und Gemeinden. Gezeichnet auf einer 2D-Zeichenfläche (kein WebGL),
// damit die Kugel ihren Grafikkontext für sich hat. Antippen/Zeigen zeigt Name und Wert,
// Mausrad oder zwei Finger zoomen, Ziehen verschiebt (beim Globus: dreht).
import { geoPath, geoNaturalEarth1, geoOrthographic, geoConicConformal, geoMercator, geoContains, geoCentroid, geoGraticule10, geoArea } from 'd3-geo';
import { feature } from 'topojson-client';

const OBJECT = { welt: 'countries', europa: 'countries', bundeslaender: 'laender', landkreise: 'kreise', gemeinden: 'gemeinden' };
export const PALETTES = {
  glut: ['#2a1a3a', '#7a2f6b', '#d9534f', '#ff9a3c', '#ffe08a'],
  blau: ['#0b1d3a', '#1f4e8c', '#2f8fd8', '#6fd3ff', '#e0f7ff'],
  gruen: ['#0d2a1c', '#1f6b45', '#3fae6a', '#9be36d', '#efffc8'],
  lila: ['#1a1033', '#4b2a8a', '#8a5cf6', '#c3b5ff', '#f1ecff'],
  rot_blau: ['#2166ac', '#67a9cf', '#e8e8e8', '#ef8a62', '#b2182b'],
};
const NODATA = 'rgba(255,255,255,0.06)';
const featureId = (f) => (f.id != null ? String(f.id) : 'n:' + (f.properties?.name || '?'));
const geoCache = new Map();

async function getGeo(level) {
  if (!geoCache.has(level)) {
    geoCache.set(level, window.jarvis.geo(level).then((r) => {
      if (!r.ok) throw new Error(r.error);
      const topo = JSON.parse(r.data);
      return feature(topo, topo.objects[OBJECT[level]]).features;
    }));
  }
  return geoCache.get(level);
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function colorScale(values, paletteName, log) {
  const stops = (PALETTES[paletteName] || PALETTES.glut).map(hex);
  let min = Math.min(...values), max = Math.max(...values);
  const diverging = paletteName === 'rot_blau' && min < 0 && max > 0;
  const f = (v) => (log && v > 0 ? Math.log10(v) : v);
  if (diverging) { const m = Math.max(-min, max); min = -m; max = m; }
  const lo = f(log ? Math.max(min, 1e-9) : min), hi = f(max);
  const color = (v) => {
    let t = hi === lo ? 1 : (f(v) - lo) / (hi - lo);
    t = Math.max(0, Math.min(1, t)) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t)), u = t - i;
    const c = stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * u));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  };
  return { color, min, max, stops: stops.map((c) => `rgb(${c})`) };
}

// Volle Zahl mit Tausenderpunkten („250.381“), bei Kommazahlen höchstens 2 Stellen
// Schild-Zahlen: bis 999.999 genau, darüber gut lesbar (21,89 Mio.)
const fmtFull = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' Mrd.';
  if (a >= 1e6) return (v / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' Mio.';
  return v.toLocaleString('de-DE', { maximumFractionDigits: a < 100 ? 2 : 0 });
};
const fmt = (v) => {
  const a = Math.abs(v);
  const o = a >= 1e9 ? [1e9, ' Mrd.'] : a >= 1e6 ? [1e6, ' Mio.'] : a >= 1e4 ? [1e3, ' Tsd.'] : [1, ''];
  return (v / o[0]).toLocaleString('de-DE', { maximumFractionDigits: o[0] === 1 && a < 10 ? 2 : 1 }) + o[1];
};

// ---------- Zahlen-Schilder mit Strich ----------
// Jedes Schild hängt an einem Ankerpunkt (Ortszentrum) und wird um ihn herum dort platziert, wo es
// nichts überdeckt (andere Schilder, Ankerpunkte, Rand). Wichtigere Orte (Reihenfolge) haben Vorrang;
// was keinen Platz findet, entfällt (beim Hineinzoomen erscheint es).
const DIRS = [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1], [0, 1]];
const RADII = [26, 46, 72, 104];
function layoutLabels(ctx, items, W, H) {
  const placed = [];
  const anchors = items.map((it) => it.anchor);
  const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  for (const it of items) {
    ctx.font = '600 13px system-ui, sans-serif';
    const wv = ctx.measureText(it.value).width;
    ctx.font = '11px system-ui, sans-serif';
    const wn = ctx.measureText(it.name).width;
    const w = Math.ceil(Math.max(wv, wn)) + 14, h = 34;
    let best = null;
    outer: for (const r of RADII) {
      for (const [dx, dy] of DIRS) {
        const len = Math.hypot(dx, dy);
        const ex = it.anchor[0] + (dx / len) * r, ey = it.anchor[1] + (dy / len) * r;
        // Kasten so legen, dass der Strich an der zugewandten Ecke/Seite endet
        const x = dx > 0 ? ex : dx < 0 ? ex - w : ex - w / 2;
        const y = dy > 0 ? ey : dy < 0 ? ey - h : ey - h / 2;
        const box = { x, y, w, h };
        if (x < 2 || y < 2 || x + w > W - 2 || y + h > H - 2) continue;
        const m = { x: x - 3, y: y - 3, w: w + 6, h: h + 6 };
        if (placed.some((p) => hit(m, p.box))) continue;
        if (anchors.some((a) => a[0] > m.x - 3 && a[0] < m.x + m.w + 3 && a[1] > m.y - 3 && a[1] < m.y + m.h + 3)) continue;
        best = { box, end: [ex, ey] };
        break outer;
      }
    }
    if (best) placed.push({ ...it, ...best });
  }
  return placed;
}
function drawLabels(ctx, placed) {
  for (const p of placed) {
    const { box } = p;
    ctx.strokeStyle = 'rgba(220,240,255,0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(p.anchor[0], p.anchor[1]); ctx.lineTo(p.end[0], p.end[1]); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(p.anchor[0], p.anchor[1], 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(8,18,32,0.82)';
    ctx.strokeStyle = p.color || 'rgba(120,200,255,0.6)';
    ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 6); ctx.fill(); ctx.stroke();
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(200,225,245,0.85)';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(p.name, box.x + 7, box.y + 4);
    ctx.fillStyle = '#fff';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(p.value, box.x + 7, box.y + 17);
  }
}

// Karte in ein Element einhängen. Gibt { destroy } zurück.
export function mountMap(wrap, legendEl, spec) {
  const canvas = document.createElement('canvas');
  const tip = document.createElement('div');
  tip.className = 'm-tip';
  tip.hidden = true;
  wrap.append(canvas, tip);
  const ctx = canvas.getContext('2d');
  const values = spec.values || {};
  const points = (spec.points || []).filter((p) => isFinite(p.lon) && isFinite(p.lat));
  const pointMax = Math.max(1e-9, ...points.map((p) => (typeof p.value === 'number' ? Math.abs(p.value) : 0)));
  const labelIds = new Set(spec.labels || []);
  const nums = Object.values(values).filter((v) => typeof v === 'number' && isFinite(v));
  const scale = colorScale(nums.length ? nums : [0, 1], spec.palette, spec.log);
  const globe = spec.level === 'welt' && spec.globe;
  const glow = spec.style === 'leuchtpunkte';
  let features = [];
  let projection = null;
  let path = null;
  let boxes = [];
  let W = 0, H = 0;
  let k = 1, tx = 0, ty = 0; // Zoom/Verschiebung (flache Karten)
  let rot = [-10, -25];      // Globus-Drehung
  let alive = true;
  let raf = 0;
  let lastUser = 0;
  let hover = null;
  let pointPos = [];

  // Legende: Farbverlauf mit kleinstem und größtem Wert
  if (!nums.length) legendEl.innerHTML = points.length ? `<span class="m-legend"><span class="m-dot"></span>${spec.pointUnit ? 'Größe: ' + spec.pointUnit : 'Orte'}</span>` : '';
  else legendEl.innerHTML = `<span class="m-legend"><span class="m-min">${fmt(scale.min)}</span><i style="background:linear-gradient(90deg,${scale.stops.join(',')})"></i><span class="m-max">${fmt(scale.max)}${spec.unit ? ' ' + spec.unit : ''}</span><span class="m-nodata"><i></i>keine Daten</span></span>`;

  function setupProjection() {
    const pad = 10;
    if (globe) {
      projection = geoOrthographic().rotate(rot).fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'Sphere' }).precision(0.5);
    } else if (spec.level === 'welt') {
      projection = geoNaturalEarth1().fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'Sphere' });
    } else if (spec.level === 'europa') {
      const box = { type: 'Polygon', coordinates: [[[-12, 35], [-12, 70], [33, 70], [33, 35], [-12, 35]]] };
      projection = geoConicConformal().rotate([-10, 0]).parallels([40, 62]).fitExtent([[pad, pad], [W - pad, H - pad]], box);
    } else {
      projection = geoMercator().fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'FeatureCollection', features });
    }
    path = geoPath(projection, ctx);
    // Rechtecke für die schnelle Treffer-Suche beim Antippen (nur flach)
    if (!globe) boxes = features.map((f) => geoPath(projection).bounds(f));
  }

  function draw() {
    raf = 0;
    if (!alive || !W) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (globe) {
      projection.rotate(rot);
      const [cx, cy] = projection.translate();
      const r = projection.scale();
      // Atmosphäre und Ozean
      const atm = ctx.createRadialGradient(cx, cy, r * 0.95, cx, cy, r * 1.12);
      atm.addColorStop(0, 'rgba(120,200,255,0.35)');
      atm.addColorStop(1, 'rgba(120,200,255,0)');
      ctx.fillStyle = atm;
      ctx.beginPath(); ctx.arc(cx, cy, r * 1.12, 0, Math.PI * 2); ctx.fill();
      const sea = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
      sea.addColorStop(0, '#0f2a44'); sea.addColorStop(1, '#050c18');
      ctx.fillStyle = sea;
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();
      ctx.strokeStyle = 'rgba(140,200,255,0.08)'; ctx.lineWidth = 0.6;
      ctx.beginPath(); path(geoGraticule10()); ctx.stroke();
    } else {
      ctx.setTransform(k, 0, 0, k, tx, ty);
    }
    const lw = 0.6 / k;
    // Flächen ohne Daten zuerst, dann die mit Daten (leuchtend)
    ctx.lineWidth = lw;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    for (const f of features) {
      const v = values[featureId(f)];
      if (typeof v === 'number' && !glow) continue;
      ctx.beginPath(); path(f); ctx.fillStyle = NODATA; ctx.fill(); ctx.stroke();
    }
    if (!glow) {
      for (const f of features) {
        const v = values[featureId(f)];
        if (typeof v !== 'number') continue;
        ctx.beginPath(); path(f);
        ctx.fillStyle = scale.color(v);
        if (globe) { ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10; }
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.stroke();
      }
    } else {
      // Leuchtpunkte: Kreis je Gebiet, Fläche ∝ Wert
      const maxAbs = Math.max(...nums.map(Math.abs), 1e-9);
      const rMax = Math.min(W, H) * (spec.level === 'gemeinden' ? 0.03 : 0.06) / k;
      ctx.globalCompositeOperation = 'lighter';
      for (const f of features) {
        const v = values[featureId(f)];
        if (typeof v !== 'number') continue;
        const c = geoCentroid(f);
        const p = projection(c);
        if (!p || (globe && !isFront(c))) continue;
        const r = Math.max(2 / k, Math.sqrt(Math.abs(v) / maxAbs) * rMax);
        const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r * 1.8);
        const col = scale.color(v);
        g.addColorStop(0, col); g.addColorStop(0.45, col.replace('rgb', 'rgba').replace(')', ',0.55)')); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p[0], p[1], r * 1.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    if (hover && hover.type === 'Feature') {
      ctx.lineWidth = 2 / k; ctx.strokeStyle = '#fff';
      ctx.beginPath(); path(hover); ctx.stroke();
    }
    // Ab hier in Bildschirm-Koordinaten: Punkte (Städte) und Schilder bleiben beim Zoomen gleich groß
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const screen = (ll) => {
      if (globe && !isFront(ll)) return null;
      const p = projection(ll);
      if (!p || !isFinite(p[0])) return null;
      return globe ? p : [p[0] * k + tx, p[1] * k + ty];
    };
    pointPos = [];
    for (const pt of points) {
      const s = screen([pt.lon, pt.lat]);
      if (!s || s[0] < -20 || s[1] < -20 || s[0] > W + 20 || s[1] > H + 20) continue;
      const r = typeof pt.value === 'number' ? 3 + Math.sqrt(Math.abs(pt.value) / pointMax) * 16 : 4;
      const g = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], r * 1.6);
      g.addColorStop(0, 'rgba(160,230,255,0.95)'); g.addColorStop(0.55, 'rgba(90,190,255,0.45)'); g.addColorStop(1, 'rgba(90,190,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s[0], s[1], r * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = hover === pt ? '#fff' : 'rgba(255,255,255,0.7)'; ctx.lineWidth = hover === pt ? 2 : 1;
      ctx.beginPath(); ctx.arc(s[0], s[1], Math.max(2.5, r * 0.55), 0, Math.PI * 2); ctx.stroke();
      pointPos.push({ pt, x: s[0], y: s[1], r });
    }
    // Schilder: zuerst Punkte (in ihrer Reihenfolge), dann beschriftete Gebiete (größte Werte zuerst)
    const items = [];
    for (const q of pointPos) {
      if (q.pt.label === false) continue;
      items.push({ anchor: [q.x, q.y], name: q.pt.name, value: q.pt.text || (typeof q.pt.value === 'number' ? fmtFull(q.pt.value) + (spec.pointUnit ? ' ' + spec.pointUnit : '') : '') });
    }
    if (labelIds.size) {
      const regs = [];
      for (const f of features) {
        const id = featureId(f);
        if (!labelIds.has(id) || typeof values[id] !== 'number') continue;
        const c = centroids.get(f) || centroids.set(f, labelPoint(f)).get(f);
        const s = screen(c);
        if (!s || s[0] < 0 || s[1] < 0 || s[0] > W || s[1] > H) continue;
        regs.push({ v: values[id], item: { anchor: s, name: (spec.names && spec.names[id]) || f.properties?.name || id, value: fmtFull(values[id]) + (spec.unit ? ' ' + spec.unit : ''), color: scale.color(values[id]) } });
      }
      regs.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).forEach((r) => items.push(r.item));
    }
    if (items.length) drawLabels(ctx, layoutLabels(ctx, items.slice(0, 250), W, H));
  }
  const centroids = new Map();
  // Ankerpunkt eines Gebiets: Schwerpunkt; liegt er außerhalb (z. B. bei Ringen/Inseln), die Mitte des größten Teils
  function labelPoint(f) {
    let c = geoCentroid(f);
    if (geoContains(f, c)) return c;
    const g = f.geometry;
    if (g && g.type === 'MultiPolygon') {
      let best = null, area = -1;
      for (const poly of g.coordinates) { const pf = { type: 'Polygon', coordinates: poly }; const a = geoArea(pf); if (a > area) { area = a; best = pf; } }
      if (best) c = geoCentroid(best);
    }
    return c;
  }
  const isFront = (c) => {
    const r = projection.rotate();
    const toRad = Math.PI / 180;
    const lon = (c[0] + r[0]) * toRad, lat = c[1] * toRad, phi = -r[1] * toRad;
    return Math.cos(lat) * Math.cos(lon) * Math.cos(phi) + Math.sin(lat) * Math.sin(phi) > 0;
  };
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };

  // Globus dreht sich langsam (20 Bilder/s), pausiert nach Berührung und stoppt, wenn unsichtbar
  let lastSpin = 0;
  function spin(now) {
    if (!alive) return;
    if (!wrap.isConnected) { alive = false; return; }
    if (now - lastSpin > 50) {
      if (!document.hidden && now - lastUser > 4000) { rot = [rot[0] + 0.25, rot[1]]; draw(); }
      lastSpin = now;
    }
    requestAnimationFrame(spin);
  }

  function resize() {
    const r = wrap.getBoundingClientRect();
    W = Math.max(50, Math.round(r.width)); H = Math.max(50, Math.round(r.height));
    canvas.width = W; canvas.height = H;
    if (features.length) { setupProjection(); redraw(); }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(wrap);

  // Antippen/Zeigen: Gebiet finden und Name + Wert anzeigen
  function pick(x, y) {
    if (!projection) return null;
    let near = null, nd = Infinity;
    for (const q of pointPos) { const d = Math.hypot(q.x - x, q.y - y); if (d < Math.max(8, q.r) && d < nd) { nd = d; near = q.pt; } }
    if (near) return near;
    const px = globe ? x : (x - tx) / k, py = globe ? y : (y - ty) / k;
    const ll = projection.invert([px, py]);
    if (!ll || !isFinite(ll[0])) return null;
    for (let i = features.length - 1; i >= 0; i--) {
      if (!globe) { const b = boxes[i]; if (px < b[0][0] || px > b[1][0] || py < b[0][1] || py > b[1][1]) continue; }
      if (geoContains(features[i], ll)) return features[i];
    }
    return null;
  }
  function showTip(f, x, y) {
    hover = f;
    if (!f) { tip.hidden = true; redraw(); return; }
    tip.innerHTML = `<b></b><span></span>`;
    if (f.type !== 'Feature') {
      tip.querySelector('b').textContent = f.name;
      tip.querySelector('span').textContent = f.text || (typeof f.value === 'number' ? `${f.value.toLocaleString('de-DE')}${spec.pointUnit ? ' ' + spec.pointUnit : ''}` : '');
      tip.hidden = false;
      tip.style.left = Math.min(W - 150, x + 12) + 'px';
      tip.style.top = Math.max(0, y - 40) + 'px';
      redraw();
      return;
    }
    const v = values[featureId(f)];
    const name = (spec.names && spec.names[featureId(f)]) || f.properties?.name || featureId(f);
    tip.querySelector('b').textContent = name + (f.properties?.bez && spec.level !== 'bundeslaender' ? ` (${f.properties.bez})` : '');
    tip.querySelector('span').textContent = typeof v === 'number' ? `${v.toLocaleString('de-DE')}${spec.unit ? ' ' + spec.unit : ''}` : 'keine Daten';
    tip.hidden = false;
    tip.style.left = Math.min(W - 150, x + 12) + 'px';
    tip.style.top = Math.max(0, y - 40) + 'px';
    redraw();
  }

  // Zeiger: Ziehen = verschieben/drehen, zwei Finger = zoomen, Mausrad = zoomen
  const pts = new Map();
  let start = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    start = { x: e.offsetX, y: e.offsetY, tx, ty, k, rot: rot.slice(), moved: false, dist: pinchDist() };
    lastUser = performance.now();
  });
  const pinchDist = () => { const a = [...pts.values()]; return a.length === 2 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0; };
  canvas.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') showTip(pick(e.offsetX, e.offsetY), e.offsetX, e.offsetY); return; }
    pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    lastUser = performance.now();
    const dx = e.offsetX - start.x, dy = e.offsetY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) start.moved = true;
    if (pts.size === 2 && start.dist) {
      const f = pinchDist() / start.dist;
      if (globe) projection.scale(Math.max(50, projection.scale() * Math.sqrt(f))), (start.dist = pinchDist());
      else zoomAt(start.x, start.y, start.k * f / k);
    } else if (globe) {
      rot = [start.rot[0] + dx * 0.3, Math.max(-80, Math.min(80, start.rot[1] - dy * 0.3))];
    } else { tx = start.tx + dx; ty = start.ty + dy; }
    redraw();
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (start && !start.moved && pts.size === 0) showTip(pick(e.offsetX, e.offsetY), e.offsetX, e.offsetY);
    if (pts.size === 0) start = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') showTip(null); });
  canvas.addEventListener('dblclick', () => { k = 1; tx = 0; ty = 0; if (globe) setupProjection(); redraw(); });
  function zoomAt(x, y, f) {
    const nk = Math.max(1, Math.min(40, k * f));
    tx = x - ((x - tx) * nk) / k; ty = y - ((y - ty) * nk) / k; k = nk;
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    lastUser = performance.now();
    const f = Math.exp(-e.deltaY * 0.0015);
    if (globe) projection.scale(Math.max(50, Math.min(4000, projection.scale() * f)));
    else zoomAt(e.offsetX, e.offsetY, f);
    redraw();
  }, { passive: false });

  getGeo(spec.level).then((all) => {
    features = spec.within ? all.filter((f) => featureId(f).startsWith(spec.within)) : all;
    if (!features.length) features = all;
    resize();
    if (globe) requestAnimationFrame(spin);
  }).catch((err) => {
    wrap.innerHTML = `<div class="m-err"></div>`;
    wrap.querySelector('.m-err').textContent = 'Karte nicht verfügbar: ' + err.message;
  });

  return { destroy() { alive = false; ro.disconnect(); } };
}
