# Installation

## Für Anwender: die App

**Voraussetzung:** macOS 14 (Sonoma) oder neuer, Apple Silicon oder Intel. Node.js oder Xcode werden nicht gebraucht.

### Variante A: Einzeiler im Terminal (empfohlen)

```bash
curl -fsSL https://raw.githubusercontent.com/EnnoZudemEis/mac-mcp/main/scripts/install.sh | bash
```

Das Skript lädt das neueste Release und prüft, ob es mit dem Projekt-Zertifikat signiert ist.
Es installiert nach `/Programme` (ohne Schreibrecht dort nach `~/Programme`) und startet die App.
Weil der Download über `curl` läuft, zeigt macOS keine Gatekeeper-Warnung.

### Variante B: DMG herunterladen

1. Unter [Releases](https://github.com/EnnoZudemEis/mac-mcp/releases/latest) `MacMCP-<version>.dmg` laden.
2. DMG öffnen und **MacMCP** auf **Programme** ziehen.
3. Beim ersten Öffnen meldet macOS, dass die App nicht überprüft werden kann (es gibt noch keine Apple-Notarisierung).
   Dann: Systemeinstellungen › Datenschutz & Sicherheit › ganz unten **„Trotzdem öffnen“**. Das ist nur einmal nötig.

### Einrichten (beim ersten Start)

Das Fenster „Mac MCP einrichten“ öffnet sich von selbst und hat zwei Teile:

1. **Freigaben:** „Alle fehlenden erlauben“ klicken und die macOS-Dialoge bestätigen
   (Erinnerungen, Kalender, Kontakte, Mail, Notizen). Details in [permissions.md](permissions.md).
2. **In Claude eintragen:** bei Claude Code und/oder Claude Desktop auf „Eintragen“ klicken.
   Claude Desktop danach mit ⌘Q beenden und neu öffnen. Claude Code neu starten.

Das Fenster lässt sich jederzeit über das Symbol in der Menüleiste › „Einrichtung & Freigaben …“ wieder öffnen.

**Symbol nicht sichtbar?** Bei voller Menüleiste (vor allem auf MacBooks mit Notch) blendet macOS Symbole aus.
Dann Mac MCP einfach erneut öffnen, z. B. über Spotlight oder den Programme-Ordner: Das Fenster erscheint und enthält
unter „Einstellungen“ alle Menüeinträge.

### Updates

Die App prüft einmal täglich auf neue Versionen (Sparkle) und fragt vor der Installation.
Manuell: Menüleiste › „Nach Updates suchen …“. Freigaben und Einstellungen bleiben dabei erhalten.

### Deinstallieren

Menüleiste › „Deinstallieren …“. Das entfernt die Einträge in Claude, den Start bei Anmeldung, die Protokolle und die App.
Alternativ im Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/EnnoZudemEis/mac-mcp/main/scripts/install.sh | bash -s -- --uninstall
```

## Für Entwickler: aus dem Quellcode

Voraussetzungen: Node.js ≥ 20, Swift-Toolchain (Xcode oder Command Line Tools).

```bash
git clone https://github.com/EnnoZudemEis/mac-mcp.git
cd mac-mcp
npm install
npm run build          # Server nach dist/, Helfer nach dist/bin/
npm test
npm run smoke          # lesende Tools gegen die echten Apps
```

### Entwicklungsmodus ohne App

Den Server direkt per stdio eintragen. Die Freigaben gelten dann für die startende App (Terminal, Claude …), nicht für Mac MCP:

```bash
claude mcp add -s user mac-mcp-dev -- node "$PWD/dist/index.js"
```

### App lokal bauen

```bash
scripts/create-signing-cert.sh                       # einmalig: eigenes Signaturzertifikat
scripts/signing-keychain.sh ~/.config/mac-mcp-signing/cert.p12 "$(cat ~/.config/mac-mcp-signing/p12-password)"
scripts/package-app.sh                               # → build/MacMCP.app, build/dist/*.zip, *.dmg
ditto build/MacMCP.app /Applications/MacMCP.app
node scripts/smoke.mjs --bridge                      # Test über die installierte App
```

Ohne Zertifikat: `scripts/package-app.sh --unsigned`. Dann ist die App nur ad hoc signiert,
und macOS fragt nach jedem Neubau erneut nach den Freigaben.

Releases veröffentlichen: [release.md](release.md).
