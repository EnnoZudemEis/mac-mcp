# Mac MCP

Lokaler MCP-Server für macOS als Menüleisten-App. Gibt Claude (Claude Code, Claude Desktop oder andere MCP-Clients)
Zugriff auf Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Fotos, Dateien, Kurzbefehle und Musik.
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

- **Pause und Privatmodus:** Zugriff für 15 Min. bis „morgen früh“ anhalten; Mailordner, Notizordner, Ordner und Kontakte ausschließen, die Claude nie sehen soll (wirkt sofort)
- **Fehlende Freigabe mit einem Klick beheben:** Blockiert macOS einen Zugriff, meldet die App das mit dem Knopf „Freigabe öffnen“
- **Tastenkürzel:** ⌥⌘M öffnet die Aktivität, ⌃⌥⌘M löst den Not-Aus aus (abschaltbar)
- **Live-Ansichten:** Notch-Kapsel, Orbit, Zeitraffer (als Video exportierbar) und Netz zeigen die Datenströme in Echtzeit,
  jede als eigenes Fenster, auch als Schreibtisch-Hintergrund oder im Vollbild auf einem Zweitbildschirm; Bestätigungen lassen sich dort direkt beantworten
- **Aktivitätsprotokoll:** jeder Tool-Aufruf mit Client, Dauer und Anzahl (nur Metadaten), Grundlage der Live-Ansichten
- **Menüleisten-Symbol** mit Status, Einrichtung, Updates, Protokoll, Nur-Lese-Modus und Deinstallation
  (Symbol verdeckt? App erneut öffnen, dann erscheint ein Fenster mit allen Einträgen)
- **Hält alle macOS-Freigaben selbst**, damit sie für jeden Claude-Client gleichermaßen gelten
- **Trägt sich in Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Zed, LM Studio und Codex ein** (mit Sicherung der bestehenden Konfiguration; Zed-Einstellungen mit Kommentaren werden nicht umgeschrieben, dafür gibt es „Konfiguration kopieren“)
- **Startet bei der Anmeldung** und aktualisiert sich über GitHub-Releases (Sparkle, signiert)

## Aufbau

| Bereich | Technik |
|---|---|
| Menüleisten-App, Bridge | Swift/SwiftUI (`app/`), Sparkle für Updates |
| Erinnerungen, Kalender, Kontakte, Fotos, iMessage, PDF, Texterkennung, Fenster | Swift-Helfer (`app/Helper`): EventKit, Contacts, PhotoKit, SQLite (nur lesend), PDFKit, Vision (Texterkennung), CoreGraphics – bis 100-mal schneller als AppleScript |
| Mail, Notizen, Kontaktdetails, iMessage senden, Musik | JXA-Skripte (`src/jxa/*.js`) über `osascript` |
| Dateien, Office, Screenshots, Kurzbefehle | Node (`fs`, Spotlight, `textutil`, `docx`, `read/write-excel-file`, `screencapture`, `shortcuts`) |
| MCP-Server | TypeScript (`src/`), gebündelt mit esbuild, eingebettete Node-Laufzeit |

Details: [docs/architecture.md](docs/architecture.md).

## Entwickeln

```bash
npm install && npm run build && npm test
npm run smoke                 # lesende Tools gegen die echten Apps
scripts/package-app.sh        # App bauen → build/MacMCP.app
scripts/release.sh 0.6.0      # Release lokal bauen und auf GitHub hochladen (docs/release.md)
```

## Konfiguration (Umgebungsvariablen, Entwicklungsmodus)

In der App: „Nur lesen“ und „Not-Aus“ im Menü; unter Einstellungen das Tool-Profil (welche Bereiche geladen werden, z. B. „Büro“ oder „Minimal“)
sowie Schreibrechte pro Bereich, Kalender und Erinnerungsliste.
Im Entwicklungsmodus per Umgebungsvariable:

