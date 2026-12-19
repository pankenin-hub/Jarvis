// Sprachausgabe (Text → Stimme).
// Bevorzugt Piper (natürliche Offline-Stimme, siehe scripts/install-piper.sh),
// sonst espeak-ng als Notlösung. Mit sox (falls installiert) gibt es den „KI-Klang“:
// etwas tiefer und mit leichtem Hall.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PIPER_DIR = path.join(os.homedir(), '.local', 'share', 'jarvis', 'piper');
let current = [];

function has(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const HAS_SOX = has('sox');
const PLAYERS = ['pw-play', 'paplay', 'aplay'].filter(has);

// Abspielen; klappt ein Player nicht (z. B. weil gerade das Audiogerät gewechselt wurde),
// den nächsten versuchen.
async function play(file) {
  let last;
  for (const player of PLAYERS) {
    try {
      return await run(player, [file]);
    } catch (err) {
      if (err.message === 'abgebrochen') throw err;
      last = err;
      console.error('[Jarvis] Abspielen mit', player, 'fehlgeschlagen:', err.message || '(kein Grund)');
    }
  }
  throw last || new Error('kein Audio-Player gefunden');
}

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
    current.push(p);
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code, signal) => {
      current = current.filter((x) => x !== p);
      if (signal) return reject(new Error('abgebrochen'));
      code === 0 ? resolve() : reject(new Error(`${cmd}: ${err.trim().split('\n').pop()}`));
    });
    if (input != null) p.stdin.end(input);
  });
}

function piperModel(v) {
  const name = v.piperVoice || 'de_DE-thorsten-high';
  const model = path.join(PIPER_DIR, 'voices', `${name}.onnx`);
  const bin = path.join(PIPER_DIR, 'piper', 'piper');
  return fs.existsSync(model) && fs.existsSync(bin) ? { bin, model } : null;
}

async function speak(config, text) {
  stop();
  const v = config.voice || {};
  if (v.enabled === false || !text) return;
  const t = clean(text);
  const piper = v.engine !== 'espeak' && piperModel(v);

  try {
    if (piper && PLAYERS.length) {
      const raw = path.join(os.tmpdir(), `jarvis-tts-${process.pid}.wav`);
      await run(piper.bin, ['--model', piper.model, '--output_file', raw, '--length_scale', String(v.lengthScale || 1.0)], t);
      let file = raw;
      if (HAS_SOX && v.effects !== false) {
        file = raw.replace('.wav', '-fx.wav');
        // etwas tiefer, leichter Hall, minimal „Funk“-Höhen – der KI-Butler-Klang
        await run('sox', [raw, file, 'pitch', String(v.pitch ?? -150), 'reverb', '20', '50', '60', 'treble', '+2', 'norm', '-1']);
      }
      await play(file);
      return;
    }
  } catch (err) {
    if (err.message === 'abgebrochen') return;
    console.error('[Jarvis] Piper-Sprachausgabe:', err.message, '– nehme espeak-ng');
  }

  try {
    await run(v.command || 'espeak-ng', ['-v', v.voice || 'de+m3', '-s', String(v.speed || 165), '-p', '35', t]);
  } catch (err) {
    if (err.message !== 'abgebrochen') console.error('[Jarvis] Sprachausgabe:', err.message);
  }
}

function stop() {
  for (const p of current) p.kill();
  current = [];
}

module.exports = { speak, stop, PIPER_DIR };
