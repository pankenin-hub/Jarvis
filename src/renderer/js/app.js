// Jarvis HUD – Oberfläche: Uhr, Panels, Design-Umschalter, Mikrofon.
import { toggleChat, chatDelta } from './chat.js';
import { createScene } from './scene.js';
import { createMicMeter } from './voice.js';
import { showPreview, closePreview } from './preview.js';
import { showChart, closeChart } from './charts.js';
import { DEMO } from './demo.js';
import { weatherInfo } from './weather-codes.js';
import { openWeb, sizeWeb, close as closeWeb } from './webpanel.js';
import { openWebcam, closeWebcam, takePhoto } from './webcam.js';

// In der App kommt `window.jarvis` aus dem Hauptprozess. Im normalen Browser
// (z. B. zum Testen) gibt es das nicht: dann zeigen wir Beispieldaten.
const api = window.jarvis || DEMO;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => Number(n).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

const THEMES = { plasma: 'Plasma', holo: 'Holo-Globus', dendrit: 'Dendrit' };
const scene = createScene($('orb'));
let config = {};

// ---------- Design ----------
function applyTheme(name) {
  if (!THEMES[name]) name = 'plasma';
  document.body.dataset.theme = name;
  $('theme-name').textContent = THEMES[name];
  scene.setTheme(name);
  localStorage.setItem('jarvis.theme', name);
  if (window.jarvis && window.jarvis.designChanged) window.jarvis.designChanged(name); // für die Grafikkarten-Wahl beim nächsten Start
}
function nextTheme() {
  const keys = Object.keys(THEMES);
  applyTheme(keys[(keys.indexOf(document.body.dataset.theme) + 1) % keys.length]);
}
$('theme-btn').addEventListener('click', (e) => {
  nextTheme();
  // Fokus wieder abgeben, sonst würde die Leertaste danach den Knopf drücken statt das Mikrofon zu schalten
  e.currentTarget.blur();
});

// ---------- Uhr ----------
function tickClock() {
  const d = new Date();
  $('clock-hm').textContent = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('clock-s').textContent = ':' + String(d.getSeconds()).padStart(2, '0');
  $('clock-date').textContent = d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// ---------- Fehleranzeige ----------
const failing = new Set();
function setHealth(name, ok) {
  ok ? failing.delete(name) : failing.add(name);
  $('status-dot').classList.toggle('warn', failing.size > 0);
  $('status-text').textContent = failing.size ? `KEINE VERBINDUNG: ${[...failing].join(', ').toUpperCase()}` : 'ALLE SYSTEME BEREIT';
}

// ---------- Wetter ----------
async function loadWeather() {
  const r = await api.weather();
  setHealth('Wetter', r.ok);
  if (!r.ok) return ($('w-desc').textContent = 'Nicht erreichbar');
  const w = r.data;
  const info = weatherInfo(w.now.code, w.now.isDay);
  $('w-city').textContent = w.city;
  $('w-icon').innerHTML = info.icon;
  $('w-temp').textContent = `${fmt(w.now.temp)}°`;
  $('w-desc').textContent = `${info.text} · gefühlt ${fmt(w.now.feels)}°`;
  $('w-days').innerHTML = w.days.slice(1, 6).map((d) => {
    const day = new Date(d.date).toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '');
    const di = weatherInfo(d.code, true);
    return `<div title="${esc(di.text)}">${esc(day)}${di.icon}<b>${fmt(d.max)}°</b><span class="lo">${fmt(d.min)}°</span></div>`;
  }).join('');
  alignWeather();
}

// Wetter in dieselbe Ebene wie den Kalender legen: Drehachse = Mitte der linken Spalte
function alignWeather() {
  const panel = $('p-weather');
  const col = panel.closest('.col');
  if (!col) return;
  // Perspektive wirkt nur auf direkte Kinder: die Zeile bekommt dieselbe wie die Spalte
  const row = panel.parentElement;
  row.style.perspectiveOrigin = `${col.clientWidth / 2 - row.offsetLeft}px ${col.clientHeight / 2 - row.offsetTop}px`;
  panel.style.transformOrigin = `${col.clientWidth / 2 - panel.offsetLeft}px 50%`;
}
window.addEventListener('resize', alignWeather);
alignWeather();

