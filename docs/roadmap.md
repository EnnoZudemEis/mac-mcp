# Roadmap: Lücken und geplante Erweiterungen

Stand 2026-12-16, Version 0.4.0 (69 Tools). Grundlage: Vergleich mit dem Funktionsumfang verbreiteter lokaler MCP-Server (z. B. LMCP) und
die Erfahrungen aus den ersten Tests. Reihenfolge = Priorität.

## Erledigt in 0.2.0

- ~~1.1 Installationsskript~~ → Menüleisten-App mit Einzeiler-Installer, DMG, Sparkle-Updates und GitHub-Release-Pipeline
- ~~1.2 Diagnose-Tool~~ → Freigaben-Assistent in der App (Status je Bereich, Erlauben-Knöpfe)
- Freigaben gelten einmal für die App statt pro Host-App

## Erledigt in 0.2.1

- ~~1.8~~ Notizen aus „Zuletzt gelöscht“ erscheinen nicht mehr in `list_notes`/`search_notes`

## Erledigt in 0.3.0 (Stufe 1)

- ~~1.3 Einheitliche Zeitzonen~~ → `runJxa` rechnet alle UTC-Zeitstempel in lokale Zeit mit Offset um (`src/lib/dates.ts`)
- ~~1.4 Inhalte als nicht vertrauenswürdig kennzeichnen~~ → `defineTool({ untrusted: true })` rahmt Mails, Notizen, Dateien und Termine ein; Ausbruch per schließendem Tag wird verhindert
- ~~1.5 Audit-Log~~ → jede schreibende Aktion als JSON-Zeile in `~/Library/Logs/MacMCP/audit.log` (ohne Inhalte), Tool `get_audit_log`, Menüpunkt „Änderungsprotokoll öffnen“
- ~~1.6 Mail vervollständigen~~ → `save_attachment`, `delete_email` (Papierkorb), `create_email_folder`, `since`/`before`, Ordnersuche über alle Konten, `move_email` liefert die neue ref
- ~~1.7 Apps nicht ungefragt starten~~ → Menüschalter „Mail, Notizen, Kontakte bei Bedarf starten“ (`MAC_MCP_AUTOLAUNCH=0`); lesende Aufrufe melden dann „App ist nicht geöffnet“

## Erledigt in 0.4.0 (Stufe 2)

- ~~2.1 iMessage/SMS~~ → `list_message_chats`, `read_messages`, `search_messages` (Helfer, SQLite nur lesend, Namen aus Kontakten), `send_message` (JXA)
- ~~2.2 Tagesüberblick~~ → `daily_brief`: Termine, fällige/überfällige Erinnerungen, ungelesene Mails pro Konto, ungelesene iMessages; Fehler pro Abschnitt
- ~~2.3 Kontakte~~ → Suche über das Contacts-Framework (unter 1 s statt bis zu 8 s, unempfindlich gegen Umlaute/Akzente/Telefonformat), Gruppen
- ~~2.4 Notizen~~ → `create_note_folder`, `move_note`
- ~~2.5 Erinnerungen~~ → Wiederholungen (`repeat`) für Erinnerungen und Termine
- ~~2.6 Dateien~~ → `file_info`, `file_create_folder`, `file_move`, `file_copy`, `file_trash` (Papierkorb), `file_open`
- ~~2.7 Bildschirm~~ → `list_windows`, `screenshot_capture` (Bild direkt an Claude)
- ~~2.8 Office~~ → `word_create`, `excel_create`, `excel_read`, `file_read` liest `.xlsx`
- Einrichtungsfenster: optionale Freigaben (Festplattenvollzugriff, Nachrichten, Bildschirmaufnahme, Musik)

## Stufe 3: erledigt in 0.5.0

Grundlage: Recherche vom 2026-12-16 (Vergleich mit LMCP, AirMCP, iMCP, Apple-MCPs, orchard-mcp).

