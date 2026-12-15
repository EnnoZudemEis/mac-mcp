#!/usr/bin/env bash
# Installiert oder aktualisiert Mac MCP aus dem neuesten GitHub-Release.
#   curl -fsSL https://raw.githubusercontent.com/EnnoZudemEis/mac-mcp/main/scripts/install.sh | bash
#   … | bash -s -- --uninstall
set -euo pipefail
REPO="EnnoZudemEis/mac-mcp"
BUNDLE_ID="io.github.ennozudemeis.macmcp"
# Fingerabdruck des Signaturzertifikats: nur so signierte Pakete werden installiert.
CERT_SHA1="cf58be507057eb8fb74e66b94c717985c6d1044d"

say() { printf '\033[1m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

quit_app() { osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true; sleep 1; pkill -f "MacMCP.app/Contents/MacOS/MacMCP" 2>/dev/null || true; }

find_app() {
  for d in /Applications "$HOME/Applications"; do [[ -d "$d/MacMCP.app" ]] && { echo "$d/MacMCP.app"; return; }; done
}

# Entfernt den Eintrag "mac-mcp" aus einer JSON-Konfiguration (per JXA, ohne Zusatzwerkzeuge).
remove_json_entry() {
  [[ -f "$1" ]] || return 0
  osascript -l JavaScript - "$1" <<'JS' >/dev/null
function run(argv) {
  ObjC.import('Foundation');
  const path = argv[0];
  const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null).js;
  const json = JSON.parse(text);
  if (json.mcpServers && json.mcpServers['mac-mcp']) {
    delete json.mcpServers['mac-mcp'];
    $(JSON.stringify(json, null, 2)).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
  }
}
JS
}

if [[ "${1:-}" == "--uninstall" ]]; then
  say "Mac MCP wird entfernt"
  quit_app
  CLAUDE=$(command -v claude || true)
  if [[ -n "$CLAUDE" ]]; then "$CLAUDE" mcp remove -s user mac-mcp >/dev/null 2>&1 || true; else remove_json_entry "$HOME/.claude.json"; fi
  remove_json_entry "$HOME/Library/Application Support/Claude/claude_desktop_config.json"
  APP=$(find_app); [[ -n "$APP" ]] && rm -rf "$APP"
  rm -rf "$HOME/Library/Application Support/MacMCP" "$HOME/Library/Logs/MacMCP"
  defaults delete "$BUNDLE_ID" >/dev/null 2>&1 || true
  say "Fertig. Freigaben lassen sich in Systemeinstellungen › Datenschutz & Sicherheit entfernen."
  exit 0
fi

MAJOR=$(sw_vers -productVersion | cut -d. -f1)
(( MAJOR >= 14 )) || die "Mac MCP braucht macOS 14 oder neuer."

say "Neuestes Release suchen"
URL=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | grep -o '"browser_download_url": *"[^"]*MacMCP-[^"]*\.zip"' | head -1 | sed 's/.*"\(https[^"]*\)"/\1/')
[[ -n "$URL" ]] || die "Kein Release gefunden."
echo "  $URL"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
say "Herunterladen"
curl -fL --progress-bar "$URL" -o "$TMP/MacMCP.zip"
ditto -x -k "$TMP/MacMCP.zip" "$TMP"
[[ -d "$TMP/MacMCP.app" ]] || die "Archiv enthält keine MacMCP.app."

say "Signatur prüfen"
codesign --verify --deep --strict "$TMP/MacMCP.app" || die "Signatur ungültig."
codesign -d -r- "$TMP/MacMCP.app" 2>&1 | grep -qi "$CERT_SHA1" || die "Unerwartetes Signaturzertifikat – Abbruch."

DEST=/Applications
[[ -w "$DEST" ]] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
OLD=$(find_app || true)
say "Installieren nach $DEST"
quit_app
[[ -n "$OLD" ]] && rm -rf "$OLD"
ditto "$TMP/MacMCP.app" "$DEST/MacMCP.app"

say "Starten"
open "$DEST/MacMCP.app"
echo
echo "✓ Mac MCP $(defaults read "$DEST/MacMCP.app/Contents/Info" CFBundleShortVersionString) ist installiert."
echo "  Im Einrichtungsfenster die Freigaben erteilen und Claude eintragen."
echo "  Das Symbol in der Menüleiste öffnet das Fenster jederzeit wieder."