// ---------- Pinnwand: Dinge, die Jarvis anpinnen soll ----------
// Je mehr Zettel, desto kleiner die Schrift: es wird so lange verkleinert, bis alles passt.
const PIN_COLORS = ['#ffd166', '#7bdff2', '#b2f7a3', '#f7a8d8', '#c3b5ff'];
function renderPins(pins) {
  const panel = $('p-pins');
  panel.hidden = !pins.length;
  if (!pins.length) return;
  $('pin-count').textContent = String(pins.length);
  const box = $('pins');
  const known = new Set([...box.children].map((c) => c.dataset.id));
  box.innerHTML = pins.map((p, i) => {
    const color = PIN_COLORS[p.color ?? i % PIN_COLORS.length] || PIN_COLORS[0];
    const tilt = ((p.id.charCodeAt(p.id.length - 1) % 5) - 2) * 0.6;
    return `<div class="pin${known.has(p.id) ? '' : ' new'}" data-id="${esc(p.id)}" style="--pin:${color};--tilt:${tilt}deg"><span class="n">${i + 1}</span>${esc(p.text)}</div>`;
  }).join('');
  // Schriftgröße an die Menge anpassen
  // Groß anfangen und nur so weit verkleinern, bis alle Zettel hineinpassen
  let size = 16;
  box.style.setProperty('--pin-size', size + 'px');
  for (let i = 0; i < 20 && box.scrollHeight > box.clientHeight + 1 && size > 8; i++) {
    size -= 0.5;
    box.style.setProperty('--pin-size', size + 'px');
  }
}
async function loadPins() {
  if (!api.pins) return;
  const r = await api.pins();
  if (r && r.ok) renderPins(r.data);
}

// ---------- Bitcoin ----------
async function loadBitcoin() {
  const r = await api.bitcoin();
  setHealth('Bitcoin', r.ok);
  if (!r.ok) return;
  const b = r.data;
  $('btc-price').textContent = `€ ${fmt(b.eur)}`;
  const up = b.change24h >= 0;
  $('btc-change').className = up ? 'up' : 'down';
  $('btc-change').textContent = `${up ? '▲' : '▼'} ${fmt(Math.abs(b.change24h), 1)} %`;
  $('btc-usd').textContent = `$ ${fmt(b.usd)} · letzte 24 Stunden`;
  const min = Math.min(...b.spark), max = Math.max(...b.spark);
  const pts = b.spark.map((v, i) => `${(i / (b.spark.length - 1)) * 300},${52 - ((v - min) / (max - min || 1)) * 48}`);
  $('btc-line').setAttribute('points', pts.join(' '));
}

// ---------- Spotify (nur sichtbar, wenn Musik läuft) ----------
async function loadSpotify() {
  if (!api.spotify) return;
  const r = await api.spotify();
  const d = r.ok ? r.data : null;
  const show = !!(d && d.running && d.playing);
  $('p-spotify').hidden = !show;
  if (!show) return;
  $('sp-title').textContent = d.title;
  $('sp-artist').textContent = d.artist;
  $('sp-ctx').textContent = (d.context || d.album || '').toUpperCase();
  if (d.artData) $('sp-art').src = d.artData;
  else $('sp-art').removeAttribute('src');
}

// ---------- Nachrichten ----------
let newsItems = [];
let newsHot = 0;
async function loadNews() {
  const r = await api.news();
  setHealth('Nachrichten', r.ok);
  if (!r.ok) return ($('news-list').innerHTML = '<div class="muted">Nicht erreichbar</div>');
  newsItems = r.data;
  renderNews();
}
function renderNews() {
  $('news-list').innerHTML = newsItems.slice(0, 3).map((n, i) => {
    const t = n.time ? new Date(n.time).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
    return `<div class="item news-item${i === newsHot ? ' hot' : ''}"><div class="src">${esc(n.source.toUpperCase())} · ${t}</div><div class="title">${esc(n.title)}</div></div>`;
  }).join('') || '<div class="muted">Keine Meldungen</div>';
}

