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
      const find = String(a.find);
      if (!find) throw new Error("Suchtext fehlt");
      const repl = String(a.replace === undefined ? "" : a.replace);
      const o = openDoc(a.path);
      const changes = [];
      /** Zellwerte einer Tabelle ersetzen (Formeln bleiben unberührt). */
      function replaceInTable(table, sheetName) {
        const cells = table.cells();
        const values = table.cells.value();
        for (let i = 0; i < values.length; i++) {
          const v = values[i];
          if (typeof v !== "string" || v.indexOf(find) < 0) continue;
          let f = null;
          try { f = cells[i].formula(); } catch (e) {}
          if (f) continue; // Formeln nicht anfassen
          cells[i].value = v.split(find).join(repl);
          const c = { table: table.name(), cell: cells[i].name(), before: v.slice(0, 120) };
          if (sheetName) c.sheet = sheetName;
          changes.push(c);
        }
      }
      try {
        if (appName === "Pages") {
          // Fließtext: Zeichen für Zeichen ersetzen, damit die Formatierung drumherum erhalten bleibt.
          // Pages zählt Zeichen als Unicode-Codepunkte, JavaScript in UTF-16-Einheiten → umrechnen.
          let body = null;
          try { body = o.doc.bodyText; body(); } catch (e) { body = null; } // Layout-Dokumente haben keinen Fließtext
          if (body) {
            const text = body();
            const findLen = Array.from(find).length;
            const hits = [];
            for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + find.length)) hits.push(i);
            if (hits.length > 500) throw new Error(hits.length + " Treffer im Fließtext: bitte genauer suchen (höchstens 500).");
            for (let h = hits.length - 1; h >= 0; h--) {
              const cp = Array.from(text.slice(0, hits[h])).length;
              for (let k = cp + findLen - 1; k > cp; k--) app.delete(body.characters[k]);
              if (repl) body.characters[cp].set(repl);
              else app.delete(body.characters[cp]);
              const start = text.lastIndexOf("\n", hits[h] - 1) + 1;
              const end = text.indexOf("\n", hits[h] + find.length);
              const line = text.slice(start, end < 0 ? text.length : end);
              changes.unshift({ body: true, paragraph: text.slice(0, hits[h]).split("\n").length, before: line.slice(0, 120) });
            }
          }
          // Formen samt Textfeldern (in Pages enthält shapes() auch die text items; Text wird als Ganzes gesetzt, wie bei Keynote)
          // und Tabellen (wie bei Numbers)
          o.doc.shapes().forEach(function (item) {
            let t;
            try { t = item.objectText(); } catch (e) { return; }
            if (typeof t !== "string" || t.indexOf(find) < 0) return;
            item.objectText = t.split(find).join(repl);
            changes.push({ text_box: true, before: t.slice(0, 120) });
          });
          o.doc.tables().forEach(function (table) {
            replaceInTable(table, null);
          });
        } else if (appName === "Numbers") {
          o.doc.sheets().forEach(function (sheet) {
            sheet.tables().forEach(function (table) { replaceInTable(table, sheet.name()); });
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
