#!/usr/bin/env bash
# Erstellt ein Release: setzt die Version, committet, taggt, pusht und baut/veröffentlicht lokal (scripts/release-local.sh).
# Festgelegt: Releases werden immer auf dem eigenen Mac gebaut und auf GitHub hochgeladen, nicht von GitHub Actions.
# Aufruf: scripts/release.sh 0.2.0
set -euo pipefail
cd "$(dirname "$0")/.."
V="${1:?Version angeben, z. B. scripts/release.sh 0.2.0}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Version muss die Form X.Y.Z haben" >&2; exit 1; }
[[ "$(git branch --show-current)" == "main" ]] || { echo "Bitte auf main ausführen" >&2; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "Es gibt nicht committete Änderungen" >&2; exit 1; }
git rev-parse "v$V" >/dev/null 2>&1 && { echo "Tag v$V existiert bereits" >&2; exit 1; }
npm version "$V" --no-git-tag-version >/dev/null
node scripts/write-version.mjs
npm test >/dev/null
git commit -q -am "Version $V"
git tag "v$V"
git push -q origin main "v$V"
echo "✓ v$V gepusht. Baue und veröffentliche lokal …"
scripts/release-local.sh
