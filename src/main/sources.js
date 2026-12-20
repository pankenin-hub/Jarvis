// Datenquellen für das HUD. Läuft im Hauptprozess (Node), damit es keine
// Browser-Sperren (CORS) gibt. Jede Funktion liefert { ok, data } oder { ok:false, error }.

const os = require('os');
const { execFile } = require('child_process');
const Parser = require('rss-parser');
const ical = require('node-ical');
const icloud = require('./icloud');

const rss = new Parser({ timeout: 10000, headers: { 'User-Agent': 'Jarvis-HUD/0.1' } });

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Jarvis-HUD/0.1', Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} bei ${new URL(url).host}`);
  return res.json();
}

const wrap = (fn) => async (...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (err) {
    console.error('[Jarvis]', err.message);
    return { ok: false, error: err.message };
  }
};

// ---------- Wetter (Open-Meteo, kostenlos, kein Schlüssel nötig) ----------
let cachedPlace = null;
async function resolveLocation(loc) {
  if (loc.latitude != null && loc.longitude != null) return loc;
  if (cachedPlace) return cachedPlace;
  const q = encodeURIComponent(loc.city || 'Berlin');
  const geo = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${q}&count=1&language=de`);
  const hit = geo.results && geo.results[0];
  if (!hit) throw new Error(`Ort „${loc.city}“ nicht gefunden`);
  cachedPlace = { city: hit.name, latitude: hit.latitude, longitude: hit.longitude };
  return cachedPlace;
}

async function weather(config) {
  const loc = await resolveLocation(config.location || {});
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${loc.latitude}&longitude=${loc.longitude}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=6';
  const w = await getJson(url);
  return {
    city: loc.city || config.location.city,
    now: {
      temp: w.current.temperature_2m,
      feels: w.current.apparent_temperature,
      humidity: w.current.relative_humidity_2m,
      wind: w.current.wind_speed_10m,
      code: w.current.weather_code,
      isDay: w.current.is_day === 1,
    },
    days: w.daily.time.map((date, i) => ({
      date,
      code: w.daily.weather_code[i],
      max: w.daily.temperature_2m_max[i],
      min: w.daily.temperature_2m_min[i],
      rain: w.daily.precipitation_probability_max[i],
    })),
  };
}

// ---------- Bitcoin (CoinGecko, kostenlos) ----------
async function bitcoin() {
  const [price, chart] = await Promise.all([
    getJson('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur,usd&include_24hr_change=true'),
    getJson('https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=eur&days=1'),
  ]);
  const prices = chart.prices.map((p) => p[1]);
  // Auf ca. 48 Punkte ausdünnen, das reicht für die Linie
  const step = Math.max(1, Math.floor(prices.length / 48));
  return {
    eur: price.bitcoin.eur,
    usd: price.bitcoin.usd,
    change24h: price.bitcoin.eur_24h_change,
    spark: prices.filter((_, i) => i % step === 0),
  };
}

// ---------- Nachrichten (RSS-Feeds aus der Konfiguration) ----------
async function news(config) {
  const feeds = (config.news && config.news.feeds) || [];
  const results = await Promise.allSettled(
    feeds.map(async (f) => {
      const feed = await rss.parseURL(f.url);
      return feed.items.map((it) => ({
        source: f.name,
        title: (it.title || '').trim(),
        summary: (it.contentSnippet || '').trim().slice(0, 240),
        link: it.link,
        time: it.isoDate || it.pubDate || null,
      }));
    })
  );
  const items = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!items.length && feeds.length) throw new Error('Kein Nachrichten-Feed erreichbar');
  items.sort((a, b) => new Date(b.time || 0) - new Date(a.time || 0));
  return items.slice(0, (config.news && config.news.maxItems) || 8);
}

// ---------- Kalender (iCloud/iPhone per öffentlichem ICS-Link) ----------
async function calendar(config) {
  const cfg = config.calendar || {};
  const urls = (cfg.icsUrls || []).map((u) => u.replace(/^webcal:/i, 'https:'));
  const cloud = icloud.configured(config);
  if (!urls.length && !cloud) return { configured: false, events: [] };

  const now = new Date();
  const end = new Date(now.getTime() + (cfg.daysAhead || 14) * 86400000);
  // iPhone-Kalender (alle Kalender) über iCloud
  const events = cloud ? await icloud.events(config, now, end) : [];

  for (const url of urls) {
    const data = await ical.async.fromURL(url);
    for (const ev of Object.values(data)) {
      if (ev.type !== 'VEVENT') continue;
      const dur = ev.end ? ev.end - ev.start : 0;
      const starts = ev.rrule
        ? ev.rrule.between(new Date(now.getTime() - dur), end, true)
        : [ev.start];
      for (const s of starts) {
        const start = new Date(s);
        if (start.getTime() + dur < now.getTime() || start > end) continue;
        events.push({
          title: ev.summary || '(ohne Titel)',
          start: start.toISOString(),
          end: new Date(start.getTime() + dur).toISOString(),
          allDay: ev.datetype === 'date',
          location: ev.location || '',
        });
      }
    }
  }
  events.sort((a, b) => new Date(a.start) - new Date(b.start));
  return { configured: true, events: events.slice(0, 30) };
}

// ---------- System (CPU, RAM, NVIDIA-GPU) ----------
let lastCpu = os.cpus();
function cpuLoad() {
  const cur = os.cpus();
  let idle = 0;
  let total = 0;
  cur.forEach((c, i) => {
    const p = lastCpu[i] ? lastCpu[i].times : { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 };
    const t = c.times;
    const dt = t.user - p.user + t.nice - p.nice + t.sys - p.sys + t.idle - p.idle + t.irq - p.irq;
    total += dt;
    idle += t.idle - p.idle;
  });
  lastCpu = cur;
  return total ? Math.round((1 - idle / total) * 100) : 0;
}

function gpuInfo() {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'],
      { timeout: 2000 },
      (err, out) => {
        if (err) return resolve(null);
        const [name, util, used, total, temp] = out.trim().split('\n')[0].split(',').map((s) => s.trim());
        resolve({ name, util: +util, memUsed: +used, memTotal: +total, temp: +temp });
      }
    );
  });
}

async function system(cfg) {
  return {
    cpu: cpuLoad(),
    memUsed: os.totalmem() - os.freemem(),
    memTotal: os.totalmem(),
    uptime: os.uptime(),
    gpu: await gpuInfo(),
    host: os.hostname(),
    kosten: require('./costs').summary(cfg || {}),
  };
}

module.exports = {
  weather: wrap(weather),
  bitcoin: wrap(bitcoin),
  news: wrap(news),
  calendar: wrap(calendar),
  system: wrap(system),
};
