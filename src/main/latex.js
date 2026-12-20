// Arbeitsblätter mit LaTeX: Jarvis schreibt den Inhalt, hier wird er mit der Vorlage zu einem
// PDF übersetzt (pdflatex über latexmk; bewusst ohne Lua, damit der Text keine Programme ausführen
// oder Dateien außerhalb lesen kann). Sicher: kein Shell-Escape, nur Dateien im Arbeitsordner
// lesen/schreiben, Zeitlimit. Bei Fehlern geht ein kurzer Auszug aus dem Protokoll an Jarvis zurück,
// damit er selbst korrigieren kann.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEMPLATE = path.join(__dirname, 'latex', 'arbeitsblatt.tex');
// Pakete, die Jarvis zusätzlich laden darf (nur harmlose Befehle in der Präambel)
const PREAMBLE_OK = /^\s*(\\usepackage(\[[^\]]*\])?\{[\w,\s-]+\}|\\usetikzlibrary\{[\w.,\s-]+\}|\\pgfplotsset\{[^{}]*\}|\\sisetup\{[^{}]*\}|\\(re)?newcommand\{\\\w+\}(\[\d\])?\{.*\}|\\DeclareMathOperator\{\\\w+\}\{[^{}]*\}|%.*)?\s*$/;
// Befehle, die aus dem Arbeitsordner hinausgreifen oder Programme starten könnten
const FORBIDDEN = /\\(write18|immediate|openout|openin|input\s*\{?\s*[/~.]|include\s*\{?\s*[/~.]|includegraphics(\[[^\]]*\])?\{\s*[/~.]|directlua|luaexec|luadirect|catcode|ShellEscape|IfFileExists\s*\{\s*[/~])/;

const esc = (s) => String(s || '').replace(/[\\{}$&#^_%~]/g, (c) => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] || '\\' + c));

function buildSource({ fach, thema, klasse, body, preamble }, solutions) {
  const extra = String(preamble || '').split('\n').filter((l) => l.trim());
  const bad = extra.find((l) => !PREAMBLE_OK.test(l));
  if (bad) throw new Error(`Diese Präambel-Zeile ist nicht erlaubt: ${bad.trim().slice(0, 80)}`);
  return fs.readFileSync(TEMPLATE, 'utf8')
    .replace('<<PAKETE>>', () => extra.join('\n'))
    .replace('<<LOESUNGSSCHALTER>>', () => (solutions ? '\\loesungentrue' : '\\loesungenfalse'))
    .replace('<<FACH>>', () => esc(fach || ''))
    .replace('<<KLASSE>>', () => (klasse ? esc(klasse) : '\\rule{12mm}{0.4pt}'))
    .replace('<<THEMA>>', () => esc(thema || ''))
    .replace('<<INHALT>>', () => body);
}

// Bei einer vollständigen .tex-Quelle (Bearbeitung eines vorhandenen Blatts) den Lösungsschalter setzen
function withSolutions(source, solutions) {
  const sw = solutions ? '\\loesungentrue' : '\\loesungenfalse';
  // nur eine eigene Zeile mit dem Schalter, nicht Erwähnungen in Kommentaren
  const re = /^[ \t]*\\loesungen(true|false)[ \t]*$/m;
  if (re.test(source)) return source.replace(re, () => sw);
  return source.replace(/\\newif\\ifloesungen.*$/m, (m) => `${m}\n${sw}`);
}

function check(source) {
  const m = source.match(FORBIDDEN);
  if (m) throw new Error(`Der Befehl ${m[0]} ist in Arbeitsblättern nicht erlaubt.`);
}

// Auszug aus dem Protokoll: Fehlerzeilen mit etwas Umgebung
function logExcerpt(log) {
  const lines = log.split('\n');
  const out = [];
  lines.forEach((l, i) => {
    if (/^!|^\S+\.tex:\d+:|Undefined control sequence|LaTeX Error|Missing .* inserted|Emergency stop/.test(l)) {
      out.push(...lines.slice(i, i + 4));
    }
  });
  return (out.length ? out : lines.slice(-25)).join('\n').slice(0, 1800);
}

function compile(source, timeoutMs = 90000) {
  check(source);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-latex-'));
  const tex = path.join(dir, 'blatt.tex');
  fs.writeFileSync(tex, source);
  // openin/openout_any=p: TeX darf nur im Arbeitsordner lesen/schreiben (keine Pfade nach außen)
  const env = { ...process.env, openin_any: 'p', openout_any: 'p', shell_escape: 'f' };
  return new Promise((resolve, reject) => {
    execFile('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-no-shell-escape', '-norc', 'blatt.tex'],
      { cwd: dir, env, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err) => {
        const pdfPath = path.join(dir, 'blatt.pdf');
        try {
          if (!err && fs.existsSync(pdfPath)) return resolve(fs.readFileSync(pdfPath));
          const log = fs.existsSync(path.join(dir, 'blatt.log')) ? fs.readFileSync(path.join(dir, 'blatt.log'), 'utf8') : String(err && err.message);
          const e = new Error(err && err.killed ? 'Übersetzen dauerte zu lange (Zeitlimit).' : 'LaTeX-Fehler beim Übersetzen.');
          e.log = logExcerpt(log);
          reject(e);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
  });
}

module.exports = { buildSource, withSolutions, compile, check };
