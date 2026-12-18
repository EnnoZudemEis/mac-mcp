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
- **Netzwerk:** Mac MCP ruft keine Dienste Dritter auf. Ausnahme ist der Bereich Karten: MapKit schickt Suchbegriffe, Start und Ziel
  wie die Karten-App an Apple. Wer das nicht möchte, schaltet „Karten“ im Tool-Profil ab. Der Bereich Wetter fragt Open-Meteo
  (Ortsname bzw. Koordinaten) und ist deshalb standardmäßig aus; er wird nur geladen, wenn er ausdrücklich eingeschaltet ist.
- **Mail-Regeln:** `create_mail_rule` kann nur verschieben, kopieren und markieren. Weiterleiten, Umleiten, automatische Antworten,
  Löschen und Skripte sind bewusst nicht möglich, damit eine präparierte Mail keine dauerhafte Ausleitung einrichten kann.
- **Suchindex:** `semantic_index_update` legt Ausschnitte (bis 1500 Zeichen) von Notizen, Mails und iMessages in
  `~/Library/Application Support/MacMCP/semantic-index.sqlite` ab (Rechte 0600). Die Vektoren berechnet NaturalLanguage auf dem Gerät,
  nichts verlässt den Mac. Löschen: Datei entfernen oder Bereich „Semantische Suche“ abschalten.
- **HTTP-Zugang (standardmäßig aus):** nur an 127.0.0.1 gebunden, Bearer-Token (32 Zufallsbytes, im Schlüsselbund, zeitkonstant
  verglichen), Host-Kopf geprüft gegen DNS-Rebinding. Der Server läuft als Kind der App und hat deren Freigaben; Einstellungen
  gelten nach einem automatischen Neustart sofort, auch der Not-Aus.
- **Anmeldung bei Microsoft, Google, Slack:** OAuth mit PKCE über den Browser, Rückkehr nur an `localhost:47301`, `state` wird geprüft.
  Zugriffs- und Erneuerungstokens liegen im Schlüsselbund; der Server bekommt nur kurzlebige Zugriffstokens über `token.sock` (0600).
  Senden (Mail, Slack) ist `destructive` und läuft durch den Bestätigungsdialog.
- **Cloud-Dienste:** Todoist und Notion nur mit persönlichem Token, das im Schlüsselbund liegt (nur auf diesem Mac, nach der ersten
  Entsperrung). Die App reicht es als Umgebungsvariable an ihre eigenen Server-Prozesse weiter; ohne Token gibt es die Tools nicht.
- **Rate-Limits:** Pro Sitzung höchstens 30 destruktive Aktionen (Senden, Löschen, Überschreiben) und 200 Änderungen in 10 Minuten
  (`MAC_MCP_RATE_LIMIT_DESTRUCTIVE`, `MAC_MCP_RATE_LIMIT_WRITE`). Geprüft wird vor dem Bestätigungsdialog, damit eine Schleife keine
  Dialogflut erzeugt; gezählt werden nur ausgeführte Aktionen, keine Testläufe.
- **Not-Aus:** Menüpunkt „Not-Aus: alle Schreibzugriffe stoppen“ schaltet sofort „Nur lesen“ ein und beendet alle laufenden
  Server-Prozesse. Clients verbinden sich neu und bekommen nur noch lesende Tools. Aufheben über den Schalter „Nur lesen“.
- **Schreibrechte pro Bereich:** In der App (Einstellungen › Schreibrechte) lassen sich einzelne Bereiche auf „nur lesen“ stellen
  (`MAC_MCP_READONLY_MODULES`); deren schreibende Tools werden gar nicht erst angeboten. Für Kalender und Erinnerungen lässt sich
  zusätzlich eine Auswahl einzelner Kalender bzw. Listen freigeben. Das prüft der Helfer am tatsächlichen Ziel (auch beim Verschieben
  und beim Standardkalender), nicht anhand der Argumente.
- **Testlauf:** Destruktive Tools nehmen `preview: true` an und liefern dann nur die Beschreibung aus `describeAction()`,
  ohne Dialog, Ausführung oder Protokolleintrag.
- **Bestätigungsdialog in der App:** Vor Senden, Löschen, Überschreiben und Kurzbefehlen zeigt Mac MCP einen eigenen Dialog
  mit Empfängern, Betreff, Textvorschau bzw. dem Titel des betroffenen Eintrags. Eine Anweisung in einer Mail kann diesen Dialog
  nicht bestätigen. Ohne Antwort wird nach 2 Minuten abgelehnt; ist die App nicht erreichbar, ebenfalls (fail closed).
  Der Dialog nennt den Client und zeigt beim Ersetzen einer Notiz oder Überschreiben einer Datei ein Zeilen-Diff (alt/neu); dafür liest
  der Server die bisherige Fassung nur innerhalb der Pfad-Sandbox, und das Diff geht nie an den Agenten (auch nicht im Testlauf).
  „Für diese Sitzung erlauben“ gilt pro Tool und Client-Sitzung, nur bis zum Neustart der App; Not-Aus und „Zurücksetzen“ heben es auf.
  „Immer erlauben“ gilt pro Tool und lässt sich im Menü zurücksetzen. Abschaltbar im Menü („Vor Senden und Löschen nachfragen“).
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
- **Pause und Privatmodus:** Die App schreibt `~/Library/Application Support/MacMCP/policy.json` (0600, atomar). Der Server liest sie
  bei jedem Aufruf. Während einer Pause lehnt er jeden Aufruf ab. Ausgeschlossene Mailordner, Notizordner, Ordner und Kontakte werden aus allen
  Ergebnissen entfernt (auch Suche und Tagesüberblick); Argumente, die direkt darauf zeigen, werden abgelehnt. Schreibende Tools, die eine
  Notiz oder einen Kontakt nur über die ID ansprechen, schlagen vorher Ordner bzw. Namen nach. Die Pfad-Sandbox sperrt
  ausgeschlossene Ordner. Der semantische Index kann solche Inhalte enthalten, liefert sie aber nicht aus.
