// JXA: Chrome und Chromium-Verwandte, nur lesend (offene Fenster und Tabs). Aufruf: osascript -l JavaScript chrome.js '{"action":..., "args":{...}}'
// Verlauf, Lesezeichen und Profile liest der Swift-Helfer (chromium.*) aus den Profildateien.
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const APPS = { chrome: "Google Chrome", edge: "Microsoft Edge", brave: "Brave Browser", vivaldi: "Vivaldi", arc: "Arc", chromium: "Chromium" };
  const browser = (args.browser || "chrome").toLowerCase();
  if (!APPS[browser]) throw new Error("Unbekannter Browser: " + browser);
  const app = Application(APPS[browser]);

  const H = {
    tabs(a) {
      // Den Browser nie nur zum Auflisten starten.
      if (!app.running()) return { browser: browser, running: false, windows: [] };
      const q = (a.query || "").toLowerCase();
      const out = [];
      const wins = app.windows();
      for (let w = 0; w < wins.length; w++) {
        let titles, urls, active = -1;
        try {
          titles = wins[w].tabs.title();
          urls = wins[w].tabs.url();
        } catch (e) {
          continue;
        }
        try { active = wins[w].activeTabIndex(); } catch (e) {}
        const tabs = [];
        for (let i = 0; i < titles.length; i++) {
          const t = { index: i + 1, title: titles[i] || "", url: urls[i] || "", active: i + 1 === active };
          if (q && t.title.toLowerCase().indexOf(q) < 0 && t.url.toLowerCase().indexOf(q) < 0) continue;
          tabs.push(t);
        }
        if (tabs.length) out.push({ window: w + 1, tabs: tabs });
      }
      return { browser: browser, running: true, tab_count: out.reduce(function (n, x) { return n + x.tabs.length; }, 0), windows: out };
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
