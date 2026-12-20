// Städte und Gemeinden mit Einwohnerzahl und Lage aus Wikidata (frei, ohne Anmeldung).
// Für Deutschland über den amtlichen Gemeindeschlüssel (AGS), sonst über das Land.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const countries = require('i18n-iso-countries');
const geo = require('./geo');

const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'Jarvis-HUD/0.4 (lokaler Sprachassistent; https://github.com/pankenin-hub/Jarvis)';
const CACHE_DIR = path.join(os.homedir(), '.local', 'share', 'jarvis', 'cache', 'orte');
const CACHE_DAYS = 7;

// Arten von Orten, die als Stadt/Gemeinde zählen (außerhalb Deutschlands)
const CITY_TYPES = [
  'Q515', // Stadt
  'Q1549591', // Großstadt
  'Q1637706', // Millionenstadt
  'Q200250', // Metropole
  'Q5119', // Hauptstadt
  'Q3957', // Kleinstadt
  'Q7930989', // Stadt/Ort
  'Q15284', // Gemeinde
  'Q484170', // Gemeinde in Frankreich
  'Q747074', // Gemeinde in Italien
  'Q2074737', // Gemeinde in Spanien
  'Q667509', // Gemeinde in Österreich
  'Q70208', // Gemeinde in der Schweiz
  'Q2039348', // Gemeinde in den Niederlanden
  'Q925381', // Stadt in Polen
  'Q5153359', // Gemeinde in Tschechien
  'Q1093829', // Stadt in den USA
  'Q1115575', // Stadt in China (bezirksfrei)
];

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').trim();

// „Sachsen“, „Erzgebirgskreis“, „Deutschland“, „Frankreich“, „Europa“, „Welt“ → Abfrage-Art
function parseArea(area) {
  const a = String(area || '').trim();
  const n = norm(a);
  if (!n || n === 'deutschland' || n === 'germany' || n === 'de' || n === 'deu') return { kind: 'de', prefix: '', label: 'Deutschland' };
  if (n === 'welt' || n === 'world' || n === 'erde') return { kind: 'welt', label: 'Welt' };
  if (n === 'europa' || n === 'europe') return { kind: 'europa', label: 'Europa' };
  // Deutsches Land, Kreis oder Schlüssel
  try {
    const p = geo.withinPrefix('gemeinden', a);
    if (p) return { kind: 'de', prefix: p, label: a };
  } catch { /* kein deutsches Gebiet */ }
  let a2 = null;
  if (/^[A-Za-z]{2}$/.test(a) && countries.isValid(a.toUpperCase())) a2 = a.toUpperCase();
  else if (/^[A-Za-z]{3}$/.test(a)) a2 = countries.alpha3ToAlpha2(a.toUpperCase()) || null;
  if (!a2) a2 = countries.getAlpha2Code(a, 'de') || countries.getAlpha2Code(a, 'en') || null;
  if (!a2) {
    // ungenaue Schreibweise: über alle Namen suchen
    for (const lang of ['de', 'en']) {
      for (const [code, names] of Object.entries(countries.getNames(lang, { select: 'all' }))) {
        if ([].concat(names).some((x) => norm(x) === n)) { a2 = code; break; }
      }
      if (a2) break;
    }
  }
  if (a2 === 'DE') return { kind: 'de', prefix: '', label: 'Deutschland' };
  if (a2) return { kind: 'land', a2, label: countries.getName(a2, 'de') || a };
  throw new Error(`„${area}“ als Gebiet für Orte nicht erkannt (Bundesland, Landkreis, Staat, Europa oder Welt angeben)`);
}

