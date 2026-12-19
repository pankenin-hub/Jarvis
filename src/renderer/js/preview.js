// Schwebende 3D-Vorschaufenster für Ergebnisse (Arbeitsblätter, später Mails, Canva …).
// Jarvis wählt selbst eine freie Ecke. Nur zum Ansehen: Klicks gehen nicht hinein.
// Geschlossen wird per Sprache („Das Arbeitsblatt kann zu“).
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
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

function freeCorner() {
  const used = new Set([...open.values()].map((p) => p.corner));
  return CORNERS.find((c) => !used.has(c)) || CORNERS[open.size % CORNERS.length];
}

export function showPreview({ id, name, kind, html, file }) {
  if (open.size >= 4) closePreview([...open.keys()][0]);
  const corner = freeCorner();
  const el = document.createElement('section');
  el.className = `preview ${corner}`;
  el.setAttribute('aria-label', `Vorschau: ${name}`);
  const head = document.createElement('header');
  head.innerHTML = `<span class="dot"></span><span class="name"></span><span class="file"></span>`;
  head.querySelector('.name').textContent = name;
  head.querySelector('.file').textContent = file || '';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', ''); // keine Skripte, keine Navigation
  frame.setAttribute('tabindex', '-1');
  frame.srcdoc = kind === 'page' ? `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><style>${PAGE_CSS}</style></head><body>${html}</body></html>` : html;
  el.append(head, frame);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  open.set(id, { el, corner, frame });
}

export function closePreview(id) {
  const p = open.get(id);
  if (!p) return;
  open.delete(id);
  p.el.classList.remove('in');
  p.el.classList.add('out');
  setTimeout(() => p.el.remove(), 600);
}
