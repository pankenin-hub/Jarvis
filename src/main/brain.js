// Jarvis' Gehirn: Claude über die Anthropic-API.
// Ablauf pro Frage: Text rein → Claude antwortet (gestreamt) → ruft bei Bedarf Werkzeuge
// (Dashboard-Daten, Video, Webseite, Design, Websuche) → Antwort-Text zurück.
const Anthropic = require('@anthropic-ai/sdk');
const { shell } = require('electron');
const sources = require('./sources');

const MODEL_DEFAULT = 'claude-opus-5-5';
const IDLE_RESET_MS = 10 * 60 * 1000; // nach 10 Minuten Pause beginnt ein neues Gespräch
const MAX_MESSAGES = 40; // sehr lange Gespräche ebenfalls neu beginnen
const MAX_TOOL_ROUNDS = 6;

const SYSTEM_PROMPT = `Du bist J.A.R.V.I.S., der persönliche digitale Assistent von {NAME}. Du läufst auf dem Laptop von {NAME} als Vollbild-HUD und wirst per Sprache bedient.

So sprichst du:
- Deutsch, höflich, ruhig und mit trockenem, feinem Humor, im Stil eines sehr kompetenten britischen Butlers.
- Deine Antworten werden vorgelesen. Antworte deshalb knapp: meist ein bis drei Sätze, ohne Aufzählungszeichen, Tabellen, Markdown oder Emojis. Zahlen und Abkürzungen so schreiben, dass sie sich gut vorlesen lassen.
- Wenn {NAME} mehr Details möchte, darfst du ausführlicher werden.

Was du weißt und kannst:
- Die Eingaben kommen aus einer Spracherkennung und können Hörfehler enthalten. Deute sie sinnvoll; frag nur nach, wenn es wirklich unklar ist.
- Für Wetter, Bitcoin-Kurs, Nachrichten und Termine nutzt du das Werkzeug get_dashboard statt zu raten.
- Für aktuelle Fakten oder Recherche nutzt du die Websuche.
- {NAME} geht zur Schule. Bei Schulfragen erklärst du verständlich und Schritt für Schritt, stellst gern eine Rückfrage zum Verständnis und bietest bei Bedarf ein passendes Erklärvideo an (Werkzeug show_video).
- Du kannst Webseiten öffnen und das Design des HUD wechseln. Programme starten oder Dateien ändern kannst du noch nicht; sag das ehrlich, wenn danach gefragt wird.`;

// ---------- Werkzeuge ----------
const TOOLS = [
  {
    name: 'get_dashboard',
    description:
      'Liefert die aktuellen Daten des HUD: Wetter am Wohnort mit Vorhersage, Bitcoin-Kurs, neueste Schlagzeilen und kommende Termine aus dem Kalender. Nutze das für alle Fragen dazu.',
    input_schema: {
      type: 'object',
      properties: {
        parts: {
          type: 'array',
          items: { type: 'string', enum: ['weather', 'bitcoin', 'news', 'calendar'] },
          description: 'Welche Bereiche gebraucht werden.',
        },
      },
      required: ['parts'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_video',
    description:
      'Öffnet im Browser eine YouTube-Suche nach Erklärvideos zu einem Thema, z. B. für die Schule. Formuliere die Suche auf Deutsch und möglichst konkret.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Suchbegriff, z. B. "quadratische Funktionen Scheitelpunktform einfach erklärt"' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'open_website',
    description: 'Öffnet eine Webseite im Standard-Browser des Laptops.',
    input_schema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Vollständige Adresse mit https://' } },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_theme',
    description: 'Wechselt das Design des HUD. plasma = violette Energiekugel, holo = goldener Holo-Globus.',
    input_schema: {
      type: 'object',
      properties: { theme: { type: 'string', enum: ['plasma', 'holo'] } },
      required: ['theme'],
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, eager_input_streaming: true }));

const SERVER_TOOLS = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3 }];

// Eingaben selbst prüfen (beim Streaming prüft der Server sie nicht vorab)
function validate(name, input) {
  if (!input || typeof input !== 'object') return 'Eingabe fehlt';
  switch (name) {
    case 'get_dashboard':
      return Array.isArray(input.parts) && input.parts.every((p) => ['weather', 'bitcoin', 'news', 'calendar'].includes(p)) ? null : 'parts ungültig';
    case 'show_video':
      return typeof input.query === 'string' && input.query.trim() ? null : 'query fehlt';
    case 'open_website':
      return typeof input.url === 'string' && /^https?:\/\//i.test(input.url) ? null : 'url muss mit http(s):// beginnen';
    case 'set_theme':
      return ['plasma', 'holo'].includes(input.theme) ? null : 'theme ungültig';
    default:
      return 'unbekanntes Werkzeug';
  }
}

