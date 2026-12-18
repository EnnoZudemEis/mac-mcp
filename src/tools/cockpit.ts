import { z } from "zod";
import { runCockpit, toCamel } from "../lib/cockpit.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Zeiterfassung im Desktop-Widget „Die Partner - Cockpit“ (über dessen CLI, siehe src/lib/cockpit.ts).
 * Wird nur geladen, wenn die CLI auf dem Mac liegt (src/server.ts).
 */

type R = Record<string, unknown>;

const localTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Format YYYY-MM-DDTHH:mm (lokale Zeit)");

const FIND_FIRST =
  "Erst ohne create aufrufen. Meldet das Cockpit „nicht gefunden“ oder mehrdeutig, mit cockpit_list_projects passende Namen suchen " +
  "und den genauen Namen verwenden; create: true nur, wenn der Nutzer ausdrücklich ein neues Projekt bzw. eine neue Aufgabe möchte.";

interface Customer { name: string; projects: { name: string }[] }

/** Kunden/Projekte filtern und auf limit Projekte kürzen. Exportiert für Tests. */
export function limitProjects(data: { customers?: Customer[] }, limit: number, customer?: string): R {
  const q = customer?.toLowerCase();
  const customers = (data.customers ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
  const total = customers.reduce((n, c) => n + (c.projects?.length ?? 0), 0);
  let left = limit;
  const out: Customer[] = [];
  for (const c of customers) {
    if (left <= 0) break;
    const projects = (c.projects ?? []).slice(0, left);
    left -= projects.length;
    out.push({ ...c, projects });
  }
  return total > limit
    ? { customers: out, total_projects: total, truncated: true, hinweis: `${limit} von ${total} Projekten gezeigt; mit customer filtern oder limit erhöhen.` }
    : { customers: out, total_projects: total };
}

/** Überschneidungen eines nachgetragenen Eintrags deutlich hervorheben. Exportiert für Tests. */
export function withOverlapNote(r: R): R {
  const overlaps = Array.isArray(r.overlaps) ? (r.overlaps as R[]) : [];
  if (!overlaps.length) return r;
  const list = overlaps
    .map((o) => `${String(o.label ?? "?")} (${String(o.start ?? "?")} – ${o.running ? "läuft noch" : String(o.end ?? "?")})`)
    .join("; ");
  return {
    ...r,
    hinweis: `Achtung: Der Eintrag überschneidet sich mit ${overlaps.length === 1 ? "einem vorhandenen Eintrag" : `${overlaps.length} vorhandenen Einträgen`}: ${list}. ` +
      "Gespeichert wurde er trotzdem; bitte dem Nutzer mitteilen.",
  };
}

export function registerCockpit(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "cockpit_time_status",
    description: "Cockpit-Zeiterfassung: zeigt, ob und woran im Cockpit gerade die Zeit läuft, plus Summe heute/Woche (Minuten).",
    kind: "read",
    handler: () => runCockpit("status"),
  });

  defineTool(ctx, {
    name: "cockpit_list_projects",
    description: "Cockpit-Zeiterfassung: Kunden mit ihren Projekten und Aufgaben (Namen für cockpit_time_start). Projekte ohne Kunde stehen unter „(ohne Kunde)“.",
    kind: "read",
    input: {
      customer: z.string().optional().describe("Nur Kunden, deren Name dies enthält"),
      include_archived: z.boolean().optional().describe("Auch archivierte Projekte/Aufgaben (per Namen nicht startbar)"),
      limit: z.number().int().min(1).max(500).optional().describe("Höchstzahl Projekte, Standard 100"),
    },
    handler: async (a) => {
      const data = await runCockpit<{ customers?: Customer[] }>("list", { includeArchived: !!a.include_archived });
      return limitProjects(data, a.limit ?? 100, a.customer);
    },
  });

  defineTool(ctx, {
    name: "cockpit_time_report",
    description: "Cockpit-Zeiterfassung: Auswertung eines Zeitraums (Summe, abrechenbar, Zeilen je Kunde/Projekt/Aufgabe, Überschneidungen).",
    kind: "read",
    input: {
      range: z.enum(["today", "yesterday", "week", "lastWeek", "month", "lastMonth"]).optional().describe("Standard today"),
    },
    handler: (a) => runCockpit("report", { range: a.range ?? "today" }),
  });

  defineTool(ctx, {
    name: "cockpit_time_start",
    description:
      "Cockpit-Zeiterfassung: startet den Timer für ein Projekt (und optional eine Aufgabe). Ein laufender Timer wird dabei beendet und gespeichert (Wechsel). " +
      "Namen ohne Groß-/Kleinschreibung, exakter Treffer vor Teiltreffer. " + FIND_FIRST,
    kind: "write",
    input: {
      project: z.string().min(1),
      task: z.string().optional(),
      customer: z.string().optional().describe("Kunde, falls der Projektname nicht eindeutig ist"),
      comment: z.string().optional(),
      create: z.boolean().optional().describe("Fehlendes Projekt/Aufgabe anlegen (Standard false)"),
    },
    handler: (a) => runCockpit("startByName", toCamel({ ...a, create: a.create ?? false })),
  });

  defineTool(ctx, {
    name: "cockpit_time_stop",
    description: "Cockpit-Zeiterfassung: stoppt den laufenden Timer und speichert den Eintrag (unter 30 s wird verworfen).",
    kind: "write",
    input: { comment: z.string().optional().describe("Kommentar für den Eintrag") },
    handler: async (a) => {
      const r = await runCockpit<R>("stop", toCamel(a));
      return r.stopped ? r : { ...r, hinweis: "Es lief kein Timer (oder der Eintrag war kürzer als 30 s und wurde verworfen)." };
    },
  });

  defineTool(ctx, {
    name: "cockpit_time_comment",
    description: "Cockpit-Zeiterfassung: setzt den Kommentar des laufenden Timers.",
    kind: "write",
    input: { text: z.string() },
    handler: (a) => runCockpit("comment", { text: a.text }),
  });

  defineTool(ctx, {
    name: "cockpit_create_project",
    description:
      "Cockpit-Zeiterfassung: legt ein Projekt an (optional mit erster Aufgabe); Vorhandenes wird wiederverwendet. " +
      "Nur auf ausdrücklichen Wunsch des Nutzers; vorher mit cockpit_list_projects prüfen, ob es schon passt.",
    kind: "write",
    input: {
      project: z.string().min(1),
      customer: z.string().optional(),
      task: z.string().optional(),
      billable: z.boolean().optional().describe("Abrechenbar, Standard true"),
      troi_project: z.string().optional().describe("Troi-Projektnummer"),
    },
    handler: (a) => runCockpit("createProject", toCamel(a)),
  });

  defineTool(ctx, {
    name: "cockpit_create_task",
    description: "Cockpit-Zeiterfassung: legt eine Aufgabe in einem vorhandenen Projekt an (legt kein Projekt an). Nur auf ausdrücklichen Wunsch des Nutzers.",
    kind: "write",
    input: {
      project: z.string().min(1),
      task: z.string().min(1),
      customer: z.string().optional(),
      troi_position: z.string().optional().describe("Troi-Position"),
    },
    handler: (a) => runCockpit("createTask", toCamel(a)),
  });

  defineTool(ctx, {
    name: "cockpit_add_entry",
    description:
      "Cockpit-Zeiterfassung: trägt einen abgeschlossenen Zeiteintrag nach (start/end als YYYY-MM-DDTHH:mm, lokale Zeit). " +
      "Überschneidungen mit vorhandenen Einträgen werden gemeldet, aber nicht verhindert – dem Nutzer dann mitteilen. " + FIND_FIRST,
    kind: "write",
    input: {
      project: z.string().min(1),
      task: z.string().optional(),
      customer: z.string().optional(),
      start: localTime,
      end: localTime,
      comment: z.string().optional(),
      create: z.boolean().optional().describe("Fehlendes Projekt/Aufgabe anlegen (Standard false)"),
    },
    handler: async (a) => {
      if (a.end <= a.start) throw new Error("Das Ende muss nach dem Beginn liegen.");
      return withOverlapNote(await runCockpit<R>("addEntryByName", toCamel({ ...a, create: a.create ?? false })));
    },
  });
}
