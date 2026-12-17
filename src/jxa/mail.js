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

  /** whose-Bedingungen für ungelesen/seit/bis. */
  function filters(a) {
    const c = [];
    if (a.unread_only) c.push({ readStatus: false });
    if (a.since) c.push({ dateReceived: { _greaterThan: new Date(a.since) } });
    if (a.before) c.push({ dateReceived: { _lessThan: new Date(a.before) } });
    return c;
  }
  function applyFilters(coll, conds) {
    if (!conds.length) return coll;
    return coll.whose(conds.length === 1 ? conds[0] : { _and: conds });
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
      return firstN(applyFilters(mb.messages, filters(a)), a.limit || 25);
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
      let boxes;
      if (a.account) {
        boxes = [findMailbox(a.account, a.folder)];
      } else if (!a.folder || /^inbox$/i.test(a.folder)) {
        boxes = [app.inbox];  // gemeinsamer Posteingang aller Konten
      } else {
        // Ordner gleichen Namens in allen Konten
        boxes = [];
        app.accounts().forEach(function (acc) {
          try { boxes.push(findMailbox(acc.name(), a.folder)); } catch (e) {}
        });
        if (!boxes.length) throw new Error("Ordner in keinem Konto gefunden: " + a.folder);
      }
      const text = conds.length === 1 ? conds[0] : { _or: conds };
      const all = [text].concat(filters(a));
      let out = [];
      boxes.forEach(function (mb) {
        if (out.length >= limit) return;
        const coll = mb.messages.whose(all.length === 1 ? all[0] : { _and: all });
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

    forward(a) {
      const m = byRef(a.ref);
      const send = !!a.send;
      if (!a.to || !a.to.length) throw new Error("Mindestens ein Empfänger (to) ist nötig.");
      const f = m.forward({ openingWindow: !send });
      addRecipients(f, "to", a.to);
      addRecipients(f, "cc", a.cc);
      let quoted = "";
      try { quoted = f.content() || ""; } catch (e) {}
      if (a.body) f.content = a.body + (quoted ? "\n\n" + quoted : "");
      if (send) { f.send(); return { sent: true, ref: a.ref, to: a.to }; }
      try { f.save(); } catch (e) {}
      return { sent: false, note: "Weiterleitung ist in Mail geöffnet, aber nicht gesendet.", ref: a.ref, to: a.to };
    },

    /** Kandidaten für einen Mail-Verlauf: gleicher Betreffkern in Ordner der Mail, Posteingang und Gesendet. */
    /** Für den Suchindex: Posteingang und Gesendet der letzten Tage, Eigenschaften gesammelt pro Postfach. */
    export(a) {
      const since = new Date(Date.now() - (a.days || 60) * 86400000);
      const per = a.per_box || 500;
      const max = a.max_chars || 1500;
      const out = [];
      app.accounts().forEach(function (acc) {
        try { if (!acc.enabled()) return; } catch (e) {}
        acc.mailboxes().forEach(function (b) {
          const n = b.name();
          if (!/^(inbox|posteingang|sent|gesendet|sent messages|gesendete)/i.test(n)) return;
          const coll = b.messages.whose({ dateReceived: { _greaterThan: since } });
          let ids;
          try { ids = coll.id(); } catch (e) { return; }
          if (!ids.length) return;
          const subjects = coll.subject(), senders = coll.sender(), dates = coll.dateReceived();
          const count = Math.min(ids.length, per);
          for (let i = 0; i < count; i++) {
            let text = "";
            try { text = coll[i].content().slice(0, max); } catch (e) {}
            const ref = encodeURIComponent(acc.name()) + "/" + encodeURIComponent(n) + "/" + ids[i];
            out.push({ id: "mail:" + ref, source: "mail", title: subjects[i] || "(ohne Betreff)", date: dates[i], ref: ref, text: "Von: " + senders[i] + "\n" + text });
          }
        });
      });
      return out;
    },

    rules() {
      const rules = app.rules();
      return rules.map(function (r) {
        const out = { name: r.name(), enabled: r.enabled(), all_conditions: r.allConditionsMustBeMet() };
        try {
          out.conditions = r.ruleConditions().map(function (c) {
            return { field: c.ruleType(), operator: c.qualifier(), value: c.expression() || "" };
          });
        } catch (e) { out.conditions = []; }
        const actions = [];
        try { if (r.shouldMoveMessage() && r.moveMessage()) actions.push("verschieben nach " + r.moveMessage().account().name() + "/" + r.moveMessage().name()); } catch (e) {}
        try { if (r.copyMessage()) actions.push("kopieren nach " + r.copyMessage().account().name() + "/" + r.copyMessage().name()); } catch (e) {}
        try { if (r.markRead()) actions.push("als gelesen markieren"); } catch (e) {}
        try { if (r.markFlagged()) actions.push("markieren"); } catch (e) {}
        try { if (r.deleteMessage()) actions.push("löschen"); } catch (e) {}
        try { if (r.forwardMessage()) actions.push("weiterleiten an " + r.forwardMessage()); } catch (e) {}
        try { if (r.redirectMessage()) actions.push("umleiten an " + r.redirectMessage()); } catch (e) {}
        try { if (r.replyText()) actions.push("automatisch antworten"); } catch (e) {}
        out.actions = actions;
        return out;
      });
    },

    create_rule(a) {
      const FIELD = { from: "from header", to: "to header", cc: "cc header", any_recipient: "any recipient", subject: "subject header", content: "message content" };
      const OP = { contains: "does contain value", not_contains: "does not contain value", begins_with: "begins with value", ends_with: "ends with value", equals: "equal to value" };
      if (app.rules.whose({ name: a.name })().length) throw new Error("Es gibt schon eine Regel „" + a.name + "“.");
      const target = a.move_to ? findMailbox(a.move_to.account, a.move_to.folder) : null;
      const copyTarget = a.copy_to ? findMailbox(a.copy_to.account, a.copy_to.folder) : null;
      const rule = app.Rule({ name: a.name, enabled: a.enabled !== false, allConditionsMustBeMet: a.match !== "any" });
      app.rules.push(rule);
      const r = app.rules.byName(a.name);
      a.conditions.forEach(function (c) {
        r.ruleConditions.push(app.RuleCondition({ ruleType: FIELD[c.field], qualifier: OP[c.operator || "contains"], expression: c.value }));
      });
      if (target) { r.shouldMoveMessage = true; r.moveMessage = target; }
      if (copyTarget) r.copyMessage = copyTarget;
      if (a.mark_read) r.markRead = true;
      if (a.mark_flagged) r.markFlagged = true;
      return H.rules().filter(function (x) { return x.name === a.name; })[0];
    },

    delete_rule(a) {
      const hits = app.rules.whose({ name: a.name })();
      if (!hits.length) throw new Error("Regel nicht gefunden: " + a.name);
      app.delete(hits[0]);
      return { deleted: true, name: a.name };
    },

    thread(a) {
      const m = byRef(a.ref);
      const subject = m.subject() || "";
      let core = subject;
      for (let i = 0; i < 10; i++) {
        const next = core.replace(/^\s*((re|aw|wg|fwd?|fw|antw|sv|vs|tr|rif|r)(\[\d+\])?\s*:\s*)/i, "");
        if (next === core) break;
        core = next;
      }
      core = core.trim();
      const acc = m.mailbox().account();
      const own = m.mailbox();
      let boxes = [own];
      acc.mailboxes().forEach(function (b) {
        const n = b.name();
        if (a.all_folders ? !/^(trash|papierkorb|deleted|gelöscht|junk|spam|werbung)/i.test(n)
          : /^(inbox|posteingang|sent|gesendet)/i.test(n)) boxes.push(b);
      });
      const seen = {};
      boxes = boxes.filter(function (b) { const k = b.name(); if (seen[k]) return false; seen[k] = 1; return true; });
      const per = a.scan_limit || 50;
      const out = [];
      boxes.forEach(function (b) {
        const coll = core ? b.messages.whose({ subject: { _contains: core } }) : b.messages.whose({ subject: "" });
        const n = Math.min(per, coll.length);
        for (let i = 0; i < n; i++) {
          const x = coll[i];
          const h = header(x);
          h.folder = b.name();
          h.message_id = x.messageId();
          h.to = x.toRecipients.address();
          if (a.include_body) {
            const body = x.content() || "";
            const max = a.max_chars || 2000;
            h.body = body.length > max ? body.slice(0, max) : body;
            h.truncated = body.length > max;
          }
          out.push(h);
        }
      });
      return { ref: a.ref, subject: subject, core: core, folders: boxes.map(function (b) { return b.name(); }), candidates: out };
    },

    move(a) {
      const m = byRef(a.ref);
      const source = m.mailbox().account().name();
      const target = findMailbox(a.target_account || source, a.target_folder);
      const mid = m.messageId();
      app.move(m, { to: target });
      let ref = null;
      for (let i = 0; i < 10 && !ref; i++) {
        const hits = target.messages.whose({ messageId: mid })();
        if (hits.length) ref = refOf(hits[0]); else delay(0.3);
      }
      return { moved: true, to: (a.target_account || source) + "/" + target.name(), ref: ref };
    },

    /** Für den Tagesüberblick: pro Konto ungelesene Mails im Posteingang + die neuesten N Kopfzeilen. */
    unread_summary(a) {
      const limit = a.limit === undefined ? 5 : a.limit;
      return app.accounts().filter(function (acc) { try { return acc.enabled(); } catch (e) { return true; } }).map(function (acc) {
        try {
          const mb = findMailbox(acc.name(), "INBOX");
          const unread = mb.unreadCount();
          const latest = limit > 0 && unread > 0 ? firstN(mb.messages.whose({ readStatus: false }), limit) : [];
          return { account: acc.name(), unread: unread, latest: latest };
        } catch (e) {
          return { account: acc.name(), error: String(e.message || e) };
        }
      });
    },

    attachments(a) {
      const m = byRef(a.ref);
      return m.mailAttachments().map(function (att) {
        let size = null;
        try { size = att.fileSize(); } catch (e) {}
        return { name: att.name(), size: size, mime: (function () { try { return att.mimeType(); } catch (e) { return ""; } })() };
      });
    },

    save_attachment(a) {
      const m = byRef(a.ref);
      const hits = m.mailAttachments().filter(function (att) { return att.name() === a.name; });
      if (!hits.length) throw new Error("Anhang nicht gefunden: " + a.name);
      app.save(hits[0], { in: Path(a.path) });
      return { saved: true, path: a.path };
    },

    delete(a) {
      const m = byRef(a.ref);
      const info = header(m);
      app.delete(m);
      return { deleted: true, note: "In den Papierkorb des Kontos verschoben.", mail: info };
    },

    create_folder(a) {
      const acc = findAccount(a.account);
      if (acc.mailboxes().some(function (b) { return b.name() === a.name; })) {
        throw new Error("Ordner existiert bereits: " + a.name);
      }
      const mb = app.Mailbox({ name: a.name });
      acc.mailboxes.push(mb);
      return { created: true, account: acc.name(), name: a.name };
    },

    mark_read(a) {
      const m = byRef(a.ref);
      const was = m.readStatus();
      m.readStatus = a.read === undefined ? true : a.read;
      return Object.assign(header(m), { previous_read: was });
    },

    flag(a) {
      const m = byRef(a.ref);
      const was = m.flaggedStatus();
      m.flaggedStatus = a.flagged === undefined ? true : a.flagged;
      return Object.assign(header(m), { previous_flagged: was });
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { accounts: 1, folders: 1, list: 1, read: 1, search: 1, attachments: 1, unread_summary: 1, thread: 1, rules: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("Mail ist nicht geöffnet. Bitte Mail starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
