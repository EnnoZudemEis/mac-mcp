import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { jxaDate } from "./things.js";

/**
 * OmniFocus 3/4 über das AppleScript-Wörterbuch (JXA). Skriptsteuerung gibt es in OmniFocus für Mac nur mit der Pro-Lizenz.
 * defer = Zurückstellen bis, due = Fälligkeit.
 */

const dateArg = (what: string) => z.string().optional().describe(`${what} (YYYY-MM-DD oder YYYY-MM-DDTHH:mm)`);

/** Datumsfelder für JXA mit Zeitzone. Exportiert für Tests. */
export function ofDates<T extends { due?: string | null; defer?: string | null }>(a: T): T {
  const out = { ...a };
  if (out.due) out.due = jxaDate(out.due);
  if (out.defer) out.defer = jxaDate(out.defer);
  return out;
}

export function registerOmniFocus(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "omnifocus_overview",
    description: "OmniFocus: Anzahl im Eingang, aktive Projekte und Tags.",
    kind: "read",
    handler: () => runJxa("omnifocus", "overview"),
  });

  defineTool(ctx, {
    name: "omnifocus_list",
    description:
      "OmniFocus: offene Aufgaben im Eingang (Standard), markierte (view=flagged), fällige der nächsten Tage (view=due, days), " +
      "eines Projekts oder eines Tags.",
    kind: "read",
    untrusted: true,
    input: {
      view: z.enum(["inbox", "flagged", "due"]).optional(),
      days: z.number().int().min(1).max(365).optional().describe("Bei view=due: Zeitraum, Standard 7"),
      project: z.string().optional(),
      tag: z.string().optional(),
      details: z.boolean().optional().describe("Notizen mitliefern"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runJxa("omnifocus", "list", a),
  });

  defineTool(ctx, {
    name: "omnifocus_search",
    description: "OmniFocus: Aufgaben nach Text in Titel oder Notiz suchen (standardmäßig nur offene).",
    kind: "read",
    untrusted: true,
    input: { query: z.string(), include_completed: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() },
    handler: (a) => runJxa("omnifocus", "search", a),
  });

  defineTool(ctx, {
    name: "omnifocus_get_task",
    description: "OmniFocus: eine Aufgabe mit Notiz, Daten, Projekt und Tags.",
    kind: "read",
    untrusted: true,
    input: { id: z.string() },
    handler: (a) => runJxa("omnifocus", "get", a),
  });

  defineTool(ctx, {
    name: "omnifocus_add_task",
    description: "OmniFocus: legt eine Aufgabe im Eingang oder in einem Projekt an, optional mit Fälligkeit, Zurückstellen, Markierung und Tags.",
    kind: "write",
    input: {
      name: z.string(),
      note: z.string().optional(),
      project: z.string().optional(),
      due: dateArg("Fällig"),
      defer: dateArg("Zurückstellen bis"),
      flagged: z.boolean().optional(),
      tags: z.array(z.string()).optional().describe("Vorhandene Tags"),
    },
    handler: (a) => runJxa("omnifocus", "add", ofDates(a)),
  });

  defineTool(ctx, {
    name: "omnifocus_update_task",
    description: "OmniFocus: ändert Titel, Notiz, Fälligkeit, Zurückstellen (null entfernt), Markierung oder Tags einer Aufgabe.",
    kind: "write",
    input: {
      id: z.string(),
      name: z.string().optional(),
      note: z.string().optional(),
      due: z.string().nullable().optional().describe("Fällig; null entfernt"),
      defer: z.string().nullable().optional().describe("Zurückstellen bis; null entfernt"),
      flagged: z.boolean().optional(),
      add_tags: z.array(z.string()).optional(),
      remove_tags: z.array(z.string()).optional(),
    },
    handler: (a) => runJxa("omnifocus", "update", ofDates(a)),
  });

  defineTool(ctx, {
    name: "omnifocus_complete_task",
    description: "OmniFocus: markiert eine Aufgabe als erledigt (undo=true: wieder offen).",
    kind: "write",
    input: { id: z.string(), undo: z.boolean().optional() },
    handler: (a) => runJxa("omnifocus", "complete", a),
  });

  defineTool(ctx, {
    name: "omnifocus_delete_task",
    description: "OmniFocus: löscht eine Aufgabe.",
    kind: "destructive",
    input: { id: z.string() },
    handler: (a) => runJxa("omnifocus", "delete", a),
  });
}
