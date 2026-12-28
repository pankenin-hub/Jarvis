// Design „Dendrit“: sparsame 2D-Variante ohne WebGL und ohne Leuchteffekt (höchstens 30 Bilder/s).
// Verästelte Dendriten wachsen von innen nach außen, Lichtpunkte laufen als Signale die Äste
// entlang, alte Äste verblassen und wachsen neu. Kern: gestreifte 70er-Sonne mit Türkis-Ring.
// Farben: 70er-Retro-Cyberpunk. Entwurf auf Erics Laptop: ~/Jarvis/Entwürfe/design-dendriten.html
const PAL = ['#ff2e88', '#ff8c1a', '#ffd319', '#00e5d4', '#b14cff', '#ff5e3a'];
const N = 16;
const rnd = (a, b) => a + Math.random() * (b - a);

// Ein Dendrit = Baum aus Segmenten in Polarkoordinaten (r 0..1, Winkel)
function makeTree(angle) {
  const segs = [];
  (function grow(r, a, dir, depth, w) {
    const len = rnd(0.07, 0.13) * (1 - depth * 0.08);
    let nd = dir + rnd(-0.35, 0.35);
    nd = a + Math.max(-0.9, Math.min(0.9, nd - a)); // immer nach außen wachsen
    const r2 = Math.min(1, r + len * Math.cos(nd - a));
    const a2 = a + (len * Math.sin(nd - a)) / Math.max(r2, 0.15);
    segs.push({ r1: r, a1: a, r2, a2, w });
    if (r2 >= 0.98 || depth > 9) return;
    grow(r2, a2, nd, depth + 1, w * 0.86);
    if (Math.random() < 0.42 - depth * 0.02) grow(r2, a2, nd + rnd(0.4, 0.8) * (Math.random() < 0.5 ? -1 : 1), depth + 1, w * 0.7);
  })(0.16, angle, angle, 0, 2.4);
  // Nachfolger vorab merken (spart Suchen je Bild)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    s.next = [];
    for (let j = i + 1; j < segs.length; j++) if (segs[j].r1 === s.r2 && segs[j].a1 === s.a2) s.next.push(j);
  }
  return segs;
}

