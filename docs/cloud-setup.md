# Cloud-Dienste einrichten (einmalig, für den Herausgeber)

Nutzer verbinden Microsoft 365, Google und Slack mit einem Klick auf **„Verbinden“** (Mac MCP › Einstellungen › Cloud-Dienste):
Der Browser öffnet sich, sie melden sich an, fertig. Damit das geht, registriert der Herausgeber **einmal** je Dienst eine App
und trägt die öffentlichen Client-IDs in `app/MacMCP/OAuth.swift` (`OAuthClients`) ein. Danach ein Release bauen.

Solange die Apps nicht geprüft sind, zeigt Mac MCP die Grenzen in den Einstellungen an (`verified`, `limits`,
`alternative` in `OAuthProvider`). Nach einer Prüfung `verified: true` setzen. Für Nutzer: docs/cloud-alternatives.md.

Für alle drei gilt:

- **Rückleitungsadresse (Redirect URI):** `http://localhost:47301/oauth/callback`
- **Art der App:** öffentlicher Client / Desktop-App mit **PKCE**, kein geheimer Schlüssel in der App
  (Ausnahme Google, siehe unten)
- Tokens liegen beim Nutzer im Schlüsselbund; die App erneuert sie selbst.

Neuer Dienst später: Eintrag in `OAuthProvider.all` (Adressen, Berechtigungen, Auswertung der Antwort) und ein Tool-Modul
in `src/tools/`, das `cloudFetch("<id>", …)` nutzt; in `src/server.ts` registrieren. Dienste mit einfachem API-Token
(wie Todoist, Notion) kommen in `CloudToken` (`app/MacMCP/CloudView.swift`).

## Microsoft 365 (Outlook, Kalender, OneDrive, Teams-Chats)

1. <https://entra.microsoft.com> › Anwendungen › App-Registrierungen › **Neue Registrierung**
2. Name „Mac MCP“; Kontotypen: **Konten in einem beliebigen Organisationsverzeichnis und persönliche Microsoft-Konten**
3. Umleitungs-URI: Plattform **Öffentlicher Client/nativ (mobil und Desktop)**, `http://localhost:47301/oauth/callback`
4. Authentifizierung › **Öffentliche Clientflows zulassen: Ja**
5. API-Berechtigungen (Microsoft Graph, delegiert): `User.Read`, `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`,
   `Files.Read.All`, `Chat.Read`, `offline_access`
6. **Anwendungs-ID (Client)** in `OAuthClients.microsoft` eintragen

Hinweis: Manche Firmen erlauben Nutzern keine Zustimmung zu fremden Apps; dann muss deren Administrator zustimmen.
Mit einer Herausgeberüberprüfung (Microsoft Partner Network) erscheint „Mac MCP“ als verifizierter Herausgeber.

## Google (Gmail, Kalender, Drive)

1. <https://console.cloud.google.com> › neues Projekt „Mac MCP“
2. APIs aktivieren: **Gmail API**, **Google Calendar API**, **Google Drive API**
3. OAuth-Zustimmungsbildschirm (Google Auth Platform): Typ **Extern**, App-Name, Support-Mail; Bereiche:
   `openid`, `email`, `gmail.readonly`, `gmail.compose`, `calendar.events`, `drive.readonly`
4. Clients › **Client erstellen** › Typ **Desktop-App**
5. **Client-ID** in `OAuthClients.google`, **Clientschlüssel** in `OAuthClients.googleSecret` eintragen
   (bei Desktop-Apps laut Google kein Geheimnis; PKCE schützt die Anmeldung)

Wichtig: Gmail-Lesen zählt bei Google zu den **eingeschränkten Bereichen**. Solange die App im Modus **Test** ist, können sich nur
eingetragene Testnutzer (bis 100) anmelden, und deren Anmeldung läuft nach **7 Tagen** ab. Für alle Nutzer muss die App
veröffentlicht und von Google geprüft werden (bei Gmail inklusive Sicherheitsbewertung). Für den Eigengebrauch reicht der Testmodus
mit der eigenen Adresse als Testnutzer.

## Slack (Kanäle, Direktnachrichten, Suche, senden)

1. <https://api.slack.com/apps> › **Create New App** › From scratch, Name „Mac MCP“, Workspace wählen
2. OAuth & Permissions › Redirect URLs: `http://localhost:47301/oauth/callback`
3. **User Token Scopes:** `channels:read`, `channels:history`, `groups:read`, `groups:history`, `im:read`, `im:history`,
   `mpim:read`, `mpim:history`, `users:read`, `search:read`, `chat:write`
4. **PKCE aktivieren** (OAuth & Permissions › „Opt in to PKCE“; nicht umkehrbar). Damit ist die App ein öffentlicher Client.
5. Für andere Workspaces: Manage Distribution › **Public Distribution** aktivieren
6. **Client ID** in `OAuthClients.slack` eintragen

Hinweis: Mit PKCE laufen Slack-Anmeldungen nach **30 Tagen** ab; danach in Mac MCP neu verbinden.
