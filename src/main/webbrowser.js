// Eingebauter Jarvis-Browser: ein Browserfenster direkt im HUD (Electron <webview>).
// Liegt links gegenüber vom Arbeitsblatt, schräg wie die anderen Fenster. Wischen nach rechts
// macht ihn groß, nach links wieder klein. Bedient wird er wie Firefox: öffnen, lesen, klicken …
// Eigenes Profil (persist:jarvis-web): Anmeldungen bleiben erhalten, getrennt von Erics Firefox.
const ff = require('./firefox'); // gemeinsame Seiten-Skripte und Sicherheitsregeln

let send = () => {};
let guest = null;            // webContents der Seite im HUD
let waiters = [];

function init(sendToUi) { send = sendToUi; }

// Vom Hauptprozess aufgerufen, sobald das <webview> im HUD eine Seite bekommt
function attach(wc) {
  guest = wc;
  wc.on('destroyed', () => { if (guest === wc) guest = null; });
  // Neue Fenster/Tabs (target=_blank) im selben Browser öffnen statt eines Extra-Fensters
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) wc.loadURL(url);
    return { action: 'deny' };
  });
  const w = waiters; waiters = [];
  w.forEach((fn) => fn(wc));
}

function getGuest(timeout = 6000) {
  if (guest && !guest.isDestroyed()) return Promise.resolve(guest);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Der Jarvis-Browser ist nicht offen.')), timeout);
    waiters.push((wc) => { clearTimeout(t); resolve(wc); });
  });
}

function settled(wc, ms = 10000) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); wc.removeListener('did-stop-loading', done); setTimeout(resolve, 300); };
    const t = setTimeout(done, ms);
    if (!wc.isLoading()) setTimeout(() => (wc.isLoading() ? wc.once('did-stop-loading', done) : done()), 400);
    else wc.once('did-stop-loading', done);
  });
}

async function evaluate(expr) {
  const wc = await getGuest();
  return wc.executeJavaScript(expr, true);
}

async function read() {
  const out = await evaluate(ff.READ_JS);
  return out ? JSON.parse(out) : {};
}

async function open(url) {
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  send('web:open', { url });
  const wc = await getGuest(8000);
  if (wc.getURL() !== url) await wc.loadURL(url).catch(() => {}); // Fehler (z. B. Abbruch durch Weiterleitung) egal
  await settled(wc);
  return read();
}

const search = (query, site) => open(ff.searchUrl(query, site));

async function click(n, confirmed) {
  const label = await evaluate(ff.labelJs(n));
  if (label === null) throw new Error('Element nicht gefunden – Seite bitte neu lesen');
  if (ff.RISKY.test(label) && !confirmed) {
    throw new Error(`„${label.trim()}“ könnte etwas Verbindliches auslösen (Kauf, Absenden, Anmelden). Frag Eric zuerst und klicke erst nach klarer Zustimmung mit confirmed=true.`);
  }
  await evaluate(ff.clickJs(n));
  await settled(await getGuest(), 6000);
  return read();
}

async function type(n, text, submit, confirmed) {
  const r = await evaluate(ff.fillJs(n, text));
  if (r === 'passwort') throw new Error('In Passwortfelder tippe ich grundsätzlich nicht.');
  if (r !== 'ok') throw new Error('Feld nicht gefunden – Seite bitte neu lesen');
  if (submit) {
    const isSearch = await evaluate(ff.isSearchJs(n));
    if (!isSearch && !confirmed) throw new Error('Text ist eingetragen, aber noch nicht abgeschickt: Das ist kein Suchfeld. Frag zuerst nach und schicke erst nach klarer Zustimmung mit confirmed=true ab.');
    const wc = await getGuest();
    const before = wc.getURL();
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await new Promise((res) => setTimeout(res, 1500));
    if (wc.getURL() === before) await evaluate(ff.submitFormJs(n)).catch(() => {});
    await settled(wc, 6000);
  }
  return read();
}

async function scroll(direction) {
  await evaluate(ff.scrollJs(direction));
  return 'ok';
}

async function back() {
  const wc = await getGuest();
  const h = wc.navigationHistory;
  if (h ? h.canGoBack() : wc.canGoBack()) (h ? h.goBack() : wc.goBack());
  await settled(wc, 6000);
  return read();
}

// Größe: 'gross' (fast ganzer Bildschirm) oder 'klein' (links, schräg)
function size(mode) { send('web:size', mode === 'gross' ? 'gross' : 'klein'); return 'ok'; }
function close() { send('web:close'); return 'ok'; }

module.exports = { init, attach, open, search, read, click, type, scroll, back, size, close };
