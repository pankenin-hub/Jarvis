#!/usr/bin/env node
// Kleine MCP-Erweiterung für die normale Claude-Desktop-App: KI-Bilder mit Googles Nano Banana 3.
// Nutzt denselben Schlüssel, dasselbe Monatslimit und denselben Bilder-Ordner wie Jarvis
// (~/Projekte/Jarvis/config.json → images). Keine Fremd-Pakete nötig.
// Einbinden: siehe docs/bilder-in-claude.md
const fs = require('fs');
const os = require('os');
const path = require('path');
const images = require('../src/main/images');

const CONFIG = process.env.JARVIS_CONFIG || path.join(__dirname, '..', 'config.json');
function config() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; }
}

// Eingabebilder: beliebige Bilddatei im eigenen Home-Ordner (absoluter Pfad oder ~/…)
function resolveInput(p) {
  const abs = path.resolve(String(p).replace(/^~(?=$|\/)/, os.homedir()));
  const home = fs.realpathSync(os.homedir());
  const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
  if (!real.startsWith(home + path.sep)) throw new Error('Nur Bilder aus dem eigenen Home-Ordner');
  return real;
}

const TOOLS = [
  {
    name: 'bild_erzeugen',
    description: 'Erzeugt ein KI-Bild mit Googles Nano Banana 3 (ca. 3 Cent pro Bild, zählt gegen das gemeinsame Monatslimit mit Jarvis). Mit vorlagen (absolute Pfade zu Bilddateien) wird ein vorhandenes Bild bearbeitet. Das Bild wird in ~/Jarvis/Bilder/JJJJ-MM gespeichert. Pro Wunsch genau ein Bild, keine ungefragten Varianten.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Bildbeschreibung oder Änderungswunsch, am besten auf Englisch und konkret' },
        vorlagen: { type: 'array', items: { type: 'string' }, description: 'Pfade zu Bildern, die bearbeitet oder als Referenz genutzt werden (höchstens 6)' },
        seitenverhaeltnis: { type: 'string', enum: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] },
        name: { type: 'string', description: 'Kurzer Dateiname' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'bilder_kontingent',
    description: 'Zeigt, wie viele KI-Bilder in diesem Monat schon erzeugt wurden und wie viele noch gehen.',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function call(name, args) {
  const cfg = config();
  if (name === 'bilder_kontingent') return [{ type: 'text', text: JSON.stringify(images.status(cfg)) }];
  if (name !== 'bild_erzeugen') throw new Error('Unbekanntes Werkzeug');
  const r = await images.generate(cfg, { prompt: args.prompt, inputs: args.vorlagen || [], aspect_ratio: args.seitenverhaeltnis, name: args.name }, { resolveInput });
  const out = [{ type: 'text', text: `Gespeichert: ${r.abs.join(', ')}. Diesen Monat ${r.status.erzeugt} von ${r.status.limit} Bildern verbraucht, noch ${r.status.uebrig} übrig.` }];
  const buf = fs.readFileSync(r.abs[0]);
  if (buf.length < 3.5 * 1024 * 1024) out.push({ type: 'image', data: buf.toString('base64'), mimeType: r.abs[0].endsWith('.jpg') ? 'image/jpeg' : 'image/png' });
  return out;
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // Benachrichtigungen brauchen keine Antwort
  try {
    if (method === 'initialize') {
      return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'jarvis-bilder', version: '1.0.0' } } });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      try {
        const content = await call(params.name, params.arguments || {});
        return send({ jsonrpc: '2.0', id, result: { content } });
      } catch (err) {
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Fehler: ' + err.message }], isError: true } });
      }
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Methode unbekannt: ' + method } });
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: err.message } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    handle(msg);
  }
});
