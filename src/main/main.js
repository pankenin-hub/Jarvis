// Jarvis – Hauptprozess (Electron)
// Öffnet das HUD im Vollbild, nutzt die Grafikkarte und holt die Daten
// (Wetter, Bitcoin, Nachrichten, Kalender), damit die Oberfläche sie anzeigen kann.

const { app, BrowserWindow, ipcMain, globalShortcut, session, webContents } = require('electron');
const path = require('path');
const { loadConfig } = require('./config');
const sources = require('./sources');
const stt = require('./stt');
const tts = require('./tts');
const spotify = require('./spotify');
const ducking = require('./ducking');
const spotifyWeb = require('./spotify-web');
const { createBrain, describeError } = require('./brain');

// Sparsames 2D-Design „Dendrit“: dann die stromsparende Intel-Grafik statt der GTX 1070 nehmen
// (die große Grafikkarte bleibt aus, der Laptop wird kühler). Das zuletzt gewählte Design steht
// in userData/design.txt. Wechsel zwischen 2D und 3D wirkt beim nächsten Start. config.gpu:
// "auto" (Standard), "nvidia" (immer groß) oder "intel" (immer sparsam).
const fsSync = require('fs');
const DESIGN_FILE = path.join(app.getPath('userData'), 'design.txt');
const lastDesign = (() => { try { return fsSync.readFileSync(DESIGN_FILE, 'utf8').trim(); } catch { return ''; } })();
const gpuChoice = (loadConfig().gpu || 'auto').toLowerCase();
const saveGpu = gpuChoice === 'intel' || (gpuChoice === 'auto' && lastDesign === 'dendrit');
if (saveGpu) {
  for (const k of ['__NV_PRIME_RENDER_OFFLOAD', '__NV_PRIME_RENDER_OFFLOAD_PROVIDER', '__GLX_VENDOR_LIBRARY_NAME', '__VK_LAYER_NV_optimus', 'DRI_PRIME']) delete process.env[k];
  console.log('[Jarvis] Sparsames Design: Intel-Grafik statt GTX 1070');
}

// GPU-Beschleunigung auch dann erzwingen, wenn Chromium den Treiber sonst sperren würde
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// Auf Laptops mit zwei Grafikchips die starke (dedizierte) GPU bevorzugen – außer im Sparmodus
if (!saveGpu) app.commandLine.appendSwitch('force_high_performance_gpu');
// Touchscreen: Wischen/Tippen im HUD (läuft über XWayland, daher ausdrücklich einschalten)
app.commandLine.appendSwitch('touch-events', 'enabled');
// Videos im eingebauten Browser ohne Hardware-Dekodierung: schont den Grafikkontext der Kugel
app.commandLine.appendSwitch('disable-accelerated-video-decode');

