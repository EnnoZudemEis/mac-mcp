#!/bin/bash
# Prüft ClientSetup.swift (JSON-, VS-Code-, Zed- und Codex-TOML-Einträge) gegen Dateien in einem Temp-Ordner.
# Fasst keine echten Konfigurationen an.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
swiftc -O -o "$tmp/check" app/MacMCP/ClientSetup.swift app/MacMCP/Paths.swift app/MacMCP/Localization.swift app/Checks/ClientSetup/main.swift
"$tmp/check" "$tmp/files"
