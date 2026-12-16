// JXA: Safari, nur lesend (offene Fenster und Tabs). Aufruf: osascript -l JavaScript safari.js '{"action":..., "args":{...}}'
// Verlauf, Lesezeichen und Leseliste liest der Swift-Helfer (safari.*) direkt aus den Safari-Dateien.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Safari");

  const H = {
    tabs(a) {
      // Safari nie nur zum Auflisten starten.
      if (!app.running()) return { running: false, windows: [] };
      const q = (a.query || "").toLowerCase();
      const wins = app.windows();
      const out = [];
      for (let w = 0; w < wins.length; w++) {
        const win = wins[w];
        let names, urls, current;
        try {
          names = win.tabs.name();
          urls = win.tabs.url();
          current = win.currentTab.index();
        } catch (e) {
          continue; // z. B. Einstellungsfenster ohne Tabs
        }
        const tabs = [];
        for (let i = 0; i < names.length; i++) {
          const t = { index: i + 1, title: names[i] || "", url: urls[i] || "", active: i + 1 === current };
          if (q && !t.title.toLowerCase().includes(q) && !t.url.toLowerCase().includes(q)) continue;
          tabs.push(t);
        }
        if (tabs.length) out.push({ window: w + 1, tabs: tabs });
      }
      return { running: true, tab_count: out.reduce((n, w) => n + w.tabs.length, 0), windows: out };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