| Variable | Wirkung |
|---|---|
| `MAC_MCP_READONLY=1` | Nur lesende Tools registrieren |
| `MAC_MCP_READONLY_MODULES=mail,files` | In diesen Modulen nur lesende Tools registrieren |
| `MAC_MCP_WRITE_CALENDARS`, `MAC_MCP_WRITE_REMINDER_LISTS` | Kommagetrennte Kalender- bzw. Listen-IDs, in denen geschrieben werden darf (fehlt = alle) |
| `MAC_MCP_RATE_LIMIT_WRITE=200/10`, `MAC_MCP_RATE_LIMIT_DESTRUCTIVE=30/10` | Höchstens so viele schreibende bzw. destruktive Aktionen pro Sitzung in so vielen Minuten (`0` = aus) |
| `MAC_MCP_MAX_OUTPUT=150000` | Längere Tool-Ergebnisse werden gekürzt (Zeichen), mit Hinweis zum Filtern |
| `MAC_MCP_HTTP_PORT=47300`, `MAC_MCP_HTTP_TOKEN=…` | Statt stdio Streamable HTTP auf `127.0.0.1:<port>/mcp` mit Bearer-Token (mind. 24 Zeichen). In der App: Einstellungen › HTTP-Zugang |
| `MAC_MCP_MODULES=mail,notes` | Nur diese Module laden (`brief, mail, messages, reminders, notes, calendar, contacts, files, office, photos, safari, chrome, firefox, thunderbird, maps, screen, search, system, voice`, dazu ausdrücklich `weather`) |
| `MAC_MCP_ROOTS=~/Documents:~/Desktop` | Erlaubte Verzeichnisse für Datei-Tools (Standard: Home). `.ssh`, `.gnupg`, `.aws`, Schlüsselbund und Cookies sind immer gesperrt |
| `MAC_MCP_OBSIDIAN_VAULTS` | Zusätzliche Obsidian- bzw. Markdown-Vaults (durch `:` getrennt), falls sie nicht in Obsidians eigener Liste stehen |
| `MAC_MCP_AI` | `1` = Apple Intelligence ist verfügbar, die ai_*-Tools werden angeboten; setzt die App |
| `MAC_MCP_POLICY_FILE` | JSON-Datei für Pause und Privatmodus (`paused_until`, `exclude`), wird bei jedem Aufruf gelesen; setzt die App |
| `MAC_MCP_EVENTS_SOCKET` | Socket der App für das Aktivitätsprotokoll (nur Metadaten pro Aufruf, keine Inhalte); setzt die App |
| `MAC_MCP_HELPER`, `MAC_MCP_JXA_DIR` | Pfade zu Helfer und JXA-Skripten (setzt die App) |
| `MAC_MCP_COCKPIT_CLI` | Pfad zur Cockpit-CLI `cockpit-time` (Standard: `~/Library/Application Support/Die Partner - Cockpit/bin/cockpit-time`); ohne diese Datei wird der Bereich nie geladen |


## Tools (132; mit Wetter +1, mit Todoist +4, mit Notion +3)

