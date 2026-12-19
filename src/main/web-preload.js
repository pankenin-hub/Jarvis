// Läuft in jeder Seite des Jarvis-Browsers (isoliert von der Seite selbst).
// Erkennt eine deutliche Wischgeste mit einem Finger quer über den Browser:
// von links nach rechts → groß, von rechts nach links → wieder klein an die linke Seite.
const { ipcRenderer } = require('electron');

let start = null;
window.addEventListener('touchstart', (e) => {
  start = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
}, { passive: true, capture: true });
window.addEventListener('touchmove', (e) => { if (e.touches.length > 1) start = null; }, { passive: true, capture: true });
window.addEventListener('touchend', (e) => {
  if (!start) return;
  const p = e.changedTouches[0];
  const dx = p.clientX - start.x;
  const dy = p.clientY - start.y;
  const dt = Date.now() - start.t;
  start = null;
  // Mindestens ein Drittel der Breite, eher waagrecht als senkrecht, zügig
  if (Math.abs(dx) > window.innerWidth / 3 && Math.abs(dy) < Math.abs(dx) * 0.5 && dt < 900) {
    ipcRenderer.sendToHost('jarvis-swipe', dx > 0 ? 'right' : 'left');
  }
}, { passive: true, capture: true });

// Leertaste (Mikrofon), Tab (Chat) und Esc gehören Jarvis, solange man nicht gerade in ein Feld tippt
const editable = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const typing = editable(document.activeElement);
  if (e.key === 'Escape' || (!typing && (e.code === 'Space' || e.key === 'Tab'))) {
    e.preventDefault();
    e.stopImmediatePropagation();
    ipcRenderer.sendToHost('jarvis-key', { key: e.key, code: e.code });
  }
}, true);
