# Gmail, Outlook, Drive & Co. ohne Cloud-Anmeldung

Die Anbindung an Microsoft 365, Google und Slack („Verbinden“ in Mac MCP › Einstellungen › Cloud-Dienste) läuft über
Apps des Herausgebers, die **noch nicht von Microsoft bzw. Google geprüft** sind. Solange das so ist:

| Dienst | Was du merkst |
|---|---|
| Google | Hinweis „Google hat diese App nicht überprüft“ (über „Erweitert“ fortfahren); die Anmeldung läuft nach **7 Tagen** ab; höchstens 100 Personen können sich anmelden |
| Microsoft 365 | Hinweis „nicht verifizierter Herausgeber“; manche Firmen erlauben die Anmeldung nur nach Freigabe durch die IT |
| Slack | Anmeldung läuft nach **30 Tagen** ab; manche Workspaces verlangen eine Freigabe durch Administratoren |

Für die meisten Aufgaben geht es auch **ganz ohne Cloud-Anmeldung**, weil Mac MCP die Apps auf deinem Mac nutzt:

## Mails und Kalender über Apple Mail und Kalender

1. Systemeinstellungen › **Internetaccounts** (in Mac MCP: Einstellungen › Cloud-Dienste › „Internetaccounts öffnen“)
2. Google, Microsoft Exchange/Outlook.com, Yahoo oder ein anderes Konto hinzufügen, **Mail** und **Kalender** einschalten
3. Fertig: Claude liest und schreibt diese Mails und Termine mit den normalen Tools
   (`list_emails`, `search_emails`, `create_draft`, `list_calendar_events`, `find_free_time` …)

## Mails über Thunderbird

Konto in Thunderbird einrichten (Gmail und Outlook gehen dort mit der normalen Anmeldung). In Thunderbird muss die
**globale Suche** eingeschaltet sein (Einstellungen › Allgemein › „Globale Suche und Indexierung“). Dann nutzt Claude
`thunderbird_search_emails`, `thunderbird_read_email` und `thunderbird_search_contacts`; neue Mails öffnet
`thunderbird_compose` als Entwurf, gesendet wird nur von dir.

## Dateien aus Google Drive und OneDrive

„Google Drive für den Desktop“ bzw. die OneDrive-App installieren. Die Dateien erscheinen unter
`~/Library/CloudStorage/…`; Claude findet und liest sie mit `file_search` und `file_read` (Word, Excel, PDF …).

## Was nur mit Cloud-Anmeldung geht

Teams-Chats, Slack, Google Docs direkt aus der Cloud (ohne Desktop-App) und Senden über Gmail/Outlook ohne Apple Mail.
