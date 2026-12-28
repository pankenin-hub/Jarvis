#!/usr/bin/env node
// Hörproben der Online-Stimmen: derselbe Jarvis-Text mit jeder eingerichteten Stimme.
// Aufruf: node scripts/stimmproben.js [google|gemini|elevenlabs …]
// Ablage: ~/Jarvis/Stimmproben/<Datum> <Stimme>.(mp3|wav), nichts wird überschrieben.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('../src/main/config');
const cloudvoice = require('../src/main/cloudvoice');

const TEXT =
  'Guten Morgen, Eric. Draußen sind es drei Grad, und um zehn Uhr steht die Konferenz im Kalender. ' +
  'Das Arbeitsblatt zur Reflexion ist fertig und liegt im Ordner Physik. Soll ich es gleich drucken? ' +
  'Übrigens: Chemnitz hat rund zweihundertfünfzigtausend Einwohner, etwas mehr als vor zehn Jahren.';

(async () => {
  const config = loadConfig();
  const want = process.argv.slice(2);
  const list = (want.length ? want : ['google', 'gemini', 'elevenlabs']).filter((n) => cloudvoice.CLOUD.has(n));
  const dir = path.join(os.homedir(), 'Jarvis', 'Stimmproben');
  fs.mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  for (const name of list) {
    if (!cloudvoice.hasKey(config, name)) {
      console.log(`${name}: übersprungen (kein Schlüssel)`);
      continue;
    }
    let base = path.join(dir, `${day} ${name}`);
    for (let i = 2; fs.existsSync(`${base}.mp3`) || fs.existsSync(`${base}.wav`); i++) base = path.join(dir, `${day} ${name} ${i}`);
    const t0 = Date.now();
    try {
      const file = await cloudvoice.synthesize(config, name, TEXT, base);
      console.log(`${name}: ${file} (${Date.now() - t0} ms)`);
    } catch (err) {
      console.log(`${name}: Fehler – ${err.message}`);
    }
  }
})();
