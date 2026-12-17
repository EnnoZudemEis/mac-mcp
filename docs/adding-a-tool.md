# Ein neues Tool hinzufügen

## 1. Weg wählen

- App nur per AppleScript erreichbar (Mail, Notizen, Kontakte, Musik, Finder …) → **JXA**
- Es gibt ein Apple-Framework mit klarer API (EventKit, PDFKit, Contacts, Vision …) und JXA ist zu langsam → **Swift-Helfer**
- Kommandozeile oder Dateisystem reichen → **Node direkt**

## 2a. JXA-Aktion

In `src/jxa/<app>.js` einen Handler im Objekt `H` ergänzen:

```js
mark_all_read(a) {
  const mb = findMailbox(a.account, a.folder);
  const unread = mb.messages.whose({ readStatus: false });
  const n = unread.length;
  for (let i = 0; i < n; i++) unread[i].readStatus = true;
  return { marked: n };
},
```

Regeln: Argumente nur aus `a` lesen, Eigenschaften möglichst gesammelt abfragen, Ergebnisse als einfache Objekte zurückgeben,
Fehler mit verständlicher deutscher Meldung werfen. Ein neues Skript `src/jxa/<neu>.js` übernimmt das Gerüst
(`function run(argv)` + Dispatcher) aus einem bestehenden Skript.

## 2b. Helfer-Aktion

In `app/Helper/main.swift` im passenden `…Action`-Switch einen `case` ergänzen. Neuer Bereich: Funktion anlegen und im
Haupt-Switch unten eintragen. Rückgabe: `[String: Any]` oder Array davon, nur JSON-taugliche Werte, Datumswerte über `out(date)`.

## 3. Tool registrieren

In `src/tools/<bereich>.ts`:

```ts
defineTool(ctx, {
  name: "mark_all_emails_read",
  description: "Markiert alle ungelesenen Mails eines Ordners als gelesen.",
  kind: "write",                        // read | write | destructive
  input: { account: z.string(), folder: z.string().optional() },
  handler: (a) => runJxa("mail", "mark_all_read", a),
});
```

Neues Modul: `registerX` in `src/server.ts` in `MODULES` eintragen.

## 4. Prüfen

```bash
npm run build && npm test
node scripts/smoke.mjs '[["mark_all_emails_read",{"account":"…"}]]'
```

Dann das Tool in README.md (Tool-Liste) eintragen und bei Bedarf in `test/server.test.ts` die Erwartungen ergänzen.

## Checkliste

- [ ] `kind` korrekt (Senden/Löschen/Überschreiben = `destructive`)
- [ ] Bei `destructive`: in `describeAction()` (`src/lib/confirm.ts`) eine verständliche Beschreibung für den Bestätigungsdialog ergänzen.
  Sie dient auch als Ergebnis des Testlaufs (`preview: true`), den `defineTool` automatisch ergänzt.
- [ ] Nehmen Argumente Namen statt Adressen an: `prepare` in `defineTool` nutzen (läuft vor Dialog und Testlauf, siehe `src/lib/recipients.ts`)
- [ ] Lässt sich die Aktion umkehren: in `undoFor()` (`src/lib/undo.ts`) eine Umkehr-Anweisung ergänzen (Ergebnis muss die nötigen IDs bzw. den vorherigen Zustand enthalten)
- [ ] Schreibt das Tool in Kalender oder Erinnerungen: im Helfer `checkWritable(calendar)` aufrufen
- [ ] Keine Werte per String-Verkettung in Skriptcode oder Shell-Befehle
- [ ] Dateipfade über `resolveAllowed()`
- [ ] `limit` bei allem, was Listen liefert
- [ ] Fehlermeldung nennt die Abhilfe
