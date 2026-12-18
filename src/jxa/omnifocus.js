// JXA: OmniFocus (3/4, AppleScript braucht die Pro-Lizenz). Called as: osascript -l JavaScript omnifocus.js '{"action":..., "args":{...}}'
// Nutzt das AppleScript-Wörterbuch (kein evaluateJavascript), damit Argumente nie in Skriptcode landen.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  let app;
  try {
    app = Application("com.omnigroup.OmniFocus4");
  } catch (e) {
    try {
      app = Application("com.omnigroup.OmniFocus3");
    } catch (e2) {
      throw new Error("OmniFocus ist nicht installiert.");
    }
  }

  function doc() {
    try {
      return app.defaultDocument;
    } catch (e) {
      throw new Error("OmniFocus antwortet nicht auf AppleScript. Skriptsteuerung gibt es in OmniFocus für Mac nur mit der Pro-Lizenz.");
    }
  }
  function safe(f) {
    try { const v = f(); return v === undefined ? null : v; } catch (e) { return null; }
  }

  function rows(list, limit, full) {
    const out = [];
    for (let i = 0; i < list.length && out.length < limit; i++) {
      const t = list[i];
      const row = {
        id: t.id(), name: t.name(), flagged: t.flagged(), completed: t.completed(),
        defer: safe(function () { return t.deferDate(); }), due: safe(function () { return t.dueDate(); }),
        project: safe(function () { const p = t.containingProject(); return p ? p.name() : null; }),
        tags: safe(function () { return t.tags().map(function (g) { return g.name(); }); }) || [],
      };
      if (full) row.note = String(safe(function () { return t.note(); }) || "").slice(0, 2000);
      out.push(row);
    }
    return out;
  }

  function task(id) {
    try {
      const t = doc().flattenedTasks.byId(id);
      t.name();
      return t;
    } catch (e) {
      throw new Error("Aufgabe nicht gefunden: " + id);
    }
  }
  function project(name) {
    const hits = doc().flattenedProjects.whose({ name: name })();
    if (!hits.length) throw new Error("Projekt nicht gefunden: " + name);
    return hits[0];
  }
  function tag(name) {
    const hits = doc().flattenedTags.whose({ name: name })();
    if (!hits.length) throw new Error("Tag nicht gefunden: " + name + " (vorhandene Tags mit omnifocus_overview).");
    return hits[0];
  }
  function detail(t) {
    const r = rows([t], 1, true)[0];
    r.completed_at = safe(function () { return t.completionDate(); });
    r.created = safe(function () { return t.creationDate(); });
    return r;
  }

  const H = {
    overview() {
      const d = doc();
      const projects = d.flattenedProjects();
      const active = projects.filter(function (p) { return String(safe(function () { return p.status(); })).indexOf("active") === 0; });
      return {
        inbox_count: d.inboxTasks.whose({ completed: false })().length,
        projects: active.map(function (p) { return p.name(); }),
        tags: d.flattenedTags.name(),
      };
    },

    list(a) {
      const d = doc();
      const limit = a.limit || 50;
      let list;
      if (a.project) list = project(a.project).flattenedTasks.whose({ completed: false })();
      else if (a.tag) list = tag(a.tag).tasks.whose({ completed: false })();
      else if (a.view === "flagged") list = d.flattenedTasks.whose({ flagged: true, completed: false })();
      else if (a.view === "due") {
        const until = new Date(Date.now() + (a.days || 7) * 86400000);
        list = d.flattenedTasks.whose({ completed: false, _not: [{ dueDate: null }] })().filter(function (t) {
          const due = safe(function () { return t.dueDate(); });
          return due && due <= until;
        }).sort(function (x, y) { return x.dueDate() - y.dueDate(); });
      } else list = d.inboxTasks.whose({ completed: false })();
      return { items: rows(list, limit, !!a.details) };
    },

    search(a) {
      if (String(a.query || "").length < 2) throw new Error("Suchbegriff zu kurz (mindestens 2 Zeichen).");
      const cond = { _or: [{ name: { _contains: a.query } }, { note: { _contains: a.query } }] };
      const list = a.include_completed ? doc().flattenedTasks.whose(cond)() : doc().flattenedTasks.whose({ _and: [cond, { completed: false }] })();
      return { items: rows(list, a.limit || 30, false) };
    },

    get(a) {
      return detail(task(a.id));
    },

    add(a) {
      const props = { name: a.name };
      if (a.note) props.note = a.note;
      if (a.flagged) props.flagged = true;
      if (a.due) props.dueDate = new Date(a.due);
      if (a.defer) props.deferDate = new Date(a.defer);
      let t;
      if (a.project) {
        t = app.Task(props);
        project(a.project).tasks.push(t);
      } else {
        t = app.InboxTask(props);
        doc().inboxTasks.push(t);
      }
      const made = task(t.id());
      (a.tags || []).forEach(function (name) { app.add(tag(name), { to: made.tags }); });
      return detail(made);
    },

    update(a) {
      const t = task(a.id);
      if (a.name !== undefined) t.name = a.name;
      if (a.note !== undefined) t.note = a.note;
      if (a.flagged !== undefined) t.flagged = a.flagged;
      if (a.due !== undefined) t.dueDate = a.due ? new Date(a.due) : null;
      if (a.defer !== undefined) t.deferDate = a.defer ? new Date(a.defer) : null;
      if (a.add_tags) a.add_tags.forEach(function (name) { app.add(tag(name), { to: t.tags }); });
      if (a.remove_tags) a.remove_tags.forEach(function (name) { app.remove(tag(name), { from: t.tags }); });
      return detail(t);
    },

    complete(a) {
      const t = task(a.id);
      if (a.undo) app.markIncomplete(t);
      else app.markComplete(t);
      return { id: a.id, name: t.name(), completed: t.completed() };
    },

    delete(a) {
      const t = task(a.id);
      const name = t.name();
      app.delete(t);
      return { deleted: true, id: a.id, name: name };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { overview: 1, list: 1, search: 1, get: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("OmniFocus ist nicht geöffnet. Bitte OmniFocus starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
