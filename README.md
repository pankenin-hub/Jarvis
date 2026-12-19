# Jarvis

Persönlicher KI-Assistent im Stil von J.A.R.V.I.S. aus *Iron Man*: ein Vollbild-HUD mit einer
leuchtenden 3D-Kugel in der Mitte, die mit der Grafikkarte gerendert wird, und aktuellen Infos am Rand.

**Stand 0.3:** Oberfläche mit zwei Designs, echte Daten für Wetter, Bitcoin, Nachrichten, Kalender und System.
Spracherkennung (Whisper, offline), Claude als „Gehirn“ (mit Websuche, Dashboard-Daten, Erklärvideos) und
eine vorläufige Stimme (espeak-ng). Eine natürlichere Stimme (Piper) folgt.

| Design | Beschreibung |
| --- | --- |
| **Plasma** (Start) | Fließende Energiekugel in Violett, Blau und Pink, weiche Glas-Panels |
| **Holo-Globus** | Rotierender Drahtgitter-Globus in Gold und Orange, eckige HUD-Panels |

## Installation (Linux)

Einmalig im Terminal:

```bash
# Node.js 20 oder neuer wird gebraucht. Prüfen mit:
node -v

# Projekt holen und einrichten
cd ~/Projekte
git clone https://github.com/pankenin-hub/jarvis.git Jarvis
cd Jarvis
npm install
```

Starten:

```bash
npm start            # Vollbild
npm run start:window # im Fenster, zum Ausprobieren
```

## Bedienung

| Taste | Funktion |
| --- | --- |
| **D** oder Knopf oben rechts | Design wechseln (wird gemerkt) |
| **„Jarvis“** | Jarvis lauscht still nur auf sein Aktivierungswort. Danach nimmt er auf (rote, pulsierende Anzeige und ein kurzer Ton) |
| **Leertaste** | Satz zu Ende – Jarvis verarbeitet und antwortet, danach wartet er wieder auf „Jarvis“. Ohne vorheriges „Jarvis“ startet die Leertaste die Aufnahme direkt |
| **M** | Mikrofon aus/an |
| **Enter** | Frage eintippen statt sprechen |
| **Esc** | Aufnahme abbrechen bzw. Jarvis beim Sprechen unterbrechen |
| **F11** | Vollbild an/aus |
| **Strg+Q** | Beenden |
| Strg+Umschalt+I | Entwicklerwerkzeuge (bei Problemen) |

## Claude als Gehirn (API-Schlüssel)

Jarvis denkt mit Claude über die Anthropic-API. Das ist ein eigenes Konto mit eigener Abrechnung
(nach Verbrauch), getrennt von einem claude.ai-Abo.

1. Auf [console.anthropic.com](https://console.anthropic.com) anmelden, Guthaben aufladen und unter **API Keys** einen Schlüssel erstellen.
2. In `config.json` eintragen:
   ```json
   "anthropic": { "apiKey": "sk-ant-…", "model": "claude-opus-5-5", "effort": "low" }
   ```
3. Jarvis neu starten.

Den Schlüssel niemals weitergeben oder auf GitHub hochladen (`config.json` ist davon ausgeschlossen).
Alternativ liest Jarvis auch die Umgebungsvariable `ANTHROPIC_API_KEY`.

Jarvis kann: Fragen beantworten, im Web suchen, Wetter/Bitcoin/Nachrichten/Termine abfragen,
YouTube-Erklärvideos und Webseiten öffnen, das Design wechseln. Programme starten folgt später.

## Stimme (Piper)

Für eine natürliche Offline-Stimme einmalig `bash scripts/install-piper.sh` ausführen (lädt Piper und zwei
deutsche Stimmen, ca. 200 MB). Ist zusätzlich `sox` installiert (z. B. `sudo pacman -S sox`), klingt Jarvis etwas tiefer und mit leichtem Hall.
Einstellungen in `config.json` unter `voice`: `piperVoice` (`de_DE-thorsten-high` oder
`de_DE-karlsson-low`), `lengthScale` (größer = langsamer), `pitch` (in Cent, negativ = tiefer), `effects` (an/aus).
Ohne Piper spricht Jarvis mit espeak-ng.

## Spracherkennung

Beim ersten Start lädt Jarvis einmalig das Whisper-Modell (einige hundert MB) nach `~/.config/jarvis/models`.
Danach läuft alles offline. Test ohne App: `node scripts/test-stt.mjs aufnahme.wav`.

## Einstellungen

Kopiere `config.default.json` nach `config.json` und ändere dort, was du brauchst.
`config.json` bleibt privat und wird nicht zu GitHub hochgeladen.

- **Ort fürs Wetter:** `"location": { "city": "Deine Stadt" }`
- **Nachrichten:** Liste `news.feeds` mit beliebigen RSS-Feeds. Die dpa selbst bietet keinen kostenlosen Feed an;
  voreingestellt sind tagesschau und der ZEIT-Newsticker.
- **Stundenplan:** `school.timetable`, Schlüssel ist der Wochentag (1 = Montag), z. B.
  `"1": ["08:00 Mathe", "09:45 Deutsch"]`.
- **Design beim Start:** `"theme": "plasma"` oder `"holo"`.

### Kalender (iPhone / iCloud)

1. Auf dem iPhone die **Kalender**-App öffnen, unten auf **Kalender** tippen.
2. Beim gewünschten Kalender auf das **(i)** tippen.
3. **Öffentlicher Kalender** einschalten und **Link teilen** → Link kopieren (beginnt mit `webcal://`).
4. Den Link in `config.json` eintragen:
   ```json
   "calendar": { "daysAhead": 7, "icsUrls": ["webcal://p…-caldav.icloud.com/published/…"] }
   ```

Hinweis: Wer diesen Link kennt, kann den Kalender lesen. Gib ihn also nicht weiter.

## Aufbau

```
src/main/        Hauptprozess: Fenster, GPU-Einstellungen, Datenquellen (sources.js)
src/renderer/    Oberfläche: index.html, css/hud.css, js/app.js
src/renderer/js/orbs/   Die 3D-Kugeln (plasma.js, globe.js) als Three.js-Shader
```

Datenquellen: [Open-Meteo](https://open-meteo.com) (Wetter), [CoinGecko](https://www.coingecko.com) (Bitcoin),
RSS-Feeds (Nachrichten), iCloud-ICS-Link (Kalender), `nvidia-smi` (GPU).