export function createDendrit(canvas) {
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, R = 0, cx = 0, cy = 0;
  let alive = true;
  let level = 0, target = 0, listen = 0, listenTarget = 0;
  const trees = [];
  const t0 = performance.now();

  function resize() {
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W; canvas.height = H; // Pixelverhältnis 1: spart Rechenzeit
    // Gleiche Lage und Größe wie die 3D-Kugeln: etwas über der Mitte
    R = Math.min(W, H) * 0.3;
    cx = W / 2; cy = H * 0.43;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function spawn(i, t, first) {
    const angle = (i / N) * Math.PI * 2 + rnd(-0.12, 0.12);
    trees[i] = { segs: makeTree(angle), color: PAL[(Math.random() * PAL.length) | 0], born: t - (first ? rnd(0, 9) : 0), life: rnd(9, 15), pulses: [] };
  }
  for (let i = 0; i < N; i++) spawn(i, 0, true);

  const xy = (r, a, rot) => [cx + Math.cos(a + rot) * r * R, cy + Math.sin(a + rot) * r * R];

  let last = 0;
  function frame(now) {
    if (!alive) return;
    requestAnimationFrame(frame);
    // Ruhig: 15 Bilder/s; beim Zuhören/Sprechen 30 Bilder/s (spart im Leerlauf die Hälfte)
    const active = listenTarget > 0 || target > 0.02 || level > 0.02;
    if (now - last < (active ? 33 : 66)) return;
    last = now;
    const speed = reduce.matches ? 0.25 : 1;
    const t = ((now - t0) / 1000) * speed;
    level += (target - level) * 0.2;
    listen += (listenTarget - listen) * 0.12;
    const rot = t * 0.03;

    // Nachleuchten: Altes langsam durchsichtig machen (der HUD-Hintergrund bleibt sichtbar)
    // Nur der Bereich um die Kugel wird bearbeitet (nicht der ganze Bildschirm)
    const bx = Math.max(0, cx - R * 1.35), by = Math.max(0, cy - R * 1.35), bs = R * 2.7;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(bx, by, bs, bs);

    // Oranger Schein beim Zuhören (wie bei den anderen Designs)
    ctx.globalCompositeOperation = 'source-over';
    if (listen > 0.01) {
      const gl = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.25);
      gl.addColorStop(0, `rgba(255,122,0,${0.22 * listen})`);
      gl.addColorStop(1, 'rgba(255,122,0,0)');
      ctx.fillStyle = gl;
      ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    }

    // Retro-Ringe
    ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      ctx.strokeStyle = listen > 0.5 && k === 3 ? `rgba(255,140,26,${0.5 * listen})` : `rgba(255,46,136,${0.08 + 0.04 * k})`;
      ctx.setLineDash(k === 3 ? [2, 10] : []);
      ctx.beginPath(); ctx.arc(cx, cy, R * (0.16 + k * 0.29), 0, 7); ctx.stroke();
    }
    ctx.setLineDash([]);

    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {
      const tr = trees[i], age = t - tr.born;
      if (age > tr.life) { spawn(i, t); continue; }
      const grow = Math.min(1, age / 4) * (1 + level * 0.15); // Wachstumsfront von innen nach außen
      const fade = age > tr.life - 2.5 ? (tr.life - age) / 2.5 : 1;
      ctx.strokeStyle = tr.color;
      ctx.globalAlpha = 0.55 * fade;
      // Äste nach Dicke in zwei Gruppen zeichnen = wenige Zeichenbefehle
      for (const thick of [true, false]) {
        ctx.lineWidth = thick ? 2 : 1;
        ctx.beginPath();
        for (const s of tr.segs) {
          if ((s.w > 1.4) !== thick || s.r1 > grow + 0.16) continue;
          const f = Math.max(0, Math.min(1, (grow + 0.16 - s.r1) / Math.max(s.r2 - s.r1, 1e-3)));
          const [x1, y1] = xy(s.r1, s.a1, rot);
          const [x2, y2] = xy(s.r1 + (s.r2 - s.r1) * f, s.a1 + (s.a2 - s.a1) * f, rot);
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        }
        ctx.stroke();
      }
      // Signale: Lichtpunkte, die nach außen wandern (mehr, wenn Jarvis spricht oder zuhört)
      if (Math.random() < 0.04 + level * 0.25 + listen * 0.06) tr.pulses.push({ seg: 0, p: 0 });
      ctx.fillStyle = '#fff3c4';
      for (const pu of tr.pulses) {
        let s = tr.segs[pu.seg];
        pu.p += 0.18 + level * 0.3;
        while (s && pu.p >= 1) {
          pu.p -= 1;
          pu.seg = s.next.length ? s.next[(Math.random() * s.next.length) | 0] : -1;
          s = tr.segs[pu.seg];
        }
        if (!s || s.r1 > grow + 0.16) { pu.dead = true; continue; }
        const [x, y] = xy(s.r1 + (s.r2 - s.r1) * pu.p, s.a1 + (s.a2 - s.a1) * pu.p, rot);
        ctx.globalAlpha = fade * (0.6 + level * 0.4);
        ctx.beginPath(); ctx.arc(x, y, 1.6 + level * 1.4, 0, 7); ctx.fill();
      }
      tr.pulses = tr.pulses.filter((p) => !p.dead);
    }
    ctx.globalAlpha = 1;

    // Kern: 70er-Sonne mit wandernden Streifen
    const cr = R * (0.13 + level * 0.025);
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, cy - cr, 0, cy + cr);
    g.addColorStop(0, '#ffd319'); g.addColorStop(0.5, '#ff8c1a'); g.addColorStop(1, '#ff2e88');
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, cr, 0, 7); ctx.clip();
    ctx.fillStyle = g; ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
    // Streifen ausstanzen (durchsichtig statt dunkel, passt auf jeden Hintergrund)
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    for (let k = 0; k < 5; k++) { const y = cy + cr * (0.1 + k * 0.2) - ((t * 6) % (cr * 0.2)); ctx.fillRect(cx - cr, y, cr * 2, 1.5 + k * 1.2); }
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = listen > 0.5 ? `rgba(255,140,26,${0.6 + level * 0.4})` : `rgba(0,229,212,${0.5 + level * 0.5})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, cr * 1.18, 0, 7); ctx.stroke();
  }
  requestAnimationFrame(frame);

  return {
    setListening(on) { listenTarget = on ? 1 : 0; },
    setLevel(v) { target = Math.max(0, Math.min(1, v)); },
    info: () => '2D-Canvas (Dendrit)',
    stop() { alive = false; ro.disconnect(); ctx.clearRect(0, 0, W, H); },
  };
}
