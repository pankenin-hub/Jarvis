// Firefox per Sprache: Erics normales Firefox (mit seinen Logins) wird über die eingebaute
// Fernsteuerung (WebDriver BiDi) bedient: Seiten öffnen, lesen, scrollen, klicken, tippen.
// Damit das geht, muss Firefox mit „--remote-debugging-port“ gestartet sein. Läuft Firefox schon
// ohne, bittet Jarvis darum, es einmal zu schließen – zwei Firefox mit demselben Profil gehen nicht.
// Das Fenster wird unter KDE per KWin-Skript rechts oben platziert (ca. 2/3 Breite × 2/3 Höhe).
const { spawn, execFile } = require('child_process');
const net = require('net');
const kwin = require('./kwin');

const PORT = 9222;
let ws = null;
let nextId = 1;
const pending = new Map();
let context = null; // aktueller Tab

function sh(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 5000 }, (err, out) => resolve(err ? '' : String(out))));
}

async function firefoxRunning() {
  return (await sh('pgrep', ['-x', 'firefox'])).trim() !== '' || (await sh('pgrep', ['-f', '/usr/lib/firefox/firefox'])).trim() !== '';
}

// Lauscht jemand auf dem Fernsteuerungs-Port? (einfacher TCP-Test)
function portOpen() {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port: PORT });
    const done = (ok) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(800, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) return reject(new Error('Keine Verbindung zu Firefox'));
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => pending.has(id) && (pending.delete(id), reject(new Error(`Firefox antwortet nicht (${method})`))), 20000);
  });
}

async function connect() {
  if (ws && ws.readyState === 1) return;
  await new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws://127.0.0.1:${PORT}/session`);
    sock.onopen = () => resolve();
    sock.onerror = () => reject(new Error('Verbindung zu Firefox fehlgeschlagen'));
    sock.onclose = () => {
      if (ws === sock) ws = null;
      context = null;
    };
    sock.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.type === 'error' ? p.reject(new Error(msg.message || msg.error)) : p.resolve(msg.result);
      }
    };
    ws = sock;
  });
  try {
    await send('session.new', { capabilities: {} });
  } catch (err) {
    ws.close();
    ws = null;
    if (/maximum number of active sessions/i.test(err.message))
      throw new Error('Firefox ist noch mit einer alten Fernsteuerung verbunden. Bitte Firefox einmal schließen, dann öffne ich es neu.');
    throw err;
  }
}

// Firefox (falls nötig) starten, verbinden, Fenster platzieren
async function ensure() {
  if (!(await portOpen())) {
    if (await firefoxRunning()) {
      throw new Error('Firefox läuft schon, aber ohne Fernsteuerung. Bitte Firefox einmal schließen, dann öffne ich es neu, so dass ich es bedienen kann.');
    }
    const p = spawn('firefox', ['--remote-debugging-port', String(PORT)], { detached: true, stdio: 'ignore' });
    p.unref();
    for (let i = 0; i < 40 && !(await portOpen()); i++) await new Promise((r) => setTimeout(r, 250));
    setTimeout(() => placeWindow(), 1500);
  }
  await connect();
  if (!context) {
    const tree = await send('browsingContext.getTree', { maxDepth: 0 });
    context = tree.contexts[0] && tree.contexts[0].context;
  }
  return context;
}

// KDE/KWin: Firefox rechts oben platzieren und nach vorne holen
// PID des fernsteuerbaren Firefox (nur dieses Fenster wird verschoben, nie ein anderes Firefox)
async function remotePid() {
  // Nur echte Firefox-Prozesse (Prozessname „firefox“), nicht Shell-Wrapper mit ähnlicher Befehlszeile
  const line = (await sh('pgrep', ['-a', '-x', 'firefox'])).split('\n').find((l) => new RegExp(`--remote-debugging-port[ =]${PORT}\\b`).test(l));
  return line ? Number(line.split(' ')[0]) || 0 : 0;
}

async function placeWindow() {
  const pid = await remotePid();
  if (!pid) return;
  const script = `
    for (const w of workspace.windowList()) {
      if (w.pid === ${pid} && w.normalWindow) {
        const a = workspace.clientArea(KWin.MaximizeArea, w);
        w.setMaximize(false, false);
        w.frameGeometry = { x: a.x + Math.round(a.width / 3), y: a.y, width: Math.round(a.width * 2 / 3), height: Math.round(a.height * 2 / 3) };
        workspace.activeWindow = w;
      }
    }`;
  await kwin.runScript(script, 'jarvis-firefox');
}

