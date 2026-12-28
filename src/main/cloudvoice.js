// Online-Stimmen zum Umschalten: Google Chirp 3 HD, Gemini-TTS und ElevenLabs.
// Jede liefert pro Satz eine Audiodatei; tts.js erzeugt die Sätze parallel und spielt sie
// der Reihe nach ab. Klappt eine Online-Stimme nicht, springt Conrad (Edge) bzw. Piper ein.
// Schlüssel stehen nur in der lokalen config.json (voice.google / voice.gemini / voice.elevenlabs).
const fs = require('fs');
const os = require('os');
const path = require('path');

const STATE = path.join(os.homedir(), '.local', 'share', 'jarvis', 'stimme.json');

// Name → Einstellung. „engine“ ist das, was tts.js versteht.
const VOICES = {
  conrad: { engine: 'edge', label: 'Conrad (Microsoft, kostenlos)' },
  thorsten: { engine: 'piper', label: 'Thorsten (lokal, offline)' },
  google: { engine: 'google', label: 'Google Chirp 3 HD' },
  gemini: { engine: 'gemini', label: 'Gemini-TTS' },
  elevenlabs: { engine: 'elevenlabs', label: 'ElevenLabs' },
};
const CLOUD = new Set(['google', 'gemini', 'elevenlabs']);

const DEFAULTS = {
  google: { voice: 'de-DE-Chirp3-HD-Charon', rate: 1.0 },
  // Iapetus: Erics Wahl (2026-12-28); tempo = Abspieltempo (1.1 = 10 % schneller, Tonhöhe bleibt)
  gemini: { model: 'gemini-3.8-flash-tts', voice: 'Iapetus', tempo: 1.1, style: 'Ruhig, trocken und höflich, wie ein britischer Butler, aber auf Deutsch. Zügig und flüssig, ohne lange Pausen.' },
  // George: warme, ruhige Männerstimme aus der ElevenLabs-Bibliothek; spricht mit eleven_flash_v2_5 auch Deutsch
  elevenlabs: { model: 'eleven_flash_v2_5', voiceId: 'JBFqnCBsd6RMkjVDRZzb' },
};

function settings(config, engine) {
  // Schlüssel dürfen unter voice.<name> oder oben in config.json stehen („elevenlabs“, „googleTts“, „geminiTts“)
  const top = { google: 'googleTts', gemini: 'geminiTts', elevenlabs: 'elevenlabs' }[engine];
  const v = (config.voice && config.voice[engine]) || {};
  const s = { ...DEFAULTS[engine], ...(config[top] || {}), ...v };
  if (!s.apiKey && config[top] && config[top].apiKey) s.apiKey = config[top].apiKey;
  // Gemini (und Google, wenn im selben Projekt die Cloud Text-to-Speech API an ist): gleicher Schlüssel wie für die KI-Bilder
  if ((engine === 'gemini' || engine === 'google') && !s.apiKey && config.images && config.images.apiKey) s.apiKey = config.images.apiKey;
  return s;
}

// Google erlaubt für Text-to-Speech auch eine Dienstkonto-Datei (JSON mit private_key)
const KEYFILES = ['google-tts.json', 'google-tts-dienstkonto.json'].map((n) => path.join(os.homedir(), '.config', 'jarvis', n));
function keyFile(s) {
  const list = s.keyFile ? [s.keyFile.replace(/^~(?=\/)/, os.homedir())] : KEYFILES;
  return list.find((f) => fs.existsSync(f)) || null;
}

function hasKey(config, engine) {
  if (!CLOUD.has(engine)) return true;
  const s = settings(config, engine);
  return !!(s.apiKey || (engine === 'google' && keyFile(s)));
}

// Zugangs-Token aus der Dienstkonto-Datei (signiertes JWT → OAuth-Token, ca. 1 h gültig)
let tokenCache = null;
async function serviceToken(file) {
  if (tokenCache && tokenCache.file === file && tokenCache.until > Date.now() + 60000) return tokenCache.token;
  const crypto = require('crypto');
  const sa = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!sa.private_key || !sa.client_email) throw new Error('Die Google-Schlüsseldatei ist unvollständig (private_key/client_email fehlt).');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT', kid: sa.private_key_id })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${sig}`,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Google-Anmeldung mit der Schlüsseldatei fehlgeschlagen (${j.error_description || j.error || res.status}).`);
  tokenCache = { file, token: j.access_token, until: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}

