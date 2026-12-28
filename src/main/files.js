// Jarvis' Dateizugriff – nur in festen Ordnern und mit festen Sicherheitsregeln:
// - lesen: alles in den erlaubten Ordnern (~/Jarvis und der Vault)
// - anlegen: neue Dateien und Ordner, aber NIE löschen und NIE überschreiben
// - Ausnahme Vault/Schule (Eric, 2026-12-28): dort auch vorhandene Textdateien ändern; vorher
//   wird immer eine Sicherungskopie angelegt (~/.local/share/jarvis/sicherungen). Löschen nie.
// - Limits gegen Endlosschleifen: pro Ordner max. 10 neue Dateien und 10 neue Unterordner,
//   max. 3 Ebenen unter dem Hauptordner, max. 30 neue Dateien pro Tag
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { app, BrowserWindow } = require('electron');

function exec(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024, timeout: 20000 }, (err, out) => (err ? reject(err) : resolve(out)))
  );
}

// Text aus PDF, Word und PowerPoint holen (pdftotext bzw. unzip müssen installiert sein)
async function extractText(abs) {
  const ext = path.extname(abs).toLowerCase();
  const xmlText = (xml) =>
    xml
      .replace(/<\/(w:p|a:p)>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/\n{3,}/g, '\n\n');
  if (ext === '.pdf') return exec('pdftotext', ['-l', '30', '-layout', abs, '-']);
  if (ext === '.docx') return xmlText(await exec('unzip', ['-p', abs, 'word/document.xml']));
  if (ext === '.pptx') {
    const names = (await exec('unzip', ['-Z1', abs])).split('\n').filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    names.sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)));
    const parts = [];
    for (const n of names.slice(0, 60)) parts.push(`--- Folie ${n.match(/\d+/)[0]} ---\n` + xmlText(await exec('unzip', ['-p', abs, n])));
    return parts.join('\n');
  }
  return null;
}

const LIMITS = { filesPerFolder: 10, dirsPerFolder: 10, depth: 3, filesPerDay: 30, readBytes: 200000 };

function roots(config) {
  const f = config.files || {};
  const list = [
    { name: 'Jarvis', dir: f.workDir || path.join(os.homedir(), 'Jarvis') },
    { name: 'Vault', dir: f.vaultDir || path.join(os.homedir(), 'Vault') },
  ];
  return list.map((r) => ({ ...r, dir: path.resolve(r.dir) }));
}

// Pfad wie „Jarvis/Mathe/blatt.pdf“ oder „Vault/Bio“ in einen echten Pfad umwandeln (und prüfen)
function resolve(config, rel) {
  const clean = String(rel || '').replace(/^[/\\~]+/, '');
  const [first, ...rest] = clean.split(/[/\\]+/);
  const root = roots(config).find((r) => r.name.toLowerCase() === (first || '').toLowerCase());
  if (!root) throw new Error(`Pfad muss mit ${roots(config).map((r) => r.name).join(' oder ')} beginnen`);
  const abs = path.resolve(root.dir, ...rest);
  if (abs !== root.dir && !abs.startsWith(root.dir + path.sep)) throw new Error('Pfad liegt außerhalb der erlaubten Ordner');
  // Auch symbolische Links dürfen nicht hinausführen: den nächsten vorhandenen Teil des Pfads prüfen
  let probe = abs;
  while (!fs.existsSync(probe) && probe !== root.dir) probe = path.dirname(probe);
  if (fs.existsSync(probe) && fs.existsSync(root.dir)) {
    const real = fs.realpathSync(probe);
    const rootReal = fs.realpathSync(root.dir);
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error('Pfad zeigt aus den erlaubten Ordnern hinaus');
  }
  return { root, abs, rel: path.join(root.name, path.relative(root.dir, abs)), depth: rest.filter(Boolean).length };
}