const windowed = process.argv.includes('--windowed');

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    fullscreen: !windowed,
    backgroundColor: '#02060c',
    autoHideMenuBar: true,
    title: 'J.A.R.V.I.S.',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true, // eingebauter Jarvis-Browser
    },
  });
  // Eingebauter Browser: jede Seite sicher abschotten (kein Node, eigenes Profil, unser Wisch-Skript)
  win.webContents.on('will-attach-webview', (_e, prefs, params) => {
    delete prefs.preloadURL;
    prefs.preload = path.join(__dirname, 'web-preload.js');
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    params.partition = 'persist:jarvis-web';
  });
  win.webContents.on('did-attach-webview', (_e, wc) => require('./webbrowser').attach(wc));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  // Videos im eingebauten Jarvis-Browser laufen über Jarvis' eigenen Tonkanal: dort direkt leiser stellen
  ducking.onChange((f) => {
    const js = f == null
      ? `document.querySelectorAll('video,audio').forEach(e=>{if(e.__jv!=null){e.volume=e.__jv;delete e.__jv}})`
      : `document.querySelectorAll('video,audio').forEach(e=>{if(e.__jv==null)e.__jv=e.volume;e.volume=e.__jv*${f}})`;
    for (const wc of webContents.getAllWebContents()) {
      if (wc.getType() === 'webview' && !wc.isDestroyed()) wc.executeJavaScript(js, true).catch(() => {});
    }
  });
  // Welcher Grafikchip rendert? (Intel oder NVIDIA) – steht im Protokoll
  app.getGPUInfo('complete').then((g) => {
    const dev = (g.gpuDevice || []).find((d) => d.active) || (g.gpuDevice || [])[0] || {};
    const name = { 0x10de: 'NVIDIA', 0x8086: 'Intel', 0x1002: 'AMD' }[dev.vendorId] || `Hersteller ${dev.vendorId}`;
    console.log(`[Jarvis] Grafik: ${name}${dev.deviceString ? ' – ' + dev.deviceString : ''}`);
  }).catch(() => {});
  const config = loadConfig();
  // Touchscreen nur, solange Jarvis läuft (beim Beenden alter Zustand zurück)
  if (config.ui?.touch !== false) {
    try {
      const devs = require('./touch').enable();
      console.log(`[Jarvis] Touchscreen: ${devs.length ? 'an (' + devs.join(', ') + ')' : 'keiner gefunden'}`);
    } catch (e) { console.warn('[Jarvis] Touchscreen:', e.message); }
  }

  ipcMain.handle('config:get', () => ({
    name: config.name,
    location: config.location,
    refreshSeconds: config.refreshSeconds,
    theme: config.theme,
    school: config.school,
    wake: config.wake, // ohne das lief die Oberfläche fälschlich im Aktivierungswort-Modus
    ui: config.ui,
  }));

  // Webseiten im eingebauten Browser bekommen weder Mikrofon noch Kamera, Standort o. Ä.
  const webSession = session.fromPartition('persist:jarvis-web');
  const WEB_OK = new Set(['fullscreen', 'clipboard-sanitized-write']);
  webSession.setPermissionRequestHandler((_wc, permission, cb) => cb(WEB_OK.has(permission)));
  webSession.setPermissionCheckHandler((_wc, permission) => WEB_OK.has(permission));

  // Mikrofon erlauben (für die Sprachwelle und später die Spracheingabe)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media');
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
  ipcMain.handle('data:weather', () => sources.weather(config));
  ipcMain.handle('data:bitcoin', () => sources.bitcoin(config));
  ipcMain.handle('data:news', () => sources.news(config));
  ipcMain.handle('data:calendar', () => sources.calendar(config));
  ipcMain.handle('data:system', () => sources.system(config));
  // Spotify-Widget: was läuft gerade (Cover als data:-URL, weil das HUD keine fremden Bilder lädt)
  const artCache = new Map();
  let ctxName = { uri: '', name: null, at: 0 };
  ipcMain.handle('data:geo', (_e, level) => {
    try { return { ok: true, data: require('./geo').load(String(level)).text }; } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('data:pins', () => ({ ok: true, data: require('./pins').list(config) }));
  ipcMain.handle('data:spotify', async () => {
    const st = await spotify.status();
    if (!st.running || !st.playing) return { ok: true, data: st };
    if (st.art && !artCache.has(st.art)) {
      try {
        const r = await fetch(st.art);
        artCache.set(st.art, `data:${r.headers.get('content-type') || 'image/jpeg'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`);
        if (artCache.size > 20) artCache.delete(artCache.keys().next().value);
      } catch {
        artCache.set(st.art, null);
      }
    }
    // Playlist-Name nur mit eingerichteter Spotify-Anmeldung, höchstens alle 20 s abfragen
    if (spotifyWeb.configured(config) && spotifyWeb.hasToken() && (ctxName.uri !== st.uri || Date.now() - ctxName.at > 20000)) {
      ctxName = { uri: st.uri, name: await spotifyWeb.contextName(config).catch(() => null), at: Date.now() };
    }
    return { ok: true, data: { ...st, artData: artCache.get(st.art) || null, context: ctxName.name } };
  });

  ipcMain.handle('stt:transcribe', async (_e, audio) => {
    try {
      const t0 = Date.now();
      const text = await stt.transcribe(config, new Float32Array(audio));
      console.log(`[Jarvis] Erkannt in ${Date.now() - t0} ms (${(audio.length / 16000).toFixed(1)} s Audio): ${text}`);
      return { ok: true, text };
    } catch (err) {
      console.error('[Jarvis] Spracherkennung:', err.message);
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('stt:status', () => stt.getStatus());

  const win = createWindow();
  const send = (ch, ...args) => !win.isDestroyed() && win.webContents.send(ch, ...args);
  require('./webbrowser').init(send);

  let previews = []; // offene Vorschaufenster { id, name }
  // Von Hand (✕-Knopf) geschlossen: aus der Liste nehmen
  ipcMain.on('ui:preview-closed', (_e, id) => { previews = previews.filter((p) => p.id !== id); });
  let speaker = null; // spricht die Antwort Satz für Satz, während Claude noch schreibt
  const brain = createBrain(config, {
    onDelta: (t) => {
      send('brain:delta', t);
      if (speaker) speaker.push(t);
    },
    onTool: (name, input) => send('brain:tool', name, input),
    // Kurzer Zwischensatz, wenn eine Antwort dauert (nur gesprochen, nicht Teil der Antwort)
    onNotice: (t) => { if (speaker) { console.log('[Jarvis] Zwischensatz:', t); speaker.push(`${t} `); } },
    onTheme: (theme) => send('ui:theme', theme),
    onWebcam: (aktion) => send('ui:webcam', aktion),
    onPins: (p) => send('ui:pins', p),
    onPreview: (p) => {
      const id = `p${Date.now()}`;
      previews.push({ id, name: p.name });
      send('ui:preview', { id, ...p });
    },
    closePreview: (name) => {
      const q = String(name).toLowerCase();
      const hit = q === 'alle' || q === 'all' ? previews.slice() : previews.filter((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()));
      // Kein Treffer nach Name: das neueste Fenster schließen, wenn nur eins offen ist
      const list = hit.length ? hit : previews.length === 1 ? previews.slice() : [];
      list.forEach((p) => send('ui:preview-close', p.id));
      previews = previews.filter((p) => !list.includes(p));
      return list.map((p) => p.name);
    },
  });
  let asking = Promise.resolve();
  ipcMain.handle('brain:ask', (_e, text, opts = {}) => {
    const silent = !!(opts && opts.silent); // Chatfenster: Antwort nur als Text, ohne Stimme
    asking = asking.then(async () => {
      tts.stop();
      const t0 = Date.now();
      speaker = silent ? null : tts.createSpeaker(config, {
        onStart: () => {
          console.log(`[Jarvis] Erster Ton nach ${Date.now() - t0} ms`);
          spotify.duck(true).catch(() => {});
          ducking.duck('listen', false); // Zuhören ist vorbei, sobald Jarvis spricht
          send('tts:state', true);
        },
      });
      try {
        console.log('[Jarvis] Frage an Claude:', text);
        const answer = await brain.ask(text);
        console.log(`[Jarvis] Antwort komplett nach ${Date.now() - t0} ms: ${answer}`);
        const s = speaker;
        speaker = null;
        if (s) await s.end();
        return { ok: true, text: answer };
      } catch (err) {
        speaker = null;
        console.error('[Jarvis] Gehirn:', err);
        const msg = describeError(err);
        if (!silent) {
          send('tts:state', true);
          await tts.speak(config, msg);
        }
        return { ok: false, error: msg };
      } finally {
        send('tts:state', false);
        spotify.duck(false).catch(() => {});
      }
    });
    return asking;
  });
  ipcMain.handle('brain:reset', () => brain.reset());
  ipcMain.on('ui:design', (_e, name) => {
    if (/^[a-z]{2,20}$/.test(String(name))) try { fsSync.writeFileSync(DESIGN_FILE, String(name)); } catch {}
  });
  // Webcam-Fotos: ~/Jarvis/Kamera/JJJJ-MM-TT_HH-MM-SS.jpg (nie überschreiben; von Ordner-Limits ausgenommen)
  ipcMain.handle('cam:save', (_e, bytes) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const buf = Buffer.from(bytes);
    if (buf.length > 15 * 1024 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return { ok: false };
    const dir = path.join((config.files && config.files.workDir) || path.join(os.homedir(), 'Jarvis'), 'Kamera');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`;
    let file = path.join(dir, `${stamp}.jpg`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stamp} (${i}).jpg`);
    fs.writeFileSync(file, buf, { flag: 'wx' });
    return { ok: true, file };
  });
  // Leertaste: Musik sofort leise (ohne auf eine Antwort zu warten)
  ipcMain.on('spotify:duck', (_e, on) => spotify.duck('listen', !!on));
  ipcMain.handle('tts:stop', () => tts.stop());

  stt.onStatus((s) => !win.isDestroyed() && win.webContents.send('stt:status', s));
  // Spracherkennung schon im Hintergrund laden, damit der erste Satz schnell geht
  win.webContents.once('did-finish-load', () => stt.loadPipeline(config).catch(() => {}));

  // F11: Vollbild umschalten, Strg+Q: beenden, Strg+Umschalt+I: Entwicklerwerkzeuge
  globalShortcut.register('F11', () => win.setFullScreen(!win.isFullScreen()));
  globalShortcut.register('CommandOrControl+Q', () => app.quit());
  globalShortcut.register('CommandOrControl+Shift+I', () => win.webContents.toggleDevTools());
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  tts.stop();
  require('./agent').stopAll();
  require('./firefox').stop();
  spotify.restoreNow();
  try { require('./touch').restore(); } catch {}
  require('./memory').close();
});
app.on('window-all-closed', () => app.quit());
// Beim Beenden per Signal (z. B. Strg+C im Terminal) sauber aufräumen, damit der Touchscreen wieder ausgeht
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => app.quit());
