// Pinnwand: kurze Notizen, die Eric Jarvis zum Anpinnen sagt. Liegt lokal als JSON-Datei.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX = 40;
const file = (config) => (config.pins && config.pins.file) || path.join(os.homedir(), '.local', 'share', 'jarvis', 'pinnwand.json');

function list(config) {
  try {
    return JSON.parse(fs.readFileSync(file(config), 'utf8'));
  } catch {
    return [];
  }
}
function save(config, pins) {
  fs.mkdirSync(path.dirname(file(config)), { recursive: true });
  fs.writeFileSync(file(config), JSON.stringify(pins, null, 1));
}

function add(config, text) {
  const t = String(text).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!t) throw new Error('Text fehlt');
  const pins = list(config);
  if (pins.length >= MAX) throw new Error(`Die Pinnwand ist voll (${MAX} Zettel). Erst etwas abnehmen.`);
  pins.push({ id: crypto.randomUUID().slice(0, 8), text: t, at: new Date().toISOString() });
  save(config, pins);
  return pins;
}

// Abnehmen per Nummer (1, 2, …), Textstück oder „alle“
function remove(config, which) {
  let pins = list(config);
  const w = String(which).trim().toLowerCase();
  const before = pins.length;
  if (w === 'alle' || w === 'all') pins = [];
  else if (/^\d+$/.test(w)) pins.splice(Number(w) - 1, 1);
  else pins = pins.filter((p) => !p.text.toLowerCase().includes(w));
  save(config, pins);
  return { pins, removed: before - pins.length };
}

module.exports = { list, add, remove };
