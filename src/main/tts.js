// Sprachausgabe (Text → Stimme).
// Bevorzugt Piper (natürliche Offline-Stimme, siehe scripts/install-piper.sh),
// sonst espeak-ng als Notlösung.
//
// Schnell: Die Antwort wird Satz für Satz gesprochen, sobald Claude den Satz fertig
// geschrieben hat. Während ein Satz läuft, wird der nächste schon erzeugt.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cloudvoice = require('./cloudvoice');
const ducking = require('./ducking');

const PIPER_DIR = path.join(os.homedir(), '.local', 'share', 'jarvis', 'piper');
let current = new Set();
let generation = 0; // wird bei stop() erhöht, damit laufende Ausgaben abbrechen
let fileNo = 0;

function has(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const HAS_FFMPEG = has('ffmpeg');
const HAS_SOX = has('sox');
const HAS_FFPLAY = has('ffplay');
const PLAYERS = ['pw-play', 'paplay', 'aplay'].filter(has);
const FFPLAY_ARGS = ['-nodisp', '-autoexit', '-loglevel', 'error'];
// Die Soundkarte schläft zwischen Ausgaben ein und verschluckt beim Aufwachen den Anfang.
// Deshalb bekommt der erste Satz einer Antwort ein kurzes Stück Stille vorweg.
const LEAD_MS = 150;
const leadArgs = (ms) => (ms > 0 ? ['-af', `adelay=${ms}:all=1`] : []);

function clean(text) {
  return text
    .replace(/[*_#`>|]/g, ' ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'Link')
    .replace(/\s+/g, ' ')
    .trim();
}

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input != null ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    current.add(p);
    ducking.addOwnPid(p.pid);
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code, signal) => {
      current.delete(p);
      if (signal) return reject(new Error('abgebrochen'));
      code === 0 ? resolve() : reject(new Error(`${cmd}: ${err.trim().split('\n').pop()}`));
    });
    if (input != null) p.stdin.end(input);
  });
}

// Abspielen; klappt ein Player nicht (z. B. weil gerade das Audiogerät gewechselt wurde),
// den nächsten versuchen.
async function play(file, lead = 0) {
  // WAV auch über ffplay: der Abspieler wird beim Leiserstellen anderer Programme sicher als Jarvis erkannt
  if (file.endsWith('.mp3') || (HAS_FFPLAY && file.endsWith('.wav'))) {
    const t0 = Date.now();
    try {
      return await run('ffplay', [...FFPLAY_ARGS, ...leadArgs(lead), file]);
    } catch (err) {
      // Lief schon hörbar Ton, den Satz nicht noch einmal mit anderer Stimme sprechen
      if (Date.now() - t0 > 400) err.played = true;
      throw err;
    }
  }
  let last;
  for (const player of PLAYERS) {
    const t0 = Date.now();
    try {
      return await run(player, [file]);
    } catch (err) {
      if (err.message === 'abgebrochen') throw err;
      last = err;
      // Lief schon Ton, nicht mit dem nächsten Player wiederholen (sonst hört man den Satz doppelt)
      if (Date.now() - t0 > 300) {
        console.error('[Jarvis] Abspielen mit', player, 'endete mit Fehler:', err.message || '(kein Grund)');
        return;
      }
      console.error('[Jarvis] Abspielen mit', player, 'fehlgeschlagen:', err.message || '(kein Grund)');
    }
  }
  throw last || new Error('kein Audio-Player gefunden');
}

function piperModel(v) {
  const name = v.piperVoice || 'de_DE-thorsten-high';
  const model = path.join(PIPER_DIR, 'voices', `${name}.onnx`);
  const bin = path.join(PIPER_DIR, 'piper', 'piper');
  return fs.existsSync(model) && fs.existsSync(bin) ? { bin, model } : null;
}