- **Überblick:** daily_brief (Termine, fällige/überfällige Erinnerungen, ungelesene Mails und iMessages, verpasste Anrufe, mit Bereich Karten „wann muss ich los?“), weekly_brief (Woche mit belegter und freier Zeit, Erinnerungen; Rückblick mit week=last)
- **Mail:** list_email_accounts, list_email_folders, list_emails, read_email, search_emails, get_email_thread, save_attachment, create_draft, send_email, reply_email, forward_email, move_email, delete_email, create_email_folder, mark_email_read, flag_email, list_mail_rules, create_mail_rule, delete_mail_rule (Regeln: verschieben, kopieren, markieren; kein Weiterleiten)
- **Thunderbird:** thunderbird_list_accounts, thunderbird_list_folders, thunderbird_list_emails, thunderbird_search_emails, thunderbird_read_email, thunderbird_search_contacts, thunderbird_list_calendars, thunderbird_list_events, thunderbird_list_tasks, thunderbird_compose (öffnet nur das Fenster, senden tut der Nutzer). Mails kommen aus dem Suchindex oder direkt aus den Postfachdateien (`source`)
- **iMessage/SMS:** list_message_chats, read_messages, search_messages, send_message, get_message_attachment (Bilder direkt an Claude), save_message_attachment, list_calls (Anrufliste, verpasste Anrufe)
- **Erinnerungen:** list_reminder_lists, list_reminders, create_reminder, update_reminder, complete_reminder, delete_reminder, create_reminder_list (Wiederholungen über `repeat`)
- **Notizen:** list_note_folders, list_notes, read_note, search_notes, create_note, update_note, delete_note, create_note_folder, move_note
- **Obsidian:** obsidian_list_vaults, obsidian_search (Text, Tag, Ordner), obsidian_read (Frontmatter, Tags, Links, Rückverweise, Daily Note), obsidian_create_note, obsidian_append (auch an die Daily Note)
- **Things 3:** things_overview, things_list (Heute, Eingang, Geplant … oder Projekt/Bereich/Tag), things_search, things_get_todo, things_add_todo, things_update_todo, things_complete_todo, things_delete_todo
- **OmniFocus** (Pro-Lizenz nötig): omnifocus_overview, omnifocus_list (Eingang, markiert, fällig, Projekt, Tag), omnifocus_search, omnifocus_get_task, omnifocus_add_task, omnifocus_update_task, omnifocus_complete_task, omnifocus_delete_task
- **Bear:** bear_search (Text, Tag), bear_read, bear_tags (lesend aus der Datenbank, Festplattenvollzugriff), bear_create_note, bear_append (über Bears URL-Schema, im Hintergrund)
- **Die Partner - Cockpit** (Zeiterfassung des Agentur-Widgets; erscheint nur, wenn das Cockpit auf dem Mac installiert ist): cockpit_time_status, cockpit_list_projects, cockpit_time_report, cockpit_time_start, cockpit_time_stop, cockpit_time_comment, cockpit_create_project, cockpit_create_task, cockpit_add_entry
- **Outlook für Mac** (nur klassisches Outlook, ohne Anmeldung): outlook_list_folders, outlook_list_emails, outlook_search_emails, outlook_read_email, outlook_list_events, outlook_create_draft (öffnet einen Entwurf, sendet nichts)
- **Apple Intelligence** (macOS 26, auf dem Gerät): ai_status, ai_summarize (Mail, mehrere Mails, Notiz, Datei oder Text; kurz, Stichpunkte oder nur Aufgaben), ai_classify (Einordnung in vorgegebene Kategorien)
- **Kalender:** list_calendars, list_calendar_events, get_calendar_event (Teilnehmer mit Zusage-Status, Meeting-Link), join_next_meeting (Zoom/Teams/Meet/Webex des laufenden oder nächsten Termins öffnen), find_free_time (freie Zeitfenster), create_calendar_event, update_calendar_event, delete_calendar_event (Serientermine über `repeat`)
- **Kontakte:** search_contacts, get_contact, create_contact, update_contact, list_contact_groups, create_contact_group, add_contact_to_group
- **Dateien:** file_list, file_read (Text, PDF mit Seitenbereich, Word, Excel, RTF, Pages, HTML; Texterkennung für Bilder und gescannte PDFs, auf dem Gerät), file_search, file_write, file_info, file_create_folder, file_move, file_copy, file_trash, file_open
- **Office:** word_create, word_append, excel_create, excel_read, excel_write_cell, ppt_read, ppt_create, iwork_read, iwork_export, iwork_replace_text (file_read liest auch .pptx, .numbers, .key)
- **Sprachmemos:** list_voice_memos, transcribe_voice_memo, transcribe_audio (Spracherkennung auf dem Gerät)
- **Karten:** maps_search (Orte, Geschäfte, Adressen, auch in der Nähe), maps_route (Auto, zu Fuß, Fahrrad, ÖPNV; zuhause/arbeit aus der eigenen Kontaktkarte). Suchbegriffe, Start und Ziel gehen wie bei der Karten-App an Apple
- **Microsoft 365, Google, Slack (nach „Verbinden“ in der App):** m365_list_emails, m365_search_emails, m365_read_email, m365_create_draft, m365_send_email, m365_list_events, m365_create_event, onedrive_search, onedrive_read_file, teams_list_chats, teams_read_chat; gmail_search, gmail_read, gmail_create_draft, gmail_send, gcal_list_events, gcal_create_event, gdrive_search, gdrive_read_file; slack_list_channels, slack_read_channel, slack_search, slack_send_message. Einrichtung für Herausgeber: docs/cloud-setup.md; ohne Cloud-Anmeldung (Apple Mail, Thunderbird, Drive-/OneDrive-App): docs/cloud-alternatives.md
- **Cloud (nur mit Token, in der App unter Cloud-Dienste):** Todoist (todoist_list_tasks, todoist_list_projects, todoist_create_task, todoist_complete_task), Notion (notion_search, notion_read_page, notion_create_page)
- **Wetter (standardmäßig aus):** get_weather über Open-Meteo, der einzige Dienst außerhalb von Apple; in der App unter Bereiche einschalten
- **Semantische Suche:** semantic_search (nach Bedeutung in Notizen, Mails, iMessages), semantic_index_update, semantic_index_status. Vektoren auf dem Gerät (NaturalLanguage), Index lokal
- **Chrome, Edge, Brave, Vivaldi, Arc (nur lesend):** chrome_list_tabs, chrome_history, chrome_bookmarks, chrome_list_profiles (Parameter browser)
- **Firefox (nur lesend):** firefox_list_tabs (auch letzte Sitzung), firefox_history, firefox_bookmarks
- **Safari (nur lesend):** safari_list_tabs, safari_history, safari_bookmarks, safari_reading_list
- **Fotos:** list_photo_albums, search_photos (Zeitraum, Album, Favoriten, Typ, Ort), get_photo (Bild geht direkt an Claude), export_photo
- **Bildschirm:** list_windows, screenshot_capture (Bild geht direkt an Claude), window_focus, window_set_frame (Hälften, maximieren, Position)
- **System:** get_datetime, get_system_status (Akku, WLAN, Lautstärke, Dunkelmodus, Fokus/„Nicht stören“, Speicher), system_set, show_notification, clipboard_read, clipboard_write, get_audit_log, undo_action, mac_mcp_doctor (fehlende Freigaben und Einstellungen), shortcuts_list, shortcuts_view, shortcuts_run, music_now_playing, music_control, music_search_library, music_list_playlists, music_add_to_playlist

