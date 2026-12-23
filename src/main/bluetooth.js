// Bluetooth-Lautsprecher auf Befehl verbinden/trennen (bluetoothctl) und den Ton
// dorthin umschalten (PipeWire über pactl, Ersatz wpctl). Ohne Shell, nur auf Zuruf.
const { execFile } = require('child_process');

const DEFAULT_NAME = 'Kilburn';
let previousSink = null; // Tonausgabe vor dem Umschalten, für „trennen“

function run(cmd, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || '') + String(stderr || ''), missing: err && err.code === 'ENOENT' });
    });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctl = (...args) => run('bluetoothctl', args);

function speakerName(config, name) {
  return (name && String(name).trim()) || (config.bluetooth && config.bluetooth.speaker) || DEFAULT_NAME;
}

function parseDevices(out) {
  const list = [];
  for (const line of out.split('\n')) {
    const m = line.match(/Device\s+([0-9A-F]{2}(?::[0-9A-F]{2}){5})\s+(.+)$/i);
    if (m) list.push({ mac: m[1].toUpperCase(), name: m[2].trim() });
  }
  return list;
}

async function findDevice(name) {
  const r = await ctl('devices');
  if (r.missing) throw new Error('bluetoothctl fehlt auf diesem Rechner (Paket bluez-utils).');
  const want = name.toLowerCase();
  return parseDevices(r.out).find((d) => d.name.toLowerCase() === want) || parseDevices(r.out).find((d) => d.name.toLowerCase().includes(want)) || null;
}

async function info(mac) {
  const r = await ctl('info', mac);
  const flag = (k) => new RegExp(`${k}:\\s*yes`, 'i').test(r.out);
  return { paired: flag('Paired'), trusted: flag('Trusted'), connected: flag('Connected') };
}

async function powerOn() {
  const r = await ctl('show');
  if (r.missing) throw new Error('bluetoothctl fehlt auf diesem Rechner (Paket bluez-utils).');
  if (/No default controller/i.test(r.out)) throw new Error('Am Laptop ist kein Bluetooth-Adapter verfügbar (ausgeschaltet oder blockiert).');
  if (!/Powered:\s*yes/i.test(r.out)) {
    await ctl('power', 'on');
    await sleep(1500);
    const again = await ctl('show');
    if (!/Powered:\s*yes/i.test(again.out)) throw new Error('Bluetooth am Laptop lässt sich nicht einschalten (eventuell per Taste/Flugmodus gesperrt).');
  }
}

// Sucht ein noch unbekanntes Gerät (Lautsprecher muss im Kopplungsmodus sein).
async function scanFor(name, seconds = 15) {
  await run('bluetoothctl', ['--timeout', String(seconds), 'scan', 'on'], (seconds + 5) * 1000);
  return findDevice(name);
}

async function sinkFor(mac) {
  const key = mac.replace(/:/g, '_');
  for (let i = 0; i < 16; i++) {
    const r = await run('pactl', ['list', 'short', 'sinks'], 5000);
    if (r.missing) return null;
    const line = r.out.split('\n').find((l) => l.includes(key));
    if (line) return line.split('\t')[1];
    await sleep(500);
  }
  return null;
}

async function defaultSource() {
  const r = await run('pactl', ['get-default-source'], 5000);
  return r.ok ? r.out.trim() : null;
}

// Kilburn nur als Lautsprecher: Musikprofil (A2DP, guter Klang) erzwingen und das
// Laptop-Mikrofon behalten, sonst hört Jarvis über das schlechte Lautsprecher-Mikro.
async function keepLaptopMic(mac, micBefore) {
  const card = `bluez_card.${mac.replace(/:/g, '_')}`;
  for (const prof of ['a2dp-sink', 'a2dp_sink', 'a2dp-sink-sbc']) {
    if ((await run('pactl', ['set-card-profile', card, prof], 5000)).ok) break;
  }
  const now = await defaultSource();
  if (micBefore && !/bluez/i.test(micBefore) && now !== micBefore) await run('pactl', ['set-default-source', micBefore], 5000);
}

async function defaultSink() {
  const r = await run('pactl', ['get-default-sink'], 5000);
  return r.ok ? r.out.trim() : null;
}

// Stellt die Standard-Tonausgabe um und schiebt laufende Wiedergaben (Spotify …) mit.
async function switchTo(sink) {
  const r = await run('pactl', ['set-default-sink', sink], 5000);
  if (!r.ok) return false;
  const inputs = await run('pactl', ['list', 'short', 'sink-inputs'], 5000);
  for (const line of inputs.out.split('\n')) {
    const id = line.split('\t')[0];
    if (/^\d+$/.test(id)) await run('pactl', ['move-sink-input', id, sink], 5000);
  }
  return true;
}

async function connect(config, name) {
  const want = speakerName(config, name);
  await powerOn();
  let dev = await findDevice(want);
  if (!dev) dev = await scanFor(want);
  if (!dev) throw new Error(`Ich finde „${want}“ nicht. Ist der Lautsprecher eingeschaltet und in der Nähe? Beim ersten Mal muss er im Kopplungsmodus sein.`);

  let st = await info(dev.mac);
  if (!st.paired) {
    await run('bluetoothctl', ['pair', dev.mac], 30000);
    st = await info(dev.mac);
    if (!st.paired) throw new Error(`Koppeln mit „${dev.name}“ hat nicht geklappt. Bitte den Lautsprecher in den Kopplungsmodus bringen und nochmal versuchen.`);
  }
  if (!st.trusted) await ctl('trust', dev.mac);

  const micBefore = await defaultSource();
  if (!st.connected) {
    await run('bluetoothctl', ['connect', dev.mac], 25000);
    for (let i = 0; i < 6 && !(st = await info(dev.mac)).connected; i++) await sleep(1000);
    if (!st.connected) throw new Error(`„${dev.name}“ antwortet nicht. Ist er eingeschaltet, in Reichweite und nicht gerade mit dem Handy verbunden?`);
  }

  const sink = await sinkFor(dev.mac);
  await keepLaptopMic(dev.mac, micBefore);
  let ton = 'Ton läuft weiter über den bisherigen Ausgang (Audio-Ausgang des Lautsprechers nicht gefunden).';
  if (sink) {
    const before = await defaultSink();
    if (before && before !== sink) previousSink = before;
    if (await switchTo(sink)) ton = 'Ton läuft jetzt über den Lautsprecher.';
  }
  return { geraet: dev.name, verbunden: true, ton };
}

async function disconnect(config, name) {
  const want = speakerName(config, name);
  const dev = await findDevice(want);
  if (!dev) return { geraet: want, verbunden: false, ton: 'War nicht gekoppelt.' };
  const st = await info(dev.mac);
  if (st.connected) await run('bluetoothctl', ['disconnect', dev.mac], 15000);
  await sleep(1500);
  let ton = 'Ton läuft wieder über den Laptop.';
  if (previousSink) {
    const r = await run('pactl', ['list', 'short', 'sinks'], 5000);
    if (r.out.includes(previousSink)) await switchTo(previousSink);
    previousSink = null;
  }
  return { geraet: dev.name, verbunden: false, ton };
}

async function status(config, name) {
  const want = speakerName(config, name);
  const dev = await findDevice(want);
  if (!dev) return { geraet: want, bekannt: false, verbunden: false };
  const st = await info(dev.mac);
  return { geraet: dev.name, bekannt: true, gekoppelt: st.paired, verbunden: st.connected, tonausgabe: await defaultSink() };
}

module.exports = { keepLaptopMic, connect, disconnect, status, parseDevices, DEFAULT_NAME };
