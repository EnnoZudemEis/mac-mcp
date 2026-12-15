# Architektur

```
MCP-Client (Claude Code / Claude Desktop)
        │ stdio (JSON-RPC)
        ▼
dist/index.js ── server.ts ── tools/*.ts ──┬── runJxa()   → osascript → jxa/<app>.js → Mail, Notizen, Kontakte, Musik
                                            ├── runHelper() → bin/mac-mcp-helper     → EventKit (Erinnerungen, Kalender), PDFKit
                                            └── Node direkt → fs, mdfind, textutil, shortcuts
```

## Drei Wege zu den Daten

| Weg | Wofür | Warum |
|---|---|---|
| **JXA** (JavaScript for Automation über `osascript`) | Mail, Notizen, Kontakte, Musik | Für Mail und Notizen gibt es keine andere offizielle Schnittstelle |
| **Swift-Helfer** (`native/helper.swift`) | Erinnerungen, Kalender, PDF | Gemessen: offene Erinnerungen über AppleScript 47 s, über EventKit 0,1 s. EventKit löst Serientermine auf, AppleScript nicht |
| **Node** | Dateien, Spotlight, Kurzbefehle, Uhrzeit | Kein App-Umweg nötig |

Direktes Lesen der App-Datenbanken (SQLite) ist bewusst ausgeschlossen. Es ist fragil zwischen macOS-Versionen
und braucht Festplattenvollzugriff. Ausnahme in Zukunft: iMessage (`chat.db`), siehe roadmap.md.

## Aufrufprotokoll

**JXA:** `osascript -l JavaScript dist/jxa/<modul>.js '{"action":"…","args":{…}}'`
Jedes Skript hat `function run(argv)` mit einem Handler-Objekt `H`. Es gibt `JSON.stringify(result)` auf stdout aus.
Fehler werden als `throw new Error("…")` geworfen. osascript schreibt sie nach stderr, `mapOsascriptError()` macht daraus
eine lesbare Meldung und übersetzt bekannte Codes (z. B. -1743 = Automation-Freigabe fehlt).

**Helfer:** `mac-mcp-helper <bereich.aktion> '<json>'` → JSON auf stdout, bei Fehlern `{"error":"…"}` auf stderr und Exit-Code 1.
Bereiche: `reminders.*`, `calendar.*`, `files.pdf_text`.

## Kennungen

| Objekt | Kennung | Quelle |
|---|---|---|
| Mail | `ref` = `Konto/Ordner/ID` (Teile URI-kodiert) | `list_emails`, `search_emails`. Nach dem Verschieben ändert sich die ref |
| Erinnerung | `calendarItemIdentifier` (UUID) | EventKit |
| Termin | `eventIdentifier`, bei Serien zusätzlich `occurrence_start` | EventKit |
| Notiz | `x-coredata://…/ICNote/pNNN` | Notes |
| Kontakt | `UUID:ABPerson` | Contacts |

## Registrierung und Filter

`createServer(env)` liest:
- `MAC_MCP_READONLY=1`: nur Tools mit `kind: "read"`
- `MAC_MCP_MODULES=mail,notes,…`: nur diese Module
- `MAC_MCP_ROOTS`: erlaubte Verzeichnisse für Datei-Tools (wird in `paths.ts` gelesen)

`defineTool()` setzt die MCP-Annotationen (`readOnlyHint`, `destructiveHint`) und fängt alle Fehler ab.
Fehler kommen als `isError: true` zurück, der Server stürzt nicht ab.

## Dateistruktur

```
native/helper.swift     Swift-Helfer (EventKit, PDFKit)
src/index.ts            stdio-Einstieg
src/server.ts           createServer()
src/lib/                jxa.ts, helper.ts, paths.ts, tool.ts
src/tools/              mail, reminders, notes, calendar, contacts, files, system
src/jxa/                mail.js, notes.js, contacts.js, music.js
scripts/smoke.mjs       End-to-End-Test gegen echte Apps
test/                   vitest
```
