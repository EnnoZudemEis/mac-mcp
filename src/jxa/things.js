// JXA: Things 3. Called as: osascript -l JavaScript things.js '{"action":..., "args":{...}}'
// Grundlage: Things AppleScript Guide (culturedcode.com/things/support/articles/4562654).
// Eingebaute Listen über ihre festen IDs, weil die Namen je nach Sprache der App anders lauten.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  let app;
  try {
    app = Application("com.culturedcode.ThingsMac");
  } catch (e) {
    throw new Error("Things 3 ist nicht installiert.");
  }

  const LISTS = {
    inbox: ["TMInboxListSource", "Inbox", "Eingang"],
    today: ["TMTodayListSource", "Today", "Heute"],
    anytime: ["TMNextListSource", "Anytime", "Jederzeit"],
    upcoming: ["TMCalendarListSource", "Upcoming", "Geplant"],
    someday: ["TMSomedayListSource", "Someday", "Irgendwann"],
    logbook: ["TMLogbookListSource", "Logbook", "Logbuch"],
  };

  function builtInList(key) {
    const ids = LISTS[key];
    if (!ids) throw new Error("Unbekannte Liste: " + key + ". Erlaubt: " + Object.keys(LISTS).join(", "));
    try {
      const l = app.lists.byId(ids[0]);
      l.name();
      return l;
    } catch (e) { /* weiter mit Namen */ }
    for (let i = 1; i < ids.length; i++) {
      try {
        const l = app.lists.byName(ids[i]);
        l.name();
        return l;
      } catch (e) { /* nächster Name */ }
    }
    throw new Error("Liste „" + key + "“ in Things nicht gefunden.");
  }

  function project(name) {
    const hits = app.projects.whose({ name: name })();
    if (!hits.length) throw new Error("Projekt nicht gefunden: " + name);
    return hits[0];
  }
  function area(name) {
    const hits = app.areas.whose({ name: name })();
    if (!hits.length) throw new Error("Bereich nicht gefunden: " + name);
    return hits[0];
  }
  function byId(id) {
    try {
      const t = app.toDos.byId(id);
      t.name();
      return t;
    } catch (e) {
      throw new Error("Aufgabe nicht gefunden: " + id);
    }
  }
  function safe(f) {
    try { const v = f(); return v === undefined ? null : v; } catch (e) { return null; }
  }
  function nameOf(spec) {
    return safe(function () { const o = spec(); return o ? o.name() : null; });
  }
  function tags(s) {
    return s ? String(s).split(",").map(function (t) { return t.trim(); }).filter(Boolean) : [];
  }

  /** Aufgaben einer Sammlung, Eigenschaften gesammelt gelesen (schnell), Projekt/Bereich einzeln. */
  function rows(coll, limit, full) {
    const ids = coll.id();
    const n = Math.min(ids.length, limit);
    if (!n) return [];
    const names = coll.name(), status = coll.status(), due = coll.dueDate(), tagNames = coll.tagNames();
    const act = safe(function () { return coll.activationDate(); });
    const notes = full ? coll.notes() : null;
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = coll[i];
      const row = {
        id: ids[i], name: names[i], status: status[i],
        when: act ? act[i] : null, deadline: due[i], tags: tags(tagNames[i]),
        project: nameOf(function () { return t.project(); }), area: nameOf(function () { return t.area(); }),
      };
      if (full) row.notes = String(notes[i] || "").slice(0, 2000);
      out.push(row);
    }
    return out;
  }

  function detail(t) {
    return {
      id: t.id(), name: t.name(), status: t.status(), notes: t.notes() || "",
      when: safe(function () { return t.activationDate(); }), deadline: t.dueDate(),
      created: t.creationDate(), modified: t.modificationDate(), completed: t.completionDate(),
      tags: tags(t.tagNames()),
      project: nameOf(function () { return t.project(); }), area: nameOf(function () { return t.area(); }),
    };
  }

  function applyPlacement(t, a) {
    if (a.project) t.project = project(a.project);
    else if (a.area) t.area = area(a.area);
    if (a.when === "today") app.move(t, { to: builtInList("today") });
    else if (a.when === "anytime") app.move(t, { to: builtInList("anytime") });
    else if (a.when === "someday") app.move(t, { to: builtInList("someday") });
    else if (a.when) app.schedule(t, { for: new Date(a.when) });
  }

  const H = {
    lists() {
      return {
        lists: Object.keys(LISTS),
        projects: app.projects.whose({ status: "open" }).name(),
        areas: app.areas.name(),
        tags: app.tags.name(),
      };
    },

    list(a) {
      const limit = a.limit || 50;
      let coll;
      if (a.project) coll = project(a.project).toDos;
      else if (a.area) coll = area(a.area).toDos;
      else if (a.tag) coll = app.tags.byName(a.tag).toDos;
      else coll = builtInList(a.list || "today").toDos;
      return { items: rows(coll, limit, !!a.details) };
    },

    search(a) {
      const q = String(a.query || "").toLowerCase();
      if (q.length < 2) throw new Error("Suchbegriff zu kurz (mindestens 2 Zeichen).");
      const coll = app.toDos.whose({ _or: [{ name: { _contains: a.query } }, { notes: { _contains: a.query } }] });
      const items = rows(coll, a.limit || 30, false).filter(function (r) {
        return a.include_completed || r.status === "open";
      });
      return { items: items };
    },

    get(a) {
      return detail(byId(a.id));
    },

    add(a) {
      const props = { name: a.name };
      if (a.notes) props.notes = a.notes;
      if (a.deadline) props.dueDate = new Date(a.deadline);
      if (a.tags && a.tags.length) props.tagNames = a.tags.join(", ");
      const t = app.ToDo(props);
      builtInList("inbox").toDos.push(t);
      const made = app.toDos.byId(t.id());
      applyPlacement(made, a);
      return detail(made);
    },

    update(a) {
      const t = byId(a.id);
      if (a.name !== undefined) t.name = a.name;
      if (a.notes !== undefined) t.notes = a.notes;
      if (a.deadline !== undefined) t.dueDate = a.deadline ? new Date(a.deadline) : null;
      if (a.tags !== undefined) t.tagNames = a.tags.join(", ");
      applyPlacement(t, a);
      return detail(t);
    },

    complete(a) {
      const t = byId(a.id);
      t.status = a.status || "completed";
      return { id: a.id, name: t.name(), status: t.status() };
    },

    delete(a) {
      const t = byId(a.id);
      const name = t.name();
      app.delete(t);
      return { deleted: true, id: a.id, name: name, note: "In den Things-Papierkorb gelegt." };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { lists: 1, list: 1, search: 1, get: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("Things ist nicht geöffnet. Bitte Things starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