- **Aktivitätsprotokoll:** Jeder Tool-Aufruf, auch lesend, geht als Metadaten an die App (`events.sock`, 0600):
  Tool, Bereich, Art, Client-Name, Status, Dauer, Antwortgröße, Anzahl Einträge, ggf. externer Dienst und eine grobe
  Fehlerart. Nie Argumente, Inhalte oder Fehlertexte. Die App speichert sie 30 Tage in `events-*.jsonl` (0600).
  Abschaltbar in den Einstellungen; „Leeren“ löscht alle Dateien.
- **Rückgängig:** Umkehrbare Aktionen speichern im Protokoll eine Umkehr-Anweisung (nur IDs, Referenzen, Pfade). `undo_action` ist
  `destructive`, läuft also durch den Bestätigungsdialog, überschreibt beim Zurückverschieben nichts und hält sich an gesperrte Bereiche.
  Ohne Protokoll (`MAC_MCP_AUDIT=0`) gibt es kein Rückgängig.
- **iMessage nur lesend:** Die Datenbank `chat.db` wird ausschließlich lesend geöffnet (`mode=ro`). Senden läuft über die Nachrichten-App und ist `destructive`.
- **Screenshots** werden nur auf Anfrage gemacht, in einem temporären Ordner erzeugt und danach gelöscht (außer bei `save_to`).
- **Kein endgültiges Löschen von Dateien:** `file_trash` legt in den Papierkorb, `file_move`/`file_copy` mit `overwrite` ebenso.
- **Apps nicht ungefragt starten:** Mit ausgeschaltetem „bei Bedarf starten“ melden lesende Aufrufe nur, dass die App nicht läuft.

## Offene Risiken

- Prompt-Injection lässt sich durch Kennzeichnung nur abschwächen. Der Bestätigungsdialog fängt Senden und Löschen ab, aber nur,
  wenn der Nutzer ihn liest. „Immer erlauben“ für `send_email` oder `send_message` hebt diesen Schutz auf.
- Schreibende, nicht destruktive Aktionen (Entwurf, Termin anlegen, Datei verschieben) laufen ohne Dialog.
- Entwicklungsstart ohne App (`node dist/index.js`) fragt nicht nach.
- Jeder lokale Prozess desselben Nutzers kann sich mit dem Socket der App verbinden (wie mit jedem anderen Nutzerprozess auch).

## Regeln für neue Tools

1. Niemals Werte in Skript- oder Shell-Code einsetzen.
2. Jeder Dateipfad läuft durch `resolveAllowed()`.
3. Alles, was nach außen wirkt (senden, teilen, ausführen) oder Daten vernichtet, ist `destructive`.
4. Standardmäßig die umkehrbare Variante anbieten (Entwurf statt Senden, Papierkorb statt Löschen).
5. Tools, die Inhalte Dritter zurückgeben, bekommen `untrusted: true`.
- **Apple Intelligence:** Zusammenfassen und Einordnen laufen mit dem Modell auf dem Gerät (Foundation Models); der Text verlässt
  den Mac nicht. Inhalte werden im Prompt als Material abgegrenzt; das kleine Modell lässt sich trotzdem von Anweisungen im Text
  beeinflussen (besonders bei ai_classify). Ergebnisse sind daher als nicht vertrauenswürdig gekennzeichnet. Für Mails, Notizen und
  Dateien gelten Privatmodus und Pfad-Sandbox wie bei den übrigen Tools.
- **Bear:** Die Datenbank wird nur lesend geöffnet (`mode=ro`); verschlüsselte Notizen liefern keinen Inhalt. Geschrieben wird
  ausschließlich über Bears URL-Schema (`create`, `add-text`), jeder Wert einzeln URL-kodiert, geöffnet mit `/usr/bin/open -g`.
- **Meeting-Links:** `join_next_meeting` öffnet nur https-Links bekannter Meeting-Dienste (Zoom, Teams, Meet, Webex, FaceTime,
  GoTo, Whereby, Jitsi) bzw. deren App-Schemata, nie beliebige Links aus Einladungen (die stammen von Dritten). Geöffnet wird
  über `/usr/bin/open` mit dem Link als einzelnem Argument.
