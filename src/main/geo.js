// Kartengrundlagen für show_map. Alles liegt lokal (offline):
//  - Welt/Europa: Natural Earth über das Paket world-atlas (gemeinfrei)
//  - Deutschland (Länder, Kreise, Gemeinden): BKG VG250, einmalig mit scripts/build-maps.mjs
//    nach ~/.local/share/jarvis/karten erzeugt (© GeoBasis-DE / BKG, dl-de/by-2-0)
// Hier werden die Gebiete auch den Angaben von Jarvis zugeordnet (Name, ISO-Code oder AGS).
const fs = require('fs');
const os = require('os');
const path = require('path');
const countries = require('i18n-iso-countries');
countries.registerLocale(require('i18n-iso-countries/langs/de.json'));
countries.registerLocale(require('i18n-iso-countries/langs/en.json'));

const KARTEN = path.join(os.homedir(), '.local', 'share', 'jarvis', 'karten');
const LEVELS = {
  welt: { file: () => require.resolve('world-atlas/countries-50m.json'), object: 'countries', attribution: 'Natural Earth' },
  europa: { file: () => require.resolve('world-atlas/countries-50m.json'), object: 'countries', attribution: 'Natural Earth' },
  bundeslaender: { file: () => path.join(KARTEN, 'laender.json'), object: 'laender', attribution: '© GeoBasis-DE / BKG' },
  landkreise: { file: () => path.join(KARTEN, 'kreise.json'), object: 'kreise', attribution: '© GeoBasis-DE / BKG' },
  gemeinden: { file: () => path.join(KARTEN, 'gemeinden.json'), object: 'gemeinden', attribution: '© GeoBasis-DE / BKG' },
};
const LAND_NAMES = { '01': 'Schleswig-Holstein', '02': 'Hamburg', '03': 'Niedersachsen', '04': 'Bremen', '05': 'Nordrhein-Westfalen', '06': 'Hessen', '07': 'Rheinland-Pfalz', '08': 'Baden-Württemberg', '09': 'Bayern', '10': 'Saarland', '11': 'Berlin', '12': 'Brandenburg', '13': 'Mecklenburg-Vorpommern', '14': 'Sachsen', '15': 'Sachsen-Anhalt', '16': 'Thüringen' };

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
  .replace(/\b(landkreis|kreis|stadt|kreisfreie|lk|st\.?|hansestadt|universitatsstadt|wissenschaftsstadt)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

// Einige Gebiete (z. B. Kosovo) haben bei Natural Earth keine Nummer: dann den Namen nehmen
const featureId = (g) => (g.id != null ? String(g.id) : 'n:' + (g.properties?.name || '?'));

const cache = new Map();
function load(level) {
  const L = LEVELS[level];
  if (!L) throw new Error(`Unbekannte Kartenebene „${level}“`);
  if (cache.has(level)) return cache.get(level);
  const file = L.file();
  if (!fs.existsSync(file)) throw new Error(`Kartengrundlage „${level}“ fehlt noch (scripts/build-maps.mjs einmal ausführen).`);
  const text = fs.readFileSync(file, 'utf8');
  const topo = JSON.parse(text);
  const geoms = topo.objects[L.object].geometries;
  // Namen und Codes → Gebiets-ID
  const index = new Map();
  const add = (key, id) => { const k = norm(key); if (!k) return; if (!index.has(k)) index.set(k, new Set()); index.get(k).add(id); };
  for (const g of geoms) {
    const id = featureId(g);
    const p = g.properties || {};
    if (level === 'welt' || level === 'europa') {
      add(p.name, id);
      const a2 = countries.numericToAlpha2(id);
      if (a2) {
        add(a2, id);
        add(countries.alpha2ToAlpha3(a2), id);
        for (const lang of ['de', 'en']) for (const n of [].concat(countries.getName(a2, lang, { select: 'all' }) || [])) add(n, id);
      }
    } else {
      add(p.name, id);
      add(id, id);
      if (p.ags) add(p.ags, id);
    }
  }
  const entry = { text, topo, index, geoms, attribution: L.attribution };
  cache.set(level, entry);
  return entry;
}

// Gebiets-ID zu einer Angabe von Jarvis finden (bei Deutschland optional nur innerhalb eines Landes/Kreises)
function resolve(level, region, within) {
  const { index, geoms } = load(level);
  const r = String(region).trim();
  if (/^\d{2,12}$/.test(r) && !['welt', 'europa'].includes(level)) {
    const hit = geoms.find((g) => featureId(g) === r || g.properties?.ags === r);
    if (hit) return { id: featureId(hit) };
  }
  const key = norm(r);
  let ids = [...(index.get(key) || [])];
  // Kein exakter Treffer: Namen, die so anfangen (z. B. „Neustadt“ → „Neustadt an der Weinstraße“)
  if (!ids.length && key.length >= 4) {
    const set = new Set();
    for (const [k, v] of index) if (k.startsWith(key + ' ')) v.forEach((id) => set.add(id));
    ids = [...set];
  }
  if (within) ids = ids.filter((id) => id.startsWith(within) || ['welt', 'europa'].includes(level));
  if (ids.length === 1) return { id: ids[0] };
  if (ids.length > 1) return { ambiguous: ids.slice(0, 6).map((id) => `${geoms.find((g) => featureId(g) === id).properties.name} (${id})`) };
  return null;
}

// „Sachsen“ oder „14“ oder „Erzgebirgskreis“ → Schlüssel-Präfix, um die Karte einzugrenzen
function withinPrefix(level, within) {
  if (!within || ['welt', 'europa'].includes(level)) return '';
  const w = String(within).trim();
  if (/^\d{2,9}$/.test(w)) return w;
  const land = Object.entries(LAND_NAMES).find(([, n]) => norm(n) === norm(w));
  if (land) return land[0];
  if (level === 'gemeinden') {
    const k = resolve('landkreise', w);
    if (k && k.id) return k.id.slice(0, 5);
  }
  throw new Error(`„${within}“ als Gebiet nicht erkannt (Bundesland-Name oder Schlüssel angeben)`);
}

// Deutsche Ländernamen für Welt/Europa (Natural Earth hat nur englische)
let deNames = null;
function germanNames(level) {
  if (!['welt', 'europa'].includes(level)) return undefined;
  if (deNames) return deNames;
  deNames = {};
  for (const g of load(level).geoms) {
    const id = featureId(g);
    const a2 = countries.numericToAlpha2(id);
    const n = a2 && countries.getName(a2, 'de');
    if (n) deNames[id] = SHORT_DE[a2] || n;
  }
  return deNames;
}
const SHORT_DE = { US: 'USA', GB: 'Großbritannien', RU: 'Russland', KR: 'Südkorea', KP: 'Nordkorea', IR: 'Iran', SY: 'Syrien', VE: 'Venezuela', BO: 'Bolivien', TZ: 'Tansania', CD: 'DR Kongo', CG: 'Kongo', MD: 'Moldau', CZ: 'Tschechien', LA: 'Laos', VN: 'Vietnam', TW: 'Taiwan', MK: 'Nordmazedonien' };

function available() {
  return Object.keys(LEVELS).filter((l) => { try { return fs.existsSync(LEVELS[l].file()); } catch { return false; } });
}

module.exports = { featureId, load, resolve, withinPrefix, available, germanNames, LAND_NAMES };
