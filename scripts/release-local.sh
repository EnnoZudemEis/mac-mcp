#!/usr/bin/env bash
# Baut und veröffentlicht ein Release lokal, wenn GitHub keinen macOS-Rechner bereitstellt.
# Voraussetzung: Der Tag existiert bereits (scripts/release.sh X.Y.Z) und ist ausgecheckt.
#   scripts/release-local.sh            → Version aus package.json, Tag v<version>
#   scripts/release-local.sh --replace  → vorhandenes Release überschreiben (Dateien ersetzen)
# Signatur: Zertifikat im Schlüsselbund macmcp-signing (scripts/signing-keychain.sh),
# Update-Signatur: Sparkle-Schlüssel im Anmelde-Schlüsselbund (Konto mac-mcp).
set -euo pipefail
cd "$(dirname "$0")/.."

REPLACE=0; [[ "${1:-}" == "--replace" ]] && REPLACE=1
VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
DIST="build/dist"
SPARKLE_BIN="app/.build/artifacts/sparkle/Sparkle/bin"

[[ -z "$(git status --porcelain)" ]] || { echo "Es gibt nicht committete Änderungen" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || { echo "Tag $TAG fehlt. Zuerst scripts/release.sh $VERSION" >&2; exit 1; }
[[ "$(git rev-parse HEAD)" == "$(git rev-parse "$TAG^{commit}")" ]] || {
  echo "HEAD ist nicht $TAG. Bitte den Tag auschecken (git checkout $TAG)" >&2; exit 1; }
git ls-remote --exit-code --tags origin "$TAG" >/dev/null || { echo "Tag $TAG ist nicht auf GitHub. Zuerst pushen" >&2; exit 1; }

EXISTS=0
gh release view "$TAG" -R "$REPO" >/dev/null 2>&1 && EXISTS=1
if [[ $EXISTS == 1 && $REPLACE == 0 ]]; then
  echo "Release $TAG existiert bereits. Mit --replace überschreiben" >&2; exit 1
fi

echo "▸ Tests"
npm test >/dev/null

scripts/package-app.sh

echo "▸ Appcast (Sparkle-Schlüssel aus dem Schlüsselbund)"
[[ -x "$SPARKLE_BIN/generate_appcast" ]] || { echo "Sparkle-Werkzeuge fehlen (swift build --package-path app)" >&2; exit 1; }
CAST=$(mktemp -d)
cp "$DIST/MacMCP-$VERSION.zip" "$CAST/"
"$SPARKLE_BIN/generate_appcast" --account mac-mcp \
  --download-url-prefix "https://github.com/$REPO/releases/download/$TAG/" \
  --link "https://github.com/$REPO" \
  "$CAST"
grep -q 'sparkle:edSignature=' "$CAST/appcast.xml" || { echo "Appcast ohne Signatur" >&2; exit 1; }
cp "$CAST/appcast.xml" "$DIST/"
rm -rf "$CAST"

FILES=("$DIST/MacMCP-$VERSION.zip" "$DIST/MacMCP-$VERSION.dmg" "$DIST/appcast.xml")
if [[ $EXISTS == 1 ]]; then
  echo "▸ Release $TAG: Dateien ersetzen"
  gh release upload "$TAG" -R "$REPO" "${FILES[@]}" --clobber
else
  echo "▸ Release $TAG veröffentlichen"
  gh release create "$TAG" -R "$REPO" "${FILES[@]}" --title "Mac MCP $VERSION" --generate-notes --latest
fi

# Ein noch wartender Release-Workflow findet das Release dann vor und beendet sich ohne Änderung.
echo "✓ $TAG veröffentlicht: https://github.com/$REPO/releases/tag/$TAG"