// ---------- Gewählte Stimme merken (ohne config.json anzufassen) ----------
function readChoice() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8')).stimme || null;
  } catch {
    return null;
  }
}
function setChoice(name) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ stimme: name, seit: new Date().toISOString() }));
}
// Wirksame Stimm-Einstellungen: config.voice, überschrieben durch die per Zuruf gewählte Stimme
function effective(config) {
  const v = config.voice || {};
  const name = readChoice();
  if (!name || !VOICES[name]) return v;
  return { ...v, engine: VOICES[name].engine };
}
function current(config) {
  const engine = effective(config).engine;
  return Object.keys(VOICES).find((k) => VOICES[k].engine === engine) || engine;
}

// ---------- Abruf ----------
async function post(url, headers, body, timeout = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) {
      const txt = (await res.text().catch(() => '')).slice(0, 300);
      const e = new Error(`HTTP ${res.status}: ${txt.replace(/\s+/g, ' ')}`);
      e.status = res.status;
      throw e;
    }
    return res;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Zeitüberschreitung');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

// 16-bit-PCM (mono) in eine WAV-Datei verpacken
function wavFromPcm(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function google(s, text) {
  // Dienstkonto-Datei hat Vorrang (der AI-Studio-Schlüssel gilt nur für Gemini)
  const f = keyFile(s);
  const auth = f ? { authorization: `Bearer ${await serviceToken(f)}` } : { 'x-goog-api-key': s.apiKey };
  if (f) {
    try {
      const sa = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (sa.project_id) auth['x-goog-user-project'] = sa.project_id;
    } catch {}
  }
  const res = await post(`https://texttospeech.googleapis.com/v1/text:synthesize`, auth, {
    input: { text },
    voice: { languageCode: 'de-DE', name: s.voice },
    audioConfig: { audioEncoding: 'MP3', speakingRate: s.rate || 1.0 },
  });
  const j = await res.json();
  if (!j.audioContent) throw new Error('Google lieferte keinen Ton');
  return { data: Buffer.from(j.audioContent, 'base64'), ext: 'mp3' };
}

// Gemini-Anfrage, die sich bemüht: bei „zu viele Anfragen“ erst das Schwestermodell (gleiche Stimme,
// eigenes Limit), dann kurz warten und noch einmal. Erst danach gibt sie auf (dann spricht Conrad).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function geminiFetch(s, body, stream) {
  const models = [s.model, ...(s.fallbackModels || ['gemini-3.8-flash-lite-tts'])].filter((m, i, a) => m && a.indexOf(m) === i);
  let last;
  for (let round = 0; round < 2; round++) {
    let waitSec = 0;
    for (const model of models) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 20000);
        let res;
        try {
          res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': s.apiKey }, body: JSON.stringify(body), signal: ctrl.signal });
        } catch (err) {
          clearTimeout(t);
          last = new Error(err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message);
          break;
        }
        if (res.ok) {
          res.clearTimer = () => clearTimeout(t);
          res.abort = () => ctrl.abort();
          if (model !== s.model) console.log(`[Jarvis] Gemini-Stimme über ${model}`);
          return res;
        }
        clearTimeout(t);
        const txt = (await res.text().catch(() => '')).slice(0, 400).replace(/\s+/g, ' ');
        last = Object.assign(new Error(`HTTP ${res.status}: ${txt}`), { status: res.status });
        if (res.status === 400 && body.systemInstruction && attempt === 0) {
          body = { ...body };
          delete body.systemInstruction; // Modell nimmt keine Stil-Anweisung an
          continue;
        }
        if (res.status === 429) {
          const m = txt.match(/retryDelay["':\s]*"?(\d+(?:\.\d+)?)s/i);
          waitSec = Math.max(waitSec, m ? parseFloat(m[1]) : 3);
        }
        break; // nächstes Modell
      }
    }
    if (!last || last.status !== 429 || round === 1) break;
    if (waitSec > 8) break; // zu lange warten lohnt sich nicht mitten im Gespräch
    await sleep(waitSec * 1000);
  }
  throw last || new Error('Gemini-TTS: keine Antwort');
}

