// Spracherkennung (Sprache → Text) mit Whisper, komplett offline auf deinem Laptop.
// Das Modell wird beim ersten Mal einmalig heruntergeladen (einige hundert MB)
// und danach aus dem Cache geladen.
const path = require('path');
const { app } = require('electron');
const vocab = require('./vocab');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

// ---------- Schnell und genau: faster-whisper (Python, Grafikkarte) als Hintergrund-Dienst ----------
// Wird genutzt, wenn die venv da ist (~/.local/share/jarvis/stt-fw); sonst das bisherige Modell im Programm.
const FW_DIR = path.join(os.homedir(), '.local', 'share', 'jarvis', 'stt-fw');
let fw = null; // { proc, ready: Promise, queue: [] }

function fwWanted(config) {
  const engine = (config.stt && config.stt.engine) || 'auto';
  if (engine === 'transformers') return false;
  return fs.existsSync(path.join(FW_DIR, 'bin', 'python'));
}

function startFw(config) {
  if (fw) return fw.ready;
  const st = config.stt || {};
  const proc = spawn(path.join(FW_DIR, 'bin', 'python'), [path.join(__dirname, '..', '..', 'scripts', 'stt-server.py')], {
    env: { ...process.env, JARVIS_STT_MODEL: st.fwModel || 'large-v3-turbo', JARVIS_STT_DEVICE: st.fwDevice || 'auto', JARVIS_STT_MODELS: path.join(FW_DIR, 'models'), JARVIS_STT_LANG: 'de' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { proc, queue: [], buf: '' };
  state.ready = new Promise((resolve, reject) => {
    state.onReady = (msg) => (msg.ready ? resolve(msg) : reject(new Error(msg.error || 'Spracherkennung startet nicht')));
    proc.on('exit', (code) => { reject(new Error(`Spracherkennung beendet (${code})`)); state.queue.splice(0).forEach((q) => q.reject(new Error('Spracherkennung beendet'))); if (fw === state) fw = null; });
  });
  proc.stderr.on('data', (d) => console.error('[stt-fw]', String(d).trim().slice(0, 300)));
  proc.stdout.on('data', (d) => {
    state.buf += d;
    let i;
    while ((i = state.buf.indexOf('\n')) >= 0) {
      const line = state.buf.slice(0, i); state.buf = state.buf.slice(i + 1);
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if ('ready' in msg) { console.log('[stt-fw] bereit:', JSON.stringify(msg)); state.onReady(msg); continue; }
      const q = state.queue.shift();
      if (q) (msg.error ? q.reject(new Error(msg.error)) : q.resolve(msg));
    }
  });
  fw = state;
  return state.ready;
}

function frame(buf) { const h = Buffer.alloc(4); h.writeUInt32LE(buf.length, 0); return Buffer.concat([h, buf]); }

async function fwTranscribe(config, audio) {
  await startFw(config);
  // Kein Fachwörter-Prompt mehr: bei Musik/Geräusch im Hintergrund gab das Modell sonst
  // einfach Wörter aus der Liste wieder („Wärmeleitung, Verbraucher, …“). Fachwörter
  // korrigiert danach weiterhin vocab.fix.
  const head = Buffer.from(JSON.stringify({ prompt: 'Jarvis.' }));
  return new Promise((resolve, reject) => {
    fw.queue.push({ resolve, reject });
    fw.proc.stdin.write(Buffer.concat([frame(head), frame(Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength))]));
  });
}


let pipePromise = null;
let fwFailed = false;
let status = { state: 'idle', progress: 0 };
const listeners = new Set();

function setStatus(s) {
  status = { ...status, ...s };
  listeners.forEach((fn) => fn(status));
}

function loadPipeline(config) {
  if (fwWanted(config) && !fwFailed) {
    setStatus({ state: 'loading', progress: 0 });
    return startFw(config).then((m) => { setStatus({ state: 'ready', progress: 100, engine: `faster-whisper ${m.device}` }); return null; })
      .catch((err) => { fwFailed = true; console.error('[stt-fw] nicht verfügbar, nehme das eingebaute Modell:', err.message); return loadPipeline(config); });
  }
  if (pipePromise) return pipePromise;
  const model = (config.stt && config.stt.model) || 'onnx-community/whisper-base';
  pipePromise = (async () => {
    setStatus({ state: 'loading', progress: 0 });
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = path.join(app.getPath('userData'), 'models');
    const files = {};
    const pipe = await pipeline('automatic-speech-recognition', model, {
      device: 'cpu',
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
      progress_callback: (p) => {
        if (p.status === 'progress' && p.file) {
          files[p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
          const all = Object.values(files);
          const total = all.reduce((a, f) => a + f.total, 0);
          const loaded = all.reduce((a, f) => a + f.loaded, 0);
          setStatus({ state: 'loading', progress: total ? Math.round((loaded / total) * 100) : 0 });
        }
      },
    });
    setStatus({ state: 'ready', progress: 100 });
    return pipe;
  })().catch((err) => {
    pipePromise = null;
    setStatus({ state: 'error', error: err.message });
    throw err;
  });
  return pipePromise;
}

// audio: Float32Array, Mono, 16 kHz
async function transcribe(config, audio) {
  if (fwWanted(config) && !fwFailed) {
    try {
      const r = await fwTranscribe(config, audio);
      return vocab.fix(config, fixNames((r.text || '').trim()));
    } catch (err) {
      fwFailed = true;
      console.error('[stt-fw] Fehler, nehme das eingebaute Modell:', err.message);
    }
  }
  const pipe = await loadPipeline(config);
  const out = await pipe(audio, {
    language: (config.stt && config.stt.language) || 'german',
    task: 'transcribe',
    chunk_length_s: 30,
    // Gegen „Halluzinationen“ bei Musik/Geräuschen: kurze Ausgabe, keine Endlos-Wiederholungen
    max_new_tokens: 160,
    no_repeat_ngram_size: 4,
  });
  return vocab.fix(config, fixNames((out.text || '').trim()));
}

// Whisper schreibt den Namen manchmal falsch („Javis“, „Charvis“ …)
function fixNames(text) {
  return text.replace(/\b(j|ch|sch|dsch)a?r?w?vis\b/gi, 'Jarvis');
}

module.exports = {
  loadPipeline,
  transcribe,
  onStatus: (fn) => listeners.add(fn),
  getStatus: () => status,
};