// ---------- Protokoll der von Jarvis angelegten Dinge (für die Limits) ----------
function logFile() {
  return path.join(app.getPath('userData'), 'files-created.json');
}
function readLog() {
  try {
    return JSON.parse(fs.readFileSync(logFile(), 'utf8'));
  } catch {
    return { files: [], dirs: [] };
  }
}
function writeLog(log) {
  fs.mkdirSync(path.dirname(logFile()), { recursive: true });
  fs.writeFileSync(logFile(), JSON.stringify(log, null, 1));
}
const today = () => new Date().toISOString().slice(0, 10);

// Ordner (inkl. fehlender Zwischenordner) anlegen – unter Beachtung der Limits
// Schreibordner: dort darf Jarvis vorhandene Textdateien ändern, und es sind tiefere Ordner erlaubt
// (Schule/Fach/Klasse/Thema/…)
function writeDirs(config) {
  return ((config.files && config.files.writeDirs) || ['Vault/Schule']).map((r) => resolve(config, r).abs);
}
function inWriteDir(config, abs) {
  return writeDirs(config).some((d) => abs === d || abs.startsWith(d + path.sep));
}
const WRITE_DEPTH = 8;

function ensureDir(config, target, log) {
  const { root, abs } = resolve(config, target);
  if (!fs.existsSync(root.dir)) fs.mkdirSync(root.dir, { recursive: true });
  const parts = path.relative(root.dir, abs).split(path.sep).filter(Boolean);
  const maxDepth = inWriteDir(config, abs) ? WRITE_DEPTH : LIMITS.depth;
  if (parts.length > maxDepth) throw new Error(`Höchstens ${maxDepth} Ordner-Ebenen tief erlaubt`);
  let cur = root.dir;
  for (const p of parts) {
    const next = path.join(cur, p);
    if (!fs.existsSync(next)) {
      const made = log.dirs.filter((d) => path.dirname(d) === cur).length;
      if (made >= LIMITS.dirsPerFolder) throw new Error(`Limit erreicht: höchstens ${LIMITS.dirsPerFolder} neue Unterordner pro Ordner`);
      fs.mkdirSync(next);
      log.dirs.push(next);
    } else if (!fs.statSync(next).isDirectory()) {
      throw new Error(`${p} ist eine Datei, kein Ordner`);
    }
    cur = next;
  }
  return cur;
}

