# Roadmap: Lücken und geplante Erweiterungen

Stand 2026-12-15, Version 0.3.0 (48 Tools). Grundlage: Vergleich mit dem Funktionsumfang verbreiteter lokaler MCP-Server (z. B. LMCP) und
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

## Stufe 2: Funktionsumfang (häufig genutzte Bereiche vergleichbarer Server)

| # | Thema | Umsetzung | Hinweise |
|---|---|---|---|
| 2.1 | **iMessage / SMS** | Lesen: `~/Library/Messages/chat.db` (SQLite, nur lesend, Text aus `attributedBody` dekodieren) über den Swift-Helfer mit SQLite3. Senden: JXA `Messages` (`send … to buddy`). Tools: `list_message_chats`, `read_messages`, `search_messages`, `send_message` (`destructive`) | Braucht **Festplattenvollzugriff** für die Host-App. Kontakte zu Telefonnummern über das Contacts-Framework zuordnen |
| 2.2 | **Tagesüberblick `daily_brief`** | Ein Aufruf liefert Termine von heute, fällige und überfällige Erinnerungen und ungelesene Mails pro Konto (nur Kopfzeilen) | Spart dem Agenten 4–5 Aufrufe |
| 2.3 | **Kontakte schneller und vollständiger** | Contacts-Framework im Helfer statt JXA (Suche heute 0,4–8 s), Gruppen: `list_contact_groups`, `add_contact_to_group` | |
| 2.4 | **Notizen** | `create_note_folder`, `move_note`, Notizen eines Kontos | |
| 2.5 | **Erinnerungen** | Wiederholung (`EKRecurrenceRule`), Ort/URL, Unteraufgaben sind über EventKit nicht verfügbar → dokumentieren | |
| 2.6 | **Dateien** | `file_move`, `file_trash` (Papierkorb über `NSWorkspace.recycle` im Helfer), `file_open` (`open`), `file_info` | Kein endgültiges Löschen |
| 2.7 | **Bildschirm** | `screenshot_capture` (`screencapture -x`), `list_windows` | Braucht Bildschirmaufnahme-Freigabe |
| 2.8 | **Office-Dateien erzeugen** | `.docx`/`.xlsx` schreiben (Bibliotheken `docx`, `exceljs`) | Lesen geht schon über `textutil` (Word). Excel-Lesen fehlt noch |

## Stufe 3: Cloud-Dienste (je eigener API-Zugang nötig)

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

- CI-taugliche Tests: JXA-Skripte syntaktisch prüfen (`osascript -l JavaScript -e` mit `run` ohne App-Zugriff ist nicht möglich →
  stattdessen `node --check` auf die Skripte)
- Versionsnummer an einer Stelle (`package.json`), vom Server und vom Doctor-Tool gelesen
- `server.ts`: `MAC_MCP_ROOTS` aus dem übergebenen `env` statt aus `process.env` lesen (für Tests)
