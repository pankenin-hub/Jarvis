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
});
