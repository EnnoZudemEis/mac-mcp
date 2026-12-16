import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const LIMIT = z.number().int().min(1).max(500).optional().describe("Standard 50");

/** Safari, nur lesend: offene Tabs (Automation), Verlauf, Lesezeichen, Leseliste (Festplattenvollzugriff). */
export function registerSafari(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "safari_list_tabs",
    description:
      "Listet die offenen Safari-Fenster und -Tabs mit Titel und URL (aktiver Tab markiert). Startet Safari nicht. Optional nach Titel/URL filtern.",
    kind: "read",
    untrusted: true,
    input: { query: z.string().optional().describe("Nur Tabs, deren Titel oder URL diesen Text enthält") },
    handler: (a) => runJxa("safari", "tabs", a, 30_000),
  });

  defineTool(ctx, {
    name: "safari_history",
    description:
      "Durchsucht den Safari-Verlauf: besuchte Seiten mit Titel, URL, letztem Besuch und Anzahl der Besuche, neueste zuerst. " +
      "Standardzeitraum: letzte 7 Tage. Braucht Festplattenvollzugriff.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Text in Titel oder URL, z. B. ein Domainname"),
      since: z.string().optional().describe("Ab diesem Zeitpunkt, z. B. 2026-12-01 oder 2026-12-14T08:00 (Standard: vor 7 Tagen)"),
      before: z.string().optional().describe("Nur Besuche vor diesem Zeitpunkt"),
      limit: LIMIT,
    },
    handler: (a) => runHelper("safari.history", a, 60_000),
  });

  defineTool(ctx, {
    name: "safari_bookmarks",
    description: "Listet oder durchsucht die Safari-Lesezeichen mit Ordnerpfad (z. B. „Favoriten › Arbeit“). Braucht Festplattenvollzugriff.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Text in Titel oder URL"),
      folder: z.string().optional().describe("Nur Lesezeichen in Ordnern, deren Name diesen Text enthält"),
      limit: LIMIT,
    },
    handler: (a) => runHelper("safari.bookmarks", a),
  });

  defineTool(ctx, {
    name: "safari_reading_list",
    description:
      "Listet die Safari-Leseliste (neueste zuerst) mit Titel, URL, Hinzugefügt-Datum, Gelesen-Status und Vorschautext. Braucht Festplattenvollzugriff.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Text in Titel, URL oder Vorschau"),
      unread_only: z.boolean().optional().describe("Nur ungelesene Einträge"),
      limit: LIMIT,
    },
    handler: (a) => runHelper("safari.reading_list", a),
  });
}