function buildQuery(area, top, minPop) {
  const label = 'SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }';
  const alive = 'FILTER NOT EXISTS { ?item wdt:P576 ?ende . }';
  const limit = Math.min(4 * top, 2000); // mehr holen, Doppelte werden danach entfernt
  if (area.kind === 'de') {
    const pre = area.prefix ? `FILTER(STRSTARTS(?ags, "${area.prefix.replace(/\D/g, '')}"))` : '';
    return `SELECT ?item ?itemLabel ?ags ?pop ?coord WHERE {
  ?item wdt:P439 ?ags . ${pre}
  ?item wdt:P1082 ?pop . FILTER(?pop >= ${minPop})
  ?item wdt:P625 ?coord .
  ${alive}
  ${label}
} ORDER BY DESC(?pop) LIMIT ${limit}`;
  }
  const types = CITY_TYPES.map((q) => 'wd:' + q).join(' ');
  let where;
  if (area.kind === 'land') where = `?item wdt:P17 ?staat . ?staat wdt:P297 "${area.a2}" .`;
  else if (area.kind === 'europa') where = '?item wdt:P17 ?staat . ?staat wdt:P30 wd:Q46 .';
  else where = '';
  return `SELECT ?item ?itemLabel ?pop ?coord ?iso WHERE {
  ?item wdt:P1082 ?pop . FILTER(?pop >= ${minPop})
  VALUES ?typ { ${types} }
  ?item wdt:P31 ?typ .
  ${where}
  ?item wdt:P625 ?coord .
  OPTIONAL { ?item wdt:P17/wdt:P297 ?iso . }
  ${alive}
  ${label}
} ORDER BY DESC(?pop) LIMIT ${limit}`;
}

function parsePoint(wkt) {
  const m = /Point\(\s*(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s*\)/.exec(String(wkt || ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

async function sparql(query, timeoutMs = 45000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query }).toString(),
      signal: ac.signal,
    });
    if (res.status === 429) throw new Error('Wikidata bittet um eine Pause (zu viele Anfragen). Gleich noch einmal versuchen.');
    if (!res.ok) throw new Error(`Wikidata antwortet mit Fehler ${res.status}`);
    return (await res.json()).results.bindings;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Wikidata hat zu lange gebraucht (Gebiet kleiner wählen oder min_population erhöhen)');
    if (err.message === 'fetch failed') throw new Error('Wikidata ist gerade nicht erreichbar (Internetverbindung prüfen)');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

function cacheFile(key) {
  return path.join(CACHE_DIR, crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json');
}
function readCache(key) {
  try {
    const f = cacheFile(key);
    if (Date.now() - fs.statSync(f).mtimeMs > CACHE_DAYS * 864e5) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return null; }
}
function writeCache(key, data) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile(key), JSON.stringify(data));
  } catch { /* Zwischenspeicher ist nur eine Hilfe */ }
}

// Liefert [{ name, lon, lat, value (Einwohner), ags?, iso?, qid }] nach Einwohnern absteigend
async function find({ area, top = 10, min_population } = {}) {
  const a = parseArea(area);
  top = Math.max(1, Math.min(200, Math.round(top) || 10));
  const minPop = Math.max(0, Math.round(min_population ?? (a.kind === 'welt' ? 1000000 : a.kind === 'europa' ? 200000 : a.kind === 'land' ? 50000 : 0)));
  const key = JSON.stringify([a, top, minPop]);
  const cached = readCache(key);
  if (cached) return { area: a.label, places: cached, cached: true };
  const rows = await sparql(buildQuery(a, top, minPop));
  const byItem = new Map();
  for (const r of rows) {
    const qid = r.item?.value?.split('/').pop();
    const pos = parsePoint(r.coord?.value);
    const pop = Number(r.pop?.value);
    if (!qid || !pos || !isFinite(pop)) continue;
    const name = r.itemLabel?.value || qid;
    if (/^Q\d+$/.test(name)) continue; // ohne Namen nicht brauchbar
    const old = byItem.get(qid);
    // Mehrere Einwohnerzahlen (verschiedene Jahre) → die größte ist meist die aktuelle Stadtgröße; wir nehmen die erste nach Sortierung
    if (old) continue;
    byItem.set(qid, { name, lon: pos[0], lat: pos[1], value: pop, ags: r.ags?.value, iso: r.iso?.value, qid });
  }
  // Gleiche Gemeinde doppelt unter verschiedenen Einträgen (selten): nach AGS zusammenfassen
  const seen = new Set();
  const places = [];
  for (const p of byItem.values()) {
    const k = p.ags || p.qid;
    if (seen.has(k)) continue;
    seen.add(k);
    places.push(p);
    if (places.length >= top) break;
  }
  if (!places.length) throw new Error(`Keine Orte in „${a.label}“ gefunden${minPop ? ` (ab ${minPop.toLocaleString('de-DE')} Einwohnern)` : ''}`);
  writeCache(key, places);
  return { area: a.label, places, cached: false };
}

module.exports = { find, parseArea, buildQuery, parsePoint };