| # | Feature | Umsetzung |
|---|---|---|
| ~~3.1~~ ✓ | **Freie Zeitfenster finden** (`find_free_time`, „Wann habe ich nächste Woche 2 Stunden frei?“) | Helfer: EventKit-Termine im Zeitraum, Lücken in TypeScript berechnen (testbar) |
| ~~3.2~~ ✓ | **Mail-Verläufe und Weiterleiten** (`get_email_thread`, `forward_email`) | JXA `mail.js`: Betreff, `message id`, `in-reply-to` |
| ~~3.3~~ ✓ | **PDF mit Seitenbereich, OCR** für Bilder und Scans | Helfer: PDFKit, Vision `VNRecognizeTextRequest` |
| ~~3.4~~ ✓ | **Fotos** (`search_photos` nach Datum, Ort, Album, Person; `export_photo`; Bild an Claude) | PhotoKit im Helfer, neue Freigabe „Fotos“ |
| ~~3.5~~ ✓ | **Zwischenablage und Systemstatus** (`clipboard_read/write`, Batterie, WLAN, Lautstärke, Dunkelmodus, Mitteilung anzeigen) | `pbpaste`/`pbcopy`, `pmset`, JXA |
| ~~3.6~~ ✓ | **Bestätigungsdialog** in der App vor Senden und Löschen (Timeout, „immer erlauben“ pro Tool) | Menüleisten-App über den Socket; stärkster Schutz gegen Prompt-Injection aus Mails |
| ~~3.7~~ ✓ | **MCP-Prompts und -Resources** (z. B. Prompt „Posteingang triagieren“, Resource „heute“) | `server.ts`, bisher keine registriert |

## Stufe 4: erledigt in 0.6.0

| # | Feature | Umsetzung |
|---|---|---|
| ~~4.1~~ ✓ | **Safari**: offene Tabs, Leseliste, Lesezeichen, Verlauf (lesend) | JXA für Tabs; `History.db`/`Bookmarks.plist` mit Festplattenvollzugriff |
| ~~4.2~~ ✓ | **Sprachmemos** mit Transkript | Dateizugriff, Speech-Framework (auf dem Gerät) |
| ~~4.3~~ ✓ | **Pages, Numbers, Keynote**: lesen, als PDF/PNG exportieren, suchen und ersetzen | JXA (Pages: Fließtext zeichengenau, Formatierung bleibt erhalten) |
| ~~4.4~~ ✓ | **Schreibrechte pro Bereich, Kalender, Liste** (Schalter in der App) | feiner als `MAC_MCP_READONLY` |
| ~~4.5~~ ✓ | **Testlauf** (`preview: true`) für destruktive Tools | zeigt, was passieren würde, ohne es auszuführen |
| ~~4.6~~ ✓ | **Rückgängig-Log** (verschobene Mail/Datei zurücklegen) | Audit-Log um Undo-Daten erweitern |
| ~~4.7~~ ✓ | **PowerPoint** lesen/erzeugen, `word_append`, Excel-Zelle schreiben | `pptxgenjs`, `docx`, PPTX als ZIP/XML lesen |

## Stufe 6: Transparenz, Bedienung, Live-Ansichten, neue Quellen

Grundlage: Marktvergleich (LMCP, AirMCP, Macuse, Orchard, applesauce, iMCP) und Usability-Recherche, Dezember 2026.

