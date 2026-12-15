#!/usr/bin/env bash
# Lädt die festgelegte Node-Version (arm64 + x64), prüft die Prüfsummen und baut eine Universal-Binary.
# Ergebnis: build/runtime/node
set -euo pipefail
NODE_VERSION="${NODE_VERSION:-v26.15.0}"
cd "$(dirname "$0")/.."
OUT=build/runtime
DL=build/node-dl
if [[ -x "$OUT/node" ]] && [[ "$("$OUT/node" -v 2>/dev/null)" == "$NODE_VERSION" ]] && lipo "$OUT/node" -verify_arch arm64 x86_64 2>/dev/null; then
  echo "Node $NODE_VERSION bereits vorhanden"; exit 0
fi
mkdir -p "$OUT" "$DL"
BASE="https://nodejs.org/dist/$NODE_VERSION"
curl -fsSL "$BASE/SHASUMS256.txt" -o "$DL/SHASUMS256.txt"
for ARCH in arm64 x64; do
  FILE="node-$NODE_VERSION-darwin-$ARCH.tar.gz"
  [[ -f "$DL/$FILE" ]] || curl -fsSL "$BASE/$FILE" -o "$DL/$FILE"
  EXPECTED=$(grep " $FILE\$" "$DL/SHASUMS256.txt" | awk '{print $1}')
  ACTUAL=$(shasum -a 256 "$DL/$FILE" | awk '{print $1}')
  if [[ -z "$EXPECTED" || "$EXPECTED" != "$ACTUAL" ]]; then
    echo "Prüfsumme falsch für $FILE" >&2; rm -f "$DL/$FILE"; exit 1
  fi
  tar -xzf "$DL/$FILE" -C "$DL" "node-$NODE_VERSION-darwin-$ARCH/bin/node"
done
lipo -create "$DL/node-$NODE_VERSION-darwin-arm64/bin/node" "$DL/node-$NODE_VERSION-darwin-x64/bin/node" -output "$OUT/node"
chmod 755 "$OUT/node"
echo "Node $NODE_VERSION (Universal) → $OUT/node"