async function evaluate(expr) {
  const ctx = await ensure();
  const r = await send('script.evaluate', { expression: expr, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none' });
  if (r.type === 'exception') throw new Error(r.exceptionDetails && r.exceptionDetails.text ? r.exceptionDetails.text : 'Fehler auf der Seite');
  const v = r.result;
  return v && 'value' in v ? v.value : null;
}

// Seite lesen: Titel, Adresse, sichtbarer Text und nummerierte Bedienelemente
const READ_JS = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const els = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [contenteditable=true]')].filter(vis).slice(0, 120);
  els.forEach((el, i) => el.setAttribute('data-jarvis', String(i + 1)));
  const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  const kind = (el) => el.type === 'password' ? 'passwortfeld' : el.matches('input,textarea,[contenteditable=true]') ? 'eingabe' : el.tagName === 'SELECT' ? 'auswahl' : el.tagName === 'A' ? 'link' : 'knopf';
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000);
  return JSON.stringify({ titel: document.title, adresse: location.href, text, elemente: els.map((el, i) => (i + 1) + ': ' + kind(el) + ' „' + label(el) + '“') });
})()`;

async function open(url) {
  const ctx = await ensure();
  await send('browsingContext.navigate', { context: ctx, url, wait: 'interactive' });
  placeWindow();
  return read();
}

async function read() {
  const out = await evaluate(READ_JS);
  return out ? JSON.parse(out) : {};
}

// Knöpfe, bei denen etwas Verbindliches passiert: nur nach ausdrücklicher Bestätigung von Eric
const RISKY = /kauf|bestell|bezahl|zahlungspflichtig|checkout|kasse|warenkorb|abonn|buchen|absenden|abschicken|senden|send|submit|post|veröffentlich|anmelden|einloggen|login|log in|sign in|registrier|passwort|löschen|delete|kündig|bestätig|pay|buy|order/i;

const SEARCH_HOSTS = /(^|\.)(duckduckgo\.com|google\.[a-z.]+|bing\.com|youtube\.com|wikipedia\.org|ecosia\.org|startpage\.com|spotify\.com)$/i;
// Prüft im Seitenkontext, ob Feld Nr. n ein Suchfeld ist (dann darf Jarvis frei abschicken)
const isSearchJs = (n) => `(() => { if (${SEARCH_HOSTS}.test(location.hostname) && /^(\\/|\\/search|\\/results|\\/wiki\\/.*)?$/.test(location.pathname)) return true; const el = document.querySelector('[data-jarvis="${Number(n)}"]'); const f = el && el.form; return !!el && (el.type === 'search' || el.getAttribute('role') === 'searchbox' || /such|search|query|^q$/i.test((el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '')) || (f && f.getAttribute('role') === 'search')); })()`;
const labelJs = (n) => `(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); if (!el) return null; return (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().slice(0, 80) + ' ' + (el.type === 'submit' ? 'submit' : ''); })()`;
const clickJs = (n) => `(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); el.scrollIntoView({block:'center'}); el.click(); return 'ok'; })()`;
const fillJs = (n, text) => `(() => {
    const el = document.querySelector('[data-jarvis="${Number(n)}"]');
    if (!el) return 'nicht gefunden';
    if (el.type === 'password') return 'passwort';
    el.focus();
    if (el.isContentEditable) el.textContent = ${JSON.stringify(String(text))};
    else { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set; set.call(el, ${JSON.stringify(String(text))}); }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`;
const submitFormJs = (n) => `(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); const f = el && el.form; if (f) { f.requestSubmit ? f.requestSubmit() : f.submit(); } return 'ok'; })()`;
const scrollJs = (direction) => { const dy = { down: 0.8, up: -0.8, top: -1e6, bottom: 1e6 }[direction] || 0.8; return `window.scrollBy({ top: ${Math.abs(dy) > 10 ? dy : `innerHeight * ${dy}`}, behavior: 'smooth' }), 'ok'`; };
function searchUrl(query, site = 'web') {
  const q = encodeURIComponent(query);
  return {
    web: `https://duckduckgo.com/?q=${q}`,
    youtube: `https://www.youtube.com/results?search_query=${q}`,
    wikipedia: `https://de.wikipedia.org/w/index.php?search=${q}`,
  }[site] || `https://duckduckgo.com/?q=${q}`;
}

