# macOS-Berechtigungen (TCC)

Mit der App hält **Mac MCP** alle Freigaben selbst. Sie gelten für jeden verbundenen Client
(Claude Code, Claude Desktop …), weil der Server als Kindprozess der App läuft (siehe architecture.md).

Das Einrichtungsfenster (Menüleiste › „Einrichtung & Freigaben …“) zeigt den Status jeder Freigabe.
Ein Klick auf „Erlauben“ löst den macOS-Dialog aus. Bei bereits abgelehnten Freigaben öffnet sich der passende Bereich der Systemeinstellungen.

| Bereich | Weg | Einstellung |
|---|---|---|
| Erinnerungen | EventKit | Datenschutz & Sicherheit › Erinnerungen › Mac MCP: Voller Zugriff |
| Kalender | EventKit | Datenschutz & Sicherheit › Kalender › Mac MCP: Voller Zugriff |
| Kontakte | Contacts + Apple Events | Datenschutz › Kontakte **und** Automation › Mac MCP › Kontakte |
| Mail, Notizen, Musik | Apple Events | Datenschutz & Sicherheit › Automation › Mac MCP › Mail / Notizen / Musik |
| Dateien | Dateisystem | macOS fragt beim ersten Zugriff auf Schreibtisch, Dokumente, Downloads |
| iMessage lesen (optional) | SQLite, nur lesend | Datenschutz & Sicherheit › Festplattenvollzugriff › Mac MCP, danach App neu starten |
| Safari-Verlauf, Lesezeichen, Leseliste (optional) | `History.db` (SQLite) und `Bookmarks.plist`, nur lesend | wie iMessage: Festplattenvollzugriff |
| Anrufliste (optional) | `CallHistory.storedata`, nur lesend | wie iMessage: Festplattenvollzugriff |
| Fenster steuern (optional) | Bedienungshilfen-API | Datenschutz & Sicherheit › Bedienungshilfen › Mac MCP |
| Sprachmemos (optional) | `CloudRecordings.db`, nur lesend | wie iMessage: Festplattenvollzugriff |
| Spracherkennung (optional) | Speech-Framework, nur auf dem Gerät | Datenschutz & Sicherheit › Spracherkennung › Mac MCP; Sprache unter Tastatur › Diktat hinzufügen |
| Pages, Numbers, Keynote (optional) | Apple Events | Datenschutz & Sicherheit › Automation › Mac MCP › Pages/Numbers/Keynote (macOS fragt beim ersten Zugriff) |
| Chrome-Tabs (optional) | Apple Events | Datenschutz & Sicherheit › Automation › Mac MCP › Google Chrome (Verlauf und Lesezeichen brauchen keine Freigabe) |
| Thunderbird (optional) | Suchindex und Adressbuch, nur lesend; in Thunderbird „Globale Suche und Indexierung“ einschalten | keine Freigabe nötig |
| Firefox (optional) | Profildateien, nur lesend | keine Freigabe nötig |
| Safari-Tabs (optional) | Apple Events | Datenschutz & Sicherheit › Automation › Mac MCP › Safari |
| iMessage senden (optional) | Apple Events | Automation › Mac MCP › Nachrichten |
| Fotos (optional) | PhotoKit, nur lesend (Export kopiert Originale) | Datenschutz & Sicherheit › Fotos › Mac MCP: Voller Zugriff |
| Screenshots, Fenstertitel (optional) | CoreGraphics | Datenschutz & Sicherheit › Bildschirm- & Systemaudioaufnahme › Mac MCP, danach App neu starten |

Für die Automation-Abfrage muss die Ziel-App laufen. Der Assistent startet sie dafür unsichtbar.

## Freigaben bleiben über Updates erhalten

macOS merkt sich Freigaben anhand der Signatur (Bundle-ID + Zertifikat-Fingerabdruck). Weil jede Version mit
demselben Zertifikat signiert wird, entfallen neue Dialoge nach einem Update. Ausnahme: Lokale Builds mit
`--unsigned` sind ad hoc signiert und verlieren die Freigaben bei jedem Neubau.

## Wenn kein Dialog erscheint

Wurde eine Anfrage früher abgelehnt, fragt macOS nicht erneut. Dann den Schalter in den Systemeinstellungen setzen
oder die Entscheidung zurücksetzen:

```bash
tccutil reset Calendar io.github.ennozudemeis.macmcp
tccutil reset Reminders io.github.ennozudemeis.macmcp
tccutil reset AddressBook io.github.ennozudemeis.macmcp
tccutil reset SpeechRecognition io.github.ennozudemeis.macmcp
tccutil reset Photos io.github.ennozudemeis.macmcp
tccutil reset Accessibility io.github.ennozudemeis.macmcp
tccutil reset AppleEvents io.github.ennozudemeis.macmcp
```

## Entwicklungsmodus

Läuft der Server direkt (`node dist/index.js`, ohne App), gelten die Freigaben der startenden App (Terminal, iTerm,
VS Code, Claude). Dann dort dieselben Schalter setzen bzw. `tccutil reset … com.apple.Terminal`.

## Fehlermeldungen

| Meldung | Ursache |
|---|---|
| „Automation-Berechtigung fehlt …“ (Code -1743) | Apple-Events-Freigabe für die App fehlt |
| „Kein Zugriff auf Kalender/Erinnerungen …“ | EventKit-Freigabe fehlt oder wurde abgelehnt |
| „Keine Verbindung zur Mac MCP App …“ (Bridge) | App nicht installiert oder startet nicht, siehe `~/Library/Logs/MacMCP/server.log` |
| „Zugriff verweigert: … außerhalb der erlaubten Verzeichnisse“ | Pfad liegt außerhalb von `MAC_MCP_ROOTS`, keine macOS-Sperre |
