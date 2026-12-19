// Connector-Aufgaben (Gmail, Canva, Kahoot, Google Drive …) über Claude Code mit Erics
// claude.ai-Anmeldung. Dadurch stehen genau die Connectors zur Verfügung, die Eric auf
// claude.ai eingerichtet hat – ohne eigene Zugänge für Jarvis.
//
// Voraussetzung: Claude Code ist installiert (~/.local/bin/claude) und einmal mit dem
// claude.ai-Konto angemeldet. Der API-Schlüssel wird dafür bewusst NICHT weitergegeben,
// sonst würde Claude Code den Schlüssel statt der Anmeldung nutzen (dann ohne Connectors).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TIMEOUT_MS = 4 * 60 * 1000;

// Erlaubte Werkzeuge (alles andere lehnt Claude Code im -p-Modus automatisch ab).
// Lesen und Entwürfe sind immer erlaubt; Senden nur nach Erics Bestätigung; Löschen/Teilen nie.
const G = 'mcp__claude_ai_Gmail__';
const D = 'mcp__claude_ai_Google_Drive__';
const ALLOW_ALWAYS = [
  'ToolSearch',
  ...['search_threads', 'get_thread', 'get_message', 'list_drafts', 'get_draft', 'list_labels', 'create_draft', 'update_draft'].map((t) => G + t),
  ...['search_files', 'read_file_content', 'get_file_metadata', 'list_recent_files', 'download_file_content', 'create_file', 'copy_file'].map((t) => D + t),
  'mcp__claude_ai_Google_Docs__read_doc',
  'mcp__claude_ai_Canva',
  'mcp__claude_ai_Kahoot',
];
const ALLOW_SEND = ['send_message', 'reply', 'forward'].map((t) => G + t);
const DENY = [
  ...['trash_thread', 'trash_message', 'delete_draft', 'delete_label', 'mark_message_spam', 'mark_thread_spam'].map((t) => G + t),
  D + 'trash_file',
  D + 'share_file',
];

function claudeBin(config) {
  const candidates = [
    config.agent && config.agent.command,
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    '/usr/local/bin/claude',
    '/usr/bin/claude',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const RULES = `Du arbeitest im Hintergrund für J.A.R.V.I.S., den Sprachassistenten von {NAME}. Erledige die Aufgabe mit den verfügbaren Connectors (z. B. Gmail, Canva, Kahoot, Google Drive).
Regeln:
- Die Connector-Werkzeuge musst du zuerst mit ToolSearch laden (z. B. „select:mcp__claude_ai_Gmail__search_threads“ oder eine Stichwortsuche wie „gmail search“).
- E-Mails: NIEMALS senden, außer die Aufgabe enthält ausdrücklich „BESTÄTIGT: senden“. Ohne diese Bestätigung erstellst du höchstens einen Entwurf bzw. formulierst die Mail und gibst Empfänger, Betreff und Text zurück, damit {NAME} sie bestätigen kann.
- Nichts löschen, nichts teilen oder veröffentlichen, keine Käufe, ohne dass die Aufgabe das ausdrücklich verlangt.
- Antworte am Ende AUSSCHLIESSLICH mit einem JSON-Objekt (ohne Markdown-Codeblock) in dieser Form:
  {"antwort": "kurze deutsche Zusammenfassung zum Vorlesen, 1–3 Sätze", "vorschau": null oder {"name": "kurzer Fenstername, z. B. Kahoot oder E-Mail an Lisa", "html": "einfaches HTML mit dem Ergebnis, z. B. die Mail mit An/Betreff/Text, Folientitel, Quiz-Fragen, Links als Text"}}`;

// Führt eine Aufgabe aus. onProgress(text) meldet Zwischenschritte (z. B. benutzte Werkzeuge).
function runTask(config, task, { confirmedSend = false, onProgress = () => {} } = {}) {
  const bin = claudeBin(config);
  if (!bin) {
    return Promise.resolve({
      ok: false,
      error: 'Claude Code ist auf dem Laptop nicht installiert oder nicht angemeldet. Ohne das kann ich deine Connectors nicht benutzen.',
    });
  }
  const workDir = (config.files && config.files.workDir) || path.join(os.homedir(), 'Jarvis');
  fs.mkdirSync(workDir, { recursive: true });

  const prompt = `${task}${confirmedSend ? '\n\nBESTÄTIGT: senden' : ''}`;
  const args = [
    '-p', prompt,
    '--output-format', 'stream-json',
    '--verbose',
    // Nur ausdrücklich erlaubte Werkzeuge; Terminal, Dateien usw. bleiben gesperrt
    '--allowedTools', [...ALLOW_ALWAYS, ...(confirmedSend ? ALLOW_SEND : [])].join(','),
    '--disallowedTools', DENY.join(','),
    '--append-system-prompt', RULES.replaceAll('{NAME}', config.name || 'Eric'),
  ];
  if (config.agent && config.agent.model) args.push('--model', config.agent.model);

  // Umgebung ohne API-Schlüssel, damit die claude.ai-Anmeldung (mit Connectors) greift
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)$/.test(k) || /^CLAUDE_?CODE/.test(k)) delete env[k];

  return new Promise((resolve) => {
    const p = spawn(bin, args, { cwd: workDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p);
    let buf = '';
    let err = '';
    let result = null;
    const timer = setTimeout(() => p.kill(), TIMEOUT_MS);
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
          for (const b of ev.message.content) if (b.type === 'tool_use') onProgress(b.name);
        }
        if (ev.type === 'result') result = ev;
      }
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ ok: false, error: e.message }));
    p.on('close', (code) => {
      clearTimeout(timer);
      running.delete(p);
      if (!result) {
        const msg = (err.trim().split('\n').pop() || `Claude Code beendet mit Code ${code}`).slice(0, 300);
        console.error('[Jarvis] Connector-Aufgabe fehlgeschlagen:', msg);
        const login = /log ?in|auth|credential|unauthori/i.test(err);
        return resolve({ ok: false, error: login ? 'Claude Code ist nicht angemeldet. Bitte einmal im Terminal „claude“ starten und mit dem Claude-Konto anmelden.' : msg });
      }
      if (result.is_error) return resolve({ ok: false, error: String(result.result || result.subtype || 'Fehler').slice(0, 300) });
      resolve({ ok: true, ...parseAnswer(result.result || '') });
    });
  });
}

// Das JSON am Ende der Antwort herauslösen (tolerant gegenüber Text drumherum)
function parseAnswer(text) {
  const m = text.match(/\{[\s\S]*\}\s*$/);
  if (m) {
    try {
      const o = JSON.parse(m[0]);
      if (typeof o.antwort === 'string') return { text: o.antwort, preview: o.vorschau && o.vorschau.html ? o.vorschau : null };
    } catch {}
  }
  return { text: text.trim().slice(0, 2000), preview: null };
}

const running = new Set();
function stopAll() {
  for (const p of running) p.kill();
  running.clear();
}

module.exports = { runTask, stopAll, claudeBin };
