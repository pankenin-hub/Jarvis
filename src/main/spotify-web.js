// Spotify-Web-Schnittstelle (für „spiel Album X“ / „spiel meine Playlist Y“).
// Einmalige Einrichtung: auf developer.spotify.com eine App anlegen, als Redirect-URI
// http://127.0.0.1:8898/callback eintragen und die Client-ID in config.json unter
// spotify.clientId speichern. Beim ersten Gebrauch öffnet Jarvis die Spotify-Anmeldung im Browser.
// Kein Client-Secret nötig (PKCE). Das Token liegt nur lokal (~/.config/jarvis/spotify-token.json).
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { app, shell } = require('electron');

const REDIRECT = 'http://127.0.0.1:8898/callback';
const SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private user-library-read';

const tokenFile = () => path.join(app.getPath('userData'), 'spotify-token.json');
function loadToken() {
  try {
    return JSON.parse(fs.readFileSync(tokenFile(), 'utf8'));
  } catch {
    return null;
  }
}
function saveToken(t) {
  fs.writeFileSync(tokenFile(), JSON.stringify(t), { mode: 0o600 });
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  if (!r.ok) throw new Error(`Spotify-Anmeldung fehlgeschlagen (${r.status})`);
  const j = await r.json();
  return { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in - 60) * 1000 };
}

// Einmalige Anmeldung im Browser (wartet bis zu 3 Minuten)
let loginRunning = null;
function login(clientId) {
  if (loginRunning) return loginRunning;
  loginRunning = new Promise((resolve, reject) => {
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(12));
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback') return res.end();
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h2 style="font-family:sans-serif">${ok ? 'Spotify ist mit Jarvis verbunden. Du kannst dieses Fenster schließen.' : 'Anmeldung abgebrochen.'}</h2>`);
      server.close();
      clearTimeout(timer);
      if (!ok) return reject(new Error('Spotify-Anmeldung abgebrochen'));
      try {
        const t = await tokenRequest({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });
        saveToken(t);
        resolve(t);
      } catch (e) {
        reject(e);
      }
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Spotify-Anmeldung hat zu lange gedauert'));
    }, 180000);
    server.listen(8898, '127.0.0.1', () => {
      const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge, state });
      shell.openExternal(`https://accounts.spotify.com/authorize?${q}`);
    });
    server.on('error', reject);
  }).finally(() => (loginRunning = null));
  return loginRunning;
}

async function accessToken(config) {
  const clientId = config.spotify && config.spotify.clientId;
  if (!clientId) throw new Error('Spotify-Suche ist noch nicht eingerichtet (Client-ID fehlt in config.json).');
  let t = loadToken();
  if (t && t.expires > Date.now()) return t.access;
  if (t && t.refresh) {
    try {
      const n = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: clientId });
      t = { ...n, refresh: n.refresh || t.refresh };
      saveToken(t);
      return t.access;
    } catch {}
  }
  t = await login(clientId);
  return t.access;
}

async function api(config, url) {
  const token = await accessToken(config);
  const r = await fetch(`https://api.spotify.com/v1${url}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 204) return null;
  if (!r.ok) {
    let detail = '';
    try {
      const j = await r.json();
      detail = (j.error && (j.error.message || j.error)) || '';
    } catch {}
    console.error(`[Jarvis] Spotify ${url.split('?')[0]}: ${r.status} ${detail}`);
    if (r.status === 403)
      throw new Error(`Spotify verweigert den Zugriff (403${detail ? ': ' + detail : ''}). Meist fehlt Erics Spotify-Konto im Developer-Dashboard unter „User Management“, oder das Konto hat kein Premium.`);
    throw new Error(`Spotify-Fehler ${r.status}${detail ? ': ' + detail : ''}`);
  }
  return r.json();
}

// Sucht und liefert die beste Spotify-URI. kind: track | album | playlist | artist
async function find(config, query, kind = 'track') {
  if (kind === 'playlist') {
    // Zuerst Erics eigene Playlists durchsuchen
    const mine = await api(config, '/me/playlists?limit=50');
    const q = query.toLowerCase();
    const own = mine && mine.items.find((p) => p && p.name && p.name.toLowerCase().includes(q));
    if (own) return { uri: own.uri, name: own.name };
  }
  const market = ((config.location && config.location.country) || 'DE').toUpperCase();
  const res = await api(config, `/search?type=${kind}&limit=1&market=${market}&q=${encodeURIComponent(query)}`);
  const item = res && res[`${kind}s`] && res[`${kind}s`].items.filter(Boolean)[0];
  if (!item) return null;
  const by = item.artists ? ` von ${item.artists.map((a) => a.name).join(', ')}` : '';
  return { uri: item.uri, name: `${item.name}${by}` };
}

// Name der aktuell laufenden Playlist bzw. des Albums (für das Widget)
async function contextName(config) {
  const p = await api(config, '/me/player');
  const ctx = p && p.context;
  if (!ctx) return null;
  const id = ctx.uri.split(':').pop();
  if (ctx.type === 'playlist') return (await api(config, `/playlists/${id}?fields=name`)).name;
  if (ctx.type === 'album') return (await api(config, `/albums/${id}`)).name;
  return null;
}

const configured = (config) => !!(config.spotify && config.spotify.clientId);

module.exports = { find, contextName, configured, hasToken: () => !!loadToken() };
