#!/usr/bin/env bash
# Legt einen eigenen Schlüsselbund mit der Signatur-Identität an (lokal und in CI gleich).
# Aufruf: scripts/signing-keychain.sh <cert.p12> <p12-passwort>
# Danach: codesign --keychain "$MACMCP_KEYCHAIN" -s "Mac MCP (EnnoZudemEis)" …
set -euo pipefail
P12="$1"; P12PASS="$2"
KC="$HOME/Library/Keychains/macmcp-signing.keychain-db"
KCPASS="${MACMCP_KEYCHAIN_PASSWORD:-macmcp-local}"
if [[ ! -f "$KC" ]]; then
  security create-keychain -p "$KCPASS" "$KC"
  security set-keychain-settings -lut 21600 "$KC"
fi
security unlock-keychain -p "$KCPASS" "$KC"
security import "$P12" -k "$KC" -P "$P12PASS" -T /usr/bin/codesign -A >/dev/null 2>&1 || true
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KCPASS" "$KC" >/dev/null
# In die Suchliste aufnehmen (ohne bestehende Einträge zu verlieren)
EXISTING=$(security list-keychains -d user | tr -d '"' | xargs)
[[ " $EXISTING " == *" $KC "* ]] || security list-keychains -d user -s "$KC" $EXISTING
echo "$KC"
