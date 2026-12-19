// Kleines schwebendes Chatfenster (Tab öffnet/schließt): Fragen eintippen, wenn Sprechen gerade
// nicht geht. Antworten kommen hier als Text und werden nicht vorgelesen.
const api = window.jarvis || {};
let panel = null;
let list = null;
let field = null;
let busy = false;
let current = null; // Antwort-Blase, die gerade gefüllt wird

function build() {
  panel = document.createElement('section');
  panel.className = 'chat';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Chat mit Jarvis');
  panel.innerHTML = `
    <header><span class="dot"></span>Chat <span class="hint">Tab schließt</span></header>
    <div class="chat-list" role="log" aria-live="polite"></div>
    <form class="chat-form"><input type="text" autocomplete="off" placeholder="Nachricht an Jarvis …" aria-label="Nachricht an Jarvis"></form>`;
  document.body.append(panel);
  list = panel.querySelector('.chat-list');
  field = panel.querySelector('input');
  // Tasten im Eingabefeld nicht an das HUD weitergeben (Leertaste = Mikrofon usw.)
  field.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Tab' || e.key === 'Escape') {
      e.preventDefault();
      toggleChat(false);
    }
  });
  panel.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    send(field.value.trim());
  });
}

function bubble(cls, text) {
  const b = document.createElement('div');
  b.className = `msg ${cls}`;
  b.textContent = text;
  list.append(b);
  list.scrollTop = list.scrollHeight;
  return b;
}

async function send(text) {
  if (!text || busy) return;
  field.value = '';
  busy = true;
  bubble('me', text);
  current = bubble('jarvis', '…');
  current.dataset.text = '';
  const r = api.ask ? await api.ask(text, { silent: true }) : { ok: false, error: 'Nur in der App.' };
  if (current) current.textContent = (r.ok ? r.text : r.error) || '…';
  current = null;
  busy = false;
  list.scrollTop = list.scrollHeight;
}

// Wird für jedes gestreamte Textstück aufgerufen; true = gehört zum Chat
export function chatDelta(t) {
  if (!current) return false;
  current.dataset.text += t;
  current.textContent = current.dataset.text.trim() || '…';
  list.scrollTop = list.scrollHeight;
  return true;
}

export function chatOpen() {
  return !!(panel && !panel.hidden);
}

export function toggleChat(show) {
  if (!panel) build();
  const on = show === undefined ? panel.hidden : show;
  panel.hidden = !on;
  if (on) requestAnimationFrame(() => field.focus());
  else field.blur();
}
