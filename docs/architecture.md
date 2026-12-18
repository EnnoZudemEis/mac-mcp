# Architektur

```
Claude Code / Claude Desktop
   │ stdio (JSON-RPC)
   ▼
MacMCP.app/Contents/MacOS/mac-mcp-bridge        startet die App bei Bedarf, greift selbst auf nichts zu
   │ Unix-Socket ~/Library/Application Support/MacMCP/mcp.sock   (Ordner 0700, Socket 0600)
   ▼
MacMCP.app (Menüleiste, Start bei Anmeldung)    ServerHost.swift
   └─ pro Verbindung ein Kindprozess:
      Contents/Resources/runtime/node Contents/Resources/server/server.mjs
        ├── runJxa()    → osascript → server/jxa/<app>.js   → Mail, Notizen, Kontakte, Musik
        ├── runHelper() → Contents/MacOS/mac-mcp-helper     → EventKit (Erinnerungen, Kalender), PDFKit
        └── Node direkt → fs, mdfind, textutil, shortcuts
```

## Warum App + Bridge?

macOS ordnet Freigaben dem **verantwortlichen Prozess** zu. Startet Claude den Server direkt, braucht Claude die
Freigaben, im Terminal das Terminal, in VS Code VS Code. Hier ist der Server ein Kindprozess von MacMCP.app.
Damit gelten die Freigaben einmal für „Mac MCP“, egal welcher Client fragt. Getestet: Ein von der App gestarteter
Node-Prozess erhält über den EventKit-Helfer Kalenderzugriff, obwohl das Terminal keinen hat.

## Bestandteile

| Teil | Ort | Aufgabe |
|---|---|---|
| Menüleisten-App | `app/MacMCP/` (SwiftUI, Sparkle) | Socket-Server, Freigaben-Assistent, Clients eintragen, Updates, Login-Item, Deinstallation |
| Bridge | `app/Bridge/main.swift` | stdio ↔ Socket; startet die App mit `open -g`, wenn der Socket fehlt (wartet bis zu 15 s) |
| Helfer | `app/Helper/main.swift` | EventKit und PDFKit, Aufruf `mac-mcp-helper <bereich.aktion> '<json>'` |
| MCP-Server | `src/` (TypeScript) → `build/server/server.mjs` (esbuild) | Tool-Definitionen und -Logik |
| Tool-Kosten | `scripts/tool-costs.ts` → `build/server/tool-costs.json` (bei `npm run bundle`) | Größe der Tool-Definitionen je Bereich (≈ Token), angezeigt bei den Tool-Profilen |
| JXA-Skripte | `src/jxa/*.js` | Mail, Notizen, Kontakte, Musik |
| Node-Laufzeit | `build/runtime/node` (Universal, aus `scripts/fetch-node.sh`) | eingebettet, Nutzer brauchen kein Node |

### App-Dateien

