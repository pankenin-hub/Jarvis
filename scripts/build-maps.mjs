// Einmalig: Deutschland-Karten (Länder, Kreise, Gemeinden) vom Bundesamt für Kartographie und
// Geodäsie (BKG, VG250, Open Data, dl-de/by-2-0) laden, vereinfachen und als TopoJSON nach
// ~/.local/share/jarvis/karten schreiben. Aufruf im Projektordner:  node scripts/build-maps.mjs
// Quelle im Kartenrand: „© GeoBasis-DE / BKG“
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const URL = process.env.VG250_URL || 'https://daten.gdz.bkg.bund.de/produkte/vg/vg250_ebenen_0101/aktuell/vg250_01-01.utm32s.shape.ebenen.zip';
const OUT = path.join(os.homedir(), '.local', 'share', 'jarvis', 'karten');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-vg250-'));
const MS = path.join(process.cwd(), 'node_modules', '.bin', 'mapshaper');

try {
  fs.mkdirSync(OUT, { recursive: true });
  console.log('Lade', URL);
  const zip = path.join(TMP, 'vg250.zip');
  // Der Server bricht große Downloads manchmal ab: bis zu dreimal versuchen
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(URL);
      if (!res.ok) throw new Error(`Download fehlgeschlagen: HTTP ${res.status}`);
      fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
      break;
    } catch (err) {
      if (i >= 3) throw err;
      console.log(`Download abgebrochen (${err.message}), neuer Versuch …`);
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
  console.log('Entpacke …');
  execFileSync('python3', ['-m', 'zipfile', '-e', zip, TMP]);
  const find = (name) => {
    const stack = [TMP];
    while (stack.length) {
      const d = stack.pop();
      for (const f of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, f.name);
        if (f.isDirectory()) stack.push(p);
        else if (f.name.toUpperCase() === name) return p;
      }
    }
    throw new Error(`${name} nicht im Archiv gefunden`);
  };
  const run = (shp, layer, idExpr, simplify, extra = []) => {
    const out = path.join(OUT, `${layer}.json`);
    execFileSync(MS, [
      '-i', shp, 'encoding=utf8',
      '-filter', 'GF == 4', // nur Landflächen (ohne Bodensee/Küstengewässer)
      '-proj', 'wgs84',
      '-each', `id=${idExpr}, name=GEN, bez=BEZ, ags=AGS`,
      ...extra,
      '-simplify', simplify, 'keep-shapes',
      '-filter-fields', 'id,name,bez,ags',
      '-rename-layers', layer,
      '-o', out, 'format=topojson', 'id-field=id', 'quantization=1e5',
    ], { stdio: 'inherit' });
    console.log(`${layer}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
  };
  run(find('VG250_LAN.SHP'), 'laender', 'ARS.slice(0,2)', '10%', ['-dissolve', 'id', 'copy-fields=name,bez,ags']);
  run(find('VG250_KRS.SHP'), 'kreise', 'ARS.slice(0,5)', '8%');
  run(find('VG250_GEM.SHP'), 'gemeinden', 'ARS', '4%');
  fs.writeFileSync(path.join(OUT, 'QUELLE.txt'), `© GeoBasis-DE / BKG ${new Date().getFullYear()}, VG250, Lizenz dl-de/by-2-0 (https://www.govdata.de/dl-de/by-2-0)\nQuelle: ${URL}\n`);
  console.log('Fertig:', OUT);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
