import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { parseLocal } from "./calendar.js";

/**
 * Things 3 (Cultured Code) über AppleScript/JXA. Listen: inbox, today, anytime, upcoming, someday, logbook.
 * „when“ = Startdatum (wann die Aufgabe erscheint), „deadline“ = Fälligkeit, wie in Things selbst.
 */

const LIST = z.enum(["inbox", "today", "anytime", "upcoming", "someday", "logbook"]);
const WHEN = z
  .string()
  .optional()
  .describe("Wann: today, anytime, someday oder ein Datum (YYYY-MM-DD, plant die Aufgabe für diesen Tag)");
const DEADLINE = "Deadline (YYYY-MM-DD)";

/** Datum für JXA mit Zeitzone, damit ein reines Datum nicht als UTC gelesen wird. Exportiert für Tests. */
export function jxaDate(s: string): string {
  return toLocalIso(parseLocal(s).date);
}

/** Übersetzt when/deadline in das Format des Skripts. Exportiert für Tests. */
export function thingsDates<T extends { when?: string; deadline?: string | null }>(a: T): T {
  const out = { ...a };
  if (out.when && !["today", "anytime", "someday"].includes(out.when)) out.when = jxaDate(out.when);
  if (out.deadline) out.deadline = jxaDate(out.deadline);
  return out;
}

export function registerThings(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "things_overview",
    description: "Things 3: Listen, offene Projekte, Bereiche und Tags (als Grundlage für die anderen Things-Tools).",
    kind: "read",
    handler: () => runJxa("things", "lists"),
  });

  defineTool(ctx, {
    name: "things_list",
    description: "Things 3: Aufgaben einer Liste (Standard today), eines Projekts, eines Bereichs oder eines Tags.",
    kind: "read",
    untrusted: true,
    input: {
      list: LIST.optional(),
      project: z.string().optional(),
      area: z.string().optional(),
      tag: z.string().optional(),
      details: z.boolean().optional().describe("Notizen mitliefern"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runJxa("things", "list", a),
  });

  defineTool(ctx, {
    name: "things_search",
    description: "Things 3: Aufgaben nach Text in Titel oder Notizen suchen (standardmäßig nur offene).",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string(),
      include_completed: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 30"),
    },
    handler: (a) => runJxa("things", "search", a),
  });

  defineTool(ctx, {
    name: "things_get_todo",
    description: "Things 3: eine Aufgabe mit Notizen, Datum, Deadline, Tags, Projekt und Bereich.",
    kind: "read",
    untrusted: true,
    input: { id: z.string() },
    handler: (a) => runJxa("things", "get", a),
  });

  defineTool(ctx, {
    name: "things_add_todo",
    description:
      "Things 3: legt eine Aufgabe an (Standard: Eingang). Optional in ein Projekt oder einen Bereich, mit when (today, anytime, someday, Datum), " +
      "Deadline und Tags (vorhandene Tags verwenden).",
    kind: "write",
    input: {
      name: z.string(),
      notes: z.string().optional(),
      when: WHEN,
      deadline: z.string().optional().describe(DEADLINE),
      tags: z.array(z.string()).optional(),
      project: z.string().optional(),
      area: z.string().optional(),
    },
    handler: (a) => runJxa("things", "add", thingsDates(a)),
  });

  defineTool(ctx, {
    name: "things_update_todo",
    description: "Things 3: ändert Titel, Notizen, when, Deadline (null entfernt sie), Tags (ersetzt alle), Projekt oder Bereich einer Aufgabe.",
    kind: "write",
    input: {
      id: z.string(),
      name: z.string().optional(),
      notes: z.string().optional(),
      when: WHEN,
      deadline: z.string().nullable().optional().describe(`${DEADLINE}; null entfernt sie`),
      tags: z.array(z.string()).optional(),
      project: z.string().optional(),
      area: z.string().optional(),
    },
    handler: (a) => runJxa("things", "update", thingsDates(a)),
  });

  defineTool(ctx, {
    name: "things_complete_todo",
    description: "Things 3: markiert eine Aufgabe als erledigt (oder mit status als abgebrochen bzw. wieder offen).",
    kind: "write",
    input: { id: z.string(), status: z.enum(["completed", "canceled", "open"]).optional().describe("Standard completed") },
    handler: (a) => runJxa("things", "complete", a),
  });

  defineTool(ctx, {
    name: "things_delete_todo",
    description: "Things 3: legt eine Aufgabe in den Things-Papierkorb.",
    kind: "destructive",
    input: { id: z.string() },
    handler: (a) => runJxa("things", "delete", a),
  });
}
