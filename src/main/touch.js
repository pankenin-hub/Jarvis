// Touchscreen nur während Jarvis läuft: beim Start einschalten, beim Beenden den alten Zustand zurück.
// Läuft über KWin (KDE) per DBus, ohne Admin-Rechte. Ohne KDE passiert einfach nichts.
// Der alte Zustand liegt in ~/.cache/jarvis-touch.json, damit auch das Starter-Skript nach einem
// Absturz aufräumen kann:  node src/main/touch.js restore
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const STATE = path.join(os.homedir(), '.cache', 'jarvis-touch.json');
const BASE = '/org/kde/KWin/InputDevice';
const IFACE = 'org.kde.KWin.InputDevice';

function q(args) {
  for (const bin of ['qdbus6', 'qdbus']) {
    try {
      return String(execFileSync(bin, ['org.kde.KWin', ...args], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    } catch (e) {
      if (e.code !== 'ENOENT') return null;
    }
  }
  return null;
}

const prop = (dev, name) => q([`${BASE}/${dev}`, 'org.freedesktop.DBus.Properties.Get', IFACE, name]);
const setEnabled = (dev, on) => q([`${BASE}/${dev}`, 'org.freedesktop.DBus.Properties.Set', IFACE, 'enabled', String(on)]);

// Touchscreens finden (eventN kann sich nach einem Neustart ändern, deshalb jedes Mal fragen)
function touchDevices() {
  let list = q([BASE, 'org.kde.KWin.InputDeviceManager.ListTouch']);
  if (list == null) {
    const all = q([BASE, 'org.kde.KWin.InputDeviceManager.devicesSysNames']) || '';
    list = all.split(/\s+/).filter((d) => d && prop(d, 'touch') === 'true').join('\n');
  }
  return list.split(/\s+/).filter((d) => /^event\d+$/.test(d));
}

function enable() {
  const devs = touchDevices();
  if (!devs.length) return [];
  // Alten Zustand nur merken, wenn nicht schon einer von einem abgestürzten Lauf da ist
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
  for (const d of devs) {
    if (!(d in prev)) prev[d] = prop(d, 'enabled') === 'true';
    setEnabled(d, true);
  }
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(prev));
  return devs;
}

function restore() {
  let prev;
  try { prev = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return; }
  for (const [d, on] of Object.entries(prev)) setEnabled(d, on);
  fs.rmSync(STATE, { force: true });
}

module.exports = { enable, restore };

if (require.main === module) {
  if (process.argv[2] === 'restore') restore();
  else if (process.argv[2] === 'enable') console.log(enable().join(' ') || 'kein Touchscreen gefunden');
}
