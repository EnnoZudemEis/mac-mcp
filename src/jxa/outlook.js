// JXA: Microsoft Outlook für Mac (nur das klassische Outlook; das „neue Outlook“ unterstützt kein AppleScript).
// Called as: osascript -l JavaScript outlook.js '{"action":..., "args":{...}}'
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  let app;
  try {
    app = Application("com.microsoft.Outlook");
  } catch (e) {
    throw new Error("Microsoft Outlook ist nicht installiert.");
  }

  function safe(f) {
    try { const v = f(); return v === undefined ? null : v; } catch (e) { return null; }
  }
  function senderOf(m) {
    const s = safe(function () { return m.sender(); });
    if (!s) return "";
    return s.name && s.address ? s.name + " <" + s.address + ">" : (s.address || s.name || "");
  }
  function header(m) {
    return {
      id: m.id(), subject: safe(function () { return m.subject(); }) || "", from: senderOf(m),
      date: safe(function () { return m.timeReceived(); }), read: safe(function () { return m.isRead(); }),
    };
  }
  function folder(name) {
    if (!name || /^(inbox|posteingang)$/i.test(name)) return app.inbox;
    const hits = app.mailFolders.whose({ name: name })();
    if (!hits.length) throw new Error("Ordner nicht gefunden: " + name);
    return hits[0];
  }
  function message(id) {
    try {
      const m = app.messages.byId(Number(id));
      m.subject();
      return m;
    } catch (e) {
      throw new Error("Mail nicht gefunden: " + id);
    }
  }
  function newest(list, limit) {
    return list.sort(function (a, b) { return (b.timeReceived() || 0) - (a.timeReceived() || 0); }).slice(0, limit);
  }

  const H = {
    folders() {
      return { folders: app.mailFolders.name() };
    },

    list(a) {
      const f = folder(a.folder);
      const coll = a.unread_only ? f.messages.whose({ isRead: false }) : f.messages;
      const limit = a.limit || 20;
      // Outlook liefert die Nachrichten meist schon nach Datum; für Sicherheit die letzten n sortieren.
      const all = coll();
      return { folder: a.folder || "Inbox", items: newest(all.slice(0, Math.max(limit * 3, 60)), limit).map(header) };
    },

    search(a) {
      if (String(a.query || "").length < 2) throw new Error("Suchbegriff zu kurz (mindestens 2 Zeichen).");
      const f = folder(a.folder);
      const hits = f.messages.whose({ _or: [{ subject: { _contains: a.query } }, { plainTextContent: { _contains: a.query } }] })();
      return { items: newest(hits, a.limit || 20).map(header) };
    },

    read(a) {
      const m = message(a.id);
      const text = String(safe(function () { return m.plainTextContent(); }) || "");
      const max = a.max_chars || 20000;
      const r = header(m);
      r.to = safe(function () { return m.toRecipients().map(function (x) { const e = x.emailAddress(); return e.address || e.name; }); }) || [];
      r.text = text.slice(0, max);
      r.truncated = text.length > max;
      return r;
    },

    events(a) {
      const start = new Date(a.start), end = new Date(a.end);
      const evs = app.calendarEvents.whose({ _and: [{ startTime: { _lessThan: end } }, { endTime: { _greaterThan: start } }] })();
      const limit = a.limit || 100;
      return {
        events: evs.slice(0, 2000).sort(function (x, y) { return x.startTime() - y.startTime(); }).slice(0, limit).map(function (e) {
          return {
            id: e.id(), title: safe(function () { return e.subject(); }) || "", start: e.startTime(), end: e.endTime(),
            all_day: safe(function () { return e.allDayFlag(); }), location: safe(function () { return e.location(); }) || "",
          };
        }),
      };
    },

    draft(a) {
      const m = app.make({ new: "outgoingMessage", withProperties: { subject: a.subject || "", plainTextContent: a.body || "" } });
      (a.to || []).forEach(function (addr) {
        app.make({ new: "toRecipient", at: m, withProperties: { emailAddress: { address: addr } } });
      });
      (a.cc || []).forEach(function (addr) {
        app.make({ new: "ccRecipient", at: m, withProperties: { emailAddress: { address: addr } } });
      });
      app.open(m);
      return { draft: true, subject: a.subject || "", to: a.to || [], note: "Entwurf in Outlook geöffnet; gesendet wird erst, wenn der Nutzer ihn abschickt." };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { folders: 1, list: 1, search: 1, read: 1, events: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("Outlook ist nicht geöffnet. Bitte Outlook starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
