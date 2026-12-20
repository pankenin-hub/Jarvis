# KI-Bilder (Nano Banana 3) in Jarvis und in der Claude-App

Jarvis und die Claude-Desktop-App nutzen **denselben** Google-Schlüssel, **dasselbe** Monatslimit
(Standard 50 Bilder) und denselben Ordner `~/Jarvis/Bilder/JJJJ-MM`. Ein Bild in 1K kostet laut Google
etwa 0,034 $; ein Gratis-Kontingent für Bilder gibt es nicht. Dein Gemini-App-Abo zählt hier nicht.

## 1. Schlüssel bei Google holen (einmalig, ca. 5 Minuten)

1. <https://aistudio.google.com> öffnen und mit deinem Google-Konto anmelden.
2. Links auf **Get API key** (bzw. **API-Schlüssel**) → **Create API key** → ein Projekt wählen oder neu anlegen.
3. In der Liste beim Projekt in der Spalte **Billing Tier** auf **Set up billing** klicken.
   Land wählen, Zahlungsart eintragen. Wird **Prepay** angeboten: z. B. 5 $ Guthaben kaufen
   (das ist die sicherste Variante, mehr als das Guthaben kann nicht abgebucht werden;
   automatisches Nachladen **nicht** einschalten).
4. Budget setzen: in AI Studio die Seite **Spend** → **Monthly spend cap** → **Edit spend cap**,
   z. B. **2 $** pro Monat eintragen (50 Bilder ≈ 1,70 $).
5. Den Schlüssel kopieren (Knopf neben dem Schlüssel). **Nicht** in einen Chat schreiben.

## 2. In Jarvis eintragen

In `~/Projekte/Jarvis/config.json` (dort, wo auch der Anthropic-Schlüssel steht) ergänzen:

```json
"images": { "apiKey": "HIER-DEIN-SCHLÜSSEL", "monthlyLimit": 50 }
```

Speichern, Jarvis neu starten. Test: „Jarvis, mach mir ein Bild von einem Wasserkreislauf für die 6. Klasse.“
Fragen wie „Wie viele Bilder habe ich diesen Monat noch?“ gehen auch.

## 3. In der normalen Claude-Desktop-App

Dafür liegt im Jarvis-Ordner eine kleine eigene Erweiterung (`scripts/bilder-mcp.js`, ohne Fremd-Pakete).
Sie liest den Schlüssel aus derselben `config.json`.

1. Claude-App → **Einstellungen** → **Entwickler** → **Konfiguration bearbeiten**
   (Datei `~/.config/Claude/claude_desktop_config.json`).
2. Darin ergänzen (den Node-Pfad zeigt `bash -c 'source ~/.nvm/nvm.sh && which node'`):

```json
{
  "mcpServers": {
    "jarvis-bilder": {
      "command": "/home/eric/.nvm/versions/node/vXX/bin/node",
      "args": ["/home/eric/Projekte/Jarvis/scripts/bilder-mcp.js"]
    }
  }
}
```

3. Claude-App ganz schließen und neu öffnen. Danach: „Erzeuge ein Bild von …“ oder
   „Bearbeite ~/Bilder/foto.jpg: Hintergrund weiß“.

Das Limit gilt gemeinsam: Bilder aus der Claude-App zählen in Jarvis mit und umgekehrt.