| Datei | Inhalt |
|---|---|
| `MacMCPApp.swift` | `MenuBarExtra` (Menü), Einrichtungsfenster, automatisches Öffnen beim ersten Start |
| `AppState.swift` | zentraler Zustand, Start/Stopp, Login-Item (`SMAppService`), Deinstallation, Sparkle-Controller |
| `ServerHost.swift` | Socket annehmen, Node-Prozess pro Verbindung, Bytes durchreichen, Protokoll `~/Library/Logs/MacMCP/server.log` (Rotation bei 5 MB) |
| `LiveModel.swift`, `LiveWindows.swift`, `LiveSettingsView.swift` | Live-Ansichten: gemeinsamer Ereignis-Feed, ein `NSPanel` pro Ansicht (Ebene Normal/Vordergrund/Schreibtisch, Vollbild, Deckkraft, Klickdurchlässigkeit, Position per Autosave, `worksWhenModal`), Bildrate 15 fps im Leerlauf, bis 120 fps bei Aktivität, kein Zeichnen bei verdecktem Fenster |
| `OrbitView.swift`, `NotchView.swift`, `TimelapseView.swift`, `NetworkView.swift` | Die vier Ansichten (SwiftUI `Canvas` + `TimelineView`); Zeitraffer-Export als MP4 über `AVAssetWriter` |
| `LiveSnapshot.swift` | Entwicklerhilfe: `MacMCP --render-live <ordner>` zeichnet alle Ansichten mit erfundenen Beispieldaten als PNG und einen 3-s-Export als MP4, ohne Server oder Sockets zu starten |
| `PermissionFix.swift` | Ordnet Ereignisse mit `error: "permission"` der fehlenden Freigabe zu; Mitteilung mit „Freigabe öffnen“, Menüeintrag und „Beheben“ im Aktivitätsprotokoll |
| `PrivacyView.swift` | Pause und Privatmodus; schreibt `policy.json` für den Server (`src/lib/policy.ts`) |
| `EventServer.swift`, `ActivityView.swift` | Ereignis-Socket `events.sock`: nimmt pro Tool-Aufruf eine Metadaten-Zeile an (`src/lib/events.ts`), hält die letzten 2000 im Speicher (Aktivitätsprotokoll, Live-Ansichten) und schreibt Tagesdateien `~/Library/Logs/MacMCP/events-YYYY-MM-DD.jsonl` (0600, 30 Tage) |
| `ConfirmServer.swift` | Bestätigungs-Socket `confirm.sock`: Dialog vor destruktiven Aktionen (Erlauben / Ablehnen / Immer erlauben, 2 Minuten Zeitlimit, ein Dialog gleichzeitig) |
| `Permissions.swift` | Status und Abfrage: EventKit, `CNContactStore`, Automation über `AEDeterminePermissionToAutomateTarget` |
| `ClientSetup.swift` | Eintrag in Claude Code (`claude`-CLI, sonst `~/.claude.json`), Claude Desktop, Cursor (`~/.cursor/mcp.json`), VS Code (`…/Code/User/mcp.json`, Schlüssel `servers`), Windsurf (`~/.codeium/windsurf/mcp_config.json`), Zed (`~/.config/zed/settings.json`, `context_servers`; nur reines JSON), LM Studio (`~/.lmstudio/mcp.json`) und Codex (`~/.codex/config.toml`, nur der eigene Abschnitt), mit Tagessicherung; geprüft durch `scripts/check-client-setup.sh` |
| `Settings.swift` | Nur-Lese-Modus → `MAC_MCP_READONLY=1` für neue Sitzungen; Schreibrechte pro Bereich/Kalender/Liste; Nachfragen vor destruktiven Aktionen, „Immer erlauben“-Liste |
| `OAuth.swift` | Browser-Anmeldung (PKCE, localhost-Rückkehr), Tokens im Schlüsselbund, Erneuerung, `token.sock` für den Server |
| `HttpHost.swift` | Optionaler HTTP-Zugang: dauerhafter Server-Prozess mit `MAC_MCP_HTTP_PORT`/`MAC_MCP_HTTP_TOKEN`, Token im Schlüsselbund |
| `ModulesView.swift` | Einstellungen › Bereiche: Tool-Profil (`MAC_MCP_MODULES`, „system“ immer dabei) |
| `WriteAccessView.swift` | Einstellungen › Schreibrechte: Bereiche sperren, Kalender und Erinnerungslisten auswählen |
| `SetupView.swift` | Einrichtungsfenster |

## Server-Aufrufprotokolle

**JXA:** `osascript -l JavaScript <jxa-dir>/<modul>.js '{"action":"…","args":{…}}'`
Jedes Skript hat `function run(argv)` mit einem Handler-Objekt `H`. Ergebnis als JSON auf stdout, Fehler per `throw`.
`mapOsascriptError()` übersetzt bekannte Codes (z. B. -1743 = Automation-Freigabe fehlt).

**Helfer:** `mac-mcp-helper <bereich.aktion> '<json>'` → JSON auf stdout. Bei Fehlern `{"error":"…"}` auf stderr und Exit-Code 1.
Bereiche: `reminders.*`, `calendar.*` (inkl. Wiederholungen), `contacts.*`, `messages.*` (chat.db nur lesend), `photos.*` (PhotoKit), `safari.*` (History.db, Bookmarks.plist, nur lesend), `voicememos.*`/`speech.*` (Sprachmemos, Transkription auf dem Gerät), `maps.*` (MapKit, Anfragen an Apple), `semantic.*` (Suchindex, NaturalLanguage), `calls.*`, `windows.*` (Bedienungshilfen), `chromium.*`, `firefox.*`, `thunderbird.*` (lesen gesperrte Datenbanken über eine private Kopie, `withSnapshot`),
`files.pdf_text` (mit Texterkennung über Vision)/`files.ocr_image`/`files.trash`, `system.windows`/`system.screen_access`.

**Bestätigung:** Vor `destructive`-Tools beschreibt `describeAction()` (`src/lib/confirm.ts`) die Aktion (Empfänger, Betreff, Textvorschau,
bei Löschungen der nachgeschlagene Titel) und schickt sie als JSON-Zeile `{tool, title, details}` an `MAC_MCP_CONFIRM_SOCKET`.
Antwort: `{decision: allow | deny | timeout}`. Ist der Socket nicht erreichbar, wird abgelehnt. Ohne die Variable
(Entwicklung) gibt es keine Rückfrage. Harmlose Varianten fragen nicht (Antwort nur öffnen, Datei anhängen, Notiz ergänzen).

