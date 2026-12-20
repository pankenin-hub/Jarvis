// Spracherkennung (Sprache → Text) mit Whisper, komplett offline auf deinem Laptop.
// Das Modell wird beim ersten Mal einmalig heruntergeladen (einige hundert MB)
// und danach aus dem Cache geladen.
const path = require('path');
const { app } = require('electron');
const vocab = require('./vocab');

let pipePromise = null;
let status = { state: 'idle', progress: 0 };
const listeners = new Set();

function setStatus(s) {
  status = { ...status, ...s };
  listeners.forEach((fn) => fn(status));
}

function loadPipeline(config) {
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
