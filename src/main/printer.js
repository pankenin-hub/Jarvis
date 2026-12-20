// Drucken über CUPS (lp). Nur PDFs und Bilder aus den erlaubten Ordnern (Jarvis, Vault),
// ohne Shell, mit Obergrenze für die Kopienzahl.
const { execFile } = require('child_process');
const files = require('./files');

const MAX_COPIES = 40;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 20000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).trim()));
      resolve(String(stdout).trim());
    });
  });
}

async function defaultPrinter(config) {
  if (config.printer && config.printer.name) return config.printer.name;
  const out = await run('lpstat', ['-d']).catch(() => '');
  const m = out.match(/:\s*(\S+)\s*$/);
  if (!m) throw new Error('Kein Standarddrucker eingerichtet.');
  return m[1];
}

// opts: { copies, duplex, gray, pages }  →  { job, printer, file }
async function print(config, relPath, opts = {}) {
  if (!/\.(pdf|png|jpe?g)$/i.test(relPath)) throw new Error('Drucken kann ich nur PDFs und Bilder.');
  const abs = files.absPath(config, relPath); // prüft, dass die Datei in Jarvis/Vault liegt
  const copies = Math.max(1, Math.min(MAX_COPIES, Math.round(Number(opts.copies) || 1)));
  const printer = await defaultPrinter(config);
  const args = ['-d', printer, '-n', String(copies), '-o', 'media=A4', '-o', 'fit-to-page'];
  if (opts.duplex) args.push('-o', 'sides=two-sided-long-edge');
  if (opts.gray) args.push('-o', 'ColorModel=Gray');
  if (opts.pages) {
    if (!/^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(opts.pages)) throw new Error('Seiten bitte wie „1-2“ oder „1,3“ angeben.');
    args.push('-P', opts.pages.replace(/\s/g, ''));
  }
  args.push('--', abs);
  const out = await run('lp', args);
  const job = (out.match(/request id is (\S+)/i) || [])[1] || out;
  return { job, printer, copies, file: relPath };
}

async function status(config) {
  const printer = await defaultPrinter(config);
  const [state, jobs] = await Promise.all([run('lpstat', ['-p', printer]).catch((e) => e.message), run('lpstat', ['-o', printer]).catch(() => '')]);
  return { printer, zustand: state, auftraege: jobs || 'keine' };
}

module.exports = { print, status, MAX_COPIES };
