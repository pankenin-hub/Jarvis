// Amtliche Statistik direkt abrufen, damit Jarvis Zahlen nicht abtippen oder erraten muss:
// - Weltbank (alle Staaten, viele Indikatoren, ohne Anmeldung)
// - Eurostat (EU-Staaten, JSON-stat, ohne Anmeldung)
// - Regionaldatenbank Deutschland (GENESIS, Länder/Kreise/Gemeinden; braucht ein kostenloses Konto
//   oder Token in config.genesis, sonst wird der Gast-Zugang versucht)
// Ergebnisse bekommen eine Kennung (data_id), die show_map direkt übernehmen kann.
const crypto = require('crypto');
const countries = require('i18n-iso-countries');

const UA = 'Jarvis-HUD/0.4 (lokaler Sprachassistent)';
const store = new Map(); // data_id → Datensatz (nur in dieser Sitzung)

async function get(url, { timeoutMs = 45000, headers = {}, method = 'GET', body } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers: { 'User-Agent': UA, ...headers }, body, signal: ac.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`Fehler ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
    return text;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Der Statistik-Server hat zu lange gebraucht');
    if (err.message === 'fetch failed') throw new Error('Statistik-Server nicht erreichbar (Internet?)');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

function keep(ds) {
  const id = 'd' + crypto.randomBytes(3).toString('hex');
  store.set(id, ds);
  if (store.size > 30) store.delete(store.keys().next().value);
  return id;
}

// Für die Antwort an Claude: kurze Übersicht statt aller Zeilen
function summarize(id, ds, maxRows = 40) {
  const rows = ds.rows.filter((r) => typeof r.value === 'number');
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const years = [...new Set(rows.map((r) => r.year))].sort();
  return {
    data_id: id,
    titel: ds.title,
    einheit: ds.unit,
    quelle: ds.source,
    ebene: ds.level,
    jahre: years.length > 6 ? `${years[0]}–${years[years.length - 1]}` : years.join(', '),
    anzahl: rows.length,
    hinweis: ds.note,
    werte: (rows.length <= maxRows ? sorted : [...sorted.slice(0, maxRows / 2), ...sorted.slice(-maxRows / 2)])
      .map((r) => `${r.name || r.code}${r.code && r.name ? ` (${r.code})` : ''}: ${r.value.toLocaleString('de-DE')}${years.length > 1 ? ` [${r.year}]` : ''}`),
    ...(rows.length > maxRows ? { gekuerzt: `nur die ${maxRows / 2} größten und kleinsten Werte gezeigt` } : {}),
  };
}

// ---------- Weltbank ----------
// indicator z. B. SP.POP.TOTL, NY.GDP.PCAP.CD; countries: 'all' oder ISO3-Liste; year: Zahl oder leer = jeweils neuester Wert
async function worldbank({ indicator, countries: cs = 'all', year }) {
  if (!/^[A-Za-z0-9._]+$/.test(indicator || '')) throw new Error('indicator ungültig (z. B. SP.POP.TOTL)');
  const list = Array.isArray(cs) ? cs.join(';') : cs || 'all';
  if (!/^[A-Za-z;]+$/.test(list)) throw new Error('countries: ISO3-Codes oder all');
  const q = year ? `date=${Number(year)}` : 'mrnev=1';
  const text = await get(`https://api.worldbank.org/v2/country/${list}/indicator/${indicator}?format=json&per_page=20000&${q}`);
  const json = JSON.parse(text);
  if (!Array.isArray(json) || json.length < 2 || !Array.isArray(json[1])) {
    const msg = json?.[0]?.message?.[0]?.value;
    throw new Error(`Weltbank: ${msg || 'keine Daten'} (Indikator-Code prüfen)`);
  }
  const rows = [];
  let title = indicator;
  for (const r of json[1]) {
    if (r.value == null) continue;
    const iso3 = r.countryiso3code;
    const a2 = iso3 && countries.alpha3ToAlpha2(iso3);
    if (!a2) continue; // Regionen/Aggregate wie „Euro area“ weglassen
    title = r.indicator?.value || title;
    rows.push({ code: iso3, name: countries.getName(a2, 'de') || r.country?.value, value: Number(r.value), year: Number(r.date) });
  }
  if (!rows.length) throw new Error('Weltbank: keine Werte für diese Auswahl');
  const ds = { title, unit: '', source: `Weltbank (${indicator})`, level: 'welt', rows };
  return summarize(keep(ds), ds);
}

