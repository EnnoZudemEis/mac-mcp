#!/usr/bin/env bash
# Notfallweg: baut und veröffentlicht ein Release von diesem Mac aus (statt GitHub Actions),
# z. B. wenn GitHub keinen macOS-Runner zuteilt. Ergebnis ist identisch zum Workflow.
# Voraussetzung: Tag existiert (scripts/release.sh), Zertifikat + Sparkle-Schlüssel in ~/.config/mac-mcp-signing/
# Aufruf: scripts/release-local.sh 0.2.0
set -euo pipefail
cd "$(dirname "$0")/.."
V="${1:?Version angeben, z. B. scripts/release-local.sh 0.2.0}"
TAG="v$V"
KEY="$HOME/.config/mac-mcp-signing/sparkle-private.key"
REPO="EnnoZudemEis/mac-mcp"
[[ -f "$KEY" ]] || { echo "Sparkle-Schlüssel fehlt: $KEY" >&2; exit 1; }
git rev-parse "$TAG" >/dev/null 2>&1 || { echo "Tag $TAG fehlt" >&2; exit 1; }
gh release view "$TAG" -R "$REPO" >/dev/null 2>&1 && { echo "Release $TAG existiert bereits" >&2; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "Es gibt nicht committete Änderungen" >&2; exit 1; }

# Auf dem Tag-Stand bauen, danach zurück
ORIG=$(git rev-parse --abbrev-ref HEAD)
git checkout -q "$TAG"
trap 'git checkout -q "$ORIG"' EXIT
[[ "$(node -p "require('./package.json').version")" == "$V" ]] || { echo "Tag passt nicht zu package.json" >&2; exit 1; }

npm ci --silent
npm test >/dev/null
VERSION="$V" BUILD="$(git rev-list --count HEAD)" scripts/package-app.sh

rm -rf build/appcast && mkdir -p build/appcast
cp "build/dist/MacMCP-$V.zip" build/appcast/
app/.build/artifacts/sparkle/Sparkle/bin/generate_appcast --ed-key-file "$KEY" \
  --download-url-prefix "https://github.com/$REPO/releases/download/$TAG/" \
  --link "https://github.com/$REPO" build/appcast
cp build/appcast/appcast.xml build/dist/

gh release create "$TAG" -R "$REPO" "build/dist/MacMCP-$V.zip" "build/dist/MacMCP-$V.dmg" build/dist/appcast.xml \
  --title "Mac MCP $V" --generate-notes --latest
echo "✓ Release $TAG veröffentlicht: https://github.com/$REPO/releases/tag/$TAG"
