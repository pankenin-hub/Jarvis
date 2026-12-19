// iPhone-Kalender über iCloud (CalDAV): alle Kalender lesen und neue Termine eintragen.
// Zugang: Apple-ID + app-spezifisches Passwort (account.apple.com), nur lokal in config.json:
//   "calendar": { "icloud": { "user": "name@icloud.com", "appPassword": "abcd-efgh-ijkl-mnop" } }
const crypto = require('crypto');
const ical = require('node-ical');

let client = null;
let clientKey = '';
let calCache = { at: 0, list: [] };

function creds(config) {
  const c = (config.calendar && config.calendar.icloud) || {};
  return c.user && c.appPassword ? { username: c.user, password: c.appPassword } : null;
}
const configured = (config) => !!creds(config);

async function getClient(config) {
  const c = creds(config);
  if (!c) throw new Error('iCloud-Kalender ist noch nicht eingerichtet (Apple-ID und app-spezifisches Passwort in config.json fehlen).');
  const key = `${c.username}:${c.password}`;
  if (client && clientKey === key) return client;
  const { createDAVClient } = require('tsdav');
  try {
    client = await createDAVClient({ serverUrl: 'https://caldav.icloud.com', credentials: c, authMethod: 'Basic', defaultAccountType: 'caldav' });
  } catch (err) {
    client = null;
    if (/401|unauthori/i.test(String(err && err.message))) throw new Error('iCloud lehnt die Anmeldung ab. Bitte Apple-ID und app-spezifisches Passwort in config.json prüfen.');
    throw err;
  }
  clientKey = key;
  calCache = { at: 0, list: [] };
  return client;
}

// Nur Terminkalender (keine Erinnerungslisten), 10 Minuten zwischengespeichert
async function calendars(config) {
  const dav = await getClient(config);
  if (Date.now() - calCache.at < 600000 && calCache.list.length) return calCache.list;
  const all = await dav.fetchCalendars();
  const list = all.filter((c) => !c.components || c.components.includes('VEVENT'));
  calCache = { at: Date.now(), list };
  return list;
}

const nameOf = (cal) => String((cal.displayName && (cal.displayName._cdata || cal.displayName)) || 'Kalender');

// Termine aller Kalender im Zeitraum, wiederkehrende Termine aufgelöst
async function events(config, from, to) {
  const dav = await getClient(config);
  const out = [];
  for (const cal of await calendars(config)) {
    const objs = await dav.fetchCalendarObjects({ calendar: cal, timeRange: { start: from.toISOString(), end: to.toISOString() } });
    for (const o of objs) {
      if (!o.data) continue;
      let parsed;
      try {
        parsed = ical.sync.parseICS(o.data);
      } catch {
        continue;
      }
      out.push(...expand(parsed, from, to, nameOf(cal)));
    }
  }
  return out;
}

function expand(data, from, to, calendar) {
  const list = [];
  for (const ev of Object.values(data)) {
    if (ev.type !== 'VEVENT' || !ev.start) continue;
    const dur = ev.end ? ev.end - ev.start : 0;
    const starts = ev.rrule ? ev.rrule.between(new Date(from.getTime() - dur), to, true) : [ev.start];
    for (const s of starts) {
      const start = new Date(s);
      if (start.getTime() + dur < from.getTime() || start > to) continue;
      list.push({
        title: ev.summary || '(ohne Titel)',
        start: start.toISOString(),
        end: new Date(start.getTime() + dur).toISOString(),
        allDay: ev.datetype === 'date',
        location: ev.location || '',
        calendar,
      });
    }
  }
  return list;
}

const pad = (n) => String(n).padStart(2, '0');
const utc = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const day = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Neuen Termin anlegen. start/end: Datum/Uhrzeit (Ortszeit), allDay für ganztägig.
async function addEvent(config, { title, start, end, allDay, location, calendar }) {
  const dav = await getClient(config);
  const cals = await calendars(config);
  if (!cals.length) throw new Error('Kein Terminkalender in iCloud gefunden.');
  const wanted = calendar ? cals.find((c) => nameOf(c).toLowerCase().includes(String(calendar).toLowerCase())) : null;
  const pref = (config.calendar && config.calendar.defaultCalendar) || '';
  const cal = wanted || (pref && cals.find((c) => nameOf(c).toLowerCase() === pref.toLowerCase())) || cals[0];

  const s = new Date(start);
  if (isNaN(s)) throw new Error('Startzeit nicht verständlich');
  let e = end ? new Date(end) : null;
  if (!e || isNaN(e) || e <= s) e = new Date(s.getTime() + (allDay ? 86400000 : 3600000));
  const uid = crypto.randomUUID();
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Jarvis//DE', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${utc(new Date())}`,
    allDay ? `DTSTART;VALUE=DATE:${day(s)}` : `DTSTART:${utc(s)}`,
    allDay ? `DTEND;VALUE=DATE:${day(e)}` : `DTEND:${utc(e)}`,
    `SUMMARY:${esc(title)}`,
    ...(location ? [`LOCATION:${esc(location)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  const r = await dav.createCalendarObject({ calendar: cal, filename: `${uid}.ics`, iCalString: lines.join('\r\n') + '\r\n' });
  if (r && r.ok === false) throw new Error(`iCloud hat den Termin abgelehnt (${r.status})`);
  return { calendar: nameOf(cal), start: s.toISOString(), end: e.toISOString() };
}

module.exports = { configured, events, addEvent, calendars: async (c) => (await calendars(c)).map(nameOf) };