async function gemini(s, text) {
  const body = {
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.voice } } },
    },
  };
  if (s.style) body.systemInstruction = { parts: [{ text: `Lies den Text des Nutzers wörtlich vor, ohne etwas hinzuzufügen. Sprechweise: ${s.style}` }] };
  const res = await geminiFetch(s, body, false);
  res.clearTimer();
  const j = await res.json();
  const part = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  const inline = part.map((p) => p.inlineData || p.inline_data).find(Boolean);
  if (!inline || !inline.data) throw new Error('Gemini lieferte keinen Ton');
  const buf = Buffer.from(inline.data, 'base64');
  if (buf.slice(0, 4).toString() === 'RIFF') return { data: buf, ext: 'wav' };
  const rate = Number((String(inline.mimeType || inline.mime_type || '').match(/rate=(\d+)/) || [])[1]) || 24000;
  return { data: wavFromPcm(buf, rate), ext: 'wav' };
}

async function elevenlabs(s, text) {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(s.voiceId)}?output_format=mp3_44100_128`;
  const res = await post(url, { 'xi-api-key': s.apiKey, accept: 'audio/mpeg' }, { text, model_id: s.model, language_code: 'de' });
  return { data: Buffer.from(await res.arrayBuffer()), ext: 'mp3' };
}

const PROVIDERS = { google, gemini, elevenlabs };

// Gemini gestreamt: Ton läuft schon, während Google ihn noch erzeugt (kürzere Wartezeit).
// spawnPlayer(args) startet ffplay (tts.js registriert den Prozess für „Stopp“).
// Rückgabe-Promise; Fehler bekommt e.played = true, wenn schon Ton zu hören war.
function streamGemini(config, text, opts) {
  if (geminiPaused()) return Promise.reject(new Error('Gemini-TTS: Pause wegen Anfragenlimit'));
  // Nur die Anfrage belegt die Warteschlange, nicht das Abspielen: sobald Google fertig
  // geliefert hat, darf der nächste Satz angefragt werden.
  return new Promise((resolve, reject) => {
    oneAtATime(() => new Promise((release) => {
      if (geminiPaused()) { release(); return reject(new Error('Gemini-TTS: Pause wegen Anfragenlimit')); }
      streamGeminiNow(config, text, { ...opts, onFetched: release }).then(resolve, reject).finally(release);
    }));
  });
}

async function streamGeminiNow(config, text, { spawnPlayer, leadMs = 0, onFetched = () => {} }) {
  const s = settings(config, 'gemini');
  if (!s.apiKey) throw new Error('Für Gemini-TTS fehlt der Schlüssel.');
  const body = {
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.voice } } } },
  };
  if (s.style) body.systemInstruction = { parts: [{ text: `Lies den Text des Nutzers wörtlich vor, ohne etwas hinzuzufügen. Sprechweise: ${s.style}` }] };
  let res;
  try {
    res = await geminiFetch(s, body, true);
  } catch (err) {
    const e = new Error(`Gemini-TTS: ${err.message}`);
    if (err.status === 429) geminiPause(e);
    throw e;
  }
  const ctrl = { abort: () => res.abort() };
  const timer = null;
  res.clearTimer();
  const tempo = Math.min(2, Math.max(0.5, Number(s.tempo) || 1));
  const af = [leadMs > 0 ? `adelay=${leadMs}:all=1` : '', Math.abs(tempo - 1) > 0.01 ? `atempo=${tempo}` : ''].filter(Boolean).join(',');
  const player = spawnPlayer(['-nodisp', '-autoexit', '-loglevel', 'error', '-probesize', '32', '-i', 'pipe:0', ...(af ? ['-af', af] : [])]);
  let bytes = 0;
  let header = false;
  const done = new Promise((resolve, reject) => {
    player.on('error', reject);
    player.on('close', (code, signal) => {
      ctrl.abort();
      if (signal) return reject(new Error('abgebrochen'));
      code === 0 ? resolve() : reject(Object.assign(new Error(`ffplay Exit ${code}`), { played: bytes > 0 }));
    });
  });
  player.stdin.on('error', () => {});
  try {
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let j;
        try { j = JSON.parse(line.slice(5)); } catch { continue; }
        const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        for (const p of parts) {
          const d = p.inlineData || p.inline_data;
          if (!d || !d.data) continue;
          let pcm = Buffer.from(d.data, 'base64');
          if (pcm.slice(0, 4).toString() === 'RIFF') pcm = pcm.slice(44);
          if (!header) {
            const rate = Number((String(d.mimeType || d.mime_type || '').match(/rate=(\d+)/) || [])[1]) || 24000;
            const h = wavFromPcm(Buffer.alloc(0), rate);
            h.writeUInt32LE(0xffffffff, 4);
            h.writeUInt32LE(0xffffffff, 40); // Länge unbekannt (Strom)
            player.stdin.write(h);
            header = true;
          }
          bytes += pcm.length;
          player.stdin.write(pcm);
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') console.error('[Jarvis] Gemini-Strom:', err.message);
  } finally {
    clearTimeout(timer);
    player.stdin.end();
    onFetched();
  }
  if (!bytes) {
    player.kill();
    await done.catch(() => {});
    throw new Error('Gemini-TTS lieferte keinen Ton');
  }
  return done;
}

// Erzeugt die Audiodatei für einen Satz und gibt ihren Pfad zurück
// Gemini-TTS (Vorschau) hat ein enges Anfragen-pro-Minute-Limit: nur eine Anfrage gleichzeitig,
// und nach einem 429 eine Pause, in der sofort Conrad einspringt.
let geminiChain = Promise.resolve();
let geminiPauseUntil = 0;
function geminiPaused() { return Date.now() < geminiPauseUntil; }
function geminiPause(err) {
  const m = String(err.message || '').match(/retry(?:Delay|-after)?["':\s]*"?(\d+(?:\.\d+)?)s?/i);
  const sec = m ? Math.min(300, Math.max(5, parseFloat(m[1]))) : 60;
  geminiPauseUntil = Date.now() + sec * 1000;
  console.error(`[Jarvis] Gemini-Stimme: zu viele Anfragen, ${Math.round(sec)} s Pause (Conrad springt ein)`);
}
function oneAtATime(fn) {
  const run = geminiChain.then(fn, fn);
  geminiChain = run.catch(() => {});
  return run;
}

async function synthesize(config, engine, text, base) {
  if (engine === 'gemini') {
    if (geminiPaused()) throw new Error('Gemini-TTS: Pause wegen Anfragenlimit');
    return oneAtATime(() => synthesizeNow(config, engine, text, base));
  }
  return synthesizeNow(config, engine, text, base);
}

async function synthesizeNow(config, engine, text, base) {
  if (engine === 'gemini' && geminiPaused()) throw new Error('Gemini-TTS: Pause wegen Anfragenlimit');
  const s = settings(config, engine);
  if (!hasKey(config, engine)) throw new Error(`Für ${VOICES[engine].label} fehlt der Schlüssel in config.json.`);
  let r;
  try {
    r = await PROVIDERS[engine](s, text);
  } catch (err) {
    if (err.status === 401 || err.status === 403) throw new Error(`${VOICES[engine].label}: Schlüssel ungültig oder Dienst nicht freigeschaltet.`);
    if (err.status === 429) {
      if (engine === 'gemini') geminiPause(err);
      throw new Error(`${VOICES[engine].label}: Kontingent aufgebraucht oder zu viele Anfragen.`);
    }
    throw new Error(`${VOICES[engine].label}: ${err.message}`);
  }
  const file = `${base}.${r.ext}`;
  fs.writeFileSync(file, r.data);
  const tempo = Number(s.tempo) || 1;
  if (Math.abs(tempo - 1) > 0.01) {
    const out = `${base}-t.wav`;
    try {
      await new Promise((res, rej) => require('child_process').execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-filter:a', `atempo=${Math.min(2, Math.max(0.5, tempo))}`, out], { timeout: 10000 }, (e) => (e ? rej(e) : res())));
      fs.unlink(file, () => {});
      return out;
    } catch {
      return file; // ohne ffmpeg eben in normalem Tempo
    }
  }
  return file;
}

module.exports = { VOICES, CLOUD, synthesize, streamGemini, geminiPaused, settings, hasKey, effective, current, setChoice, readChoice, wavFromPcm };
