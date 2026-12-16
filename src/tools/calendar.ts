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

const DATE = "ISO-Datum, z. B. 2026-12-16 oder 2026-12-16T14:00 (lokale Zeit).";
const OCC = "Bei Serienterminen: Beginn des konkreten Termins (start aus list_calendar_events).";

export function registerCalendar(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_calendars",
    description: "Listet alle Kalender mit Konto und Schreibrecht.",
    kind: "read",
    handler: () => runHelper("calendar.calendars"),
  });

  defineTool(ctx, {
    name: "list_calendar_events",
    description:
      "Listet Termine im Zeitraum, Serientermine einzeln aufgelöst. Ein reines Datum als end zählt inklusive (start=end=2026-12-16 = ganzer Tag).",
    kind: "read",
    input: {
      start: z.string().describe(`Beginn des Zeitraums. ${DATE}`),
      end: z.string().describe(`Ende des Zeitraums. ${DATE}`),
      calendar: z.string().optional().describe("Nur dieser Kalender"),
      query: z.string().optional().describe("Textsuche in Titel, Ort, Notizen"),
      details: z.boolean().optional().describe("Notizen, Teilnehmer, URL mitliefern"),
      limit: z.number().int().min(1).max(1000).optional().describe("Standard 100"),
    },
    untrusted: true,
    handler: (a) => runHelper("calendar.events", a),
  });

  defineTool(ctx, {
    name: "get_calendar_event",
    description: "Zeigt einen Termin mit allen Details (Notizen, Teilnehmer, URL).",
    kind: "read",
    input: { id: z.string(), occurrence_start: z.string().optional().describe(OCC) },
    untrusted: true,
    handler: (a) => runHelper("calendar.get", a),
  });

  const fields = {
    title: z.string().optional(),
    start: z.string().optional().describe(`Beginn. Nur Datum = ganztägig. ${DATE}`),
    end: z.string().optional().describe("Ende; Standard: 1 Stunde nach Beginn"),
    all_day: z.boolean().optional(),
    location: z.string().optional(),
    notes: z.string().optional(),
    url: z.string().optional(),
    calendar: z.string().optional().describe("Kalendername; leer = Standardkalender"),
    alarm_minutes: z.number().int().min(0).optional().describe("Erinnerung X Minuten vorher"),
    repeat: repeatSchema.nullable().optional().describe("Serientermin, z. B. {frequency:'weekly', days:['mon']}; null entfernt die Wiederholung"),
  };

  defineTool(ctx, {
    name: "create_calendar_event",
    description: "Legt einen Termin an.",
    kind: "write",
    input: { ...fields, title: z.string().min(1), start: z.string().describe(`Beginn. Nur Datum = ganztägig. ${DATE}`) },
    handler: (a) => runHelper("calendar.create", a),
  });

  defineTool(ctx, {
    name: "update_calendar_event",
    description: "Ändert einen Termin (nur angegebene Felder).",
    kind: "write",
    input: {
      id: z.string(),
      occurrence_start: z.string().optional().describe(OCC),
      span: z.enum(["this", "future"]).optional().describe("Bei Serien: nur dieser oder auch alle folgenden"),
      ...fields,
    },
    handler: (a) => runHelper("calendar.update", a),
  });

  defineTool(ctx, {
    name: "delete_calendar_event",
    description: "Löscht einen Termin.",
    kind: "destructive",
    input: {
      id: z.string(),
      occurrence_start: z.string().optional().describe(OCC),
      span: z.enum(["this", "future"]).optional(),
    },
    handler: (a) => runHelper("calendar.delete", a),
  });
}