// ---------- Kalender ----------
async function loadCalendar() {
  const r = await api.calendar();
  setHealth('Kalender', r.ok);
  if (!r.ok) return ($('cal-list').innerHTML = '<div class="muted">Kalender nicht erreichbar</div>');
  if (!r.data.configured) {
    $('cal-list').innerHTML = '<div class="muted small">Noch kein iPhone-Kalender verbunden. Anleitung: README, Abschnitt „Kalender“.</div>';
    return;
  }
  const today = new Date().toDateString();
  const tomorrow = new Date(Date.now() + 86400000).toDateString();
  $('cal-list').innerHTML = r.data.events.slice(0, 7).map((e) => {
    const s = new Date(e.start);
    const day = s.toDateString() === today ? 'Heute' : s.toDateString() === tomorrow ? 'Morgen' : s.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
    const time = e.allDay ? 'ganztägig' : s.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    return `<div class="item cal-item"><span class="when">${esc(day)}<br>${esc(time)}</span><span>${esc(e.title)}</span></div>`;
  }).join('') || '<div class="muted">Keine Termine in den nächsten Tagen</div>';
}

// ---------- Schule (aus dem Stundenplan in config.json) ----------
function renderSchool() {
  const tt = (config.school && config.school.timetable) || {};
  const now = new Date();
  let next = null;
  for (let add = 0; add < 7 && !next; add++) {
    const d = new Date(now.getTime() + add * 86400000);
    const lessons = tt[String(d.getDay())] || [];
    for (const l of lessons) {
      const [hm, ...rest] = l.split(' ');
      const [h, m] = hm.split(':').map(Number);
      const at = new Date(d); at.setHours(h, m, 0, 0);
      if (at > now) { next = { at, subject: rest.join(' ') }; break; }
    }
  }
  if (!next) {
    // Ohne Stundenplan ausblenden: Platz für Kalender und Pinnwand
    $('p-school').hidden = true;
    return;
  }
  const when = next.at.toLocaleDateString('de-DE', { weekday: 'long' }) + ', ' + next.at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('school').innerHTML = `<div class="row"><span>Nächstes Fach</span><span>${esc(next.subject)}</span></div><div class="row"><span>Wann</span><span>${esc(when)}</span></div><div class="muted small" style="margin-top:6px">Lernhilfe und Videos folgen im nächsten Schritt.</div>`;
}

// ---------- System ----------
async function loadSystem() {
  const r = await api.system();
  if (!r.ok) return;
  const s = r.data;
  const gb = (b) => fmt(b / 1073741824, 1);
  const bar = (p) => `<div class="bar"><i style="width:${Math.round(p)}%"></i></div>`;
  let html = `<div class="row"><span>CPU</span><span>${s.cpu} %</span></div>${bar(s.cpu)}`;
  if (s.gpu) html += `<div class="row"><span>GPU · ${esc(s.gpu.name.replace(/NVIDIA GeForce /, ''))}</span><span>${s.gpu.util} % · ${s.gpu.temp} °C</span></div>${bar(s.gpu.util)}`;
  html += `<div class="row"><span>RAM</span><span>${gb(s.memUsed)} / ${gb(s.memTotal)} GB</span></div>${bar((s.memUsed / s.memTotal) * 100)}`;
  if (s.kosten) {
    const k = s.kosten;
    const usd = (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1)).replace('.', ',') + ' $';
    html += `<div class="row${k.ueberLimit ? ' warn' : ''}" title="API-Kosten von Jarvis (geschätzt)"><span>Kosten heute · Monat</span><span>${usd(k.heute)} · ${usd(k.monat)}${k.limit ? ` / ${usd(k.limit)}` : ''}</span></div>`;
    if (k.limit) html += bar(Math.min(100, (k.monat / k.limit) * 100));
  }
  $('sys').innerHTML = html;
}