// ---------- Eurostat (JSON-stat 2.0) ----------
const EUROSTAT_GEO_FIX = { EL: 'GR', UK: 'GB', XK: 'XK' };
async function eurostat({ dataset, filters = {}, year, lang = 'DE' }) {
  if (!/^[A-Za-z0-9_$]+$/.test(dataset || '')) throw new Error('dataset ungültig (z. B. demo_pjan, une_rt_a, nama_10_pc)');
  const p = new URLSearchParams({ format: 'JSON', lang });
  for (const [k, v] of Object.entries(filters || {})) for (const x of [].concat(v)) p.append(k, String(x));
  if (year) p.set('time', String(year));
  else if (!filters.time && !filters.sinceTimePeriod) p.set('lastTimePeriod', '1');
  const text = await get(`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${dataset}?${p}`, { timeoutMs: 60000 });
  const js = JSON.parse(text);
  if (js.error) throw new Error(`Eurostat: ${[].concat(js.error).map((e) => e.label || e.status).join('; ')}`);
  const ids = js.id || [];
  const size = js.size || [];
  const dims = js.dimension || {};
  // Alle Dimensionen außer geo und time müssen genau einen Wert haben, sonst nachfragen
  const open = ids.filter((d, i) => d !== 'geo' && d !== 'time' && size[i] > 1);
  if (open.length) {
    const info = open.map((d) => {
      const cat = dims[d].category;
      const codes = Object.keys(cat.index).slice(0, 15).map((c) => `${c}=${cat.label?.[c] || c}`);
      return `${d} (${dims[d].label}): ${codes.join(', ')}${Object.keys(cat.index).length > 15 ? ', …' : ''}`;
    });
    throw new Error(`Eurostat: Bitte in filters je einen Wert festlegen für ${info.join(' | ')}`);
  }
  const gi = ids.indexOf('geo');
  const ti = ids.indexOf('time');
  if (gi < 0) throw new Error('Eurostat: Datensatz hat keine Länder-/Regionsangabe');
  const geoIdx = dims.geo.category.index;
  const geoLab = dims.geo.category.label || {};
  const timeIdx = ti >= 0 ? dims.time.category.index : { '': 0 };
  const strides = size.map((_, i) => size.slice(i + 1).reduce((a, b) => a * b, 1));
  const rows = [];
  for (const [g, gpos] of Object.entries(geoIdx)) {
    // je Gebiet den neuesten vorhandenen Wert
    let best = null;
    for (const [t, tpos] of Object.entries(timeIdx)) {
      const flat = gpos * strides[gi] + (ti >= 0 ? tpos * strides[ti] : 0);
      const v = js.value?.[flat] ?? js.value?.[String(flat)];
      if (v == null) continue;
      if (!best || t > best.year) best = { year: t, value: Number(v) };
    }
    if (!best) continue;
    const code = EUROSTAT_GEO_FIX[g] || g;
    if (/^(EU|EA|EFTA|EEA)/.test(g)) continue; // Summen wie EU27_2020 weglassen
    rows.push({ code, name: (code.length === 2 && countries.getName(code, 'de')) || geoLab[g] || g, value: best.value, year: Number(best.year) || best.year });
  }
  if (!rows.length) throw new Error('Eurostat: keine Werte für diese Auswahl');
  const unit = (() => { const u = dims.unit?.category; return u ? Object.values(u.label || {})[0] : ''; })();
  const nuts = rows.some((r) => r.code.length > 2);
  const ds = { title: js.label || dataset, unit, source: `Eurostat (${dataset})`, level: nuts ? 'nuts' : 'europa', rows, note: nuts ? 'Enthält NUTS-Regionen; auf der Europa-Karte erscheinen nur Staaten.' : undefined };
  return summarize(keep(ds), ds);
}