async function runTool(name, input, ctx) {
  const err = validate(name, input);
  if (err) return { content: `Fehler: ${err}`, is_error: true };
  switch (name) {
    case 'get_dashboard': {
      const out = {};
      for (const p of input.parts) {
        const r = await sources[p](ctx.config);
        out[p] = r.ok ? r.data : { fehler: r.error };
      }
      return { content: JSON.stringify(out) };
    }
    case 'show_video':
      await shell.openExternal('https://www.youtube.com/results?search_query=' + encodeURIComponent(input.query));
      return { content: 'YouTube-Suche wurde im Browser geöffnet.' };
    case 'open_website':
      await shell.openExternal(input.url);
      return { content: 'Webseite wurde geöffnet.' };
    case 'set_theme':
      ctx.onTheme(input.theme);
      return { content: `Design ist jetzt ${input.theme}.` };
  }
  return { content: 'Unbekanntes Werkzeug', is_error: true };
}

// ---------- Gespräch ----------
function createBrain(config, hooks) {
  const key = (config.anthropic && config.anthropic.apiKey) || undefined;
  // Ohne Schlüssel in config.json nimmt das SDK ANTHROPIC_API_KEY oder ein `ant auth login`-Profil
  const client = new Anthropic(key ? { apiKey: key } : {});
  const model = (config.anthropic && config.anthropic.model) || MODEL_DEFAULT;
  const effort = (config.anthropic && config.anthropic.effort) || 'low';
  const loc = config.location || {};
  const place = [loc.address, loc.city].filter(Boolean).join(', ');
  const system =
    SYSTEM_PROMPT.replaceAll('{NAME}', config.name || 'Eric') +
    (place ? `\n\nStandort: Du befindest dich in ${place}. Wenn {NAME} nach Wetter, Wegen, Öffnungszeiten oder Dingen „in der Nähe“ fragt, beziehe dich auf diesen Ort, ohne nachzufragen.`.replaceAll('{NAME}', config.name || 'Eric') : '');
  const serverTools = SERVER_TOOLS.map((t) =>
    t.type.startsWith('web_search') && loc.city
      ? { ...t, user_location: { type: 'approximate', city: loc.city, region: loc.region || undefined, country: loc.country || 'DE', timezone: 'Europe/Berlin' } }
      : t
  );

  let messages = [];
  let lastActivity = 0;

  async function ask(text) {
    if (Date.now() - lastActivity > IDLE_RESET_MS || messages.length > MAX_MESSAGES) messages = [];
    lastActivity = Date.now();

    const now = new Date().toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const city = (config.location && config.location.city) || '';
    messages.push({ role: 'user', content: `[${now}${city ? ', Ort: ' + city : ''}]\n${text}` });

    let answer = '';
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const stream = client.beta.messages.stream({
        model,
        max_tokens: 16000,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        output_config: { effort },
        tools: [...TOOLS, ...serverTools],
        messages,
        // Lehnt das Modell eine Anfrage aus Sicherheitsgründen ab, springt serverseitig ein Ersatzmodell ein
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      stream.on('text', (delta) => hooks.onDelta(delta));
      const msg = await stream.finalMessage();

      // Komplette Antwort anhängen (inkl. Denk-Blöcken), nicht nur den Text
      messages.push({ role: 'assistant', content: msg.content });
      answer += msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');

      if (msg.stop_reason === 'refusal') {
        messages = [];
        return answer || 'Dabei kann ich leider nicht helfen.';
      }
      if (msg.stop_reason === 'pause_turn') continue; // Websuche läuft noch, einfach weitermachen
      if (msg.stop_reason !== 'tool_use') break;

      const results = [];
      for (const block of msg.content) {
        if (block.type !== 'tool_use') continue;
        hooks.onTool(block.name, block.input);
        let r;
        try {
          r = await runTool(block.name, block.input, { config, onTheme: hooks.onTheme });
        } catch (e) {
          r = { content: `Fehler: ${e.message}`, is_error: true };
        }
        results.push({ type: 'tool_result', tool_use_id: block.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
      hooks.onDelta(' ');
    }
    return answer.trim();
  }

  function reset() {
    messages = [];
  }

  return { ask, reset };
}

function describeError(err) {
  if (err instanceof Anthropic.CredentialsError)
    return 'Mir fehlt noch ein API-Schlüssel. Bitte trag ihn in der Datei config.json unter anthropic, apiKey ein und starte mich neu.';
  if (err instanceof Anthropic.PaymentRequiredError) return 'Das Guthaben auf dem Anthropic-Konto ist aufgebraucht.';
  if (err instanceof Anthropic.OverloadedError) return 'Meine Server sind gerade überlastet. Bitte gleich noch einmal versuchen.';
  if (err instanceof Anthropic.AuthenticationError) return 'Mein API-Schlüssel fehlt oder ist ungültig. Bitte in config.json eintragen.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Der API-Schlüssel hat keine Berechtigung für dieses Modell.';
  if (err instanceof Anthropic.RateLimitError) return 'Ich bekomme gerade zu viele Anfragen. Bitte gleich noch einmal versuchen.';
  if (err instanceof Anthropic.BadRequestError) return `Die Anfrage wurde abgelehnt: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return 'Ich erreiche meinen Server nicht. Ist das Internet verbunden?';
  if (err instanceof Anthropic.APIError) return `Fehler vom Server (${err.status}).`;
  return `Unerwarteter Fehler: ${err.message}`;
}

module.exports = { createBrain, describeError };
