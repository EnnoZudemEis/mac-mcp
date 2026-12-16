# Releases veröffentlichen

## Kurzfassung

```bash
scripts/release.sh 0.3.0
gh run watch $(gh run list -w Release -L1 --json databaseId -q '.[0].databaseId')
```

`release.sh` prüft, ob `main` sauber ist, und setzt die Version in `package.json` und `src/version.ts`.
Danach testet es, committet „Version X.Y.Z“, taggt `vX.Y.Z` und pusht.
Der Workflow `.github/workflows/release.yml` übernimmt den Rest:

1. Tests
2. Server bündeln (`npm run bundle`), Node-Laufzeit laden (`scripts/fetch-node.sh`, Prüfsummen geprüft)
3. Swift für arm64 und x86_64 bauen, zu Universal-Binaries zusammenfügen
4. Mit dem Projekt-Zertifikat signieren (`scripts/package-app.sh`)
5. `appcast.xml` mit Sparkles `generate_appcast` und dem EdDSA-Schlüssel erzeugen
6. GitHub-Release mit `MacMCP-X.Y.Z.zip`, `.dmg` und `appcast.xml` veröffentlichen und als „latest“ markieren

**Runner:** GitHubs kostenlose macOS-Rechner sind oft ausgelastet („job was not acquired“). Ein Job ohne Rechner wird
nach 15 Minuten abgebrochen und färbt den Lauf rot. Der Workflow baut deshalb zuerst nur auf `macos-15-intel`; scheitert
dieser Build, bauen `macos-26` und `macos-15` parallel als Ersatz (Schritte in `.github/workflows/build-app.yml`).
Ein Linux-Job veröffentlicht den ersten erfolgreichen Build. Rot ist der Lauf nur, wenn der Hauptbuild scheitert.
Bricht trotzdem alles ab: `gh workflow run Release -f tag=vX.Y.Z` startet den Build für den vorhandenen Tag neu.

## Lokal veröffentlichen (wenn GitHub keinen Mac bereitstellt)

Bekommt auch kein Ersatz-Runner einen Rechner, wird das Release auf dem eigenen Mac gebaut:

```bash
scripts/release.sh 0.6.0        # Version, Tag, Push wie immer
scripts/release-local.sh        # direkt danach, HEAD steht auf dem Tag
```

`release-local.sh` prüft, dass der Arbeitsbereich sauber ist und HEAD auf dem Tag steht, testet und baut mit
`package-app.sh`. Den Appcast signiert es mit dem Sparkle-Schlüssel aus dem Schlüsselbund (Konto `mac-mcp`), dann erstellt es
das GitHub-Release. Ein noch laufender Release-Workflow findet das Release danach vor und ändert nichts mehr; man kann ihn
auch abbrechen (`gh run cancel <id>`). Ein vorhandenes Release überschreibt nur `scripts/release-local.sh --replace`.
Die Build-Nummer ist die Anzahl der Commits bis zum Tag, also dieselbe wie im Workflow.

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
