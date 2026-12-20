// KI-Bilder erzeugen und bearbeiten über Googles Gemini-API (Nano Banana 3).
// - Schlüssel nur lokal in config.json (images.apiKey), trägt Eric selbst ein
// - festes Monatslimit (Standard 50 Bilder), danach wird nichts mehr erzeugt
// - Bilder landen in ~/Jarvis/Bilder/JJJJ-MM/, nie überschrieben, nie gelöscht
//   (Bilder-Ordner ist wie das Gedächtnis von den Ordner-Limits ausgenommen:
//    das Monatslimit schützt hier schon vor Endlosschleifen)
const fs = require('fs');
const os = require('os');
const path = require('path');
// files.js braucht Electron; die Bilder-Erweiterung für die Claude-App läuft ohne. Deshalb erst bei Bedarf laden.
const filesMod = () => require('./files');
const jarvisDir = (config) => path.resolve(String((config.files && config.files.workDir) || path.join(os.homedir(), 'Jarvis')).replace(/^~(?=$|\/)/, os.homedir()));

const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-nano-banana-3';
const PRICE_USD = { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }; // laut Google, Stand Dez. 2026
const COUNTER = path.join(os.homedir(), '.local', 'share', 'jarvis', 'bilder-zaehler.json');
const ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

const month = (d = new Date()) => d.toLocaleDateString('sv-SE').slice(0, 7);

function settings(config) {
  const c = config.images || {};
  return {
    apiKey: c.apiKey || '',
    model: c.model || DEFAULT_MODEL,
    size: ['1K', '2K', '4K'].includes(c.size) ? c.size : '1K',
    limit: Number.isFinite(Number(c.monthlyLimit)) && Number(c.monthlyLimit) >= 0 ? Number(c.monthlyLimit) : 50,
    dir: c.dir ? c.dir.replace(/^~(?=$|\/)/, os.homedir()) : null,
  };
}

function readCounter() {
  try { return JSON.parse(fs.readFileSync(COUNTER, 'utf8')); } catch { return {}; }
}
function count(m = month()) {
  return readCounter()[m] || 0;
}
function addCount(n) {
  const c = readCounter();
  c[month()] = (c[month()] || 0) + n;
  fs.mkdirSync(path.dirname(COUNTER), { recursive: true });
  fs.writeFileSync(COUNTER + '.tmp', JSON.stringify(c));
  fs.renameSync(COUNTER + '.tmp', COUNTER);
}

function status(config) {
  const s = settings(config);
  const used = count();
  return { eingerichtet: !!s.apiKey, modell: s.model, groesse: s.size, monat: month(), erzeugt: used, limit: s.limit, uebrig: Math.max(0, s.limit - used), preisProBildUsd: PRICE_USD[s.size] };
}

// Zielordner: ~/Jarvis/Bilder/JJJJ-MM
function targetDir(config) {
  const s = settings(config);
  const root = s.dir || path.join(jarvisDir(config), 'Bilder');
  const dir = path.join(root, month());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function slug(text) {
  return String(text || 'Bild').normalize('NFC').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Bild';
}

function saveImage(config, base, buf, ext) {
  const dir = targetDir(config);
  const stamp = new Date().toLocaleString('sv-SE').slice(0, 16).replace(' ', ' ').replace(':', '-');
  let target = path.join(dir, `${stamp} ${slug(base)}.${ext}`);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stamp} ${slug(base)} (${i}).${ext}`);
  fs.writeFileSync(target, buf, { flag: 'wx' });
  return target;
}

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[ext] || null;
}

// prompt: Beschreibung bzw. Änderungswunsch; inputs: Bild-Pfade (Jarvis/… oder Vault/…) zum Bearbeiten
async function generate(config, { prompt, inputs = [], aspect_ratio, name }, opts = {}) {
  const resolveInput = opts.resolveInput || ((rel) => filesMod().absPath(config, rel));
  const s = settings(config);
  if (!s.apiKey) throw new Error('Bilderzeugung ist noch nicht eingerichtet: Der Gemini-Schlüssel fehlt in config.json unter images.apiKey (trägt Eric selbst ein).');
  const used = count();
  if (used >= s.limit) throw new Error(`Monatslimit erreicht: ${used} von ${s.limit} Bildern im ${month()} erzeugt. Ab dem 1. des nächsten Monats geht es weiter (oder Eric erhöht images.monthlyLimit).`);
  const parts = [];
  for (const rel of inputs.slice(0, 6)) {
    const abs = resolveInput(rel);
    const mime = mimeOf(abs);
    if (!mime) throw new Error(`„${rel}“ ist kein Bild (png, jpg, webp)`);
    if (!fs.existsSync(abs)) throw new Error(`„${rel}“ nicht gefunden`);
    if (fs.statSync(abs).size > MAX_INPUT_BYTES) throw new Error(`„${rel}“ ist zu groß (höchstens 15 MB)`);
    parts.push({ inline_data: { mime_type: mime, data: fs.readFileSync(abs).toString('base64') } });
  }
  parts.push({ text: String(prompt) });
  const imageConfig = { imageSize: s.size };
  if (ASPECTS.includes(aspect_ratio)) imageConfig.aspectRatio = aspect_ratio;
  const body = { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'], imageConfig } };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 180000);
  let res, json;
  try {
    res = await fetch(`${API}/${encodeURIComponent(s.model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.apiKey },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    json = await res.json().catch(() => ({}));
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Google hat zu lange gebraucht (über 3 Minuten). Es wurde kein Bild gezählt.');
    throw new Error('Google ist gerade nicht erreichbar (Internetverbindung prüfen).');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const msg = json?.error?.message || `Fehler ${res.status}`;
    if (res.status === 400 && /API key/i.test(msg)) throw new Error('Google lehnt den Schlüssel ab (images.apiKey prüfen).');
    if (res.status === 403) throw new Error(`Google verweigert den Zugriff: ${msg.slice(0, 200)} (Abrechnung im AI Studio aktiv?)`);
    if (res.status === 404) throw new Error(`Modell „${s.model}“ nicht gefunden: ${msg.slice(0, 200)}`);
    if (res.status === 429) throw new Error(`Google meldet ein Limit (zu viele Anfragen oder Budget erreicht): ${msg.slice(0, 200)}`);
    throw new Error(`Google meldet: ${msg.slice(0, 300)}`);
  }
  const cand = json.candidates?.[0];
  const outParts = cand?.content?.parts || [];
  const images = outParts.filter((p) => !p.thought && (p.inlineData || p.inline_data)).map((p) => p.inlineData || p.inline_data);
  const text = outParts.filter((p) => !p.thought && p.text).map((p) => p.text).join(' ').trim();
  if (!images.length) {
    const why = cand?.finishReason || json.promptFeedback?.blockReason || 'kein Bild geliefert';
    throw new Error(`Google hat kein Bild erzeugt (${why})${text ? ': ' + text.slice(0, 200) : ''}. Es wurde kein Bild gezählt.`);
  }
  const saved = [];
  for (const img of images.slice(0, 4)) {
    const mime = img.mimeType || img.mime_type || 'image/png';
    const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
    saved.push(saveImage(config, name || prompt, Buffer.from(img.data, 'base64'), ext));
  }
  addCount(saved.length);
  const st = status(config);
  const jd = jarvisDir(config);
  return { files: saved.map((f) => (f.startsWith(jd + path.sep) ? path.join('Jarvis', path.relative(jd, f)) : f)), abs: saved, text, status: st, kostenUsd: saved.length * (PRICE_USD[s.size] || 0) };
}

module.exports = { generate, status, settings, PRICE_USD, DEFAULT_MODEL };