// ---------- Regionaldatenbank Deutschland (GENESIS 2020) ----------
const GENESIS = 'https://www.regionalstatistik.de/genesisws/rest/2020';
const EBENE = { laender: 'DLAND', kreise: 'KREISE', gemeinden: 'GEMEIN' };

function genesisAuth(config) {
  const g = config.genesis || {};
  if (g.token) return { username: g.token };
  if (g.user && g.password) return { username: g.user, password: g.password };
  return { username: 'GAST', password: 'GAST' };
}

async function genesisPost(config, endpoint, params, timeoutMs) {
  const body = new URLSearchParams({ language: 'de', ...params }).toString();
  let text;
  try {
    text = await get(`${GENESIS}/${endpoint}`, { method: 'POST', body, timeoutMs, headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...genesisAuth(config) } });
  } catch (err) {
    if (/Fehler 401|"Code":15/.test(err.message)) {
      const g = config.genesis || {};
      throw new Error(g.token || g.user
        ? 'Regionaldatenbank: Die Zugangsdaten in config.genesis werden nicht angenommen (Token bzw. Benutzer/Passwort prüfen).'
        : 'Regionaldatenbank: Dafür braucht Eric ein kostenloses Konto auf regionalstatistik.de; den Token trägt er in config.json unter genesis.token ein. Bis dahin Weltbank/Eurostat oder Websuche nutzen.');
    }
    throw err;
  }
  if (/^\s*\{/.test(text)) {
    const js = JSON.parse(text);
    const st = js.Status || js.status;
    if (st && st.Code && st.Code !== 0 && st.Type === 'Fehler') {
      if (/anmeld|login|passw|benutzer/i.test(st.Content || '')) throw new Error('Regionaldatenbank: Anmeldung nötig. Eric braucht ein kostenloses Konto auf regionalstatistik.de (Benutzer/Passwort oder Token in config.genesis).');
      throw new Error(`Regionaldatenbank: ${st.Content}`);
    }
    return js;
  }
  return text;
}

async function regionalFind(config, term) {
  const js = await genesisPost(config, 'find/find', { term, category: 'tables', pagelength: '30' }, 30000);
  const tables = (js.Tables || []).map((t) => `${t.Code}: ${t.Content}${t.Time ? ` (${t.Time})` : ''}`);
  return { treffer: tables.length, tabellen: tables.slice(0, 30), tipp: 'Endung -01-4 bzw. -4 = Kreise, -5 = Gemeinden, -3/-2 = Länder' };
}

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const split = (l) => l.split(';').map((x) => x.replace(/^"|"$/g, '').trim());
  const head = split(lines[0]);
  return lines.slice(1).map((l) => { const c = split(l); return Object.fromEntries(head.map((h, i) => [h, c[i]])); });
}
const num = (s) => {
  if (s == null) return null;
  const t = String(s).trim();
  if (!t || /^[-.x/…]+$/.test(t)) return null; // „-“, „.“, „x“ = kein Wert
  const v = Number(t.replace(/\./g, '').replace(',', '.'));
  return isFinite(v) ? v : null;
};