async function click(n, confirmed) {
  const label = await evaluate(`(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); if (!el) return null; return (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().slice(0, 80) + ' ' + (el.type === 'submit' ? 'submit' : ''); })()`);
  if (label === null) throw new Error('Element nicht gefunden – Seite bitte neu lesen');
  if (RISKY.test(label) && !confirmed) {
    throw new Error(`„${label.trim()}“ könnte etwas Verbindliches auslösen (Kauf, Absenden, Anmelden). Frag Eric zuerst und klicke erst nach klarer Zustimmung mit confirmed=true.`);
  }
  await evaluate(`(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); el.scrollIntoView({block:'center'}); el.click(); return 'ok'; })()`);
  await new Promise((r2) => setTimeout(r2, 1200));
  return read();
}

async function type(n, text, submit, confirmed) {
  const r = await evaluate(`(() => {
    const el = document.querySelector('[data-jarvis="${Number(n)}"]');
    if (!el) return 'nicht gefunden';
    if (el.type === 'password') return 'passwort';
    el.focus();
    if (el.isContentEditable) el.textContent = ${JSON.stringify(String(text))};
    else { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set; set.call(el, ${JSON.stringify(String(text))}); }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`);
  if (r === 'passwort') throw new Error('In Passwortfelder tippe ich grundsätzlich nicht.');
  if (r !== 'ok') throw new Error('Feld nicht gefunden – Seite bitte neu lesen');
  if (submit) {
    // Suchfelder darf Jarvis frei abschicken, alles andere (Formulare) nur nach Bestätigung
    const isSearch = await evaluate(`(() => { if (${SEARCH_HOSTS}.test(location.hostname) && /^(\\/|\\/search|\\/results|\\/wiki\\/.*)?$/.test(location.pathname)) return true; const el = document.querySelector('[data-jarvis="${Number(n)}"]'); const f = el && el.form; return !!el && (el.type === 'search' || el.getAttribute('role') === 'searchbox' || /such|search|query|^q$/i.test((el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '')) || (f && f.getAttribute('role') === 'search')); })()`);
    if (!isSearch && !confirmed) throw new Error('Text ist eingetragen, aber noch nicht abgeschickt: Das ist kein Suchfeld. Frag zuerst nach und schicke erst nach klarer Zustimmung mit confirmed=true ab.');
    const ctx = await ensure();
    const before = await evaluate('location.href');
    await evaluate(`(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); el && el.focus(); return 'ok'; })()`);
    await send('input.performActions', { context: ctx, actions: [{ type: 'key', id: 'kb', actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
    await new Promise((r2) => setTimeout(r2, 1500));
    // Hat Enter nichts bewirkt, das Formular direkt abschicken
    if ((await evaluate('location.href').catch(() => before)) === before) {
      await evaluate(`(() => { const el = document.querySelector('[data-jarvis="${Number(n)}"]'); const f = el && el.form; if (f) { f.requestSubmit ? f.requestSubmit() : f.submit(); } return 'ok'; })()`).catch(() => {});
      await new Promise((r2) => setTimeout(r2, 1500));
    }
  }
  return read();
}

// Suchen direkt per Adresse (zuverlässiger als Tippen)
async function search(query, site = 'web') {
  const q = encodeURIComponent(query);
  const url = {
    web: `https://duckduckgo.com/?q=${q}`,
    youtube: `https://www.youtube.com/results?search_query=${q}`,
    wikipedia: `https://de.wikipedia.org/w/index.php?search=${q}`,
  }[site] || `https://duckduckgo.com/?q=${q}`;
  return open(url);
}

async function scroll(direction) {
  const dy = { down: 0.8, up: -0.8, top: -1e6, bottom: 1e6 }[direction] || 0.8;
  await evaluate(`window.scrollBy({ top: ${Math.abs(dy) > 10 ? dy : `innerHeight * ${dy}`}, behavior: 'smooth' }), 'ok'`);
  return 'ok';
}

async function back() {
  await evaluate('history.back(), "ok"');
  await new Promise((r) => setTimeout(r, 1200));
  return read();
}

// Beim Beenden von Jarvis die Fernsteuerung sauber abmelden (Firefox erlaubt nur eine)
function stop() {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify({ id: nextId++, method: 'session.end', params: {} }));
    ws.close();
  } catch {}
}

module.exports = { open, search, read, click, type, scroll, back, placeWindow, stop,
  // gemeinsam mit dem eingebauten Jarvis-Browser genutzt
  READ_JS, RISKY, isSearchJs, labelJs, clickJs, fillJs, submitFormJs, scrollJs, searchUrl };
