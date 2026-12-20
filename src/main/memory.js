// Jarvis' Gedächtnis – zwei Schichten, beides nur lokal auf dem Laptop:
// 1. Tagebuch: jedes Gespräch vollständig in einer SQLite-Datei mit Volltextsuche
//    (~/.local/share/jarvis/gedaechtnis.db). Jarvis kann darin suchen.
// 2. Merkzettel: dauerhafte Fakten als lesbare Markdown-Notizen im Vault
//    (Vault/Jarvis/Gedächtnis/<Thema>.md). Nach jedem Austausch fasst das günstige Modell
//    zusammen, was sich zu merken lohnt; beim Gesprächsbeginn liest Jarvis die Notizen.
// Löschen gibt es nur hier und nur auf Erics ausdrücklichen Befehl („Jarvis, vergiss …“).
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_TOPICS = 30;
const NOTES_CHARS = 6000; // so viel Merkzettel kommt in jedes neue Gespräch

let db = null;
function dbPath(config) {
  return (config.memory && config.memory.dbPath) || path.join(os.homedir(), '.local', 'share', 'jarvis', 'gedaechtnis.db');
}
function notesDir(config) {
  return (config.memory && config.memory.notesDir) || path.join((config.files && config.files.vaultDir) || path.join(os.homedir(), 'Vault'), 'Jarvis', 'Gedächtnis');
}

function open(config) {
  if (db) return db;
  const { DatabaseSync } = require('node:sqlite');
  const file = dbPath(config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS tagebuch USING fts5(
    zeit UNINDEXED, gespraech UNINDEXED, wer UNINDEXED, text,
    tokenize = 'unicode61 remove_diacritics 2')`);
  try { fs.chmodSync(file, 0o600); } catch {}
  return db;
}

// ---------- Tagebuch ----------
function log(config, conversation, who, text) {
  if (!text || !String(text).trim()) return;
  try {
    open(config).prepare('INSERT INTO tagebuch (zeit, gespraech, wer, text) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), String(conversation), who, String(text));
  } catch (err) {
    console.error('[Jarvis] Gedächtnis (Tagebuch):', err.message);
  }
}

// Suchbegriffe sicher für FTS5 aufbereiten: jedes Wort als Präfix, alle müssen vorkommen
function ftsQuery(q) {
  const words = String(q).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  return words.slice(0, 8).map((w) => `"${w}"*`).join(' ');
}

function search(config, query, limit = 12) {
  const q = ftsQuery(query);
  if (!q) return [];
  const rows = open(config).prepare(
    `SELECT zeit, wer, snippet(tagebuch, 3, '«', '»', ' … ', 24) AS auszug
     FROM tagebuch WHERE tagebuch MATCH ? ORDER BY zeit DESC LIMIT ?`
  ).all(q, limit);
  return rows.map((r) => ({
    wann: new Date(r.zeit).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    wer: r.wer === 'user' ? 'Eric' : 'Jarvis',
    auszug: r.auszug,
  }));
}

// ---------- Merkzettel ----------
const cleanTopic = (t) => String(t || 'Sonstiges').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || 'Sonstiges';

function notes(config) {
  const dir = notesDir(config);
  if (!fs.existsSync(dir)) return '';
  let out = '';
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    out += `\n## ${f.replace(/\.md$/, '')}\n${fs.readFileSync(path.join(dir, f), 'utf8').replace(/^# .*\n/, '').trim()}\n`;
    if (out.length > NOTES_CHARS) break;
  }
  return out.slice(0, NOTES_CHARS).trim();
}

