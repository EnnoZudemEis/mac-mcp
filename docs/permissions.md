# macOS-Berechtigungen (TCC)

macOS ordnet Freigaben dem **verantwortlichen Programm** zu, also der App, die den Server startet.
Wird mac-mcp aus Claude Code im Terminal gestartet, braucht Terminal (bzw. iTerm, VS Code, Ghostty …) die Freigaben.
Bei Claude Desktop braucht Claude.app die Freigaben. Jede Host-App muss also einmal freigegeben werden.

| Bereich | Weg | Einstellung |
|---|---|---|
| Erinnerungen | EventKit | Datenschutz & Sicherheit › Erinnerungen › Voller Zugriff |
| Kalender | EventKit | Datenschutz & Sicherheit › Kalender › Voller Zugriff |
| Mail, Notizen, Musik | Apple Events | Datenschutz & Sicherheit › Automation › *Host-App* › Mail / Notizen / Musik |
| Kontakte | Apple Events + Kontakte | Automation › Kontakte **und** Datenschutz › Kontakte |
| Dateien | Dateisystem | Für Schreibtisch, Dokumente, Downloads fragt macOS beim ersten Zugriff. Für andere geschützte Orte: Festplattenvollzugriff |
| Kurzbefehle | `shortcuts`-CLI | keine; einzelne Kurzbefehle können eigene Freigaben anfordern |

## Wenn kein Dialog erscheint

Wurde eine Anfrage früher abgelehnt, fragt macOS nicht erneut, sondern verweigert sofort.
Dann gibt es zwei Wege:

1. Den Schalter in den Systemeinstellungen von Hand setzen (siehe Tabelle).
2. Die Entscheidung zurücksetzen, damit der Dialog wieder kommt:
   ```bash
   tccutil reset Calendar com.apple.Terminal      # Bundle-ID der Host-App
   tccutil reset Reminders com.apple.Terminal
   tccutil reset AppleEvents com.apple.Terminal
   ```
   Die Bundle-ID einer App liefert `osascript -e 'id of app "iTerm"'`.

## Fehlermeldungen

| Meldung | Ursache |
|---|---|
| „Automation-Berechtigung fehlt …“ (Code -1743) | Apple-Events-Freigabe für die App fehlt |
| „Kein Zugriff auf Kalender/Erinnerungen …“ | EventKit-Freigabe fehlt oder wurde abgelehnt |
| „Zugriff verweigert: … außerhalb der erlaubten Verzeichnisse“ | Pfad liegt außerhalb von `MAC_MCP_ROOTS`, keine macOS-Sperre |

## Hinweis zum Swift-Helfer

`dist/bin/mac-mcp-helper` ist lokal gebaut und nur ad hoc signiert (Standard von `swiftc` auf Apple Silicon).
Für EventKit genügt das, weil die Freigabe an der Host-App hängt.
