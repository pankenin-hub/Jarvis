// Testet die Spracherkennung ohne die App:
//   node scripts/test-stt.mjs [datei.wav]
// Ohne Datei wird nur geprüft, ob das Modell lädt. Die WAV-Datei muss 16-Bit-PCM sein.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline, env } from '@huggingface/transformers';

const config = JSON.parse(fs.readFileSync(new URL('../config.default.json', import.meta.url)));
env.cacheDir = path.join(os.homedir(), '.config', 'jarvis', 'models');

function readWav(file) {
  const b = fs.readFileSync(file);
  const channels = b.readUInt16LE(22);
  const rate = b.readUInt32LE(24);
  let off = 12;
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4);
  const len = b.readUInt32LE(off + 4) / 2;
  const pcm = new Float32Array(Math.floor(len / channels));
  for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(off + 8 + i * channels * 2) / 32768;
  if (rate === 16000) return pcm;
  // einfache Umrechnung auf 16 kHz
  const out = new Float32Array(Math.floor((pcm.length * 16000) / rate));
  for (let i = 0; i < out.length; i++) out[i] = pcm[Math.floor((i * rate) / 16000)];
  return out;
}

let t = Date.now();
const pipe = await pipeline('automatic-speech-recognition', config.stt.model, {
  device: 'cpu',
  dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
});
console.log(`Modell geladen in ${((Date.now() - t) / 1000).toFixed(1)} s`);
const audio = process.argv[2] ? readWav(process.argv[2]) : new Float32Array(16000 * 2);
t = Date.now();
const out = await pipe(audio, { language: config.stt.language, task: 'transcribe' });
console.log(`Erkannt in ${((Date.now() - t) / 1000).toFixed(1)} s: "${out.text.trim()}"`);
