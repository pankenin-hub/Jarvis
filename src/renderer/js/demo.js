// Beispieldaten, wenn das HUD im normalen Browser statt in der App läuft (nur zum Testen).
const ok = (data) => Promise.resolve({ ok: true, data });
const now = Date.now();
const iso = (h) => new Date(now + h * 3600000).toISOString();
const day = (d) => new Date(now + d * 86400000).toISOString().slice(0, 10);

export const DEMO = {
  config: () => Promise.resolve({ name: 'Demo', theme: new URLSearchParams(location.search).get('theme') || 'plasma', refreshSeconds: {}, school: { timetable: { 1: ['08:00 Mathematik', '09:45 Deutsch'], 2: ['08:00 Englisch'], 3: ['08:00 Physik'], 4: ['08:00 Geschichte'], 5: ['08:00 Biologie'] } } }),
  weather: () => ok({ city: 'Beispielstadt', now: { temp: 3, feels: 0, humidity: 80, wind: 14, code: 3, isDay: true },
    days: [0, 1, 2, 3, 4].map((d, i) => ({ date: day(d), code: [3, 61, 2, 0, 71][i], max: [4, 6, 2, 1, 0][i], min: [-1, 2, -2, -4, -3][i], rain: [10, 70, 20, 0, 40][i] })) }),
  bitcoin: () => ok({ eur: 0, usd: 0, change24h: 0, spark: Array.from({ length: 48 }, (_, i) => 50 + Math.sin(i / 4) * 5 + i * 0.3) }),
  news: () => ok([
    { source: 'Beispiel', title: 'Hier erscheinen die neuesten Schlagzeilen aus deinen Nachrichtenquellen', time: iso(-0.2) },
    { source: 'Beispiel', title: 'Die aktuelle Meldung wird alle acht Sekunden hervorgehoben', time: iso(-0.5) },
    { source: 'Beispiel', title: 'Quellen stellst du in config.json ein', time: iso(-1) },
    { source: 'Beispiel', title: 'Vierte Meldung als Platzhalter', time: iso(-2) },
  ]),
  calendar: () => ok({ configured: true, events: [
    { title: 'Beispieltermin', start: iso(2), allDay: false },
    { title: 'Mathe-Klausur', start: iso(24), allDay: false },
    { title: 'Ganztägiger Termin', start: iso(48), allDay: true },
  ] }),
  system: () => ok({ cpu: 18, memUsed: 8.4e9, memTotal: 34.3e9, gpu: { name: 'NVIDIA GeForce RTX', util: 42, temp: 55 } }),
};
