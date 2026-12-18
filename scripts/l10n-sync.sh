#!/bin/bash
# Zieht alle übersetzbaren Texte der App aus dem Compiler und gleicht app/MacMCP/Localizable.xcstrings ab,
# danach Übersetzungen eintragen: python3 scripts/l10n.py scripts/l10n-en.py
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
touch app/MacMCP/*.swift
swift build -c release --package-path app --product MacMCP \
  -Xswiftc -emit-localized-strings -Xswiftc -emit-localized-strings-path -Xswiftc "$tmp" >/dev/null
xcrun xcstringstool sync app/MacMCP/Localizable.xcstrings --stringsdata "$tmp"/*.stringsdata
python3 scripts/l10n.py scripts/l10n-en.py