function remember(config, topic, fact) {
  const dir = notesDir(config);
  fs.mkdirSync(dir, { recursive: true });
  const name = cleanTopic(topic);
  const file = path.join(dir, `${name}.md`);
  if (!fs.existsSync(file) && fs.readdirSync(dir).filter((f) => f.endsWith('.md')).length >= MAX_TOPICS) {
    return remember(config, 'Sonstiges', fact);
  }
  const text = String(fact).replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!text) return null;
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${name}\n\n`;
  if (old.toLowerCase().includes(text.toLowerCase())) return name; // schon bekannt
  fs.writeFileSync(file, `${old.replace(/\n*$/, '\n')}- ${text} (${new Date().toLocaleDateString('de-DE')})\n`);
  return name;
}

// Alte Fakten ersetzen (z. B. wenn sich etwas geändert hat)
function dropFact(config, contains) {
  const dir = notesDir(config);
  if (!fs.existsSync(dir) || !String(contains).trim()) return 0;
  const needle = String(contains).toLowerCase();
  let n = 0;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const file = path.join(dir, f);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const keep = lines.filter((l) => !(l.startsWith('- ') && l.toLowerCase().includes(needle)));
    if (keep.length !== lines.length) {
      n += lines.length - keep.length;
      fs.writeFileSync(file, keep.join('\n'));
    }
  }
  return n;
}

// „Jarvis, vergiss …“: passende Tagebuch-Einträge und Merkzettel-Zeilen löschen
function forget(config, what) {
  const words = String(what).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  if (!words.length) throw new Error('Was genau soll ich vergessen?');
  const q = ftsQuery(what);
  const res = open(config).prepare('DELETE FROM tagebuch WHERE tagebuch MATCH ?').run(q);
  let lines = 0;
  const dir = notesDir(config);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
      const file = path.join(dir, f);
      const all = fs.readFileSync(file, 'utf8').split('\n');
      const keep = all.filter((l) => !(l.startsWith('- ') && words.every((w) => l.toLowerCase().includes(w))));
      if (keep.length !== all.length) {
        lines += all.length - keep.length;
        fs.writeFileSync(file, keep.join('\n'));
      }
    }
  }
  return { tagebuch: Number(res.changes || 0), merkzettel: lines };
}

// ---------- Lernen: nach jedem Austausch Fakten herausziehen (günstiges Modell) ----------
const LEARN_PROMPT = `Du pflegst das Langzeitgedächtnis von Jarvis, dem Assistenten von {NAME}.
Unten stehen die bisherigen Merkzettel und der neueste Austausch. Entscheide, welche DAUERHAFTEN Fakten über {NAME} sich lohnen zu merken: Vorlieben, Personen, Schule (Fächer, Lehrer, Themen, Noten), Pläne und Termine mit Bedeutung, Projekte, Gewohnheiten, Wünsche an Jarvis.
Nicht merken: Smalltalk, Wetter, einmalige Befehle (Musik an, Fenster zu), Dinge, die schon in den Merkzetteln stehen, Passwörter oder Zugangsdaten.
Antworte NUR mit JSON: {"neu":[{"thema":"Schule|Vorlieben|Personen|Pläne|Projekte|Jarvis|Sonstiges","fakt":"kurzer Satz"}],"veraltet":["Textstück eines alten Fakts, der nicht mehr stimmt"]}
Ist nichts zu merken: {"neu":[],"veraltet":[]}`;

async function learn(client, config, model, question, answer) {
  if (config.memory && config.memory.learn === false) return;
  const msg = await client.messages.create({
    model,
    max_tokens: 800,
    output_config: { effort: 'low' },
    system: LEARN_PROMPT.replaceAll('{NAME}', config.name || 'Eric'),
    messages: [{ role: 'user', content: `<merkzettel>\n${notes(config) || '(noch leer)'}\n</merkzettel>\n<austausch>\n${config.name || 'Eric'}: ${question}\nJarvis: ${answer}\n</austausch>` }],
  });
  require('./costs').record(msg.model, msg.usage);
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return;
  }
  for (const old of (data.veraltet || []).slice(0, 5)) if (typeof old === 'string' && old.length > 8) dropFact(config, old);
  for (const f of (data.neu || []).slice(0, 5)) if (f && typeof f.fakt === 'string') remember(config, f.thema, f.fakt);
}

function close() {
  try { db && db.close(); } catch {}
  db = null;
}

module.exports = { log, search, notes, remember, forget, learn, close, notesDir };
