import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const repeatSchema = z
  .object({
    frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
    interval: z.number().int().min(1).optional().describe("Alle n Tage/Wochen/…; Standard 1"),
    days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).optional().describe("Wochentage (bei weekly)"),
    until: z.string().optional().describe("Letztes Datum, z. B. 2027-06-30"),
    count: z.number().int().min(1).optional().describe("Anzahl Wiederholungen (statt until)"),
  })
  .describe("Wiederholung, z. B. {frequency:'weekly', days:['mon','wed']}");

const DATE = "Datum als ISO, z. B. 2026-12-16 (ganzer Tag) oder 2026-12-16T09:30 (lokale Zeit).";

export function registerReminders(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_reminder_lists",
    description: "Listet alle Erinnerungslisten mit Anzahl offener Einträge.",
    kind: "read",
    handler: () => runHelper("reminders.lists"),
  });

  defineTool(ctx, {
    name: "list_reminders",
    description:
      "Listet Erinnerungen, nach Fälligkeit sortiert. Standard: nur offene aus allen Listen. Für 'heute fällig' due_before auf das Ende des Tages setzen.",
    kind: "read",
    input: {
      list: z.string().optional().describe("Name der Liste; leer = alle Listen"),
      include_completed: z.boolean().optional().describe("Auch erledigte Erinnerungen"),
      due_before: z.string().optional().describe(`Nur Erinnerungen, die bis dahin fällig sind. ${DATE}`),
      query: z.string().optional().describe("Textsuche in Titel und Notiz"),
      limit: z.number().int().min(1).max(500).optional().describe("Maximale Anzahl (Standard 50)"),
    },
    handler: (a) => runHelper("reminders.list", a),
  });

  defineTool(ctx, {
    name: "create_reminder",
    description: "Legt eine Erinnerung an. Mit Uhrzeit im Fälligkeitsdatum gibt es auch eine Benachrichtigung.",
    kind: "write",
    input: {
      name: z.string().min(1).describe("Titel"),
      body: z.string().optional().describe("Notiz"),
      due: z.string().optional().describe(`Fälligkeit. ${DATE}`),
      list: z.string().optional().describe("Zielliste; leer = Standardliste"),
      priority: z.number().int().min(0).max(9).optional().describe("0 = keine, 1 = hoch, 5 = mittel, 9 = niedrig"),
      repeat: repeatSchema.optional().describe("Wiederkehrend (braucht due), z. B. {frequency:'weekly'}"),
    },
    handler: (a) => runHelper("reminders.create", a),
  });

  defineTool(ctx, {
    name: "update_reminder",
    description: "Ändert eine Erinnerung (nur angegebene Felder). due: null entfernt das Fälligkeitsdatum.",
    kind: "write",
    input: {
      id: z.string().describe("ID aus list_reminders"),
      name: z.string().optional(),
      body: z.string().optional(),
      due: z.string().nullable().optional().describe(`Neue Fälligkeit oder null. ${DATE}`),
      priority: z.number().int().min(0).max(9).optional(),
      list: z.string().optional().describe("In diese Liste verschieben"),
      repeat: repeatSchema.nullable().optional().describe("Neue Wiederholung oder null zum Entfernen"),
    },
    handler: (a) => runHelper("reminders.update", a),
  });

  defineTool(ctx, {
    name: "complete_reminder",
    description: "Hakt eine Erinnerung ab (oder mit completed=false wieder auf).",
    kind: "write",
    input: { id: z.string(), completed: z.boolean().optional() },
    handler: (a) => runHelper("reminders.complete", a),
  });

  defineTool(ctx, {
    name: "delete_reminder",
    description: "Löscht eine Erinnerung endgültig.",
    kind: "destructive",
    input: { id: z.string() },
    handler: (a) => runHelper("reminders.delete", a),
  });

  defineTool(ctx, {
    name: "create_reminder_list",
    description: "Legt eine neue Erinnerungsliste an.",
    kind: "write",
    input: { name: z.string().min(1) },
    handler: (a) => runHelper("reminders.create_list", a),
  });
}
