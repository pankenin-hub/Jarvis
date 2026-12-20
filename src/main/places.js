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
// Arten von Orten außerhalb Deutschlands. Bewusst nur „Stadt“-Klassen: Die riesige Klasse
// „Gemeinde“ macht die Abfrage so langsam, dass Wikidata abbricht.
const CITY_TYPES = [
  'Q515', // Stadt
  'Q1549591', // Großstadt (ab 100.000)
  'Q1637706', // Millionenstadt
  'Q200250', // Metropole
  'Q5119', // Hauptstadt
];
const BIG_TYPES = ['Q1549591', 'Q1637706', 'Q200250'];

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

// Alle deutschen Gemeinden mit Einwohnerzahl (einmal laden, 30 Tage merken, dann lokal filtern)
const DE_QUERY = `SELECT ?item ?itemLabel ?ags ?pop ?coord WHERE {
  ?item wdt:P439 ?ags ; wdt:P1082 ?pop .
  OPTIONAL { ?item wdt:P625 ?coord . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
}`;

function buildQuery(area, top, minPop, types = CITY_TYPES) {
  const label = 'SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }';
  const limit = Math.min(4 * top, 2000); // mehr holen, Doppelte werden danach entfernt
  let where = '';
  if (area.kind === 'land') where = `?item wdt:P17 ?staat . ?staat wdt:P297 "${area.a2}" .`;
  else if (area.kind === 'europa') where = '?item wdt:P17 ?staat . ?staat wdt:P30 wd:Q46 .';
  return `SELECT ?item ?itemLabel ?pop ?coord ?iso WHERE {
  VALUES ?typ { ${types.map((q) => 'wd:' + q).join(' ')} }
  ?item wdt:P31 ?typ .
  ${where}
  ?item wdt:P1082 ?pop . FILTER(?pop >= ${minPop})
  ?item wdt:P625 ?coord .
  FILTER NOT EXISTS { ?item wdt:P576 ?ende . }
  OPTIONAL { ?item wdt:P17/wdt:P297 ?iso . }
  ${label}
} ORDER BY DESC(?pop) LIMIT ${limit}`;
}

function parsePoint(wkt) {
  const m = /Point\(\s*(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s*\)/.exec(String(wkt || ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

async function sparql(query, timeoutMs = 60000) {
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
function readCache(key, days = CACHE_DAYS) {
  try {
    const f = cacheFile(key);
    if (Date.now() - fs.statSync(f).mtimeMs > days * 864e5) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return null; }
}
function writeCache(key, data) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile(key), JSON.stringify(data));
  } catch { /* Zwischenspeicher ist nur eine Hilfe */ }
}

// Deutsche Gemeinden: nur heute gültige (Schlüssel steht in der amtlichen BKG-Karte);
// aufgelöste Gemeinden wie „Aue“ (seit 2019 Aue-Bad Schlema) fallen so heraus.
async function germanTowns() {
  let rows = readCache('de-alle-v1', 30);
  if (!rows) {
    const raw = await sparql(DE_QUERY, 90000);
    rows = [];
    for (const r of raw) {
      const ags = r.ags?.value;
      const pop = Number(r.pop?.value);
      const name = r.itemLabel?.value;
      if (!/^\d{8}$/.test(ags || '') || !isFinite(pop) || !name || /^Q\d+$/.test(name)) continue;
      const pos = parsePoint(r.coord?.value);
      rows.push({ name, ags, value: pop, lon: pos ? pos[0] : null, lat: pos ? pos[1] : null, qid: r.item.value.split('/').pop() });
    }
    if (rows.length < 5000) throw new Error('Wikidata hat zu wenige Gemeinden geliefert, bitte später noch einmal');
    writeCache('de-alle-v1', rows);
  }
  // heute gültige Schlüssel und Lage (Gebietsmitte) aus der BKG-Karte
  let current = null;
  try {
    const { geoms, topo } = geo.load('gemeinden');
    current = new Map(geoms.map((g) => [g.properties?.ags || String(g.id), g]));
    void topo;
  } catch { /* Karte fehlt: dann ohne diese Prüfung */ }
  // Pro Schlüssel nur ein Eintrag (der größte Wert = meist der aktuelle Stand)
  const best = new Map();
  for (const r of rows) {
    if (current && !current.has(r.ags)) continue;
    const old = best.get(r.ags);
    if (!old || r.value > old.value) best.set(r.ags, r);
  }
  return [...best.values()];
}

// Liefert [{ name, lon, lat, value (Einwohner), ags?, iso?, qid }] nach Einwohnern absteigend
async function find({ area, top = 10, min_population } = {}) {
  const a = parseArea(area);
  top = Math.max(1, Math.min(200, Math.round(top) || 10));
  if (a.kind === 'de') {
    const minPop = Math.max(0, Math.round(min_population || 0));
    const list = (await germanTowns())
      .filter((p) => p.ags.startsWith(a.prefix) && p.value >= minPop && p.lat != null)
      .sort((x, y) => y.value - x.value).slice(0, top);
    if (!list.length) throw new Error(`Keine Orte in „${a.label}“ gefunden`);
    return { area: a.label, places: list };
  }
  const minPop = Math.max(0, Math.round(min_population ?? (a.kind === 'welt' ? 3000000 : a.kind === 'europa' ? 500000 : 100000)));
  const key = JSON.stringify(['v2', a, top, minPop]);
  const cached = readCache(key);
  if (cached) return { area: a.label, places: cached, cached: true };
  let rows;
  try {
    rows = await sparql(buildQuery(a, top, minPop));
  } catch (err) {
    if (!/zu lange/.test(err.message)) throw err;
    rows = await sparql(buildQuery(a, top, Math.max(minPop, 100000), BIG_TYPES)); // schlanker zweiter Versuch
  }
  const byItem = new Map();
  for (const r of rows) {
    const qid = r.item?.value?.split('/').pop();
    const pos = parsePoint(r.coord?.value);
    const pop = Number(r.pop?.value);
    const name = r.itemLabel?.value || qid;
    if (!qid || !pos || !isFinite(pop) || /^Q\d+$/.test(name)) continue;
    const old = byItem.get(qid);
    if (old && old.value >= pop) continue;
    byItem.set(qid, { name, lon: pos[0], lat: pos[1], value: pop, iso: r.iso?.value, qid });
  }
  const places = [...byItem.values()].sort((x, y) => y.value - x.value).slice(0, top);
  if (!places.length) throw new Error(`Keine Orte in „${a.label}“ gefunden (ab ${minPop.toLocaleString('de-DE')} Einwohnern)`);
  writeCache(key, places);
  return { area: a.label, places, cached: false };
}

module.exports = { find, parseArea, buildQuery, parsePoint, germanTowns };
