// JXA: Nachrichten senden. Called as: osascript -l JavaScript messages.js '{"action":"send","args":{...}}'
// Lesen läuft über den Swift-Helfer (chat.db), hier nur das Senden über die Nachrichten-App.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Messages");

  function serviceAccount(type) {
    const accs = app.accounts().filter(function (a) {
      try { return String(a.serviceType()).toLowerCase() === type.toLowerCase(); } catch (e) { return false; }
    });
    if (!accs.length) throw new Error("Kein " + type + "-Konto in Nachrichten eingerichtet.");
    const active = accs.filter(function (a) {
      try { return a.enabled() && String(a.connectionStatus()) === "connected"; } catch (e) { return false; }
    });
    if (!active.length) {
      throw new Error(type + " ist in Nachrichten auf diesem Mac nicht aktiv (abgemeldet oder deaktiviert). " +
        "Bitte in Nachrichten › Einstellungen › iMessage anmelden" + (type === "iMessage" ? ", oder mit service: \"SMS\" über das iPhone senden." : "."));
    }
    return active[0];
  }

  const H = {
    send(a) {
      if (!a.text) throw new Error("text fehlt");
      let target = null;
      let via = "";
      if (a.chat) {
        try {
          const c = app.chats.byId(a.chat);
          c.id();
          target = c;
          via = "chat";
        } catch (e) { target = null; }
      }
      if (!target) {
        if (!a.to) throw new Error("Empfänger fehlt: to (Telefonnummer/E-Mail) oder chat (ID aus list_message_chats).");
        const acc = serviceAccount(a.service || "iMessage");
        target = acc.participants.byName(a.to);
        via = a.service || "iMessage";
      }
      app.send(a.text, { to: target });
      return { sent: true, via: via, to: a.chat || a.to };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
