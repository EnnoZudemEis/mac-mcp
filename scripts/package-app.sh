#!/usr/bin/env bash
# Baut, signiert und paketiert Mac MCP.
#   scripts/package-app.sh              → build/MacMCP.app, build/dist/MacMCP-<version>.zip und .dmg
#   scripts/package-app.sh --unsigned   → nur ad hoc signiert (CI-Prüfbuild ohne Secrets)
# Umgebungsvariablen: VERSION, BUILD, MACMCP_SIGN_IDENTITY, MACMCP_KEYCHAIN,
#                     APPLE_ID / APPLE_TEAM_ID / APPLE_APP_PASSWORD (optional: Notarisierung)
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
BUILD="${BUILD:-$(git rev-list --count HEAD 2>/dev/null || echo 1)}"
IDENTITY="${MACMCP_SIGN_IDENTITY:-Mac MCP (EnnoZudemEis)}"
KEYCHAIN="${MACMCP_KEYCHAIN:-$HOME/Library/Keychains/macmcp-signing.keychain-db}"
UNSIGNED=0; [[ "${1:-}" == "--unsigned" ]] && UNSIGNED=1

APP="build/MacMCP.app"
DIST="build/dist"
echo "▸ Mac MCP $VERSION (Build $BUILD)"

echo "▸ Server bündeln"
npm run --silent bundle

echo "▸ Node-Laufzeit"
scripts/fetch-node.sh

echo "▸ Swift (arm64 + x86_64)"
for ARCH in arm64 x86_64; do
  swift build -c release --package-path app --arch "$ARCH" >/dev/null
done
B_ARM=app/.build/arm64-apple-macosx/release
B_X86=app/.build/x86_64-apple-macosx/release

echo "▸ App-Paket zusammenstellen"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Frameworks" "$APP/Contents/Resources"
for BIN in MacMCP mac-mcp-helper mac-mcp-bridge; do
  lipo -create "$B_ARM/$BIN" "$B_X86/$BIN" -output "$APP/Contents/MacOS/$BIN"
done
cp -R "$B_ARM/Sparkle.framework" "$APP/Contents/Frameworks/"
sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$BUILD/" app/MacMCP/Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null
printf 'APPL????' > "$APP/Contents/PkgInfo"
cp app/MacMCP/AppIcon.icns "$APP/Contents/Resources/"
# Übersetzungen: Deutsch ist die Quellsprache, Englisch kommt aus dem String-Katalog.
xcrun xcstringstool compile app/MacMCP/Localizable.xcstrings --output-directory "$APP/Contents/Resources"
mkdir -p "$APP/Contents/Resources/de.lproj" "$APP/Contents/Resources/en.lproj"
cp app/MacMCP/en.lproj/InfoPlist.strings "$APP/Contents/Resources/en.lproj/"
plutil -lint "$APP/Contents/Resources/en.lproj/"*.strings >/dev/null
mkdir -p "$APP/Contents/Resources/runtime"
cp build/runtime/node "$APP/Contents/Resources/runtime/node"
cp -R build/server "$APP/Contents/Resources/server"

echo "▸ Signieren"
if [[ $UNSIGNED == 1 ]]; then
  SIGN=(codesign --force --sign - --options runtime --timestamp=none)
else
  security unlock-keychain -p "${MACMCP_KEYCHAIN_PASSWORD:-macmcp-local}" "$KEYCHAIN" 2>/dev/null || true
  SIGN=(codesign --force --sign "$IDENTITY" --keychain "$KEYCHAIN" --options runtime --timestamp=none)
fi
SP="$APP/Contents/Frameworks/Sparkle.framework/Versions/B"
"${SIGN[@]}" "$SP/XPCServices/Installer.xpc"
"${SIGN[@]}" --preserve-metadata=entitlements "$SP/XPCServices/Downloader.xpc"
"${SIGN[@]}" "$SP/Autoupdate"
"${SIGN[@]}" "$SP/Updater.app"
"${SIGN[@]}" "$APP/Contents/Frameworks/Sparkle.framework"
"${SIGN[@]}" --entitlements app/node.entitlements "$APP/Contents/Resources/runtime/node"
"${SIGN[@]}" --entitlements app/helper.entitlements "$APP/Contents/MacOS/mac-mcp-helper"
"${SIGN[@]}" "$APP/Contents/MacOS/mac-mcp-bridge"
"${SIGN[@]}" --entitlements app/MacMCP/MacMCP.entitlements "$APP"
codesign --verify --deep --strict "$APP"
codesign -d -r- "$APP" 2>&1 | grep designated

echo "▸ Archive"
rm -rf "$DIST"; mkdir -p "$DIST"
ZIP="$DIST/MacMCP-$VERSION.zip"
DMG="$DIST/MacMCP-$VERSION.dmg"
ditto -c -k --keepParent "$APP" "$ZIP"
STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Programme"
hdiutil create -quiet -volname "Mac MCP $VERSION" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
rm -rf "$STAGE"
[[ $UNSIGNED == 1 ]] || "${SIGN[@]}" "$DMG"

if [[ -n "${APPLE_ID:-}" && -n "${APPLE_TEAM_ID:-}" && -n "${APPLE_APP_PASSWORD:-}" ]]; then
  echo "▸ Notarisieren"
  xcrun notarytool submit "$ZIP" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
  xcrun stapler staple "$APP"
  ditto -c -k --keepParent "$APP" "$ZIP"
  xcrun notarytool submit "$DMG" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
  xcrun stapler staple "$DMG"
fi

ls -lh "$DIST"
echo "✓ Fertig: $APP"