**Umgebungsvariablen, die die App setzt:** `MAC_MCP_HELPER`, `MAC_MCP_JXA_DIR`, `PATH`, `MAC_MCP_CONFIRM_SOCKET`, `MAC_MCP_EVENTS_SOCKET` (wenn das Aktivitätsprotokoll an ist), `MAC_MCP_POLICY_FILE` (Pause, Privatmodus; `src/lib/policy.ts`), `MAC_MCP_AI=1` (Apple Intelligence verfügbar), ggf. `MAC_MCP_READONLY`, `MAC_MCP_MODULES`, `MAC_MCP_READONLY_MODULES`, `MAC_MCP_WRITE_CALENDARS`, `MAC_MCP_WRITE_REMINDER_LISTS` und `MAC_MCP_AUTOLAUNCH=0`.

**Querschnitt in `defineTool`:** Nur-Lese-Filter (global und pro Modul), Parameter `preview` und Bestätigungsdialog für `destructive`, Umkehr-Anweisung (`undoFor`, Ergebnisfeld `undo_id`), Fehler → `isError`, Änderungsprotokoll für `write`/`destructive`,
Rahmung `<untrusted_content>` für Tools mit `untrusted: true`. `runJxa` ergänzt `_launch` und rechnet Zeitstempel in lokale Zeit um.

Direktes Lesen von App-Datenbanken (SQLite) ist bewusst ausgeschlossen, außer künftig iMessage (siehe roadmap.md).

## Kennungen

| Objekt | Kennung | Quelle |
|---|---|---|
| Mail | `ref` = `Konto/Ordner/ID` (Teile URI-kodiert) | `list_emails`, `search_emails`. Ändert sich nach dem Verschieben |
| Erinnerung | `calendarItemIdentifier` (UUID) | EventKit |
| Termin | `eventIdentifier`, bei Serien zusätzlich `occurrence_start` | EventKit |
| Notiz | `x-coredata://…/ICNote/pNNN` | Notes |
| Kontakt | `UUID:ABPerson` | Contacts |

## Signatur und Updates

- Alle Teile werden mit demselben Zertifikat signiert (Hardened Runtime). Die Designated Requirement lautet
  `identifier "io.github.ennozudemeis.macmcp" and certificate leaf = H"cf58be…"`. Sie bleibt über Updates gleich, deshalb bleiben die Freigaben erhalten.
- Ohne Apple-Team-ID braucht die App `disable-library-validation`, sonst lädt sie Sparkle.framework nicht.
  Node braucht zusätzlich `allow-jit`.
- Sparkle prüft Updates mit EdDSA (`SUPublicEDKey` in `Info.plist`). Feed: `releases/latest/download/appcast.xml`.

## Dateistruktur

```
app/Package.swift          SwiftPM: MacMCP, mac-mcp-helper, mac-mcp-bridge (+ Sparkle)
app/MacMCP/                App-Quellen, Info.plist (Vorlage), Entitlements, AppIcon.icns
app/Helper/ app/Bridge/    Kommandozeilen-Werkzeuge
app/*.entitlements         Entitlements für node und Helfer
src/                       MCP-Server (TypeScript)
scripts/                   package-app, fetch-node, release, install, Zertifikat, smoke
.github/workflows/         ci.yml (Tests), release.yml + build-app.yml (nur Notfallweg, Releases werden lokal gebaut)
test/                      vitest
```

## Übersetzung der App

Die Oberfläche der Menüleisten-App gibt es auf Deutsch (Quellsprache) und Englisch; macOS wählt nach den Spracheinstellungen
(auch pro App unter Systemeinstellungen › Allgemein › Sprache & Region › Apps).

- `app/MacMCP/Localizable.xcstrings`: String-Katalog, Schlüssel = deutscher Text. `scripts/package-app.sh` kompiliert ihn mit
  `xcstringstool` nach `Contents/Resources/en.lproj/Localizable.strings`.
- `app/MacMCP/en.lproj/InfoPlist.strings`: englische Texte der macOS-Freigabedialoge.
- `scripts/l10n-sync.sh` zieht alle Texte aus dem Compiler (`-emit-localized-strings`) und trägt die Übersetzungen aus
  `scripts/l10n-en.py` ein; die Ausgabe listet fehlende.
- Nicht übersetzt: Texte vom Server (Titel und Details im Bestätigungsdialog, Fehlermeldungen, Tool-Beschreibungen).

