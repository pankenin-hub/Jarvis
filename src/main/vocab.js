// Erics Fachwörter-Liste (Standard: Vault/Jarvis/Fachwörter.md, in Obsidian bearbeitbar).
// - Listenpunkte unter Überschriften: Fachwörter (kommagetrennt), die Jarvis als Hinweis bekommt
// - Tabelle „| Gehört | Gemeint |“ und Zeilen „- Gehört → Gemeint“: Hörfehler, die nach der Erkennung
//   automatisch korrigiert werden. Steht beim Gemeinten etwas in Klammern (Kontext), wird NICHT
//   automatisch ersetzt; dann entscheidet Claude anhand des Hinweises im System-Prompt.
const fs = require('fs');
const os = require('os');
const path = require('path');
const files = require('./files');

const DEFAULT = path.join(__dirname, 'fachwoerter.default.md');
let cache = { mtime: 0, file: null, rules: [], words: [], hints: [] };

function filePath(config) {
  const rel = (config.stt && config.stt.vocabFile) || 'Vault/Jarvis/Fachwörter.md';
  return files.absPath(config, rel);
}

// Gibt es die Datei noch nicht, wird die Grundliste angelegt (nie überschreiben)
function ensure(config) {
  const f = filePath(config);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.copyFileSync(DEFAULT, f, fs.constants.COPYFILE_EXCL);
  }
  return f;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const splitList = (s) => s.split(/[,;\/]/).map((w) => w.replace(/[*_`„“"]/g, '').trim()).filter(Boolean);

function addPair(heard, meant, rules, hints) {
  const m = meant.replace(/[*_`]/g, '').trim();
  if (!m) return;
  const context = /\(.*\)/.test(m) || /\(.*\)/.test(heard);
  for (const h of splitList(heard.replace(/\(.*?\)/g, ''))) {
    if (h.length < 3) continue;
    if (context) { hints.push(`„${h}“ kann „${m}“ bedeuten`); continue; }
    // Am Wortanfang, Groß/klein egal, kurze Endungen (z. B. „-n“, „-s“) bleiben erhalten
    rules.push({ re: new RegExp(`(?<![\\p{L}\\p{N}])${escRe(h).replace(/\s+/g, '\\s+')}(?=\\p{L}{0,3}(?![\\p{L}\\p{N}]))`, 'giu'), right: m });
    hints.push(`„${h}“ = „${m}“`);
  }
}

function load(config) {
  let f;
  try { f = ensure(config); } catch { f = DEFAULT; }
  let st;
  try { st = fs.statSync(f); } catch { return cache; }
  if (cache.file === f && cache.mtime === st.mtimeMs) return cache;
  const rules = [], words = [], hints = [];
  for (const raw of fs.readFileSync(f, 'utf8').split('\n')) {
    const line = raw.trim();
    const row = line.match(/^\|(.+)\|$/);
    if (row) {
      const cells = row[1].split('|').map((c) => c.trim());
      if (cells.length >= 2 && !/^-+$/.test(cells[0].replace(/:/g, '')) && !/^gehört$/i.test(cells[0])) addPair(cells[0], cells[1], rules, hints);
      continue;
    }
    const arrow = line.match(/^[-*]\s*(.+?)\s*(?:→|->|=>)\s*(.+)$/);
    if (arrow) { addPair(arrow[1], arrow[2], rules, hints); continue; }
    const item = line.match(/^[-*]\s+(.+)$/);
    if (item) words.push(...splitList(item[1].replace(/\(.*?\)/g, '')));
  }
  cache = { mtime: st.mtimeMs, file: f, rules, words: [...new Set(words)].slice(0, 300), hints: hints.slice(0, 100) };
  return cache;
}

function fix(config, text) {
  let t = text;
  try { for (const r of load(config).rules) t = t.replace(r.re, r.right); } catch {}
  return t;
}

// Text für den System-Prompt
function promptText(config) {
  const { words, hints } = load(config);
  if (!words.length && !hints.length) return '';
  return `Die Spracherkennung verhört sich manchmal. Klingt ein Wort seltsam, ist oft ein Fachwort gemeint.${words.length ? ` Fachwörter: ${words.join(', ')}.` : ''}${hints.length ? ` Bekannte Hörfehler: ${hints.join('; ')}.` : ''}`;
}

// Neuen Eintrag ans Ende anhängen (Jarvis-Werkzeug); nie etwas löschen
function add(config, right, wrongs = []) {
  const f = ensure(config);
  const r = String(right || '').replace(/[\n|#→]/g, ' ').trim().slice(0, 60);
  if (!r) throw new Error('Wort fehlt');
  const w = (wrongs || []).map((x) => String(x).replace(/[\n|#→,]/g, ' ').trim().slice(0, 60)).filter((x) => x.length >= 3);
  const text = fs.readFileSync(f, 'utf8');
  const head = /\n## Von Jarvis ergänzt\s*\n/.test(text) ? '' : '\n\n## Von Jarvis ergänzt';
  const entry = w.length ? `- ${w.join(', ')} → ${r}` : `- ${r}`;
  fs.appendFileSync(f, `${head}\n${entry}`);
  return { datei: f, eintrag: entry };
}

function words(config) {
  try { return load(config).words; } catch { return []; }
}

module.exports = { fix, promptText, add, filePath, words };
