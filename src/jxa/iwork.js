// JXA: Pages, Numbers, Keynote. Aufruf: osascript -l JavaScript iwork.js '{"action":..., "args":{...}}'
// args.app = "Pages" | "Numbers" | "Keynote"; Pfade kommen geprüft und absolut aus Node.
// Vom Nutzer bereits geöffnete Dokumente werden weder geschlossen noch ungefragt gespeichert.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const READ = { export: true };
  const appName = args.app;
  if (["Pages", "Numbers", "Keynote"].indexOf(appName) < 0) throw new Error("Unbekannte App: " + appName);
  const app = Application(appName);
  if (READ[action] && args._launch === false && !app.running()) {
    throw new Error(appName + " ist nicht geöffnet und darf laut Einstellung nicht automatisch gestartet werden.");
  }

  const FORMATS = {
    Pages: { pdf: "PDF", docx: "Microsoft Word", epub: "EPUB", txt: "unformatted text", rtf: "formatted text" },
    Numbers: { pdf: "PDF", xlsx: "Microsoft Excel", csv: "CSV" },
    Keynote: { pdf: "PDF", pptx: "Microsoft PowerPoint" },
  };

  /** Öffnet das Dokument (oder findet es unter den offenen). */
  function openDoc(file) {
    const wasRunning = app.running();
    if (wasRunning) {
      const docs = app.documents();
      for (let i = 0; i < docs.length; i++) {
        try {
          if (docs[i].file() && docs[i].file().toString() === file) return { doc: docs[i], wasOpen: true, wasRunning: true };
        } catch (e) {}
      }
    }
    const doc = app.open(Path(file));
    return { doc: doc, wasOpen: false, wasRunning: wasRunning };
  }

  function done(o, save) {
    if (o.wasOpen) return;
    o.doc.close({ saving: save ? "yes" : "no" });
    if (!o.wasRunning && app.documents().length === 0) app.quit();
  }

  const H = {
    export(a) {
      const as = FORMATS[appName][a.format];
      if (!as) throw new Error(appName + " kann nicht nach " + a.format + " exportieren. Möglich: " + Object.keys(FORMATS[appName]).join(", "));
      const o = openDoc(a.path);
      try {
        app.export(o.doc, { to: Path(a.out), as: as });
      } finally {
        done(o, false);
      }
      return { exported: a.out, format: a.format, was_open: o.wasOpen };
    },

    replace(a) {
      if (appName === "Pages") throw new Error("Suchen und Ersetzen ist für Pages noch nicht verfügbar.");
      const find = String(a.find);
      if (!find) throw new Error("Suchtext fehlt");
      const repl = String(a.replace === undefined ? "" : a.replace);
      const o = openDoc(a.path);
      const changes = [];
      try {
        if (appName === "Numbers") {
          o.doc.sheets().forEach(function (sheet) {
            sheet.tables().forEach(function (table) {
              const cells = table.cells();
              const values = table.cells.value();
              for (let i = 0; i < values.length; i++) {
                const v = values[i];
                if (typeof v !== "string" || v.indexOf(find) < 0) continue;
                let f = null;
                try { f = cells[i].formula(); } catch (e) {}
                if (f) continue; // Formeln nicht anfassen
                cells[i].value = v.split(find).join(repl);
                changes.push({ sheet: sheet.name(), table: table.name(), cell: cells[i].name(), before: v.slice(0, 120) });
              }
            });
          });
        } else {
          o.doc.slides().forEach(function (slide, si) {
            const items = [].concat(slide.shapes(), slide.textItems());
            items.forEach(function (item) {
              let t;
              try { t = item.objectText(); } catch (e) { return; }
              if (typeof t !== "string" || t.indexOf(find) < 0) return;
              item.objectText = t.split(find).join(repl);
              changes.push({ slide: si + 1, before: t.slice(0, 120) });
            });
            let notes = "";
            try { notes = slide.presenterNotes(); } catch (e) {}
            if (typeof notes === "string" && notes.indexOf(find) >= 0) {
              slide.presenterNotes = notes.split(find).join(repl);
              changes.push({ slide: si + 1, notes: true, before: notes.slice(0, 120) });
            }
          });
        }
      } catch (e) {
        if (!o.wasOpen) o.doc.close({ saving: "no" });
        throw e;
      }
      const save = changes.length > 0 && !o.wasOpen;
      done(o, save);
      return {
        replaced: changes.length, changes: changes.slice(0, 50), saved: save,
        note: o.wasOpen && changes.length ? "Das Dokument war bereits geöffnet: Änderungen sind sichtbar, aber nicht gespeichert (Bearbeiten › Widerrufen möglich)." : undefined,
      };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
