# AGENTS.md: Hinweise für KI-Agenten in diesem Repository

## Projekt

**Mac MCP** ist ein lokaler MCP-Server für macOS, ausgeliefert als Menüleisten-App (MacMCP.app). Er gibt MCP-Clients wie Claude Code oder Claude Desktop
Zugriff auf Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Dateien, Kurzbefehle und Musik.
Der Funktionsumfang orientiert sich an bestehenden lokalen MCP-Servern wie „Local MCP“ (LMCP). mac-mcp ist ein unabhängiges
Projekt ohne Verbindung zu diesen Produkten, baut ausschließlich auf öffentlichen macOS-Schnittstellen auf und übernimmt keinen fremden Code.

## Befehle

```bash
npm install
npm run build      # tsc → dist/, kopiert src/jxa → dist/jxa, kompiliert app/Helper/main.swift → dist/bin/mac-mcp-helper
npm test           # vitest (Unit- und In-Memory-Servertests, keine echten Apple-Apps)
npm run smoke      # startet dist/index.js und ruft lesende Tools gegen die echten Apps auf
npm run inspect    # MCP Inspector
npm run bundle     # Server für die App → build/server/server.mjs (+ jxa/)
swift build -c release --package-path app   # App, Helfer, Bridge (nur kompilieren)
scripts/package-app.sh             # komplette App bauen, signieren, zip + dmg → build/
node scripts/smoke.mjs --bridge    # Test über die installierte /Applications/MacMCP.app
scripts/release.sh X.Y.Z           # Release: Version setzen, taggen, pushen, lokal bauen und auf GitHub hochladen
scripts/release-local.sh           # nur bauen und hochladen (für einen vorhandenen, ausgecheckten Tag)
scripts/check-client-setup.sh      # Eintragen in Client-Konfigurationen prüfen (Temp-Ordner, keine echten Dateien)
```

Nach Änderungen an `src/jxa/*.js` oder `app/Helper/main.swift` immer `npm run build` ausführen. Der Entwicklungsserver lädt die Dateien aus `dist/`.
Die Version steht nur in `package.json`; `src/version.ts` wird daraus erzeugt.

## Aufbau (Details: docs/architecture.md)

- `app/`: Swift-Paket (SwiftPM, kein Xcode-Projekt). `MacMCP/` = Menüleisten-App (Socket-Server, Freigaben, Client-Setup, Sparkle),
  `Bridge/` = stdio↔Socket für Clients, `Helper/` = EventKit, Contacts, iMessage (SQLite, nur lesend), PDFKit, Fenster/Bildschirm.
- Tools, die Bilder zurückgeben, liefern `new ToolContent([...])` (siehe `src/tools/screen.ts`).

- `src/index.ts`: Einstieg (stdio). `src/server.ts`: `createServer(env)` registriert die Module.
- `src/lib/tool.ts`: `defineTool()`, einheitliche Registrierung mit `kind: read | write | destructive`.
- `src/lib/jxa.ts`: `runJxa(module, action, args)` → `osascript -l JavaScript src/jxa/<module>.js '<json>'`.
- `src/lib/helper.ts`: `runHelper("bereich.aktion", args)` → Swift-Binary (EventKit, PDFKit).
- `src/lib/paths.ts`: `resolveAllowed()`, Pfad-Sandbox für Datei-Tools.
- `src/tools/*.ts`: ein Modul pro Bereich. `src/jxa/*.js`: ein JXA-Skript pro App mit Dispatcher `H[action]`.
- `scripts/`: Paketierung, Signatur, Release, Installer. `.github/workflows/`: CI und Release.

## Konventionen

- **Kein dynamisches `import()` im Server-Code.** esbuild initialisiert die Module dann verzögert, und das gebündelte
  `server.mjs` stürzt beim Start ab (zod/SDK), obwohl die Tests grün sind. Nach Änderungen `npm run bundle` und
  `node scripts/smoke.mjs --bundle '[["get_datetime",{}]]'` ausführen.
- **Argumente nie in Skriptcode einsetzen.** Immer als ein JSON-String über argv übergeben (Schutz vor Injection).
- Jedes Tool bekommt das richtige `kind`. Löschen, Senden, Überschreiben und Ausführen sind `destructive`.
  `MAC_MCP_READONLY=1` blendet alles außer `read` aus.
- Tool-Namen auf Englisch in snake_case (an verbreitete Namen angelehnt, damit Agenten sie wiedererkennen).
  Beschreibungen und Fehlermeldungen auf Deutsch, mit korrekten Umlauten.
- Fehlermeldungen sagen, was der Nutzer tun kann (z. B. welche Freigabe fehlt).
- Tools, die Inhalte Dritter liefern (Mails, Notizen, Dateien, Termine), bekommen `untrusted: true`. Schreibende Tools landen automatisch im Änderungsprotokoll (`src/lib/audit.ts`).
- Datumswerte aus JXA werden in `runJxa` automatisch in lokale Zeit umgerechnet. Neue Skripte geben einfach `Date`-Objekte zurück.
- Langsame Apple-Events vermeiden: Eigenschaften gesammelt lesen (`coll.name()` statt Schleife), Listen begrenzen (`limit`).
- Daten mit Datum: Ausgaben als ISO 8601. Eingaben akzeptieren `YYYY-MM-DD` und `YYYY-MM-DDTHH:mm` in lokaler Zeit.
- Neues Tool → Anleitung in docs/adding-a-tool.md, Tool-Liste in README.md ergänzen.
- App-Oberfläche ist zweisprachig (Deutsch = Quelltext, Englisch in `app/MacMCP/Localizable.xcstrings`). SwiftUI-Literale werden
  automatisch übersetzt; Texte, die als `String` entstehen (Listen, Dialoge, Mitteilungen), mit `L("…")` schreiben.
  Nach neuen Texten `scripts/l10n-sync.sh` ausführen und fehlende Übersetzungen in `scripts/l10n-en.py` ergänzen.
  Server-Texte (Tool-Beschreibungen, Fehlermeldungen) bleiben Deutsch.
- Sicherheitsregeln: docs/security.md.

## Tests

- Reine Logik (Argumentübergabe, Fehler-Mapping, Pfad-Sandbox, Registrierung) → `test/*.test.ts`, läuft ohne Apple-Apps.
- Alles, was echte Apps anspricht → `npm run smoke`. Schreibende Tests nur mit eindeutig benannten Test-Einträgen,
  die anschließend wieder gelöscht werden. Niemals echte Mails senden.

## Releases

- **Festgelegt:** Releases werden immer lokal gebaut und auf GitHub hochgeladen (`scripts/release.sh X.Y.Z`, Details: docs/release.md).
  Updates kommen über „Nach Updates suchen …“ (Sparkle, `appcast.xml` im neuesten Release). GitHub Actions baut keine Releases;
  der Release-Workflow ist nur ein manueller Notfallweg.

## Signatur und Geheimnisse

- Signaturzertifikat: `~/.config/mac-mcp-signing/`, Sparkle-Schlüssel: Schlüsselbund (Konto `mac-mcp`). Beides nie ins Repo.
- Zertifikat oder Bundle-ID nie ändern, ohne docs/release.md zu lesen: Sonst verlieren alle Nutzer ihre Freigaben.

## Git und Commits

- Commit-Nachrichten auf Deutsch, kurz, im Imperativ oder beschreibend.
- **Keine `Co-Authored-By`-Zeilen und keine KI-Attributionen** (kein „Generated with …“) in Commits oder Pull-Requests.
- `dist/` und `node_modules/` werden nicht committet.
