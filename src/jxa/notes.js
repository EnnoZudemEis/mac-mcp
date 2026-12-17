// JXA: Notes. Called as: osascript -l JavaScript notes.js '{"action":..., "args":{...}}'
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Notes");

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function toHtml(text) {
    return String(text || "").split("\n").map(function (line) {
      return "<div>" + (line ? esc(line) : "<br>") + "</div>";
    }).join("");
  }
  function findFolder(name) {
    const hits = app.folders.whose({ name: name })();
    if (!hits.length) throw new Error("Ordner nicht gefunden: " + name);
    return hits[0];
  }
  function findNote(id) {
    const n = app.notes.byId(id);
    try { n.name(); } catch (e) { throw new Error("Notiz nicht gefunden: " + id); }
    return n;
  }
  const DELETED = ["Recently Deleted", "Zuletzt gelöscht"];
  function rows(coll) {
    const ids = coll.id();
    if (!ids.length) return [];
    const names = coll.name(), mods = coll.modificationDate();
    return ids.map(function (id, i) { return { id: id, name: names[i], modified: mods[i] }; });
  }
  function newestFirst(list, limit) {
    list.sort(function (a, b) { return b.modified - a.modified; });
    return list.slice(0, limit);
  }
  /** Alle Ordner außer „Zuletzt gelöscht“. */
  function liveFolders() {
    return app.folders().filter(function (f) { return DELETED.indexOf(f.name()) < 0; });
  }
  /** Notizen aus allen Ordnern außer dem Papierkorb, optional gefiltert. */
  function liveNotes(filter, limit) {
    let all = [];
    liveFolders().forEach(function (f) {
      all = all.concat(rows(filter ? f.notes.whose(filter) : f.notes));
    });
    return newestFirst(all, limit);
  }

  const H = {
    folders() {
      const out = [];
      app.accounts().forEach(function (acc) {
        acc.folders().forEach(function (f) {
          out.push({ account: acc.name(), name: f.name(), id: f.id(), notes: f.notes.length,
            deleted: DELETED.indexOf(f.name()) >= 0 });
        });
      });
      return out;
    },

    list(a) {
      const limit = a.limit || 25;
      return a.folder ? newestFirst(rows(findFolder(a.folder).notes), limit) : liveNotes(null, limit);
    },

    read(a) {
      const n = findNote(a.id);
      let text = n.plaintext() || "";
      const max = a.max_chars || 50000;
      const truncated = text.length > max;
      if (truncated) text = text.slice(0, max);
      return {
        id: n.id(), name: n.name(), folder: n.container().name(),
        created: n.creationDate(), modified: n.modificationDate(),
        text: text, truncated: truncated,
      };
    },

    /** Für den Suchindex: alle Notizen (ohne Papierkorb) mit Text, Eigenschaften gesammelt pro Ordner. */
    export(a) {
      const max = a.max_chars || 1500;
      const out = [];
      liveFolders().forEach(function (f) {
        const coll = f.notes;
        const ids = coll.id();
        if (!ids.length) return;
        const names = coll.name(), mods = coll.modificationDate(), texts = coll.plaintext();
        const folder = f.name();
        for (let i = 0; i < ids.length; i++) {
          out.push({ id: "note:" + ids[i], source: "notes", title: names[i], date: mods[i], ref: ids[i], folder: folder, text: (texts[i] || "").slice(0, max) });
        }
      });
      return out;
    },

    search(a) {
      const q = a.query;
      if (a.titles_only) return liveNotes({ name: { _contains: q } }, a.limit || 25);
      return liveNotes({ _or: [{ name: { _contains: q } }, { plaintext: { _contains: q } }] }, a.limit || 25);
    },

    create(a) {
      const folder = a.folder ? findFolder(a.folder) : app.defaultAccount().defaultFolder();
      const html = "<div><h1>" + esc(a.title) + "</h1></div>" + toHtml(a.body);
      const n = app.Note({ body: html });
      folder.notes.push(n);
      return { id: n.id(), name: n.name(), folder: folder.name() };
    },

    update(a) {
      const n = findNote(a.id);
      if (a.mode === "replace") {
        n.body = "<div><h1>" + esc(a.title || n.name()) + "</h1></div>" + toHtml(a.body);
      } else {
        n.body = n.body() + toHtml(a.body);
      }
      return { id: n.id(), name: n.name(), modified: n.modificationDate() };
    },

    create_folder(a) {
      const acc = a.account
        ? (function () { const h = app.accounts.whose({ name: a.account })(); if (!h.length) throw new Error("Konto nicht gefunden: " + a.account); return h[0]; })()
        : app.defaultAccount();
      if (acc.folders().some(function (f) { return f.name() === a.name; })) throw new Error("Ordner existiert bereits: " + a.name);
      const f = app.Folder({ name: a.name });
      acc.folders.push(f);
      return { created: true, account: acc.name(), name: a.name, id: f.id() };
    },

    move(a) {
      const n = findNote(a.id);
      const target = findFolder(a.folder);
      const from = n.container().name();
      app.move(n, { to: target });
      return { moved: true, id: a.id, name: n.name(), folder: target.name(), from_folder: from };
    },

    delete(a) {
      const n = findNote(a.id);
      const name = n.name();
      app.delete(n);
      return { deleted: true, id: a.id, name: name };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { folders: 1, list: 1, read: 1, search: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("Notizen ist nicht geöffnet. Bitte Notizen starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
