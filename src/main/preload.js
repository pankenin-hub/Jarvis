// Sichere Brücke zwischen Oberfläche und Hauptprozess:
// Die Oberfläche darf nur diese Funktionen aufrufen, nichts sonst.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvis', {
  config: () => ipcRenderer.invoke('config:get'),
  weather: () => ipcRenderer.invoke('data:weather'),
  bitcoin: () => ipcRenderer.invoke('data:bitcoin'),
  news: () => ipcRenderer.invoke('data:news'),
  calendar: () => ipcRenderer.invoke('data:calendar'),
  system: () => ipcRenderer.invoke('data:system'),
  transcribe: (audio) => ipcRenderer.invoke('stt:transcribe', audio),
  sttStatus: () => ipcRenderer.invoke('stt:status'),
  onSttStatus: (fn) => ipcRenderer.on('stt:status', (_e, s) => fn(s)),
  ask: (text, opts) => ipcRenderer.invoke('brain:ask', text, opts),
  resetConversation: () => ipcRenderer.invoke('brain:reset'),
  stopSpeaking: () => ipcRenderer.invoke('tts:stop'),
  onDelta: (fn) => ipcRenderer.on('brain:delta', (_e, t) => fn(t)),
  onTool: (fn) => ipcRenderer.on('brain:tool', (_e, name, input) => fn(name, input)),
  spotify: () => ipcRenderer.invoke('data:spotify'),
  duck: (on) => ipcRenderer.send('spotify:duck', on),
  geo: (level) => ipcRenderer.invoke('data:geo', level),
  pins: () => ipcRenderer.invoke('data:pins'),
  onPins: (fn) => ipcRenderer.on('ui:pins', (_e, p) => fn(p)),
  onTheme: (fn) => ipcRenderer.on('ui:theme', (_e, t) => fn(t)),
  onPreview: (fn) => ipcRenderer.on('ui:preview', (_e, p) => fn(p)),
  previewClosed: (id) => ipcRenderer.send('ui:preview-closed', id),
  onPreviewClose: (fn) => ipcRenderer.on('ui:preview-close', (_e, id) => fn(id)),
  onWebOpen: (fn) => ipcRenderer.on('web:open', (_e, p) => fn(p)),
  onWebSize: (fn) => ipcRenderer.on('web:size', (_e, m) => fn(m)),
  onWebClose: (fn) => ipcRenderer.on('web:close', () => fn()),
  onSpeaking: (fn) => ipcRenderer.on('tts:state', (_e, on) => fn(on)),
});
