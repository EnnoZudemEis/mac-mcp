# Installation

## Voraussetzungen

- macOS 14 oder neuer (EventKit-Vollzugriff: `requestFullAccessTo…`)
- Node.js ≥ 20 (`node -v`)
- Xcode Command Line Tools für `swiftc` (`xcode-select --install`)

## Bauen

```bash
git clone https://github.com/EnnoZudemEis/mac-mcp.git
cd mac-mcp
npm install
npm run build
npm test
npm run smoke      # optional: prüft die echten Apps
```

## In Claude Code eintragen (für alle Projekte)

```bash
claude mcp add -s user mac-mcp -- node "$PWD/dist/index.js"
claude mcp get mac-mcp        # sollte „Connected“ zeigen
```

Danach Claude Code neu starten. Entfernen: `claude mcp remove mac-mcp -s user`.

Mit Optionen, z. B. nur lesend:

```bash
claude mcp add -s user -e MAC_MCP_READONLY=1 mac-mcp -- node "$PWD/dist/index.js"
```

## In Claude Desktop eintragen

`~/Library/Application Support/Claude/claude_desktop_config.json` öffnen und unter `mcpServers` ergänzen.
Den **absoluten Pfad zu node** verwenden: Apps aus dem Dock kennen den PATH des Terminals nicht.
Den Pfad liefert `which node`.

```json
{
  "mcpServers": {
    "mac-mcp": {
      "command": "/usr/local/bin/node",
      "args": ["/PFAD/ZU/mac-mcp/dist/index.js"]
    }
  }
}
```

Claude Desktop danach komplett beenden (⌘Q) und neu starten.

## Freigaben erteilen

Siehe [permissions.md](permissions.md). Beim ersten Aufruf jeder App fragt macOS nach. Für den Kalender
muss die Freigabe ggf. von Hand gesetzt werden.

## Aktualisieren

```bash
git pull && npm install && npm run build
```

Der Client startet den Server bei jeder Sitzung neu, ein erneutes Eintragen ist nicht nötig.

## Parallel zu anderen lokalen MCP-Servern (z. B. LMCP)

mac-mcp heißt bewusst anders als z. B. `local-mcp` und kann daneben laufen. Viele Tool-Namen gibt es dann doppelt.
Wenn mac-mcp alles abdeckt, was du brauchst, den anderen Server in Claude Code entfernen oder deaktivieren (`/mcp`).
