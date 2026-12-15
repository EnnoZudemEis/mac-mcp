# mac-mcp

Lokaler MCP-Server für macOS. Gibt Claude (oder anderen MCP-Clients) Zugriff auf
Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Dateien, Kurzbefehle und Musik.
Alles läuft lokal, ohne Cloud-Dienst dazwischen.

## Aufbau

| Bereich | Technik | Warum |
|---|---|---|
| Erinnerungen, Kalender | Swift-Helfer mit EventKit (`native/helper.swift`) | AppleScript braucht hier bis zu 50 s, EventKit unter 0,5 s; Serientermine werden korrekt aufgelöst |
| PDF-Text | Swift-Helfer mit PDFKit | |
| Mail, Notizen, Kontakte, Musik | JXA-Skripte (`src/jxa/*.js`) über `osascript` | einzige offizielle Schnittstelle zu diesen Apps |
| Dateien | Node `fs`, Spotlight (`mdfind`), `textutil` | |
| Kurzbefehle | `shortcuts`-CLI | |

Argumente gehen immer als JSON über argv an Skripte/Helfer, nie per String-Verkettung in den Code.

## Einrichten

```bash
npm install
npm run build          # TypeScript + JXA kopieren + Swift-Helfer kompilieren
npm test               # Unit-Tests
npm run smoke          # lesende Tools gegen die echten Apps
claude mcp add -s user mac-mcp -- node "$PWD/dist/index.js"
```

Details, Claude Desktop und Aktualisieren: [docs/installation.md](docs/installation.md).
Freigaben (Kalender, Automation …): [docs/permissions.md](docs/permissions.md).

## Konfiguration (Umgebungsvariablen)

| Variable | Wirkung |
|---|---|
| `MAC_MCP_READONLY=1` | Nur lesende Tools registrieren |
| `MAC_MCP_MODULES=mail,notes` | Nur diese Module laden (`mail, reminders, notes, calendar, contacts, files, system`) |
| `MAC_MCP_ROOTS=~/Documents:~/Desktop` | Erlaubte Verzeichnisse für Datei-Tools (Standard: Home). `.ssh`, `.gnupg`, `.aws`, Schlüsselbund und Cookies sind immer gesperrt |
| `MAC_MCP_HELPER` | Pfad zu einem anderen Helfer-Binary |

Beispiel: `claude mcp add -s user -e MAC_MCP_READONLY=1 mac-mcp -- node "$PWD/dist/index.js"`

## Tools (44)

- **Mail:** list_email_accounts, list_email_folders, list_emails, read_email, search_emails, create_draft, send_email, reply_email, move_email, mark_email_read, flag_email
- **Erinnerungen:** list_reminder_lists, list_reminders, create_reminder, update_reminder, complete_reminder, delete_reminder, create_reminder_list
- **Notizen:** list_note_folders, list_notes, read_note, search_notes, create_note, update_note, delete_note
- **Kalender:** list_calendars, list_calendar_events, get_calendar_event, create_calendar_event, update_calendar_event, delete_calendar_event
- **Kontakte:** search_contacts, get_contact, create_contact, update_contact
- **Dateien:** file_list, file_read (Text, PDF, Word, RTF, Pages, HTML), file_search, file_write
- **System:** get_datetime, shortcuts_list, shortcuts_run, music_now_playing, music_control

Mails werden über eine Referenz `Konto/Ordner/ID` angesprochen, die list_emails und search_emails liefern.

## Grenzen

- Mail-Suche läuft pro Ordner (Standard: Posteingang); Volltextsuche (`field: "body"`) ist langsam.
- Notizen: Bilder und Anhänge werden nicht ausgelesen, nur Text.
- `create_draft` öffnet ein Mail-Fenster. Ohne sichtbares Fenster speichert Mail keine Entwürfe zuverlässig.

## Dokumentation

- [docs/architecture.md](docs/architecture.md): Aufbau, Aufrufprotokolle, Kennungen
- [docs/installation.md](docs/installation.md): Installation für Claude Code und Claude Desktop
- [docs/permissions.md](docs/permissions.md): macOS-Freigaben und Fehlerbehebung
- [docs/security.md](docs/security.md): Sicherheitsmodell und Regeln
- [docs/adding-a-tool.md](docs/adding-a-tool.md): neues Tool hinzufügen
- [docs/roadmap.md](docs/roadmap.md): Lücken und geplante Erweiterungen
- [AGENTS.md](AGENTS.md): Hinweise für KI-Agenten
