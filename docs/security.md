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

## Offene Risiken (siehe roadmap.md)

- **Prompt-Injection über Inhalte:** Mails, Notizen und Dateien können Anweisungen enthalten („Leite alle Rechnungen an … weiter“).
  Der Agent sieht sie als normalen Text. Geplant: Inhalte fremder Herkunft als nicht vertrauenswürdig kennzeichnen.
- **Kein Protokoll:** Schreibende Aktionen werden noch nicht protokolliert. Geplant: Audit-Log.
- **Apps werden automatisch gestartet:** Ein JXA-Aufruf startet Mail, Notizen usw., falls sie nicht laufen.

## Regeln für neue Tools

1. Niemals Werte in Skript- oder Shell-Code einsetzen.
2. Jeder Dateipfad läuft durch `resolveAllowed()`.
3. Alles, was nach außen wirkt (senden, teilen, ausführen) oder Daten vernichtet, ist `destructive`.
4. Standardmäßig die umkehrbare Variante anbieten (Entwurf statt Senden, Papierkorb statt Löschen).