| # | Thema | Stand |
|---|---|---|
| ~~6.1~~ ✓ | **Aktivitätsprotokoll** für alle Aufrufe mit Client-Namen (nur Metadaten, `events.sock`) | erledigt |
| ~~6.2~~ ✓ | **Pause und Privatmodus** (Mailordner, Notizordner, Ordner, Kontakte ausschließen; wirkt sofort) | erledigt |
| ~~6.3~~ ✓ | **Bestätigungsdialog**: Diff-Vorschau, „Für diese Sitzung erlauben“, Client-Name | erledigt |
| ~~6.4~~ ✓ | **Fehlende Freigabe mit einem Klick** (Mitteilung, Menü, Aktivität) | erledigt |
| ~~6.5~~ ✓ | **Einrichtung „Loslegen“**: Bereitschaft je Bereich, Beispielfragen | erledigt |
| ~~6.6~~ ✓ | **Kontextkosten** der Tool-Profile (≈ Token je Bereich) | erledigt |
| ~~6.7~~ ✓ | **Tastenkürzel** ⌥⌘M Aktivität, ⌃⌥⌘M Not-Aus | erledigt |
| ~~6.8~~ ✓ | **Englische Oberfläche** der App | erledigt |
| ~~6.9~~ ✓ | **Live-Ansichten**: Notch Live, Orbit, Zeitraffer (mit Videoexport), Netz; je eigenes Fenster mit Ebene Normal/Vordergrund/Schreibtisch, Vollbild, Deckkraft, Klickdurchlässigkeit | erledigt |
| ~~6.10~~ ✓ | **Client-Einrichtung** für Cursor, VS Code, Codex, Zed, LM Studio, Windsurf | erledigt |
| ~~6.11~~ ✓ | **Kalender-Teilnehmer** und Meeting-Links (`join_next_meeting`) | erledigt |
| ~~6.12~~ ✓ | **Fokus/Nicht stören** im Systemstatus (lesend; Umschalten über Kurzbefehle) | erledigt |
| ~~6.13~~ ✓ | **Obsidian** (Vaults, Suche, Lesen mit Rückverweisen, Anlegen, Daily Note) | erledigt |
| ~~6.14~~ ✓ | **Things 3** und **OmniFocus** (nur geladen, wenn installiert; ungetestet gegen die echten Apps) | erledigt |
| ~~6.15~~ ✓ | **Bear** (lesen per SQLite, schreiben per URL-Schema; Leser gegen nachgebaute Datenbank getestet) | erledigt |
| ~~6.16~~ ✓ | **Outlook für Mac** (klassisches Outlook per AppleScript; neues Outlook wird erkannt und verweist auf Apple Mail bzw. M365) | erledigt |
| ~~6.17~~ ✓ | **Apple Intelligence** on-device (Zusammenfassen, Einordnen; macOS 26) | erledigt |

## Ideen für später

| Thema | Idee |
|---|---|
| ~~Überblick~~ ✓ | Wochenüberblick `weekly_brief` (Kommunikations-Triage bleibt der Prompt `triage_inbox`) |
| ~~Diagnose~~ ✓ | `mac_mcp_doctor`: fehlende Freigaben mit betroffenen Tools, Einstellungen, Version |
| ~~Kurzbefehle~~ ✓ | `shortcuts_view`: ID, Ordner, Anzahl Aktionen, Eingabe, Aktionsliste aus der Kurzbefehl-Datenbank (Festplattenvollzugriff) |
| ~~Musik~~ ✓ | Bibliothek durchsuchen, Playlists anzeigen und ergänzen, Playlist abspielen |
| ~~Senden~~ ✓ | Empfänger über Kontakte auflösen („schreib Anna“) bei Mail-Tools und `send_message` |
| ~~iMessage~~ ✓ | Anhänge: Bilder an Claude (`get_message_attachment`), alle Anhänge speichern |
| ~~Karten~~ ✓ | Route, Fahrzeit (auch ÖPNV), Ort suchen über MapKit; eigener Bereich, da Anfragen an Apple gehen |
| ~~Fenster~~ ✓ | Fenster nach vorne holen, anordnen, Größe ändern (Bedienungshilfen-API) |
| ~~Wetter~~ ✓ | `get_weather` über Open-Meteo; eigener Bereich, standardmäßig aus |
| ~~Mail~~ ✓ | Regeln anlegen, anzeigen, löschen (ohne Weiterleiten, Auto-Antwort, Löschen, Skripte) |
| Erinnerungen | Tags und Unteraufgaben, sobald Apple sie in EventKit anbietet |
| ~~Sicherheit~~ ✓ | Not-Aus („Alle Schreibzugriffe stoppen“), Rate-Limits pro Sitzung |
| ~~Termine + Karten~~ ✓ | „Wann muss ich los?“ im Tagesüberblick (Fahrzeit zu Terminen mit Ort) |
| ~~Kontext~~ ✓ | Tool-Profile in der App wählbar (`MAC_MCP_MODULES`), damit nicht alle Tools geladen werden |
| ~~Stabilität~~ ✓ | Ausgabe-Budget pro Ergebnis; Zeiträume begrenzt (Termine 1 Jahr, freie Zeit 3 Monate), Notizensuche ab 2 Zeichen, nur Titel möglich |
| ~~Suche~~ ✓ | Semantische Suche über Notizen, Mails, iMessages (NaturalLanguage-Satzvektoren, Index in SQLite, plus Wort-Bonus) |
| ~~Transport~~ ✓ | Streamable HTTP auf 127.0.0.1 mit Bearer-Token (Token im Schlüsselbund, App startet den Server) |
| ~~Telefon~~ ✓ | Anrufliste `list_calls`, verpasste Anrufe im Tagesüberblick |
| Terminal | `run_terminal_command` mit Vorschau, Sperrliste und Bestätigung; eigener, standardmäßig ausgeschalteter Bereich |
| Beobachter | App meldet z. B. neue Mails von VIPs oder Terminbeginn; ergänzt `daily_brief` |
| Elicitation | MCP-Elicitation statt eigenem Dialog, wenn der Client es kann |
| Widget | Kleines WidgetKit-Widget mit Zählern (keine Daueranimation möglich, daher nur Ergänzung zu den Live-Fenstern) |

