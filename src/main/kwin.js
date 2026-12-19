// KDE/KWin: kleine Fenster-Skripte ausführen (Fenster platzieren, minimieren, nach vorne holen).
// Läuft über qdbus6/qdbus; ohne KDE passiert einfach nichts.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function sh(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 5000 }, (err, out) => resolve(err ? '' : String(out))));
}

let counter = 0;
async function runScript(script, name = 'jarvis') {
  const tag = `${name}-${process.pid}-${++counter}`;
  const file = path.join(os.tmpdir(), `jarvis-kwin-${tag}.js`);
  fs.writeFileSync(file, script);
  try {
    const q = (await sh('which', ['qdbus6'])).trim() ? 'qdbus6' : 'qdbus';
    const id = (await sh(q, ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.loadScript', file, tag])).trim();
    if (id) {
      await sh(q, ['org.kde.KWin', `/Scripting/Script${id}`, 'org.kde.kwin.Script.run']);
      await sh(q, ['org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.unloadScript', tag]);
    }
  } finally {
    fs.unlink(file, () => {});
  }
}

// Alle normalen Fenster einer Anwendung minimieren (z. B. 'spotify')
function minimize(resourceClass) {
  return runScript(
    `for (const w of workspace.windowList()) {
      if (String(w.resourceClass).toLowerCase() === ${JSON.stringify(resourceClass)} && w.normalWindow) w.minimized = true;
    }`,
    'jarvis-min'
  );
}

module.exports = { runScript, minimize };
