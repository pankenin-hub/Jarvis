// Arbeitsblatt aus Metadaten + LaTeX-Inhalt bauen, ohne Jarvis zu starten (zum Testen):
//   node scripts/make-worksheet.js beispiele/arbeitsblaetter/reflexion.json beispiele/arbeitsblaetter/reflexion.body.tex /tmp/Reflexion
// Schreibt <ziel>.pdf, <ziel>.tex und <ziel> Lösung.pdf. Fußzeile und Bilder-Ordner aus config.json (worksheet).
const fs = require('fs');
const path = require('path');
const latex = require('../src/main/latex');

const [metaFile, bodyFile, out] = process.argv.slice(2);
if (!out) { console.error('Aufruf: node scripts/make-worksheet.js meta.json body.tex ziel'); process.exit(1); }
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8')); } catch {}
const ws = config.worksheet || {};
const opts = { footer: ws.footer || '', imagesDir: ws.imagesDir ? ws.imagesDir.replace(/^~/, require('os').homedir()) : undefined };
const meta = { ...JSON.parse(fs.readFileSync(metaFile, 'utf8')), body: fs.readFileSync(bodyFile, 'utf8') };
const src = latex.buildSource(meta, false, opts);
const assets = latex.assetsFor(src, opts.imagesDir);
const t = Date.now();
Promise.all([latex.compile(src, { assets }), latex.compile(latex.withSolutions(src, true), { assets })])
  .then(([a, b]) => {
    fs.writeFileSync(`${out}.pdf`, a);
    fs.writeFileSync(`${out} Lösung.pdf`, b);
    fs.writeFileSync(`${out}.tex`, src);
    console.log(`OK in ${Date.now() - t} ms, Bilder: ${assets.map((x) => path.basename(x)).join(', ') || 'keine'}`);
  })
  .catch((e) => { console.error(e.message, '\n', e.log || ''); process.exit(1); });
