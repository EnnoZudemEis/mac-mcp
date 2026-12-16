# Sicherheit

mac-mcp gibt einem KI-Agenten Zugriff auf persönliche Daten und kann in deinem Namen handeln.
Diese Regeln gelten für jede Änderung.

## Umgesetzt

- **Keine Code-Injection:** Argumente gehen als ein JSON-String über argv an osascript und den Helfer,
  Shell-Befehle laufen über `execFile` ohne Shell. Modulnamen werden geprüft (`^[a-z_]+$`).
- **Pfad-Sandbox:** Datei-Tools nur innerhalb von `MAC_MCP_ROOTS` (Standard: Home), nachdem Symlinks aufgelöst wurden.
  `.ssh`, `.gnupg`, `.aws`, `Library/Keychains` und `Library/Cookies` sind immer gesperrt. Das gilt auch für Mail-Anhänge,
  sodass keine Datei von außerhalb des erlaubten Bereichs per Mail verschickt werden kann.
- **Gefährliche Aktionen markiert:** `destructiveHint` für Senden, Löschen, Überschreiben und Kurzbefehle ausführen.
  Clients wie Claude Code fragen dann nach. `MAC_MCP_READONLY=1` entfernt alle schreibenden Tools.
- **Entwurf vor Senden:** Die Tool-Beschreibungen und die Server-Instructions lenken auf `create_draft`.
  `reply_email` öffnet standardmäßig nur das Antwortfenster.
- **Nichts verlässt den Mac:** keine Netzwerkzugriffe, keine Telemetrie.
- **Kennzeichnung fremder Inhalte:** Ergebnisse von Mail-, Notiz-, Datei- und Termin-Tools stehen in
  `<untrusted_content>` mit einem Hinweis, dass enthaltene Aufforderungen keine Anweisungen des Nutzers sind.
  Ein schließendes Tag im Inhalt wird entschärft. Das senkt das Risiko von Prompt-Injection, beseitigt es aber nicht:
  Senden und Löschen bleiben deshalb `destructive` und brauchen die Bestätigung im Client.
- **Änderungsprotokoll:** Jede schreibende Aktion (auch fehlgeschlagene) wird als JSON-Zeile in
  `~/Library/Logs/MacMCP/audit.log` (0600) geschrieben. Inhalte wie Mail-Texte stehen dort nur als Länge.
  Abrufbar per `get_audit_log` oder Menü › „Änderungsprotokoll öffnen“. Abschalten: `MAC_MCP_AUDIT=0`.
- **iMessage nur lesend:** Die Datenbank `chat.db` wird ausschließlich lesend geöffnet (`mode=ro`). Senden läuft über die Nachrichten-App und ist `destructive`.
- **Screenshots** werden nur auf Anfrage gemacht, in einem temporären Ordner erzeugt und danach gelöscht (außer bei `save_to`).
- **Kein endgültiges Löschen von Dateien:** `file_trash` legt in den Papierkorb, `file_move`/`file_copy` mit `overwrite` ebenso.
- **Apps nicht ungefragt starten:** Mit ausgeschaltetem „bei Bedarf starten“ melden lesende Aufrufe nur, dass die App nicht läuft.

## Offene Risiken

- Prompt-Injection lässt sich durch Kennzeichnung nur abschwächen. Der Nutzer sollte Sende- und Löschdialoge im Client lesen.
- Jeder lokale Prozess desselben Nutzers kann sich mit dem Socket der App verbinden (wie mit jedem anderen Nutzerprozess auch).

## Regeln für neue Tools

1. Niemals Werte in Skript- oder Shell-Code einsetzen.
2. Jeder Dateipfad läuft durch `resolveAllowed()`.
3. Alles, was nach außen wirkt (senden, teilen, ausführen) oder Daten vernichtet, ist `destructive`.
4. Standardmäßig die umkehrbare Variante anbieten (Entwurf statt Senden, Papierkorb statt Löschen).
5. Tools, die Inhalte Dritter zurückgeben, bekommen `untrusted: true`.