// Neue Datei schreiben (nie überschreiben). Bei vorhandenem Namen wird „(2)“ angehängt.
function createFile(config, relPath, data) {
  const log = readLog();
  const createdToday = log.files.filter((f) => f.day === today()).length;
  if (createdToday >= LIMITS.filesPerDay) throw new Error(`Tageslimit erreicht: höchstens ${LIMITS.filesPerDay} neue Dateien pro Tag`);
  const { abs } = resolve(config, relPath);
  const dir = ensureDir(config, toRel(config, path.dirname(abs)), log);
  const inDir = log.files.filter((f) => path.dirname(f.path) === dir).length;
  if (inDir >= LIMITS.filesPerFolder) throw new Error(`Limit erreicht: höchstens ${LIMITS.filesPerFolder} neue Dateien pro Ordner`);
  const { name, ext } = path.parse(abs);
  let target = path.join(dir, name + ext);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${name} (${i})${ext}`);
  fs.writeFileSync(target, data, { flag: 'wx' }); // wx: schlägt fehl, falls es die Datei doch schon gibt
  log.files.push({ path: target, day: today() });
  writeLog(log);
  return toRel(config, target);
}

// Neuen Ordner anlegen (Jarvis oder Vault), mit den üblichen Limits
function createFolder(config, relPath) {
  const log = readLog();
  const { abs } = resolve(config, relPath);
  const existed = fs.existsSync(abs);
  const dir = ensureDir(config, relPath, log);
  writeLog(log);
  return { ordner: toRel(config, dir), neu: !existed };
}

// Textdatei in Vault/Schule schreiben: neu anlegen oder vorhandene ändern (ersetzen/anhängen).
// Vor jeder Änderung eine Sicherungskopie. Außerhalb von Vault/Schule nur neu anlegen.
const TEXT_EXT = /\.(md|txt|tex|csv)$/i;
function writeText(config, relPath, text, mode = 'ersetzen') {
  const { abs } = resolve(config, relPath);
  if (!TEXT_EXT.test(abs)) throw new Error('Ändern kann ich nur Textdateien (.md, .txt, .tex, .csv).');
  if (!fs.existsSync(abs)) return { datei: createFile(config, relPath, text), neu: true };
  if (!inWriteDir(config, abs)) throw new Error('Vorhandene Dateien ändern darf ich nur im Ordner Vault/Schule.');
  if (fs.statSync(abs).isDirectory()) throw new Error('Das ist ein Ordner, keine Datei.');
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const backup = path.join(os.homedir(), '.local', 'share', 'jarvis', 'sicherungen', stamp.slice(0, 10), `${stamp} ${path.basename(abs)}`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(abs, backup);
  if (mode === 'anhaengen') fs.appendFileSync(abs, (text.startsWith('\n') ? '' : '\n') + text);
  else fs.writeFileSync(abs, text);
  return { datei: toRel(config, abs), neu: false, sicherung: backup };
}

function toRel(config, abs) {
  const root = roots(config).find((r) => abs === r.dir || abs.startsWith(r.dir + path.sep));
  return root ? path.join(root.name, path.relative(root.dir, abs)) : abs;
}

// ---------- Lesen ----------
function list(config, relDir) {
  const { abs, rel } = resolve(config, relDir || 'Jarvis');
  if (!fs.existsSync(abs)) return { ordner: rel, eintraege: [], hinweis: 'Ordner existiert noch nicht' };
  const entries = fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .slice(0, 200)
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  return { ordner: rel, eintraege: entries };
}

async function read(config, relPath) {
  const { abs, rel } = resolve(config, relPath);
  const st = fs.statSync(abs);
  if (st.isDirectory()) return list(config, relPath);
  if (/\.(pdf|docx|pptx)$/i.test(abs)) {
    try {
      const text = (await extractText(abs)) || '';
      return { datei: rel, inhalt: text.slice(0, LIMITS.readBytes), gekuerzt: text.length > LIMITS.readBytes };
    } catch (err) {
      return { datei: rel, hinweis: `Text konnte nicht gelesen werden: ${err.message}` };
    }
  }
  if (/\.(png|jpe?g|gif|svg|mp3|mp4|doc|xlsx?|ppt|zip|tmp)$/i.test(abs)) return { datei: rel, hinweis: 'Bild-, Audio-, Video- oder Binärdatei, Inhalt kann nicht als Text gelesen werden', groesse: st.size };
  const buf = fs.readFileSync(abs);
  const text = buf.subarray(0, LIMITS.readBytes).toString('utf8');
  return { datei: rel, inhalt: text, gekuerzt: buf.length > LIMITS.readBytes };
}

// Dateinamen in den erlaubten Ordnern suchen (rekursiv, begrenzt)
function search(config, query) {
  const q = String(query || '').toLowerCase();
  const hits = [];
  for (const r of roots(config)) {
    const walk = (dir, depth) => {
      if (depth > 6 || hits.length >= 50 || !fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.name.toLowerCase().includes(q)) hits.push(toRel(config, p) + (e.isDirectory() ? '/' : ''));
        if (e.isDirectory()) walk(p, depth + 1);
      }
    };
    walk(r.dir, 0);
  }
  return { treffer: hits };
}

// ---------- PDF aus HTML ----------
const PDF_CSS = `
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif; font-size: 11.5pt; line-height: 1.45; color: #111; }
  h1 { font-size: 20pt; margin: 0 0 4mm; }
  h2 { font-size: 14pt; margin: 6mm 0 2mm; border-bottom: 1px solid #999; padding-bottom: 1mm; }
  h3 { font-size: 12pt; margin: 4mm 0 1mm; }
  table { border-collapse: collapse; width: 100%; margin: 2mm 0; }
  td, th { border: 1px solid #888; padding: 1.5mm 2mm; vertical-align: top; }
  .kopf { display: flex; justify-content: space-between; font-size: 10pt; color: #444; border-bottom: 1px solid #ccc; margin-bottom: 4mm; padding-bottom: 1mm; }
  .linie { border-bottom: 1px solid #aaa; height: 8mm; }
  .aufgabe { margin: 3mm 0; page-break-inside: avoid; }
`;

async function htmlToPdf(title, bodyHtml) {
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  const tmp = path.join(os.tmpdir(), `jarvis-pdf-${process.pid}-${Date.now()}.html`);
  try {
    const html = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PDF_CSS}</style></head><body>${bodyHtml}</body></html>`;
    fs.writeFileSync(tmp, html);
    await win.loadFile(tmp);
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } });
  } finally {
    win.destroy();
    fs.unlink(tmp, () => {});
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// Skripte und externe Inhalte aus dem HTML entfernen (das PDF soll nur Text/Tabellen enthalten)
function sanitize(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<(iframe|object|embed|link|meta)[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(src|href)\s*=\s*("|')\s*(https?:|file:|javascript:)[^"']*\2/gi, '');
}

async function createPdf(config, relPath, title, bodyHtml) {
  const p = /\.pdf$/i.test(relPath) ? relPath : `${relPath}.pdf`;
  resolve(config, p); // früh prüfen
  const pdf = await htmlToPdf(title, sanitize(bodyHtml));
  return createFile(config, p, pdf);
}

// ---------- Seiten als Bilder für das Vorschaufenster ----------
// PDF: pdftoppm; Word/PowerPoint/OpenDocument: erst mit LibreOffice in PDF umwandeln; Bilder direkt.
const MAX_PAGES = 6;
async function pdfToImages(pdf, maxPages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-seiten-'));
  try {
    await exec('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', String(maxPages), pdf, path.join(dir, 's')]);
    return fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort()
      .map((f) => 'data:image/png;base64,' + fs.readFileSync(path.join(dir, f)).toString('base64'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function renderPages(config, relPath, maxPages = MAX_PAGES) {
  const { abs } = resolve(config, relPath);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) throw new Error('Datei nicht gefunden');
  const ext = path.extname(abs).toLowerCase();
  if (ext === '.pdf') return { kind: 'images', pages: await pdfToImages(abs, maxPages) };
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
    const mime = ext === '.jpg' ? 'jpeg' : ext.slice(1);
    return { kind: 'images', pages: [`data:image/${mime};base64,` + fs.readFileSync(abs).toString('base64')] };
  }
  if (['.docx', '.doc', '.pptx', '.ppt', '.odt', '.odp', '.rtf', '.xlsx', '.ods'].includes(ext)) {
    // Liegt daneben eine gleichnamige PDF, die nehmen: schneller und originalgetreu
    const twin = abs.slice(0, -ext.length) + '.pdf';
    if (fs.existsSync(twin)) return { kind: 'images', pages: await pdfToImages(twin, maxPages) };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-umwandeln-'));
    try {
      // Eigenes LibreOffice-Profil, damit ein geöffnetes LibreOffice von Eric nicht stört
      await exec('libreoffice', [`-env:UserInstallation=file://${dir}/profil`, '--headless', '--convert-to', 'pdf', '--outdir', dir, abs]);
      const pdf = fs.readdirSync(dir).find((f) => f.endsWith('.pdf'));
      if (!pdf) throw new Error('Umwandlung in PDF fehlgeschlagen');
      return { kind: 'images', pages: await pdfToImages(path.join(dir, pdf), maxPages) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (['.md', '.txt'].includes(ext)) {
    return { kind: 'page', html: `<pre style="white-space:pre-wrap;font:inherit">${escapeHtml(fs.readFileSync(abs, 'utf8').slice(0, 20000))}</pre>` };
  }
  throw new Error('Dieses Dateiformat kann ich nicht anzeigen');
}

function absPath(config, rel) {
  return resolve(config, rel).abs;
}

module.exports = { list, read, search, createFile, createFolder, writeText, createPdf, renderPages, absPath, roots, LIMITS };
