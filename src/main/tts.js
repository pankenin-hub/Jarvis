// Sprachausgabe (Text → Stimme). Vorerst mit espeak-ng, das auf dem Laptop vorhanden ist.
// Später wird hier eine natürlichere Stimme (Piper) eingebaut.
const { spawn } = require('child_process');

let current = null;

function clean(text) {
  return text
    .replace(/[*_#`>|]/g, ' ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'Link')
    .replace(/\s+/g, ' ')
    .trim();
}

function speak(config, text) {
  stop();
  const v = config.voice || {};
  if (v.enabled === false || !text) return Promise.resolve();
  return new Promise((resolve) => {
    const proc = spawn(v.command || 'espeak-ng', ['-v', v.voice || 'de+m3', '-s', String(v.speed || 165), '-p', String(v.pitch ?? 35), clean(text)]);
    current = proc;
    proc.on('error', (err) => {
      console.error('[Jarvis] Sprachausgabe:', err.message);
      resolve();
    });
    proc.on('close', () => {
      if (current === proc) current = null;
      resolve();
    });
  });
}

function stop() {
  if (current) {
    current.kill();
    current = null;
  }
}

module.exports = { speak, stop };
