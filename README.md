# Mac MCP

Lokaler MCP-Server für macOS als Menüleisten-App. Gibt Claude (Claude Code, Claude Desktop oder andere MCP-Clients)
Zugriff auf Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Dateien, Kurzbefehle und Musik.
Alles läuft lokal, ohne Cloud-Dienst dazwischen.

## Installation

```bash
curl -fsSL https://raw.githubusercontent.com/EnnoZudemEis/mac-mcp/main/scripts/install.sh | bash
```

Alternativ: [DMG aus den Releases](https://github.com/EnnoZudemEis/mac-mcp/releases/latest) laden und nach Programme ziehen.
Beim ersten Start öffnet sich die Einrichtung: Freigaben erteilen, dann „In Claude eintragen“. Fertig.

- **Updates:** automatisch über die App (Menüleiste › „Nach Updates suchen …“)
- **Voraussetzung:** macOS 14 oder neuer, Apple Silicon oder Intel
- Ausführlich: [docs/installation.md](docs/installation.md)

## Was die App macht

- **Menüleisten-Symbol** mit Status, Einrichtung, Updates, Protokoll, Nur-Lese-Modus und Deinstallation
- **Hält alle macOS-Freigaben selbst**, damit sie für jeden Claude-Client gleichermaßen gelten
- **Trägt sich in Claude Code und Claude Desktop ein** (mit Sicherung der bestehenden Konfiguration)
- **Startet bei der Anmeldung** und aktualisiert sich über GitHub-Releases (Sparkle, signiert)

## Aufbau

| Bereich | Technik |
|---|---|
| Menüleisten-App, Bridge | Swift/SwiftUI (`app/`), Sparkle für Updates |
| Erinnerungen, Kalender, PDF | Swift-Helfer mit EventKit/PDFKit (`app/Helper`), 100-mal schneller als AppleScript, Serientermine korrekt |
| Mail, Notizen, Kontakte, Musik | JXA-Skripte (`src/jxa/*.js`) über `osascript` |
| Dateien, Kurzbefehle | Node (`fs`, Spotlight, `textutil`, `shortcuts`) |
| MCP-Server | TypeScript (`src/`), gebündelt mit esbuild, eingebettete Node-Laufzeit |

Details: [docs/architecture.md](docs/architecture.md).

## Entwickeln

```bash
npm install && npm run build && npm test
npm run smoke                 # lesende Tools gegen die echten Apps
scripts/package-app.sh        # App bauen → build/MacMCP.app
scripts/release.sh 0.3.0      # Release veröffentlichen (GitHub Actions baut)
```

## Konfiguration (Umgebungsvariablen, Entwicklungsmodus)

In der App: „Nur lesen“ im Menü. Im Entwicklungsmodus per Umgebungsvariable:

| Variable | Wirkung |
|---|---|
| `MAC_MCP_READONLY=1` | Nur lesende Tools registrieren |
| `MAC_MCP_MODULES=mail,notes` | Nur diese Module laden (`mail, reminders, notes, calendar, contacts, files, system`) |
| `MAC_MCP_ROOTS=~/Documents:~/Desktop` | Erlaubte Verzeichnisse für Datei-Tools (Standard: Home). `.ssh`, `.gnupg`, `.aws`, Schlüsselbund und Cookies sind immer gesperrt |
| `MAC_MCP_HELPER`, `MAC_MCP_JXA_DIR` | Pfade zu Helfer und JXA-Skripten (setzt die App) |


## Tools (48)

- **Mail:** list_email_accounts, list_email_folders, list_emails, read_email, search_emails, save_attachment, create_draft, send_email, reply_email, move_email, delete_email, create_email_folder, mark_email_read, flag_email
- **Erinnerungen:** list_reminder_lists, list_reminders, create_reminder, update_reminder, complete_reminder, delete_reminder, create_reminder_list
- **Notizen:** list_note_folders, list_notes, read_note, search_notes, create_note, update_note, delete_note
- **Kalender:** list_calendars, list_calendar_events, get_calendar_event, create_calendar_event, update_calendar_event, delete_calendar_event
- **Kontakte:** search_contacts, get_contact, create_contact, update_contact
- **Dateien:** file_list, file_read (Text, PDF, Word, RTF, Pages, HTML), file_search, file_write
- **System:** get_datetime, get_audit_log, shortcuts_list, shortcuts_run, music_now_playing, music_control

Mails werden über eine Referenz `Konto/Ordner/ID` angesprochen, die list_emails und search_emails liefern.
`list_emails` und `search_emails` filtern mit `since`/`before` nach Datum. Alle Zeitangaben kommen in lokaler Zeit mit Offset.

## Grenzen

- Mail-Suche: Standard ist der gemeinsame Posteingang; mit `folder` ohne Konto wird dieser Ordner in allen Konten durchsucht. Volltextsuche (`field: "body"`) ist langsam.
- Mail-Ordner lassen sich anlegen, aber nicht per Skript löschen (Mail lehnt das ab).
- Notizen: Bilder und Anhänge werden nicht ausgelesen, nur Text.
- `create_draft` öffnet ein Mail-Fenster. Ohne sichtbares Fenster speichert Mail keine Entwürfe zuverlässig.

## Dokumentation

- [docs/architecture.md](docs/architecture.md): Aufbau, Aufrufprotokolle, Kennungen
- [docs/installation.md](docs/installation.md): Installation für Claude Code und Claude Desktop
- [docs/permissions.md](docs/permissions.md): macOS-Freigaben und Fehlerbehebung
- [docs/security.md](docs/security.md): Sicherheitsmodell und Regeln
- [docs/adding-a-tool.md](docs/adding-a-tool.md): neues Tool hinzufügen
- [docs/roadmap.md](docs/roadmap.md): Lücken und geplante Erweiterungen
- [docs/release.md](docs/release.md): Releases, Signatur, Schlüssel
- [AGENTS.md](AGENTS.md): Hinweise für KI-Agenten

## Lizenz

MIT. Unabhängiges Projekt, nicht verbunden mit Apple, Anthropic oder anderen MCP-Anbietern.
