// Webcam: Live-Bild in einem schwebenden Fenster mit Auslöser.
// Fotos erscheinen als Miniaturen gestaffelt rechts daneben (die letzten 5),
// ältere nur noch als kleine Symbole. Schließen beendet Kamera (Lampe aus) und Fotoleiste.
// Fotos werden als JPG in ~/Jarvis/Kamera gespeichert (über den Hauptprozess).
const MAX_THUMBS = 5;
let state = null; // { el, video, stream, strip, shots: [{url, file}] }

export function isWebcamOpen() {
  return !!state;
}

export async function openWebcam() {
  if (state) return true;
  const el = document.createElement('section');
  el.className = 'webcam';
  el.setAttribute('aria-label', 'Webcam');
  el.innerHTML = `
    <div class="cam-win">
      <header><span class="dot"></span><span class="name">Webcam</span>
        <button type="button" class="p-close" title="Schließen" aria-label="Webcam schließen">✕</button></header>
      <div class="cam-view"><video autoplay muted playsinline></video><div class="cam-msg"></div>
        <button type="button" class="cam-shutter" title="Foto aufnehmen" aria-label="Foto aufnehmen"><span></span></button>
        <div class="cam-flash"></div></div>
    </div>
    <div class="cam-strip" aria-label="Aufgenommene Fotos"><div class="cam-thumbs"></div><div class="cam-icons"></div></div>`;
  // Fokus bleibt beim HUD (Leertaste = Sprechen)
  el.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.append(el);
  const video = el.querySelector('video');
  state = { el, video, stream: null, shots: [] };
  el.querySelector('.p-close').addEventListener('click', () => closeWebcam());
  el.querySelector('.cam-shutter').addEventListener('click', () => takePhoto());
  requestAnimationFrame(() => el.classList.add('in'));
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
    if (!state || state.el !== el) {
      stream.getTracks().forEach((t) => t.stop()); // inzwischen geschlossen
      return false;
    }
    state.stream = stream;
    video.srcObject = stream;
    return true;
  } catch (err) {
    el.querySelector('.cam-msg').textContent = `Kamera nicht verfügbar: ${err.message || err.name}`;
    return false;
  }
}

export function closeWebcam() {
  if (!state) return;
  const { el, stream, shots } = state;
  state = null;
  if (stream) stream.getTracks().forEach((t) => t.stop()); // Kamera wirklich freigeben (Lampe aus)
  el.classList.remove('in');
  el.classList.add('out');
  setTimeout(() => {
    el.remove();
    shots.forEach((s) => URL.revokeObjectURL(s.url));
  }, 500);
}

export async function takePhoto() {
  if (!state || !state.stream) return null;
  const { video, el } = state;
  const w = video.videoWidth || 1280;
  const h = video.videoHeight || 720;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(video, 0, 0, w, h);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob || !state) return null;
  // kurzer Blitz als Rückmeldung
  const flash = el.querySelector('.cam-flash');
  flash.classList.remove('go');
  void flash.offsetWidth;
  flash.classList.add('go');
  const shot = { url: URL.createObjectURL(blob), file: null };
  state.shots.push(shot);
  renderStrip();
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const r = window.jarvis && window.jarvis.savePhoto ? await window.jarvis.savePhoto(bytes) : null;
    if (r && r.file) shot.file = r.file;
  } catch (err) {
    console.error('Foto speichern:', err);
  }
  return shot;
}

function renderStrip() {
  if (!state) return;
  const thumbs = state.el.querySelector('.cam-thumbs');
  const icons = state.el.querySelector('.cam-icons');
  const shots = state.shots;
  const recent = shots.slice(-MAX_THUMBS).reverse(); // neuestes oben
  const older = shots.slice(0, Math.max(0, shots.length - MAX_THUMBS)).reverse();
  thumbs.replaceChildren(
    ...recent.map((s, i) => {
      const img = document.createElement('img');
      img.src = s.url;
      img.alt = `Foto ${shots.length - i}`;
      img.style.setProperty('--i', i);
      return img;
    })
  );
  icons.replaceChildren(
    ...older.map((s, i) => {
      const d = document.createElement('span');
      d.className = 'cam-icon';
      d.title = `Foto ${older.length - i}`;
      d.style.backgroundImage = `url(${s.url})`;
      return d;
    })
  );
  state.el.classList.toggle('has-shots', shots.length > 0);
}