Im Notfall stoppt „Not-Aus“ im Menü sofort alle Schreibzugriffe.
Vor Senden, Löschen, Überschreiben und Kurzbefehlen fragt Mac MCP in einem eigenen Dialog nach (abschaltbar im Menü, siehe docs/security.md).
Viele Änderungen lassen sich mit `undo_action` zurücknehmen (verschobene Dateien, Mails und Notizen, Papierkorb, gelesen/Fähnchen/erledigt, gerade angelegte Termine, Erinnerungen und Notizen).
Empfänger dürfen auch Namen aus den Kontakten sein („an Anna“): Eindeutige Namen werden zur Adresse bzw. Mobilnummer aufgelöst, bei mehreren Treffern fragt Claude nach. Dialog und Testlauf zeigen die aufgelöste Adresse.
Jedes destruktive Tool kennt `preview: true`: Dann beschreibt es nur, was passieren würde (Empfänger, Ziel, Inhalt), und führt nichts aus.

Mails werden über eine Referenz `Konto/Ordner/ID` angesprochen, die list_emails und search_emails liefern.
`list_emails` und `search_emails` filtern mit `since`/`before` nach Datum. Alle Zeitangaben kommen in lokaler Zeit mit Offset.

## Prompts und Resources

Vorgefertigte Abläufe, die MCP-Clients als Befehle anbieten (in Claude Code z. B. `/mcp__mac-mcp__morning_briefing`).
Sie beschreiben nur den Ablauf; gesendet oder gelöscht wird weiterhin nur nach Bestätigung.

- **morning_briefing:** Tagesstart mit Prioritäten und freien Zeitfenstern
- **triage_inbox:** ungelesene Mails einordnen, Antworten vorschlagen
- **schedule_meeting:** freie Termine finden, Terminanfrage als Entwurf
- **summarize_thread:** Mail-Verlauf zusammenfassen, offene Punkte
- **weekly_review:** Wochenrückblick und Ausblick
- **track_time_for_task:** im Cockpit die Zeit für die aktuelle Aufgabe starten (nur mit installiertem Cockpit)

Resources zum Anhängen: `mac://today` (Tagesüberblick), `mac://audit-log` (letzte Änderungen).

## Grenzen

- Mail-Suche: Standard ist der gemeinsame Posteingang; mit `folder` ohne Konto wird dieser Ordner in allen Konten durchsucht. Volltextsuche (`field: "body"`) ist langsam.
- Mail-Ordner lassen sich anlegen, aber nicht per Skript löschen (Mail lehnt das ab).
- iMessage lesen braucht Festplattenvollzugriff, Screenshots die Bildschirmaufnahme-Freigabe (beides optional, im Einrichtungsfenster).
- Unteraufgaben und Orts-Erinnerungen bietet Apples Schnittstelle für Erinnerungen nicht an.
- Kontakt-Notizen lassen sich lesen und schreiben (über JXA), die schnelle Suche durchsucht sie aber nicht.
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
