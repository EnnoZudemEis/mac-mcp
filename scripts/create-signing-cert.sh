#!/usr/bin/env bash
# Erzeugt einmalig das selbstsignierte Codesigning-Zertifikat für Mac MCP (10 Jahre gültig).
# Ablage: ~/.config/mac-mcp-signing/ (cert.p12 + p12-password). Beides gehört zusätzlich als
# GitHub-Secret hinterlegt (MACOS_CERT_P12, MACOS_CERT_PASSWORD), damit lokal und in CI
# mit derselben Identität signiert wird – nur so behält macOS die Freigaben über Updates.
set -euo pipefail
DIR="$HOME/.config/mac-mcp-signing"
NAME="Mac MCP (EnnoZudemEis)"
if [[ -f "$DIR/cert.p12" && "${1:-}" != "--force" ]]; then
  echo "Zertifikat existiert bereits: $DIR/cert.p12 (mit --force neu erzeugen – ACHTUNG: Freigaben gehen verloren)"
  exit 0
fi
mkdir -p "$DIR" && chmod 700 "$DIR"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/req.cnf" <<CNF
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
CNF
# /usr/bin/openssl (LibreSSL) erzeugt PKCS#12, das macOS' security import lesen kann.
/usr/bin/openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" -config "$TMP/req.cnf" 2>/dev/null
PASS=$(/usr/bin/openssl rand -base64 24)
/usr/bin/openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -name "$NAME" \
  -out "$DIR/cert.p12" -passout "pass:$PASS"
printf '%s' "$PASS" > "$DIR/p12-password"
chmod 600 "$DIR/cert.p12" "$DIR/p12-password"
echo "Zertifikat erzeugt: $DIR/cert.p12"
/usr/bin/openssl x509 -in "$TMP/cert.pem" -noout -subject -enddate
