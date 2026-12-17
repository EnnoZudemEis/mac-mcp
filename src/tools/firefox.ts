import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/** Firefox (auch Developer Edition), nur lesend: offene Tabs aus der Sitzungssicherung, Verlauf, Lesezeichen. */

const PROFILE = z.string().optional().describe("Profilname oder -ordner; Standard: zuletzt benutztes Profil");

export function registerFirefox(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "firefox_list_tabs",
    description: "Listet die offenen Firefox-Fenster und -Tabs (Titel, URL, aktiv, angeheftet) aus der Sitzungssicherung; funktioniert auch, wenn Firefox gerade nicht läuft (letzte Sitzung).",
    kind: "read",
    untrusted: true,
    input: { profile: PROFILE, query: z.string().optional().describe("Nur Tabs mit diesem Text in Titel oder URL") },
    handler: (a) => runHelper("firefox.tabs", a, 60_000),
  });

  defineTool(ctx, {
    name: "firefox_history",
    description: "Durchsucht den Firefox-Verlauf: Titel, URL, letzter Besuch, Anzahl der Besuche, neueste zuerst. Standard: letzte 7 Tage.",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      query: z.string().optional().describe("Text in Titel oder URL"),
      since: z.string().optional().describe("Ab diesem Zeitpunkt, z. B. 2026-12-01"),
      before: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runHelper("firefox.history", a, 60_000),
  });

  defineTool(ctx, {
    name: "firefox_bookmarks",
    description: "Listet oder durchsucht die Firefox-Lesezeichen mit Ordnerpfad (Symbolleiste, Menü, Weitere, Mobil).",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      query: z.string().optional().describe("Text in Titel oder URL"),
      folder: z.string().optional().describe("Nur in Ordnern mit diesem Namen"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runHelper("firefox.bookmarks", a, 60_000),
  });
}
