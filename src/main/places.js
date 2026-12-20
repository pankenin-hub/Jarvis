// Städte und Gemeinden mit Einwohnerzahl und Lage.
// Deutschland: Wikidata über den amtlichen Gemeindeschlüssel (AGS), nur heute gültige Gemeinden.
// Ausland/Europa/Welt: mitgelieferte Liste der Ballungsräume (Natural Earth).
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
    const text = await res.text();
    try {
      return JSON.parse(text).results.bindings;
    } catch {
      throw new Error('Wikidata-Antwort unvollständig (JSON abgeschnitten)');
    }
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
    let raw;
    for (let attempt = 1; ; attempt++) {
      try {
        raw = await sparql(DE_QUERY, 120000);
        break;
      } catch (err) {
        // abgeschnittene Antwort oder „bitte Pause“: einmal nach kurzer Wartezeit wiederholen
        if (attempt >= 2 || !/JSON|Pause|zu lange|Fehler 5/.test(err.message)) throw err;
        await new Promise((r) => setTimeout(r, 8000));
      }
    }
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
  // Ausland, Europa, Welt: mitgelieferte Liste (Natural Earth, Ballungsräume). Wikidata ist dafür zu
  // langsam und zählt je nach Land ganze Provinzen als „Stadt“ (z. B. Bursa, Chengdu).
  const minPop = Math.max(0, Math.round(min_population || 0));
  const list = worldTowns()
    .filter((o) => (a.kind === 'land' ? o.iso === a.a2 : a.kind === 'europa' ? inEurope(o) : true))
    .filter((o) => o.value >= minPop)
    .slice(0, top);
  if (!list.length) throw new Error(`Keine Orte in „${a.label}“ gefunden`);
  return { area: a.label, places: list, art: 'Ballungsraum', quelle: 'Natural Earth (gemeinfrei), Einwohner = Ballungsraum, UN-Schätzung' };
}

let world = null;
function worldTowns() {
  if (!world) {
    const js = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'orte-welt.json'), 'utf8'));
    world = js.orte.map(([name, iso, lat, lon, value, cap]) => ({ name, iso, lat, lon, value, hauptstadt: !!cap }));
  }
  return world;
}
const EUROPE = new Set('AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GI GR HR HU IE IM IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK'.split(' '));
// Russland und Türkei nur mit ihrem europäischen Teil
function inEurope(o) {
  if (EUROPE.has(o.iso)) return true;
  if (o.iso === 'RU') return o.lon < 60;
  if (o.iso === 'TR') return o.lon < 29.5 && o.lat > 40.5;
  return false;
}

module.exports = { find, parseArea, parsePoint, germanTowns, worldTowns };
