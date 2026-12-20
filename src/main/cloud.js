// Hochladen in Erics Cloud (iCloud Drive) über rclone. Nur auf ausdrücklichen Zuruf (Werkzeug upload_to_cloud).
// Nichts wird gelöscht oder überschrieben: Gibt es den Namen schon, wird „ (2)“ angehängt.
// Die Anmeldung (Apple-ID, Passwort, 2FA) macht Eric selbst mit `rclone config`; hier stehen keine Zugangsdaten.
const { execFile } = require('child_process');
const path = require('path');
const files = require('./files');

const AUTH_HINT = /trust.?token|two.?factor|2fa|unauthori[sz]ed|401|403|authenticat|reconnect|session.*expired|invalid.*session/i;

function remoteName(config) {
  const r = (config.cloud && config.cloud.remote) || '';
  if (!r) throw new Error('Keine Cloud eingerichtet (config.cloud.remote fehlt).');
  return r.replace(/:$/, '');
}

function cleanDir(dir) {
  const d = String(dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (d.split('/').some((p) => p === '..' || p === '.')) throw new Error('Ungültiger Ordnerpfad.');
  return d;
}

function rclone(args, timeout = 120000) {
  return new Promise((resolve, reject) => {
    execFile('rclone', args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout));
      const msg = String(stderr || err.message).trim().split('\n').slice(-3).join(' ');
      const e = new Error(AUTH_HINT.test(msg)
        ? 'Die iCloud-Anmeldung ist abgelaufen. Eric muss im Terminal einmal „rclone config reconnect icloud:“ ausführen (Passwort und Code selbst eingeben).'
        : err.killed ? 'Die Cloud hat nicht rechtzeitig geantwortet.' : `Cloud-Fehler: ${msg.slice(0, 300)}`);
      e.auth = AUTH_HINT.test(msg);
      reject(e);
    });
  });
}

// Unterordner eines Cloud-Ordners auflisten (zum Finden des richtigen Ziels)
async function folders(config, dir) {
  const d = cleanDir(dir);
  const out = await rclone(['lsf', '--dirs-only', `${remoteName(config)}:${d}`], 60000);
  return out.split('\n').map((s) => s.replace(/\/$/, '')).filter(Boolean);
}

// Dateien (aus Jarvis/Vault) in einen Cloud-Ordner hochladen; der Ordner wird bei Bedarf angelegt
async function upload(config, relPaths, dir) {
  const remote = remoteName(config);
  const d = cleanDir(dir);
  if (!d) throw new Error('Bitte einen Zielordner angeben, nicht die oberste Ebene.');
  const existing = new Set(await rclone(['lsf', '--files-only', `${remote}:${d}`], 60000).then((o) => o.split('\n').filter(Boolean)).catch((e) => { if (e.auth) throw e; return []; }));
  const done = [];
  for (const rel of relPaths) {
    const abs = files.absPath(config, rel); // nur Dateien aus den erlaubten Ordnern
    const { name, ext } = path.parse(abs);
    let target = name + ext;
    for (let i = 2; existing.has(target); i++) target = `${name} (${i})${ext}`;
    await rclone(['copyto', '--ignore-existing', abs, `${remote}:${d}/${target}`]);
    existing.add(target);
    done.push(target);
  }
  return { ordner: d, dateien: done };
}

module.exports = { folders, upload };