// ---------- Sprachwelle + Mikrofon ----------
const BARS = 32;
$('wave').innerHTML = '<i></i>'.repeat(BARS);
const bars = [...$('wave').children];
let idlePhase = 0;
const mic = createMicMeter(
  (level, bands) => {
    // Solange Jarvis nur auf „Jarvis“ lauscht, bleiben Kugel und Welle ruhig
    if (bands && wakeOn() && !document.body.classList.contains('recording')) {
      scene.setLevel(0);
      return;
    }
    scene.setLevel(level);
    if (!bands) return;
    bars.forEach((b, i) => {
      const v = bands[Math.floor((i / BARS) * bands.length * 0.5)] / 255;
      b.style.transform = `scaleY(${0.12 + v * 0.88})`;
    });
  },
  (audio) => handleUtterance(audio),
  (on) => {
    userSpeaking = on;
    // Im Wartezustand (nur auf „Jarvis“ lauschen) bleibt die Anzeige ruhig
    if (!wakeOn() && mic.active) setLabel(on ? 'ICH HÖRE ZU … (LEERTASTE = FERTIG)' : idleLabel(), true);
  }
);

// ---------- Aktivierungswort „Jarvis“ + Leertaste ----------
// Ablauf: Jarvis lauscht still nur auf „Jarvis“. Hört er es, beginnt die Aufnahme (deutlich
// angezeigt). Die Leertaste beendet den Satz. Danach wartet er wieder auf „Jarvis“.
// Spricht man „Jarvis, wie ist das Wetter …“ in einem Zug, gehört der Teil nach „Jarvis“ dazu.
// Aktivierungswort nur, wenn ausdrücklich eingeschaltet (fehlt die Angabe: nur Leertaste)
const wakeOn = () => !!(config.wake && config.wake.enabled === true);
const MAX_RECORD_MS = 30000;
let recPrefix = '';
let recTimer = 0;
function idleLabel() {
  return wakeOn() ? 'SAG „JARVIS“' : 'BEREIT';
}
// Liefert den Satz ohne Aktivierungswort, oder null wenn Jarvis nicht gemeint war
function stripWakeWord(text) {
  const words = (config.wake && config.wake.words) || ['jarvis'];
  const re = new RegExp(`^\\W*(?:(?:hey|hallo|hi|okay|ok|he|hej|na)\\W+)?(?:${words.join('|')})\\b[\\s,.!?:;-]*`, 'i');
  const m = text.match(re);
  if (!m) return null;
  return text.slice(m[0].length).trim();
}
// Kurzer, leiser Ton als Zeichen „ich höre zu“
let beepCtx = null;
function beep(freq = 880, ms = 120) {
  try {
    beepCtx = beepCtx || new AudioContext();
    const o = beepCtx.createOscillator();
    const g = beepCtx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, beepCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, beepCtx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, beepCtx.currentTime + ms / 1000);
    o.connect(g).connect(beepCtx.destination);
    o.start();
    o.stop(beepCtx.currentTime + ms / 1000 + 0.02);
  } catch {}
}
const duck = (on) => api.duck && api.duck(on);
function startRecording(prefix = '') {
  duck(true); // Musik sofort leise, bevor irgendetwas anderes passiert
  recPrefix = prefix;
  if (!wakeOn()) mic.mute(false, 0);
  mic.record();
  document.body.classList.add('recording');
  scene.setListening(true);
  setLabel('● ICH HÖRE ZU … LEERTASTE = FERTIG', true);
  if (wakeOn()) beep(880);
  clearTimeout(recTimer);
  recTimer = setTimeout(() => mic.recording && finishRecording(), MAX_RECORD_MS);
}
function cancelRecording() {
  duck(false);
  clearTimeout(recTimer);
  if (mic.recording) mic.takeRecording();
  document.body.classList.remove('recording');
  scene.setListening(false);
  if (!wakeOn()) mic.stop();
  recPrefix = '';
  setLabel(idleLabel(), true);
}
function finishRecording() {
  clearTimeout(recTimer);
  const audio = mic.takeRecording();
  document.body.classList.remove('recording');
  scene.setListening(false);
  // Ohne Aktivierungswort: Mikrofon ganz aus, bis zur nächsten Leertaste
  if (!wakeOn()) mic.stop();
  else beep(620, 90);
  const prefix = recPrefix;
  recPrefix = '';
  busy = busy.then(async () => {
   try {
    setLabel('VERARBEITE …', true);
    let text = '';
    if (audio.length > 16000 * 0.3) {
      const r = await api.transcribe(audio);
      if (!r.ok) {
        $('voice-text').textContent = `Fehler bei der Spracherkennung: ${r.error}`;
        setLabel(idleLabel(), true);
        return;
      }
      text = r.text || '';
      // Wer nach der Leertaste noch einmal „Jarvis, …“ sagt: Aktivierungswort weglassen
      const rest = stripWakeWord(text);
      if (rest !== null) text = rest;
    }
    const question = `${prefix} ${text}`.trim();
    if (!question || /^[\s.,!?…-]*$/.test(question)) {
      setLabel(idleLabel(), true);
      return;
    }
    await askJarvis(question);
    setLabel(idleLabel(), true);
   } finally {
    // Musik bleibt leise bis zur Antwort; danach regelt das Sprechen (bzw. nichts mehr)
    duck(false);
   }
  });
}

