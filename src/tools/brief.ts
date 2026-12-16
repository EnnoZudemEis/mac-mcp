import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/** Tagesgrenzen in lokaler Zeit für YYYY-MM-DD (oder heute). Exportiert für Tests. */
export function dayRange(date?: string, now = new Date()): { day: string; start: Date; end: Date } {
  let y: number, m: number, d: number;
  if (date) {
    const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) throw new Error(`Ungültiges Datum: ${date} (erwartet YYYY-MM-DD)`);
    [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  } else {
    [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  }
  const start = new Date(y, m, d, 0, 0, 0);
  const end = new Date(y, m, d, 23, 59, 59);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { day: `${y}-${pad(m + 1)}-${pad(d)}`, start, end };
}

interface Reminder {
  name: string;
  due: string | null;
  list: string;
  priority: number;
}
interface EventItem {
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location: string;
  calendar: string;
}

type Section<T> = T | { error: string };

async function section<T>(p: Promise<T>): Promise<Section<T>> {
  try {
    return await p;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
const isErr = (x: unknown): x is { error: string } => !!x && typeof x === "object" && "error" in x;

/** Baut den Überblick aus den Einzelergebnissen. Exportiert für Tests. */
export function composeBrief(
  range: { day: string; start: Date; end: Date },
  events: Section<{ events: EventItem[] }>,
  reminders: Section<{ reminders: Reminder[] }>,
  mail: Section<{ account: string; unread?: number; latest?: unknown[]; error?: string }[]>,
  messages: Section<{ total: number; chats: unknown[] }>,
) {
  const today: Reminder[] = [];
  const overdue: Reminder[] = [];
  if (!isErr(reminders)) {
    for (const r of reminders.reminders) {
      if (!r.due) continue;
      (new Date(r.due) < range.start ? overdue : today).push(r);
    }
  }
  const evs = isErr(events) ? events : events.events.map((e) => ({
    title: e.title, start: e.start, end: e.end, all_day: e.all_day, location: e.location, calendar: e.calendar,
  }));
  const mailUnread = isErr(mail) ? 0 : mail.reduce((n, a) => n + (a.unread ?? 0), 0);

  const parts: string[] = [];
  if (!isErr(evs)) parts.push(`${evs.length} Termin${evs.length === 1 ? "" : "e"}`);
  if (!isErr(reminders)) {
    parts.push(`${today.length} Erinnerung${today.length === 1 ? "" : "en"} fällig`);
    if (overdue.length) parts.push(`${overdue.length} überfällig`);
  }
  if (!isErr(mail)) parts.push(`${mailUnread} ungelesene Mail${mailUnread === 1 ? "" : "s"}`);
  if (!isErr(messages) && messages.total) parts.push(`${messages.total} ungelesene Nachricht${messages.total === 1 ? "" : "en"}`);

  return {
    date: range.day,
    generated: toLocalIso(new Date()),
    summary: parts.join(" · "),
    events: evs,
    reminders: isErr(reminders) ? reminders : { due_today: today, overdue },
    mail: isErr(mail) ? mail : { unread_total: mailUnread, accounts: mail },
    messages,
  };
}

export function registerBrief(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "daily_brief",
    description:
      "Tagesüberblick in einem Aufruf: Termine, fällige und überfällige Erinnerungen, ungelesene Mails pro Konto (mit den neuesten Betreffzeilen) " +
      "und ungelesene iMessages. Erste Wahl für Fragen wie „Was steht heute an?“ oder „Was habe ich verpasst?“.",
    kind: "read",
    untrusted: true,
    input: {
      date: z.string().optional().describe("Tag als YYYY-MM-DD; Standard heute"),
      mail_limit: z.number().int().min(0).max(20).optional().describe("Neueste ungelesene Mails pro Konto (Standard 5)"),
    },
    handler: (a) => buildBrief(a.date, a.mail_limit),
  });
}

/** Sammelt die Daten für den Tagesüberblick (auch für die Resource mac://today). */
export async function buildBrief(date?: string, mailLimit = 5) {
  const range = dayRange(date);
  const endIso = toLocalIso(range.end);
  const [events, reminders, mail, messages] = await Promise.all([
    section(runHelper<{ events: EventItem[] }>("calendar.events", { start: range.day, end: range.day, limit: 100 })),
    section(runHelper<{ reminders: Reminder[] }>("reminders.list", { due_before: endIso, limit: 100 })),
    section(runJxa<{ account: string; unread?: number; latest?: unknown[] }[]>("mail", "unread_summary", { limit: mailLimit })),
    section(runHelper<{ total: number; chats: unknown[] }>("messages.unread", { limit: 10 })),
  ]);
  return composeBrief(range, events, reminders, mail, messages);
}
