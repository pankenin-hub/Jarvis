// API-Kosten von Jarvis mitschreiben (nur Anfragen über den API-Schlüssel; Connector-Aufgaben über
// die claude.ai-Anmeldung laufen über das Abo und erscheinen hier nicht).
// Preise in US-Dollar pro Million Tokens (Stand Ende 2026, laut Anthropic-Preisliste); Websuche 0,01 $.
const fs = require('fs');
const os = require('os');
const path = require('path');

const PRICES = {
  'claude-haiku-5-5': { in: 0.1, out: 0.5, read: 0.01, longIn: 0.5, longOut: 2.5, longFrom: 100000 },
  'claude-opus-5-5': { in: 4, out: 20, read: 0.2 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.1 },
  'claude-opus-5': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, read: 0.5 },
  'claude-sonnet-5': { in: 2, out: 10, read: 0.2 },
  'claude-haiku-4-5': { in: 1, out: 5, read: 0.1 },
};
const FALLBACK = PRICES['claude-opus-5-5']; // unbekanntes Modell: lieber zu hoch schätzen
const SEARCH = 0.01;

const FILE = path.join(os.homedir(), '.local', 'share', 'jarvis', 'kosten.json');
let data = null;
const listeners = new Set();

const day = (d = new Date()) => d.toLocaleDateString('sv-SE'); // JJJJ-MM-TT, Ortszeit
const month = (d = new Date()) => day(d).slice(0, 7);

function load() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = { days: {}, months: {} }; }
  return data;
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(data));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (err) { console.error('[Kosten] Speichern:', err.message); }
}

function priceOf(model) {
  const id = String(model || '').replace(/-\d{8}$/, '');
  return PRICES[id] || Object.entries(PRICES).find(([k]) => id.startsWith(k))?.[1] || FALLBACK;
}

// usage: Anthropic-Antwort .usage
function cost(model, usage) {
  if (!usage) return 0;
  const p = priceOf(model);
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  const long = p.longFrom && input > p.longFrom;
  const pin = long ? p.longIn : p.in;
  const pout = long ? p.longOut : p.out;
  const usd =
    ((usage.input_tokens || 0) * pin +
      (usage.cache_creation_input_tokens || 0) * pin * 1.25 +
      (usage.cache_read_input_tokens || 0) * (p.read != null ? p.read : pin * 0.1) +
      (usage.output_tokens || 0) * pout) / 1e6;
  const searches = (usage.server_tool_use && usage.server_tool_use.web_search_requests) || 0;
  return usd + searches * SEARCH;
}

// Fremdkosten in Dollar (z. B. KI-Bilder bei Google) mitzählen
function recordUsd(usd) {
  return record(null, null, usd);
}

function record(model, usage, fixedUsd) {
  const usd = fixedUsd != null ? fixedUsd : cost(model, usage);
  if (!usd) return 0;
  const d = load();
  d.days[day()] = (d.days[day()] || 0) + usd;
  d.months[month()] = (d.months[month()] || 0) + usd;
  // Nur die letzten 60 Tage aufheben
  const keys = Object.keys(d.days).sort();
  keys.slice(0, Math.max(0, keys.length - 60)).forEach((k) => delete d.days[k]);
  save();
  const s = summary();
  listeners.forEach((fn) => { try { fn(s); } catch {} });
  return usd;
}

function summary(config = {}) {
  const d = load();
  const limit = Number((config.costs && config.costs.monthlyLimitUsd) || 0) || null;
  const m = d.months[month()] || 0;
  return { heute: d.days[day()] || 0, monat: m, limit, ueberLimit: limit ? m >= limit : false };
}

module.exports = { record, recordUsd, summary, cost, onChange: (fn) => listeners.add(fn) };