function setLabel(text, on = false) {
  $('voice-label').textContent = text;
  $('voice-label').classList.toggle('on', on);
}

// ---------- Spracherkennung ----------
let sttState = { state: 'idle' };
function showSttStatus(s) {
  sttState = s;
  if (s.state === 'loading') setLabel(`LADE SPRACHERKENNUNG … ${s.progress || 0} % (NUR BEIM ERSTEN MAL)`, true);
  else if (s.state === 'error') setLabel('SPRACHERKENNUNG NICHT VERFÜGBAR');
  else if (s.state === 'ready' && !mic.active) setLabel('LEERTASTE: MIKROFON AN');
}
if (api.onSttStatus) {
  api.onSttStatus(showSttStatus);
  api.sttStatus().then(showSttStatus);
}

// ---------- Gespräch mit Claude ----------
let speaking = false;
let thinking = false;
let answerText = '';

let showExchange = function (question, answer) {
  // Text nur anzeigen, wenn in config.json "ui": { "showText": true } steht
  if (!(config.ui && config.ui.showText)) {
    $('voice-text').textContent = '';
    return;
  }
  $('voice-text').innerHTML = `<span class="heard">„${esc(question)}“</span><br>${esc(answer)}`;
};

async function askJarvis(text) {
  if (!api.ask) {
    showExchange(text, 'Das Gehirn gibt es nur in der App.');
    return;
  }
  thinking = true;
  mic.mute(true);
  answerText = '';
  setLabel('DENKE NACH …', true);
  showExchange(text, '…');
  const r = await api.ask(text);
  thinking = false;
  if (!speaking) mic.mute(false);
  // Nur-Leertaste-Modus: nach der Antwort ist das Mikrofon aus, bis zur nächsten Leertaste
  if (!wakeOn() && mic.active && !document.body.classList.contains('recording')) mic.stop();
  showExchange(text, r.ok ? r.text : r.error);
  setLabel(mic.active ? 'BEREIT' : 'LEERTASTE: MIKROFON AN', mic.active);
}

