// Spotify: Steuerung der Spotify-App auf dem Laptop über MPRIS (D-Bus) – ohne Anmeldung.
// Gezieltes Suchen und Abspielen (Lied, Album, Playlist) braucht die Spotify-Web-Schnittstelle
// mit einmaliger Anmeldung (spotify-web.js); ohne sie öffnet Jarvis nur die Suche in der App.
// Spricht Jarvis, wird Spotify leiser (über PipeWire/PulseAudio, pactl).
const { execFile } = require('child_process');
const kwin = require('./kwin');

const BUS_NAME = 'org.mpris.MediaPlayer2.spotify';
const PATH = '/org/mpris/MediaPlayer2';
let bus = null;
let player = null;
let props = null;

async function connect() {
  if (player) return true;
  try {
    const dbus = require('dbus-next');
    bus = bus || dbus.sessionBus();
    const obj = await bus.getProxyObject(BUS_NAME, PATH);
    player = obj.getInterface('org.mpris.MediaPlayer2.Player');
    props = obj.getInterface('org.freedesktop.DBus.Properties');
    obj.bus.on('error', () => {});
    return true;
  } catch {
    player = props = null; // Spotify läuft nicht
    return false;
  }
}

const v = (x) => (x && typeof x === 'object' && 'value' in x ? x.value : x);

// Was läuft gerade? { playing, title, artist, album, art } oder { running:false }
async function status() {
  if (!(await connect())) return { running: false };
  try {
    const st = v(await props.Get('org.mpris.MediaPlayer2.Player', 'PlaybackStatus'));
    const md = v(await props.Get('org.mpris.MediaPlayer2.Player', 'Metadata')) || {};
    const artist = v(md['xesam:artist']);
    return {
      running: true,
      playing: st === 'Playing',
      status: st,
      title: v(md['xesam:title']) || '',
      artist: Array.isArray(artist) ? artist.join(', ') : artist || '',
      album: v(md['xesam:album']) || '',
      art: (v(md['mpris:artUrl']) || '').replace('https://open.spotify.com/image/', 'https://i.scdn.co/image/'),
      uri: v(md['xesam:url']) || '',
    };
  } catch {
    player = props = null;
    return { running: false };
  }
}

// Erics Wunsch: Spotify läuft unsichtbar im Hintergrund, angezeigt wird nur das kleine Widget im HUD.
// Das Spotify-Fenster erscheint erst nach ein paar Sekunden und holt sich beim Abspielen manchmal
// wieder nach vorne, deshalb mehrmals minimieren.
function hideWindowSoon() {
  for (const ms of [800, 2000, 4000, 7000]) setTimeout(() => kwin.minimize('spotify').catch(() => {}), ms);
}

async function control(action, uri) {
  if (!(await connect())) {
    // Spotify starten, dann noch einmal versuchen
    execFile('spotify', [], { detached: true, stdio: 'ignore' }, () => {});
    hideWindowSoon();
    for (let i = 0; i < 20 && !(await connect()); i++) await new Promise((r) => setTimeout(r, 500));
    if (!player) throw new Error('Spotify ließ sich nicht starten');
  } else if (action === 'open') {
    hideWindowSoon(); // „Spiel …“ holt das Fenster sonst nach vorne
  }
  switch (action) {
    case 'play': return player.Play();
    case 'pause': return player.Pause();
    case 'toggle': return player.PlayPause();
    case 'next': return player.Next();
    case 'previous': return player.Previous();
    case 'open': return player.OpenUri(uri);
  }
  throw new Error('Unbekannte Aktion');
}

// ---------- Leiser stellen, während Jarvis spricht ----------
function pactl(args) {
  return new Promise((resolve) => execFile('pactl', args, { timeout: 3000 }, (err, out) => resolve(err ? '' : out)));
}
async function spotifyInputs() {
  const out = await pactl(['-f', 'json', 'list', 'sink-inputs']);
  try {
    return JSON.parse(out)
      .filter((s) => /spotify/i.test(`${s.properties['application.name']} ${s.properties['application.process.binary']}`))
      .map((s) => ({ id: String(s.index), vol: s.volume && Object.values(s.volume)[0] && Object.values(s.volume)[0].value_percent }));
  } catch {
    return [];
  }
}
let ducked = null; // [{id, vol}] gemerkte Lautstärken
async function duck(on, percent = 25) {
  if (on && !ducked) {
    const inputs = await spotifyInputs();
    if (!inputs.length) return;
    ducked = inputs;
    await Promise.all(inputs.map((i) => pactl(['set-sink-input-volume', i.id, `${Math.round((parseInt(i.vol) || 100) * percent / 100)}%`])));
  } else if (!on && ducked) {
    const saved = ducked;
    ducked = null;
    await Promise.all(saved.map((i) => pactl(['set-sink-input-volume', i.id, i.vol || '100%'])));
  }
}

module.exports = { status, control, duck };