async function regional(config, { table, ebene = 'kreise', within = '', year, merkmal, filter = {} }) {
  if (!/^[0-9A-Za-z-]+$/.test(table || '')) throw new Error('table ungültig (z. B. 12411-01-01-4)');
  const params = { name: table, area: 'all', compress: 'false', format: 'ffcsv' };
  if (year) { params.startyear = String(year); params.endyear = String(year); } else params.timeslices = '1';
  if (EBENE[ebene]) params.regionalvariable = EBENE[ebene];
  if (within) params.regionalkey = `${String(within).replace(/\D/g, '')}*`;
  const text = await genesisPost(config, 'data/tablefile', params, 90000);
  if (typeof text !== 'string') throw new Error('Regionaldatenbank: unerwartete Antwort (keine Tabelle)');
  const recs = parseCsv(text);
  if (!recs.length) throw new Error('Regionaldatenbank: Tabelle ist leer');
  const cols = Object.keys(recs[0]);
  // Merkmals-Spalten: 1_variable_code / 1_variable_attribute_code / …_label
  const vars = [...new Set(cols.map((c) => (/^(\d+)_variable_code$/.exec(c) || [])[1]).filter(Boolean))];
  const regVar = vars.find((n) => /^(DLAND|KREISE|GEMEIN|REGBEZ|STAG|DINSG)/.test(recs[0][`${n}_variable_code`] || ''));
  if (!regVar) throw new Error(`Regionaldatenbank: keine Regionsspalte gefunden (Spalten: ${cols.slice(0, 20).join(', ')})`);
  const valueCodeCol = cols.find((c) => c === 'value_variable_code');
  const valueLabelCol = cols.find((c) => c === 'value_variable_label');
  let rows = recs;
  // Welcher Wert (Merkmal)? Standard: das erste
  const valueVars = valueCodeCol ? [...new Set(rows.map((r) => r[valueCodeCol]))] : [];
  if (valueVars.length > 1) {
    const want = merkmal || valueVars[0];
    rows = rows.filter((r) => r[valueCodeCol] === want || (valueLabelCol && r[valueLabelCol] === want));
    if (!rows.length) throw new Error(`Regionaldatenbank: Merkmal „${merkmal}“ nicht gefunden. Möglich: ${valueVars.map((v) => `${v}=${recs.find((r) => r[valueCodeCol] === v)[valueLabelCol] || ''}`).join(', ')}`);
  }
  // Weitere Gliederungen (z. B. Geschlecht, Altersgruppe): per filter festlegen, sonst „Insgesamt“ bzw. leer nehmen
  const others = vars.filter((n) => n !== regVar);
  const choices = [];
  for (const n of others) {
    const code = recs[0][`${n}_variable_code`];
    const attrCol = `${n}_variable_attribute_code`;
    const labelCol = `${n}_variable_attribute_label`;
    const attrs = [...new Set(rows.map((r) => r[attrCol]))];
    if (attrs.length <= 1) continue;
    let pick = filter[code];
    if (!pick) {
      const total = attrs.find((a) => !a) ?? rows.find((r) => /insgesamt|zusammen/i.test(r[labelCol] || ''))?.[attrCol];
      if (total !== undefined) pick = total;
    }
    if (pick === undefined) {
      choices.push(`${code} (${recs[0][`${n}_variable_label`]}): ${attrs.slice(0, 12).map((a) => `${a}=${rows.find((r) => r[attrCol] === a)[labelCol]}`).join(', ')}`);
      continue;
    }
    rows = rows.filter((r) => r[attrCol] === pick);
  }
  if (choices.length) throw new Error(`Regionaldatenbank: Bitte in filter je einen Wert festlegen für ${choices.join(' | ')}`);
  const valCol = cols.find((c) => c === 'value') || cols.find((c) => /^value$|_value$|wert/i.test(c));
  const timeCol = cols.find((c) => c === 'time') || cols.find((c) => /^time/.test(c));
  const out = new Map();
  for (const r of rows) {
    const code = r[`${regVar}_variable_attribute_code`];
    const v = num(r[valCol]);
    if (!code || v == null) continue;
    const y = String(r[timeCol] || '').slice(0, 4);
    const old = out.get(code);
    if (!old || y > old.year) out.set(code, { code, name: r[`${regVar}_variable_attribute_label`], value: v, year: Number(y) || y });
  }
  if (!out.size) throw new Error('Regionaldatenbank: keine Werte gefunden');
  const label = valueLabelCol ? rows[0][valueLabelCol] : table;
  const unit = rows[0].value_unit || '';
  const level = regVar && /^DLAND/.test(recs[0][`${regVar}_variable_code`]) ? 'bundeslaender' : /^KREISE/.test(recs[0][`${regVar}_variable_code`]) ? 'landkreise' : 'gemeinden';
  const ds = { title: `${label}`, unit, source: `Regionaldatenbank Deutschland (${table}), © Statistische Ämter des Bundes und der Länder, dl-de/by-2-0`, level, rows: [...out.values()] };
  return summarize(keep(ds), ds);
}

function take(id) {
  const ds = store.get(id);
  if (!ds) throw new Error(`Datensatz ${id} nicht (mehr) vorhanden; bitte statistik erneut abrufen`);
  return ds;
}

module.exports = { worldbank, eurostat, regional, regionalFind, take, parseCsv, summarize, keep };
