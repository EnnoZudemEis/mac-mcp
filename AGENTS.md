# AGENTS.md: Hinweise für KI-Agenten in diesem Repository

## Projekt

**mac-mcp** ist ein lokaler MCP-Server (stdio) für macOS. Er gibt MCP-Clients wie Claude Code oder Claude Desktop
Zugriff auf Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Dateien, Kurzbefehle und Musik.
Der Funktionsumfang orientiert sich an bestehenden lokalen MCP-Servern wie „Local MCP“ (LMCP). mac-mcp ist ein unabhängiges
Projekt ohne Verbindung zu diesen Produkten, baut ausschließlich auf öffentlichen macOS-Schnittstellen auf und übernimmt keinen fremden Code.

## Befehle

```bash
npm install
npm run build      # tsc → dist/, kopiert src/jxa → dist/jxa, kompiliert native/helper.swift → dist/bin/mac-mcp-helper
npm test           # vitest (Unit- und In-Memory-Servertests, keine echten Apple-Apps)
npm run smoke      # startet dist/index.js und ruft lesende Tools gegen die echten Apps auf
npm run inspect    # MCP Inspector
```

Nach Änderungen an `src/jxa/*.js` oder `native/helper.swift` immer `npm run build` ausführen. Der Server lädt die Dateien aus `dist/`.

## Aufbau (Details: docs/architecture.md)

- `src/index.ts`: Einstieg (stdio). `src/server.ts`: `createServer(env)` registriert die Module.
- `src/lib/tool.ts`: `defineTool()`, einheitliche Registrierung mit `kind: read | write | destructive`.
- `src/lib/jxa.ts`: `runJxa(module, action, args)` → `osascript -l JavaScript src/jxa/<module>.js '<json>'`.
- `src/lib/helper.ts`: `runHelper("bereich.aktion", args)` → Swift-Binary (EventKit, PDFKit).
- `src/lib/paths.ts`: `resolveAllowed()`, Pfad-Sandbox für Datei-Tools.
- `src/tools/*.ts`: ein Modul pro Bereich. `src/jxa/*.js`: ein JXA-Skript pro App mit Dispatcher `H[action]`.
- `native/helper.swift`: Erinnerungen, Kalender, PDF-Text.

## Konventionen

- **Argumente nie in Skriptcode einsetzen.** Immer als ein JSON-String über argv übergeben (Schutz vor Injection).
- Jedes Tool bekommt das richtige `kind`. Löschen, Senden, Überschreiben und Ausführen sind `destructive`.
  `MAC_MCP_READONLY=1` blendet alles außer `read` aus.
- Tool-Namen auf Englisch in snake_case (an verbreitete Namen angelehnt, damit Agenten sie wiedererkennen).
  Beschreibungen und Fehlermeldungen auf Deutsch, mit korrekten Umlauten.
- Fehlermeldungen sagen, was der Nutzer tun kann (z. B. welche Freigabe fehlt).
- Langsame Apple-Events vermeiden: Eigenschaften gesammelt lesen (`coll.name()` statt Schleife), Listen begrenzen (`limit`).
- Daten mit Datum: Ausgaben als ISO 8601. Eingaben akzeptieren `YYYY-MM-DD` und `YYYY-MM-DDTHH:mm` in lokaler Zeit.
- Neues Tool → Anleitung in docs/adding-a-tool.md, Tool-Liste in README.md ergänzen.
- Sicherheitsregeln: docs/security.md.

## Tests

- Reine Logik (Argumentübergabe, Fehler-Mapping, Pfad-Sandbox, Registrierung) → `test/*.test.ts`, läuft ohne Apple-Apps.
- Alles, was echte Apps anspricht → `npm run smoke`. Schreibende Tests nur mit eindeutig benannten Test-Einträgen,
  die anschließend wieder gelöscht werden. Niemals echte Mails senden.

## Git und Commits

- Commit-Nachrichten auf Deutsch, kurz, im Imperativ oder beschreibend.
- **Keine `Co-Authored-By`-Zeilen und keine KI-Attributionen** (kein „Generated with …“) in Commits oder Pull-Requests.
- `dist/` und `node_modules/` werden nicht committet.
