// JXA: Mail.app. Called as: osascript -l JavaScript mail.js '{"action":..., "args":{...}}'
// Messages are addressed by a ref "account/mailbox/id" (parts URI-encoded); "-" as account = unified inbox source.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Mail");

  function findAccount(name) {
    const hits = app.accounts.whose({ name: name })();
    if (hits.length) return hits[0];
    const all = app.accounts();
    for (let i = 0; i < all.length; i++) {
      if (all[i].emailAddresses().indexOf(name) >= 0) return all[i];
    }
    throw new Error("Konto nicht gefunden: " + name + ". Vorhanden: " + all.map(function (a) { return a.name(); }).join(", "));
  }

  function findMailbox(accountName, mailboxName) {
    if (!accountName) {
      if (!mailboxName || /^inbox$/i.test(mailboxName)) return app.inbox;
      throw new Error("Für einen anderen Ordner als den Posteingang bitte auch das Konto angeben.");
    }
    const acc = findAccount(accountName);
    const wanted = mailboxName || "INBOX";
    const boxes = acc.mailboxes();
    const names = boxes.map(function (b) { return b.name(); });
    let idx = names.indexOf(wanted);
    if (idx < 0) {
      const lower = wanted.toLowerCase();
      idx = names.findIndex(function (n) { return n.toLowerCase() === lower; });
    }
    if (idx < 0 && /^inbox$/i.test(wanted)) {
      idx = names.findIndex(function (n) { return /^(inbox|posteingang)$/i.test(n); });
    }
    if (idx < 0) throw new Error("Ordner nicht gefunden: " + wanted + ". Vorhanden: " + names.join(", "));
    return boxes[idx];
  }

  function refOf(m) {
    const mb = m.mailbox();
    return encodeURIComponent(mb.account().name()) + "/" + encodeURIComponent(mb.name()) + "/" + m.id();
  }

  function byRef(ref) {
    const parts = String(ref).split("/");
    if (parts.length !== 3) throw new Error("Ungültige Mail-Referenz: " + ref);
    const mb = findMailbox(decodeURIComponent(parts[0]), decodeURIComponent(parts[1]));
    const hits = mb.messages.whose({ id: Number(parts[2]) })();
    if (!hits.length) throw new Error("Mail nicht gefunden (evtl. verschoben oder gelöscht): " + ref);
    return hits[0];
  }

  function header(m) {
    return {
      ref: refOf(m), subject: m.subject(), from: m.sender(), date: m.dateReceived(),
      read: m.readStatus(), flagged: m.flaggedStatus(),
    };
  }

  function firstN(coll, limit) {
    const n = Math.min(limit, coll.length);
    const out = [];
    for (let i = 0; i < n; i++) out.push(header(coll[i]));
    return out;
  }

  function addRecipients(msg, kind, list) {
    (list || []).forEach(function (addr) {
      const r = kind === "to" ? app.ToRecipient({ address: addr })
        : kind === "cc" ? app.CcRecipient({ address: addr }) : app.BccRecipient({ address: addr });
      msg[kind === "to" ? "toRecipients" : kind === "cc" ? "ccRecipients" : "bccRecipients"].push(r);
    });
  }

  function compose(a, visible) {
    if (!a.to || !a.to.length) throw new Error("Mindestens ein Empfänger (to) ist nötig.");
    const msg = app.OutgoingMessage({ subject: a.subject || "", content: a.body || "", visible: visible });
    app.outgoingMessages.push(msg);
    addRecipients(msg, "to", a.to);
    addRecipients(msg, "cc", a.cc);
    addRecipients(msg, "bcc", a.bcc);
    if (a.from) msg.sender = a.from;
    (a.attachments || []).forEach(function (p) {
      msg.content.attachments.push(app.Attachment({ fileName: Path(p) }));
    });
    return msg;
  }

  const H = {
    accounts() {
      return app.accounts().map(function (acc) {
        return { name: acc.name(), emails: acc.emailAddresses(), enabled: acc.enabled() };
      });
    },

    folders(a) {
      const accs = a.account ? [findAccount(a.account)] : app.accounts();
      const out = [];
      accs.forEach(function (acc) {
        acc.mailboxes().forEach(function (mb) {
          out.push({ account: acc.name(), name: mb.name(), unread: mb.unreadCount() });
        });
      });
      return out;
    },

    list(a) {
      const mb = findMailbox(a.account, a.folder);
      const coll = a.unread_only ? mb.messages.whose({ readStatus: false }) : mb.messages;
      return firstN(coll, a.limit || 25);
    },

    read(a) {
      const m = byRef(a.ref);
      let body = m.content() || "";
      const max = a.max_chars || 20000;
      const truncated = body.length > max;
      if (truncated) body = body.slice(0, max);
      let attachments = [];
      try { attachments = m.mailAttachments.name(); } catch (e) {}
      const h = header(m);
      h.to = m.toRecipients.address();
      h.cc = m.ccRecipients.address();
      h.reply_to = m.replyTo();
      h.attachments = attachments;
      h.body = body;
      h.truncated = truncated;
      if (a.mark_read) m.readStatus = true;
      return h;
    },

    search(a) {
      const q = a.query;
      const field = a.field || "any";
      const conds = [];
      if (field === "any" || field === "subject") conds.push({ subject: { _contains: q } });
      if (field === "any" || field === "from") conds.push({ sender: { _contains: q } });
      if (field === "body") conds.push({ content: { _contains: q } });
      const limit = a.limit || 25;
      const boxes = a.account ? [findMailbox(a.account, a.folder)] : [app.inbox];
      let out = [];
      boxes.forEach(function (mb) {
        const coll = mb.messages.whose(conds.length === 1 ? conds[0] : { _or: conds });
        out = out.concat(firstN(coll, limit - out.length));
      });
      return out;
    },

    draft(a) {
      const msg = compose(a, true);
      try { msg.save(); } catch (e) {}
      return { created: true, note: "Entwurf ist in Mail geöffnet und gespeichert, aber nicht gesendet." };
    },

    send(a) {
      const msg = compose(a, false);
      const ok = msg.send();
      return { sent: ok !== false, to: a.to, subject: a.subject || "" };
    },

    reply(a) {
      const m = byRef(a.ref);
      const send = !!a.send;
      const r = m.reply({ openingWindow: !send, replyToAll: !!a.reply_all });
      let quoted = "";
      try { quoted = r.content() || ""; } catch (e) {}
      r.content = (a.body || "") + (quoted ? "\n\n" + quoted : "");
      if (send) { r.send(); return { sent: true, ref: a.ref }; }
      try { r.save(); } catch (e) {}
      return { sent: false, note: "Antwort ist in Mail geöffnet, aber nicht gesendet.", ref: a.ref };
    },

    move(a) {
      const m = byRef(a.ref);
      const source = m.mailbox().account().name();
      const target = findMailbox(a.target_account || source, a.target_folder);
      app.move(m, { to: target });
      return { moved: true, to: (a.target_account || source) + "/" + target.name() };
    },

    mark_read(a) {
      const m = byRef(a.ref);
      m.readStatus = a.read === undefined ? true : a.read;
      return header(m);
    },

    flag(a) {
      const m = byRef(a.ref);
      m.flaggedStatus = a.flagged === undefined ? true : a.flagged;
      return header(m);
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
