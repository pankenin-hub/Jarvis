// Schwebende 3D-Vorschaufenster für Ergebnisse (Arbeitsblätter, später Mails, Canva …).
// Jarvis wählt selbst eine freie Ecke. Nur zum Ansehen: Klicks gehen nicht hinein.
// Geschlossen wird per Sprache („Das Arbeitsblatt kann zu“).
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
// Ganze Seiten (Arbeitsblätter) sind hoch: rechts zuerst, dann links
const PAGE_CORNERS = ['top-right', 'top-left'];
import { isWebOpen } from './webpanel.js';
const open = new Map(); // id → { el, corner }

const PAGE_CSS = `
  html { background: #fff; }
  body { margin: 0; padding: 14mm 12mm; font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 11pt; line-height: 1.45; color: #111; }
  h1 { font-size: 18pt; margin: 0 0 4mm; } h2 { font-size: 13pt; border-bottom: 1px solid #999; }
  table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid #888; padding: 4px 6px; }
  .kopf { display: flex; justify-content: space-between; font-size: 9pt; color: #444; border-bottom: 1px solid #ccc; margin-bottom: 4mm; }
  .linie { border-bottom: 1px solid #aaa; height: 8mm; } .aufgabe { margin: 3mm 0; }
  [style*="page-break-before"] { border-top: 2px dashed #bbb; margin-top: 10mm; padding-top: 10mm; }
`;

function freeCorner(list = CORNERS) {
  const used = new Set([...open.values()].map((p) => p.corner));
  return list.find((c) => !used.has(c)) || list[open.size % list.length];
}


export function showPreview({ id, name, kind, html, pages, file, big }) {
  if (big) return showBig({ id, name, pages, file });
  const isPage = kind === 'images' || kind === 'page';
  if (open.size >= (isPage ? 2 : 4)) closePreview([...open.keys()][0]);
  // Ist links der Browser offen, bleiben Fenster auf der rechten Seite
  const right = (l) => l.filter((c) => c.endsWith('right'));
  const corner = freeCorner(isWebOpen() ? right(isPage ? PAGE_CORNERS : CORNERS) : isPage ? PAGE_CORNERS : CORNERS);
  const el = document.createElement('section');
  el.className = `preview ${corner}${isPage ? ' a4' : ''}`;
  el.setAttribute('aria-label', `Vorschau: ${name}`);
  const head = document.createElement('header');
  head.innerHTML = `<span class="dot"></span><span class="name"></span><span class="file"></span><button type="button" class="p-close" title="Schließen" aria-label="Schließen">✕</button>`;
  head.querySelector('.p-close').addEventListener('click', () => {
    closePreview(id);
    window.jarvis && window.jarvis.previewClosed && window.jarvis.previewClosed(id);
  });
  head.querySelector('.name').textContent = name;
  head.querySelector('.file').textContent = file || '';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', ''); // keine Skripte, keine Navigation
  frame.setAttribute('tabindex', '-1');
  el.append(head, frame);
  // Scrollen per Mausrad erlaubt, aber kein Fokus: Leertaste & Co. bleiben beim HUD
  el.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.append(el);
  if (kind === 'images') {
    // Seitenbilder direkt (ohne iframe) in einem scrollbaren Bereich: Mausrad, später auch Touch
    const scroller = document.createElement('div');
    scroller.className = 'pages';
    for (const src of pages || []) {
      if (!/^data:image\//.test(src)) continue;
      const img = document.createElement('img');
      img.alt = '';
      img.src = src;
      scroller.append(img);
    }
    frame.replaceWith(scroller);
  } else if (kind === 'page') {
    // HTML-Blatt auf A4-Breite (794 px) setzen und auf die Fensterbreite verkleinern → ganze Seite sichtbar
    const zoom = (frame.clientWidth || 400) / 794;
    frame.srcdoc = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><style>${PAGE_CSS} html { zoom: ${zoom.toFixed(3)}; } body { width: 794px; box-sizing: border-box; min-height: 1123px; }</style></head><body>${html}</body></html>`;
  } else {
    frame.srcdoc = html;
  }
  requestAnimationFrame(() => el.classList.add('in'));
  open.set(id, { el, corner, frame });
}

// KI-Bild: mittig über allem, höchstens 80 % von Breite und Höhe, ohne Verzerrung
function showBig({ id, name, pages, file }) {
  for (const [k, p] of open) if (p.big) closePreview(k); // immer nur ein großes Bild
  const src = (pages || []).find((s) => /^data:image\//.test(s));
  if (!src) return;
  const el = document.createElement('section');
  el.className = 'preview big';
  el.setAttribute('aria-label', `Bild: ${name}`);
  const head = document.createElement('header');
  head.innerHTML = `<span class="dot"></span><span class="name"></span><span class="file"></span><button type="button" class="p-close" title="Schließen" aria-label="Schließen">✕</button>`;
  head.querySelector('.name').textContent = name;
  head.querySelector('.file').textContent = file || '';
  head.querySelector('.p-close').addEventListener('click', () => {
    closePreview(id);
    window.jarvis && window.jarvis.previewClosed && window.jarvis.previewClosed(id);
  });
  const img = document.createElement('img');
  img.alt = name || '';
  // Auf ca. 80 % des Bildschirms vergrößern bzw. verkleinern (Seitenverhältnis bleibt)
  const fit = () => {
    if (!img.naturalWidth) return;
    const k = Math.min((window.innerWidth * 0.8) / img.naturalWidth, (window.innerHeight * 0.8 - 34) / img.naturalHeight);
    img.style.width = `${Math.round(img.naturalWidth * k)}px`;
    img.style.height = `${Math.round(img.naturalHeight * k)}px`;
  };
  img.addEventListener('load', fit);
  window.addEventListener('resize', fit);
  img.src = src;
  el.append(head, img);
  el.addEventListener('mousedown', (e) => e.preventDefault()); // Fokus bleibt beim HUD (Leertaste)
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  open.set(id, { el, corner: 'center', big: true });
}

export function closePreview(id) {
  const p = open.get(id);
  if (!p) return;
  open.delete(id);
  p.el.classList.remove('in');
  p.el.classList.add('out');
  setTimeout(() => p.el.remove(), 600);
}
