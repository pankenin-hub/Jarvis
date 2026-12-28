// Ton global leiser stellen, solange Jarvis zuhört (Leertaste) oder spricht:
// ALLE Wiedergaben (Spotify, Firefox-Videos, andere Programme) über PipeWire/PulseAudio (pactl),
// nur Jarvis' eigene Stimme/Töne nicht. Videos im eingebauten Jarvis-Browser laufen über
// Jarvis' eigenen Audiokanal; die senkt main.js über onChange direkt in der Webseite ab.
const { execFile, execFileSync } = require('child_process');

const LEVELS = { listen: 8, speak: 25 };
// Abspieler, über die Jarvis selbst spricht (Edge/Piper/espeak) – nie absenken
const OWN_PLAYERS = /^(ffplay|aplay|paplay|pw-play|pw-cat|espeak-ng|espeak|mpv|sox|play)$/i;

function pactl(args) {
  return new Promise((resolve) => execFile('pactl', args, { timeout: 3000 }, (err, out) => resolve(err ? '' : out)));
}

function isOwn(p) {
  const name = String(p['application.name'] || '');
  const bin = String(p['application.process.binary'] || '');
  const node = String(p['node.name'] || p['media.name'] || '');
  const pid = Number(p['application.process.id']);
  // pw-play setzt weder application.name noch binary, nur node.name
  return /^jarvis$/i.test(name) || OWN_PLAYERS.test(bin) || /^(pw-play|pw-cat|ffplay|paplay|aplay)\b/i.test(node) || pid === process.pid || ownPids.has(pid);
}
let ownPids = new Set();
function setOwnPids(pids) { ownPids = new Set(pids.map(Number)); }
// Von Jarvis gestartete Abspieler (Stimme); nach 10 min vergessen
function addOwnPid(pid) {
  if (!pid) return;
  ownPids.add(pid);
  setTimeout(() => ownPids.delete(pid), 600000).unref();
}

function volOf(s) {
  const ch = s.volume && Object.values(s.volume)[0];
  return (ch && ch.value_percent) || '100%';
}

let ownLow = []; // eigene Kanäle mit zu leiser (z. B. vom System gemerkter) Lautstärke
async function otherInputs() {
  const out = await pactl(['-f', 'json', 'list', 'sink-inputs']);
  try {
    const all = JSON.parse(out);
    ownLow = all.filter((s) => isOwn(s.properties || {}) && (parseInt(volOf(s)) < 95 || s.mute)).map((s) => String(s.index));
    return all.filter((s) => !isOwn(s.properties || {})).map((s) => ({ id: String(s.index), vol: volOf(s) }));
  } catch {
    return [];
  }
}
// Jarvis' eigene Stimme immer voll laut (das System merkt sich sonst eine einmal abgesenkte Lautstärke)
async function fixOwn() {
  const ids = ownLow;
  ownLow = [];
  await Promise.all(ids.flatMap((id) => [pactl(['set-sink-input-volume', id, '100%']), pactl(['set-sink-input-mute', id, '0'])]));
}

const reasons = new Set();
let saved = null; // Map id -> ursprüngliche Lautstärke
let listeners = [];
let watch = null;
const level = () => Math.min(...[...reasons].map((r) => LEVELS[r] || 25));
const scaled = (vol, pct) => `${Math.round((parseInt(vol) || 100) * pct / 100)}%`;

// Frisch nachsehen; neue Kanäle (gerade gestartetes Video) mit Originallautstärke merken und absenken
async function lowerAll() {
  const pct = level();
  const now = await otherInputs();
  if (!saved) saved = new Map();
  const ids = new Set(now.map((i) => i.id));
  for (const id of [...saved.keys()]) if (!ids.has(id)) saved.delete(id); // Tab/Programm zu
  for (const i of now) if (!saved.has(i.id)) saved.set(i.id, i.vol);
  await fixOwn();
  await Promise.all([...saved].map(([id, vol]) => pactl(['set-sink-input-volume', id, scaled(vol, pct)])));
}

let queue = Promise.resolve();
function apply() {
  queue = queue.then(async () => {
    if (reasons.size) {
      await lowerAll();
      if (!watch) watch = setInterval(() => { if (reasons.size) queue = queue.then(lowerAll).catch(() => {}); }, 1000);
    } else {
      if (watch) { clearInterval(watch); watch = null; }
      if (saved) {
        const old = saved;
        saved = null;
        await Promise.all([...old].map(([id, vol]) => pactl(['set-sink-input-volume', id, vol])));
      }
    }
    const f = reasons.size ? level() / 100 : null;
    for (const fn of listeners) { try { fn(f); } catch {} }
  }).catch(() => {});
  return queue;
}

// duck(true/false) = wegen Sprechen; duck('listen', true/false) = wegen Zuhören
function duck(reason, on) {
  if (typeof reason === 'boolean') [reason, on] = ['speak', reason];
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  return apply();
}

// fn(faktor) – faktor 0..1 beim Absenken, null beim Zurückstellen
function onChange(fn) { listeners.push(fn); }

// Beim Beenden von Jarvis: Lautstärke sofort zurück (synchron)
function restoreNow() {
  reasons.clear();
  if (watch) { clearInterval(watch); watch = null; }
  if (!saved) return;
  for (const [id, vol] of saved) {
    try { execFileSync('pactl', ['set-sink-input-volume', id, vol], { timeout: 1000 }); } catch {}
  }
  saved = null;
}

module.exports = { duck, restoreNow, onChange, setOwnPids, addOwnPid, isOwn };
