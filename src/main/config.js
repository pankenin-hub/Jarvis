// Lädt die Einstellungen: zuerst config.default.json, darüber deine eigene config.json
// (die config.json ist privat und wird nicht auf GitHub hochgeladen).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`Konnte ${file} nicht lesen:`, err.message);
    return {};
  }
}

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(base[k] || {}, v) : v;
  }
  return out;
}

function loadConfig() {
  const defaults = readJson(path.join(root, 'config.default.json'));
  const user = readJson(path.join(root, 'config.json'));
  return merge(defaults, user);
}

module.exports = { loadConfig };
