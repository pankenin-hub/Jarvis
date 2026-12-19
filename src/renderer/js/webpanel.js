// Eingebauter Browser im HUD. Klein: links gegenüber vom Arbeitsblatt, schräg wie die anderen Fenster.
// Wischen von links nach rechts über den Browser → groß, von rechts nach links → wieder klein.
// Oben gibt es außerdem Knöpfe für Zurück, Groß/Klein und Schließen.
const PARTITION = 'persist:jarvis-web';
let panel = null;
let view = null;

function setSize(mode) {
  if (!panel) return;
  panel.classList.toggle('full', mode === 'gross');
  panel.classList.toggle('side', mode !== 'gross');
  panel.querySelector('.w-size').textContent = mode === 'gross' ? '⤡' : '⤢';
  panel.querySelector('.w-size').title = mode === 'gross' ? 'Klein (nach links wischen)' : 'Groß (nach rechts wischen)';
}

function swipe(dir) { setSize(dir === 'right' ? 'gross' : 'klein'); }

function build(url) {
  panel = document.createElement('section');
  panel.className = 'webpanel side';
  panel.setAttribute('aria-label', 'Jarvis-Browser');
  panel.innerHTML = `
    <header>
      <span class="dot"></span><span class="w-title">Browser</span><span class="w-url"></span>
      <button type="button" class="w-back" title="Zurück">◀</button>
      <button type="button" class="w-size" title="Groß (nach rechts wischen)">⤢</button>
      <button type="button" class="w-close" title="Schließen">✕</button>
    </header>`;
  view = document.createElement('webview');
  view.setAttribute('partition', PARTITION);
  view.setAttribute('src', url);
  panel.append(view);
  document.body.append(panel);

  // Knöpfe: kein Fokus, damit die Leertaste beim Mikrofon bleibt
  panel.querySelector('header').addEventListener('mousedown', (e) => e.preventDefault());
  panel.querySelector('.w-back').onclick = () => view.canGoBack() && view.goBack();
  panel.querySelector('.w-size').onclick = () => setSize(panel.classList.contains('full') ? 'klein' : 'gross');
  panel.querySelector('.w-close').onclick = close;

  // Wischen auf der Kopfleiste (Finger oder Maus)
  const head = panel.querySelector('header');
  let sx = null;
  head.addEventListener('pointerdown', (e) => { sx = e.clientX; });
  head.addEventListener('pointerup', (e) => {
    if (sx !== null && Math.abs(e.clientX - sx) > 80) swipe(e.clientX > sx ? 'right' : 'left');
    sx = null;
  });

  // Wischen und Tasten aus der Seite selbst (web-preload.js)
  view.addEventListener('ipc-message', (e) => {
    if (e.channel === 'jarvis-swipe') swipe(e.args[0]);
    if (e.channel === 'jarvis-key') {
      view.blur();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: e.args[0].key, code: e.args[0].code, bubbles: true }));
    }
  });
  const showUrl = () => {
    try { panel.querySelector('.w-url').textContent = new URL(view.getURL()).hostname.replace(/^www\./, ''); } catch {}
  };
  view.addEventListener('page-title-updated', (e) => { panel.querySelector('.w-title').textContent = e.title || 'Browser'; });
  view.addEventListener('did-navigate', showUrl);
  view.addEventListener('did-navigate-in-page', showUrl);
  requestAnimationFrame(() => panel.classList.add('in'));
}

export function openWeb(url) {
  if (!panel) build(url);
  else if (view.getURL() !== url) view.loadURL(url).catch(() => {});
}

export function sizeWeb(mode) { setSize(mode); }

export function close() {
  if (!panel) return;
  const p = panel;
  panel = null;
  view = null;
  p.classList.remove('in');
  setTimeout(() => p.remove(), 500);
}

export const isWebOpen = () => !!panel;
