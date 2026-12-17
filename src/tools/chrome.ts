import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/** Chrome und Chromium-Verwandte (Edge, Brave, Vivaldi, Arc), nur lesend. */

const BROWSER = z.enum(["chrome", "edge", "brave", "vivaldi", "arc", "chromium"]).optional()
  .describe("Standard chrome; auch edge, brave, vivaldi, arc (gleiches Datenformat)");
const PROFILE = z.string().optional().describe("Profilordner oder -name aus chrome_list_profiles; Standard: zuletzt benutztes");
const LIMIT = z.number().int().min(1).max(500).optional().describe("Standard 50");

export function registerChrome(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "chrome_list_tabs",
    description: "Listet offene Fenster und Tabs von Chrome (oder Edge, Brave, Vivaldi, Arc) mit Titel und URL. Startet den Browser nicht.",
    kind: "read",
    untrusted: true,
    input: { browser: BROWSER, query: z.string().optional().describe("Nur Tabs mit diesem Text in Titel oder URL") },
    handler: (a) => runJxa("chrome", "tabs", a, 30_000),
  });

  defineTool(ctx, {
    name: "chrome_history",
    description: "Durchsucht den Verlauf von Chrome (oder Edge, Brave, Vivaldi, Arc): Titel, URL, letzter Besuch, Anzahl, neueste zuerst. Standard: letzte 7 Tage.",
    kind: "read",
    untrusted: true,
    input: {
      browser: BROWSER,
      profile: PROFILE,
      query: z.string().optional().describe("Text in Titel oder URL"),
      since: z.string().optional().describe("Ab diesem Zeitpunkt, z. B. 2026-12-01"),
      before: z.string().optional(),
      limit: LIMIT,
    },
    handler: (a) => runHelper("chromium.history", a, 60_000),
  });

  defineTool(ctx, {
    name: "chrome_bookmarks",
    description: "Listet oder durchsucht die Lesezeichen von Chrome (oder Edge, Brave, Vivaldi, Arc) mit Ordnerpfad.",
    kind: "read",
    untrusted: true,
    input: {
      browser: BROWSER,
      profile: PROFILE,
      query: z.string().optional().describe("Text in Titel oder URL"),
      folder: z.string().optional().describe("Nur in Ordnern mit diesem Namen"),
      limit: LIMIT,
    },
    handler: (a) => runHelper("chromium.bookmarks", a),
  });

  defineTool(ctx, {
    name: "chrome_list_profiles",
    description: "Listet die Profile von Chrome (oder Edge, Brave, Vivaldi, Arc) mit Ordner, Namen und angemeldetem Konto.",
    kind: "read",
    input: { browser: BROWSER },
    handler: (a) => runHelper("chromium.profiles", a),
  });
}
