# Releases veröffentlichen

## Kurzfassung

**Festgelegt:** Releases werden immer auf dem eigenen Mac gebaut und auf GitHub hochgeladen. Installierte Apps holen sie
dann über „Nach Updates suchen …“ (Sparkle). GitHub Actions baut keine Releases mehr.

```bash
scripts/release.sh 0.6.0
```

`release.sh` prüft, ob `main` sauber ist, setzt die Version in `package.json` und `src/version.ts`, testet,
committet „Version X.Y.Z“, taggt `vX.Y.Z`, pusht und ruft dann `scripts/release-local.sh` auf:

1. Prüfen: Arbeitsbereich sauber, HEAD steht auf dem Tag, Tag ist auf GitHub
2. Tests
3. `scripts/package-app.sh`: Server bündeln, Node-Laufzeit laden (Prüfsummen geprüft), Swift für arm64 und x86_64 bauen,
   Universal-Binaries, mit dem Projekt-Zertifikat signieren, zip und dmg
4. `appcast.xml` mit Sparkles `generate_appcast` und dem EdDSA-Schlüssel aus dem Schlüsselbund (Konto `mac-mcp`) signieren
5. GitHub-Release mit `MacMCP-X.Y.Z.zip`, `.dmg` und `appcast.xml` veröffentlichen und als „latest“ markieren

Bricht der lokale Teil ab (z. B. Schlüsselbund gesperrt), nach der Ursache einfach `scripts/release-local.sh` erneut
ausführen; ein schon vorhandenes Release ersetzt nur `scripts/release-local.sh --replace`.
Die Build-Nummer ist die Anzahl der Commits bis zum Tag; danach vergleicht Sparkle.

**Prüfen nach dem Release:** In der App „Nach Updates suchen …“; sie muss die neue Version anbieten und installieren.

**Notfallweg GitHub Actions:** `gh workflow run Release -f tag=vX.Y.Z` baut einen vorhandenen Tag auf GitHub
(Hauptbuild `macos-15-intel`, bei Fehlschlag `macos-26`/`macos-15`; Schritte in `.github/workflows/build-app.yml`).
Die kostenlosen macOS-Rechner sind oft nicht verfügbar; deshalb ist das nicht der Standard.

Installierte Apps finden das Update über `https://github.com/EnnoZudemEis/mac-mcp/releases/latest/download/appcast.xml`.

**Keine Vorabversionen:** GitHubs „latest“ übergeht Pre-Releases. Updater und Installer würden sie nie sehen.
Testversionen deshalb als normale Patch-Version veröffentlichen.

## Versionen

- `CFBundleShortVersionString` = Version aus `package.json` (einzige Quelle)
- `CFBundleVersion` = Anzahl der Commits (`git rev-list --count HEAD`). Danach vergleicht Sparkle die Versionen.

## Secrets (GitHub › Settings › Secrets and variables › Actions)

| Secret | Inhalt | Herkunft |
|---|---|---|
| `MACOS_CERT_P12` | Signaturzertifikat, base64 | `base64 -i ~/.config/mac-mcp-signing/cert.p12` |
| `MACOS_CERT_PASSWORD` | Passwort der .p12 | `~/.config/mac-mcp-signing/p12-password` |
| `SPARKLE_ED_PRIVATE_KEY` | privater EdDSA-Schlüssel für Updates | `app/.build/artifacts/sparkle/Sparkle/bin/generate_keys --account mac-mcp -x datei` |
| `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD` | optional, für Notarisierung | Apple Developer Program |

Setzen mit `gh secret set NAME < datei`.

## Schlüssel und Zertifikat: nicht verlieren

| Was | Wo | Folgen bei Verlust |
|---|---|---|
| Signaturzertifikat | `~/.config/mac-mcp-signing/` + GitHub-Secret | Mit neuem Zertifikat fragt macOS bei allen Nutzern **erneut nach allen Freigaben**. Der Installer-Fingerabdruck (`CERT_SHA1` in `scripts/install.sh`) muss angepasst werden |
| Sparkle-Schlüssel | macOS-Schlüsselbund (Konto `mac-mcp`) + GitHub-Secret | Installierte Apps lehnen Updates ab und müssen einmal von Hand neu installiert werden |

Beides zusätzlich offline sichern, z. B. in einem Passwortmanager.

Das Zertifikat läuft bis Dezember 2036. Rechtzeitig vorher ein neues erzeugen (`scripts/create-signing-cert.sh --force`),
Secrets und `CERT_SHA1` aktualisieren und das als eigenes Release ankündigen.

## Umstieg auf eine Apple-Entwickler-ID

1. „Developer ID Application“-Zertifikat als .p12 exportieren und in `MACOS_CERT_P12`/`MACOS_CERT_PASSWORD` hinterlegen.
2. `MACMCP_SIGN_IDENTITY` im Workflow auf den Zertifikatsnamen setzen.
3. `APPLE_ID`, `APPLE_TEAM_ID` und ein app-spezifisches Passwort als Secrets hinterlegen. `package-app.sh` notarisiert dann automatisch.
4. In `app/MacMCP/MacMCP.entitlements` kann `disable-library-validation` entfallen.
5. `CERT_SHA1` in `scripts/install.sh` durch eine Prüfung auf die Team-ID ersetzen.

Achtung: Der Wechsel der Signatur führt einmalig zu neuen Freigabe-Dialogen bei allen Nutzern.