if (api.onDelta) {
  let lastQuestion = '';
  const origShow = showExchange;
  showExchange = (q, a) => { lastQuestion = q; origShow(q, a); };
  api.onDelta((t) => {
    if (chatDelta(t)) return; // Antwort fürs Chatfenster
    answerText += t;
    origShow(lastQuestion, answerText.trim() || '…');
  });
  api.onTool((name) => {
    const labels = { get_dashboard: 'SCHAUE NACH …', show_video: 'ÖFFNE VIDEOS …', open_website: 'ÖFFNE WEBSEITE …', set_theme: 'WECHSLE DESIGN …' };
    setLabel(labels[name] || 'ARBEITE …', true);
  });
  api.onTheme((t) => applyTheme(t));
  if (api.onWebcam) api.onWebcam((a) => (a === 'schliessen' ? closeWebcam() : a === 'foto' ? openWebcam().then(() => setTimeout(takePhoto, 400)) : openWebcam()));
  if (api.onPreview) {
    api.onPreview((p) => (p.kind === 'chart' ? showChart(p, (id) => api.previewClosed && api.previewClosed(id)) : showPreview(p)));
    api.onPreviewClose((id) => closeChart(id) || closePreview(id));
  }
  if (api.onWebOpen) {
    api.onWebOpen((p) => openWeb(p.url));
    api.onWebSize((m) => sizeWeb(m));
    api.onWebClose(() => closeWeb());
  }
  api.onSpeaking((on) => {
    speaking = on;
    // Fällt man Jarvis per Leertaste ins Wort, sofort zuhören (keine Nachhall-Pause)
    mic.mute(on, document.body.classList.contains('recording') ? 0 : 900);
    if (on) setLabel('SPRICHT … (ESC ZUM STOPPEN)', true);
    else setLabel(mic.active ? 'BEREIT' : 'LEERTASTE: MIKROFON AN', mic.active);
  });
}

let busy = Promise.resolve();
function handleUtterance(audio) {
  // Während Jarvis selbst spricht oder nachdenkt, nicht zuhören (sonst hört er sich selbst)
  if (speaking || thinking) return;
  // Nur-Leertaste-Modus: Gesprochenes wird ausschließlich über die Leertaste aufgenommen,
  // automatisch erkannte Sätze (z. B. Musik, Hörspiele) werden nie verarbeitet
  if (!wakeOn()) return;
  if (!api.transcribe) {
    $('voice-text').textContent = 'Spracherkennung gibt es nur in der App.';
    return;
  }
  if (wakeOn()) {
    // Sofort weiter mitschneiden, falls das gerade „Jarvis, …“ war – sonst ginge der
    // Anfang der Frage verloren, während die Erkennung läuft. Ist es nicht Jarvis, wird verworfen.
    mic.record();
    api.transcribe(audio).then((r) => {
      const rest = r.ok && r.text ? stripWakeWord(r.text) : null;
      if (rest === null) {
        if (mic.recording && !document.body.classList.contains('recording')) mic.takeRecording();
        return;
      }
      startRecordingKeep(rest);
    });
    return;
  }
  busy = busy.then(async () => {
    setLabel('VERARBEITE …', true);
    const r = await api.transcribe(audio);
    if (!r.ok) {
      $('voice-text').textContent = `Fehler bei der Spracherkennung: ${r.error}`;
      if (mic.active) setLabel('BEREIT', true);
      return;
    }
    if (!r.text || /^[\s.,!?…-]*$/.test(r.text)) {
      if (mic.active) setLabel('BEREIT', true);
      return;
    }
    await askJarvis(r.text);
    if (mic.active) setLabel(idleLabel(), true);
  });
}
// Wie startRecording, aber das schon Mitgeschnittene behalten
function startRecordingKeep(prefix) {
  duck(true);
  recPrefix = prefix;
  document.body.classList.add('recording');
  scene.setListening(true);
  setLabel('● ICH HÖRE ZU … LEERTASTE = FERTIG', true);
  if (wakeOn()) beep(880);
  clearTimeout(recTimer);
  recTimer = setTimeout(() => mic.recording && finishRecording(), MAX_RECORD_MS);
}

// ---------- Texteingabe (Enter) ----------
const input = $('text-input');
function openInput() {
  input.parentElement.hidden = false;
  input.focus();
}
input.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    input.value = '';
    input.parentElement.hidden = true;
    input.blur();
  }
  if (e.key === 'Enter' && input.value.trim()) {
    const text = input.value.trim();
    input.value = '';
    input.parentElement.hidden = true;
    input.blur();
    if (!thinking) askJarvis(text);
  }
});