// Microsoft-Onlinestimmen über edge-tts (braucht Internet).
// Klappt es nicht (z. B. offline), springt Piper ein.
// scripts/edge-stream.py liefert das Audio Stück für Stück, damit der erste Ton schnell kommt.
const EDGE_PY = path.join(os.homedir(), '.local', 'share', 'jarvis', 'tts-test', 'bin', 'python');
const EDGE_SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'edge-stream.py');
function edgeCommand(v) {
  const py = v.edgePython || EDGE_PY;
  return fs.existsSync(py) && (HAS_FFPLAY || HAS_FFMPEG) ? py : null;
}
function edgeArgs(v, text) {
  return [EDGE_SCRIPT, v.edgeVoice || 'de-DE-ConradNeural', v.edgeRate || '+0%', v.edgePitch || '+0Hz', text];
}
async function synthesizeEdge(v, py, text, base) {
  const mp3 = `${base}.mp3`;
  await run(py, [...edgeArgs(v, text), mp3]);
  if (HAS_FFPLAY) return mp3; // ffplay spielt mp3 direkt ab
  const wav = `${base}.wav`;
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp3, wav]);
  fs.unlink(mp3, () => {});
  return wav;
}

// Direkt abspielen, während die Stimme noch aus dem Internet kommt (schnellster erster Ton)
function streamEdge(v, bin, text, lead = 0) {
  return new Promise((resolve, reject) => {
    const src = spawn(bin, edgeArgs(v, text), { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = spawn('ffplay', [...FFPLAY_ARGS, '-f', 'mp3', '-probesize', '32', '-i', 'pipe:0', ...leadArgs(lead)], { stdio: ['pipe', 'ignore', 'pipe'] });
    current.add(src);
    current.add(out);
    ducking.addOwnPid(out.pid);
    let err = '';
    let srcCode = 0;
    let bytes = 0;
    src.stdout.on('data', (d) => (bytes += d.length));
    src.stderr.on('data', (d) => (err += d));
    out.stderr.on('data', (d) => (err += d));
    src.stdout.pipe(out.stdin);
    out.stdin.on('error', () => {});
    src.on('error', reject);
    out.on('error', reject);
    src.on('close', (code) => {
      current.delete(src);
      srcCode = code;
    });
    out.on('close', (code, signal) => {
      current.delete(out);
      if (signal) return reject(new Error('abgebrochen'));
      if (code === 0 && !srcCode) return resolve();
      const e = new Error(`edge-tts (Exit ${srcCode}/${code}): ${err.trim().split('\n').pop()}`);
      e.played = bytes > 0; // es lief schon Ton – dann nicht noch mal mit Piper sprechen
      reject(e);
    });
  });
}

// Erzeugt eine WAV-Datei für einen Satz (Edge oder Piper + optional Klang-Effekt)
async function synthesize(v, piper, text) {
  const base = path.join(os.tmpdir(), `jarvis-tts-${process.pid}-${fileNo++}`);
  // Online-Stimmen (Google, Gemini, ElevenLabs); bei Fehler Conrad, dann Piper
  if (cloudvoice.CLOUD.has(v.engine)) {
    try {
      return await cloudvoice.synthesize(v._config, v.engine, text, base);
    } catch (err) {
      if (err.message === 'abgebrochen') throw err;
      console.error('[Jarvis] Online-Stimme:', err.message, '– nehme Conrad');
      v = { ...v, engine: 'edge' };
    }
  }
  if (v.engine === 'edge') {
    const bin = edgeCommand(v);
    if (bin) {
      try {
        return await synthesizeEdge(v, bin, text, base);
      } catch (err) {
        if (err.message === 'abgebrochen') throw err;
        console.error('[Jarvis] Online-Stimme:', err.message, '– nehme Piper');
      }
    }
    if (!piper) throw new Error('keine Stimme verfügbar');
  }
  const raw = `${base}.wav`;
  const args = ['--model', piper.model, '--output_file', raw, '--length_scale', String(v.lengthScale || 1.0)];
  if (v.speaker != null) args.push('--speaker', String(v.speaker));
  await run(piper.bin, args, text);
  if (v.effects && (v.filter || HAS_SOX)) {
    const fx = `${base}-fx.wav`;
    try {
      if (v.filter && HAS_FFMPEG) await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-af', v.filter, fx]);
      else if (HAS_SOX) await run('sox', [raw, fx, 'pitch', String(v.pitch ?? -150), 'reverb', '20', '50', '60', 'treble', '+2', 'norm', '-1']);
      fs.unlink(raw, () => {});
      return fx;
    } catch (err) {
      if (err.message === 'abgebrochen') throw err;
      console.error('[Jarvis] Klang-Effekt:', err.message);
    }
  }
  return raw;
}

function espeak(v, text) {
  return run(v.command || 'espeak-ng', ['-v', v.voice || 'de+m3', '-s', String(v.speed || 165), '-p', '35', text]);
}

// Text in Sätze zerlegen. Gibt fertige Sätze zurück und den Rest, der noch wächst.
function splitSentences(buf, final) {
  const out = [];
  let last = 0;
  // Satzende = Satzzeichen gefolgt von Leerraum (so bleiben „3.5“ und „88.000“ ganz)
  const re = /[.!?…:;\n]+(?=\s)/g;
  let m;
  while ((m = re.exec(buf))) {
    const end = m.index + m[0].length;
    out.push(buf.slice(last, end));
    last = end;
  }
  let rest = buf.slice(last);
  if (final && rest.trim()) {
    out.push(rest);
    rest = '';
  }
  // Sehr kurze Stücke an den nächsten Satz hängen (klingt natürlicher)
  const merged = [];
  let carry = '';
  for (const s of out) {
    carry += s;
    if (clean(carry).length >= 12) {
      merged.push(carry);
      carry = '';
    }
  }
  if (carry) {
    if (final) merged.push(carry);
    else rest = carry + rest;
  }
  return { sentences: merged.map(clean).filter(Boolean), rest };
}

// Sprecher für eine Antwort: push(textStück) beliebig oft, dann end().
// onStart wird gerufen, wenn der erste Ton läuft; end() löst auf, wenn alles gesprochen ist.
function createSpeaker(config, { onStart = () => {} } = {}) {
  const v = { ...cloudvoice.effective(config), _config: config };
  const enabled = v.enabled !== false;
  const piper = v.engine !== 'espeak' && PLAYERS.length && piperModel(v);
  const edgeBin = PLAYERS.length && edgeCommand(v);
  const edge = v.engine === 'edge' && edgeBin;
  // Gemini: einmal ausgefallen (z. B. Anfragenlimit) → Rest der Antwort mit Conrad, kein Stimmwechsel hin und her
  let fellBack = false;
  const gem = () => v.engine === 'gemini' && !fellBack && !(cloudvoice.geminiPaused() && (fellBack = true));
  const gen = generation;
  let buf = '';
  let started = false;
  const usePiper = !!(piper || edge || (cloudvoice.CLOUD.has(v.engine) && PLAYERS.length));
  // Kette: jeder Satz wird sofort erzeugt (parallel), aber der Reihe nach abgespielt
  let playing = Promise.resolve();

  let pending = 0;
  let leadDone = false;
  const first = () => (leadDone ? 0 : ((leadDone = true), v.leadMs ?? LEAD_MS));
  function enqueue(sentence) {
    if (!enabled || gen !== generation) return;
    // Gemini: läuft gerade nichts, direkt streamen (erster Ton früher); sonst im Voraus erzeugen
    if (gem() && HAS_FFPLAY && PLAYERS.length && pending === 0) {
      pending++;
      if (!started) {
        started = true;
        onStart();
      }
      // Sofort anfragen (vor den im Voraus erzeugten Folgestücken), damit der erste Ton schnell kommt
      const sp = cloudvoice.streamGemini(config, sentence, { leadMs: first(), spawnPlayer: (args) => {
        const p = spawn('ffplay', args, { stdio: ['pipe', 'ignore', 'pipe'] });
        current.add(p);
        ducking.addOwnPid(p.pid);
        p.on('close', () => current.delete(p));
        return p;
      } }).then(() => null, (e) => e);
      playing = playing.then(async () => {
        const err = await sp;
        if (!err || gen !== generation) return;
        {
          if (err.message === 'abgebrochen' || gen !== generation) return;
          fellBack = true;
          if (err.played) return console.error('[Jarvis] Gemini-Stimme:', err.message);
          console.error('[Jarvis] Gemini-Stimme:', err.message, '– nehme Conrad');
          try {
            const f = await synthesize({ ...v, engine: 'edge' }, piper, sentence);
            await play(f);
            fs.unlink(f, () => {});
          } catch (e) {
            if (e.message !== 'abgebrochen') console.error('[Jarvis] Sprachausgabe:', e.message);
          }
        }
      }).finally(() => pending--);
      return;
    }
    // Läuft gerade nichts, wird die Online-Stimme direkt gestreamt; sonst im Voraus geladen
    const conrad = edge || (v.engine === 'gemini' && fellBack && edgeBin);
    if (conrad && HAS_FFPLAY && pending === 0) {
      pending++;
      playing = playing.then(async () => {
        if (gen !== generation) return;
        if (!started) {
          started = true;
          onStart();
        }
        try {
          await streamEdge(v, conrad, sentence, first());
        } catch (err) {
          if (err.message === 'abgebrochen') return;
          if (err.played) return console.error('[Jarvis] Online-Stimme:', err.message);
          console.error('[Jarvis] Online-Stimme:', err.message, '– nehme Piper');
          try {
            if (piper) await play(await synthesizeFallback(sentence));
            else await espeak(v, sentence);
          } catch (e) {
            if (e.message !== 'abgebrochen') console.error('[Jarvis] Sprachausgabe:', e.message);
          }
        }
      }).finally(() => pending--);
      return;
    }
    pending++;
    const vv = v.engine === 'gemini' && fellBack ? { ...v, engine: 'edge' } : v;
    const fileP = usePiper ? synthesize(vv, piper, sentence).catch((err) => err) : Promise.resolve(null);
    playing = playing.then(async () => {
      if (gen !== generation) return;
      const file = await fileP;
      if (gen !== generation) return;
      if (!started) {
        started = true;
        onStart();
      }
      try {
        if (file instanceof Error) throw file;
        if (file) {
          await play(file, first());
          fs.unlink(file, () => {});
          return;
        }
      } catch (err) {
        if (err.message === 'abgebrochen') return;
        if (err.played) return console.error('[Jarvis] Wiedergabe endete mit Fehler (Satz war schon zu hören):', err.message);
        console.error('[Jarvis] Piper-Sprachausgabe:', err.message, '– nehme espeak-ng');
      }
      try {
        await espeak(v, sentence);
      } catch (err) {
        if (err.message !== 'abgebrochen') console.error('[Jarvis] Sprachausgabe:', err.message);
      }
    }).finally(() => pending--);
  }
  // Gemini: erster Satz sofort, danach Sätze zu größeren Stücken bündeln (weniger Anfragen)
  let bundle = '';
  let fed = 0;
  const BUNDLE = 400;
  function feed(sentence) {
    if (v.engine !== 'gemini' || fellBack) return flush(), enqueue(sentence);
    if (fed++ === 0) return enqueue(sentence);
    bundle = bundle ? `${bundle} ${sentence}` : sentence;
    if (bundle.length >= BUNDLE) flush();
  }
  function flush() {
    if (!bundle) return;
    const b = bundle;
    bundle = '';
    enqueue(b);
  }
  const synthesizeFallback = (sentence) => synthesize({ ...v, engine: 'piper' }, piper, sentence);

  return {
    push(text) {
      buf += text;
      const { sentences, rest } = splitSentences(buf, false);
      buf = rest;
      sentences.forEach(feed);
    },
    async end(extra) {
      if (extra) buf += extra;
      const { sentences } = splitSentences(buf, true);
      buf = '';
      sentences.forEach(feed);
      flush();
      await playing;
      return started;
    },
    get started() {
      return started;
    },
  };
}

// Einen ganzen Text sprechen (z. B. Fehlermeldungen)
async function speak(config, text, opts) {
  stop();
  const s = createSpeaker(config, opts);
  await s.end(text);
}

function stop() {
  generation++;
  for (const p of current) p.kill();
  current.clear();
}

module.exports = { speak, stop, createSpeaker, splitSentences, PIPER_DIR };