## Browser und Thunderbird (umgesetzt)

Chrome samt Edge/Brave/Vivaldi/Arc (Tabs, Verlauf, Lesezeichen, Profile), Firefox (Tabs aus der Sitzungssicherung, Verlauf,
Lesezeichen), Thunderbird (Konten, Ordner, Mails über den Suchindex oder direkt aus den Postfachdateien (mbox/maildir),
Kontakte, Kalender mit Serienterminen, Aufgaben, Verfassen-Fenster).

## Stufe 5: Cloud-Dienste (je eigener API-Zugang nötig)

Umgesetzt: **Todoist** (API v1) und **Notion** mit persönlichem Token; **Microsoft 365, Google, Slack** mit Anmeldung im Browser
(„Verbinden“ in der App, PKCE, Tokens im Schlüsselbund, Erneuerung durch die App). Offen: die einmalige App-Registrierung je Dienst
durch den Herausgeber (Anleitung: docs/cloud-setup.md) und Tests mit echten Konten.

| Dienst | Zugang | Aufwand |
|---|---|---|
| Microsoft 365 (Outlook, Kalender, Teams, OneDrive) | Azure-App-Registrierung, Device-Code-Flow, Microsoft Graph; Token im Schlüsselbund | hoch |
| Google Drive / Gmail / Kalender | Google-Cloud-Projekt, OAuth-Client; Token im Schlüsselbund | mittel |
| Notion | Integration-Token | niedrig |
| Slack | Slack-App mit User-Token | mittel |
| Todoist | API-Token | niedrig |

Tokens immer im macOS-Schlüsselbund (`security`-CLI oder Keychain im Helfer), nie in Dateien oder Umgebungsvariablen im Klartext.

## Bewusst nicht geplant

- **WhatsApp, Signal, Telegram-Client, Zalo:** nur über inoffizielle Protokolle möglich, Risiko einer Kontosperre.
- **Cloud-Relay, Agent-Mesh, Rezepte, Gamification** (aus vergleichbaren Produkten): kein Nutzen für einen lokalen Einzelplatz-Server.
- **UI-Automatisierung (Klicken in beliebigen Apps):** schwer abzusichern; Claude bringt dafür eigene Werkzeuge mit (Computer Use).

## Qualität (laufend)

- ~~CI-taugliche Tests: JXA-Skripte syntaktisch prüfen (`node --check` in der CI)~~ ✓
- ~~Versionsnummer an einer Stelle (`package.json`), vom Server und von `mac_mcp_doctor` gelesen~~ ✓
- ~~`server.ts`: `MAC_MCP_ROOTS` aus dem übergebenen `env` statt aus `process.env` lesen (für Tests)~~ ✓