let lastWave = 0;
let idleStatic = false;
function idleWave(now = 0) {
  // Ruhe-Welle nur 20-mal pro Sekunde bewegen (spart Grafikleistung)
  if (now - lastWave < 48) return requestAnimationFrame(idleWave);
  lastWave = now;
  if (!mic.active || (wakeOn() && !document.body.classList.contains('recording'))) {
    // Im Ruhezustand steht die Welle still (einmal setzen, dann nichts mehr neu zeichnen);
    // nur während Jarvis spricht bewegt sie sich sanft
    if (speaking || thinking) {
      idlePhase += 0.05;
      idleStatic = false;
      bars.forEach((b, i) => {
        b.style.transform = `scaleY(${0.12 + 0.1 * (1 + Math.sin(idlePhase + i * 0.45))})`;
      });
    } else if (!idleStatic) {
      idleStatic = true;
      bars.forEach((b, i) => {
        b.style.transform = `scaleY(${0.12 + 0.1 * (1 + Math.sin(i * 0.45))})`;
      });
    }
  } else idleStatic = false;
  requestAnimationFrame(idleWave);
}
let userSpeaking = false;
async function toggleMic() {
  // Leertaste: Mikrofon an (Kugel leuchtet orange) – nochmal Leertaste: aus, Jarvis antwortet
  if (document.body.classList.contains('recording')) return finishRecording();
  if (thinking) return;
  if (speaking && api.stopSpeaking) api.stopSpeaking(); // ins Wort fallen ist erlaubt
  if (!mic.active) await startMic();
  if (mic.active) startRecording();
}
function stopMic() {
  mic.stop();
  setLabel('MIKROFON AUS · M: AN');
}
async function startMic() {
  try {
    await mic.start();
    if (sttState.state === 'loading') showSttStatus(sttState);
    else setLabel(wakeOn() ? idleLabel() : 'BEREIT · SPRICH EINFACH', true);
  } catch (err) {
    console.error(err);
    setLabel('KEIN MIKROFON GEFUNDEN');
  }
}

// ---------- Tastatur ----------
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.target === input) return;
  if (e.key === 'Tab') { e.preventDefault(); toggleChat(); return; }
  if (e.key === 'Enter') { e.preventDefault(); openInput(); return; }
  if (e.key === 'Escape') {
    if (document.body.classList.contains('recording')) cancelRecording();
    else if (api.stopSpeaking) api.stopSpeaking();
    return;
  }
  if (e.key === 'd' || e.key === 'D') nextTheme();
  if (e.key === 'm' || e.key === 'M') { mic.active ? stopMic() : startMic(); return; }
  if (e.code === 'Space') {
    // Leertaste ist immer das Mikrofon, auch wenn gerade ein Knopf den Fokus hat
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    toggleMic();
  }
});

// ---------- Start ----------
async function every(fn, seconds) {
  await fn().catch((e) => console.error(e));
  setInterval(() => fn().catch((e) => console.error(e)), seconds * 1000);
}

(async () => {
  config = await api.config();
  applyTheme(localStorage.getItem('jarvis.theme') || config.theme || 'plasma');
  tickClock();
  setInterval(tickClock, 1000);
  idleWave();
  renderSchool();
  setInterval(renderSchool, 60000);
  const rs = config.refreshSeconds || {};
  every(loadWeather, rs.weather || 900);
  every(loadBitcoin, rs.bitcoin || 60);
  every(loadNews, rs.news || 600);
  every(loadCalendar, rs.calendar || 600);
  every(loadPins, 30);
  if (api.onPins) api.onPins((p) => renderPins(p));
  every(loadSystem, rs.system || 3);
  every(loadSpotify, rs.spotify || 2);
  // Mit Aktivierungswort hört Jarvis von Anfang an zu
  if (wakeOn() && api.transcribe) startMic();
  // Jede 8 Sekunden die nächste Schlagzeile hervorheben
  setInterval(() => {
    if (newsItems.length) { newsHot = (newsHot + 1) % Math.min(4, newsItems.length); renderNews(); }
  }, 8000);
})();
