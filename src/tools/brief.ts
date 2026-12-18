import { findMeetingLink } from "../lib/meeting.js";
import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { findFreeSlots } from "./calendar.js";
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
  completed?: boolean;
  completed_at?: string | null;
  name: string;
  due: string | null;
  list: string;
  priority: number;
}
interface EventItem {
  busy?: boolean;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location: string;
  calendar: string;
  links?: string[];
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
  calls?: Section<{ missed: number; calls: unknown[] }>,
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
    ...(findMeetingLink(e.links) ? { meeting: findMeetingLink(e.links)!.provider } : {}),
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
  if (calls && !isErr(calls) && calls.missed) parts.push(`${calls.missed} verpasste${calls.missed === 1 ? "r" : ""} Anruf${calls.missed === 1 ? "" : "e"}`);

  return {
    date: range.day,
    generated: toLocalIso(new Date()),
    summary: parts.join(" · "),
    events: evs,
    reminders: isErr(reminders) ? reminders : { due_today: today, overdue },
    mail: isErr(mail) ? mail : { unread_total: mailUnread, accounts: mail },
    messages,
    ...(calls ? { missed_calls: isErr(calls) ? calls : calls.calls } : {}),
  };
}

export function registerBrief(ctx: ToolContext): void {
  // Fahrzeiten schicken Orte an Apple Karten: nur, wenn der Bereich Karten geladen ist.
  const mapsOn = !ctx.modules || ctx.modules.includes("maps");
  defineTool(ctx, {
    name: "daily_brief",
    description:
      "Tagesüberblick in einem Aufruf: Termine, fällige und überfällige Erinnerungen, ungelesene Mails pro Konto (mit den neuesten Betreffzeilen) " +
      "ungelesene iMessages, verpasste Anrufe und (mit Bereich Karten) wann du zu Terminen mit Ort losmusst. Erste Wahl für Fragen wie „Was steht heute an?“ oder „Was habe ich verpasst?“.",
    kind: "read",
    untrusted: true,
    input: {
      date: z.string().optional().describe("Tag als YYYY-MM-DD; Standard heute"),
      mail_limit: z.number().int().min(0).max(20).optional().describe("Neueste ungelesene Mails pro Konto (Standard 5)"),
      travel_from: z.string().optional().describe("Startort für „Wann muss ich los?“ (Standard: zuhause aus der eigenen Kontaktkarte); nur mit Bereich Karten"),
      transport: z.enum(["car", "walk", "bike", "transit"]).optional().describe("Verkehrsmittel für die Fahrzeit (Standard car)"),
    },
    handler: (a) => buildBrief(a.date, a.mail_limit, mapsOn
      ? { from: a.travel_from ?? "zuhause", transport: a.transport ?? "car" }
      : undefined),
  });

  defineTool(ctx, {
    name: "weekly_brief",
    description:
      "Wochenüberblick (Montag bis Sonntag) in einem Aufruf: Termine pro Tag mit belegten Stunden, freie Arbeitszeit und die längsten freien Fenster, " +
      "fällige und überfällige Erinnerungen, ungelesene Mails. Für die letzte Woche (week=last) stattdessen erledigte Erinnerungen. " +
      "Erste Wahl für „Wie sieht meine Woche aus?“ oder einen Wochenrückblick.",
    kind: "read",
    untrusted: true,
    input: { week: z.string().optional().describe("this (Standard), next, last oder ein Datum YYYY-MM-DD in der gewünschten Woche") },
    handler: (a) => buildWeek(a.week),
  });
}

/** Ort, zu dem man fahren kann (keine Online-Besprechung). Exportiert für Tests. */
export function isPhysicalLocation(loc: string): boolean {
  const l = loc.trim().toLowerCase();
  if (l.length < 3) return false;
  return !/(https?:\/\/|zoom|teams|meet\.|webex|skype|facetime|online|telefon|anruf|call|virtuell|virtual)/.test(l);
}

export interface TravelOptions {
  from: string;
  transport: "car" | "walk" | "bike" | "transit";
  bufferMinutes?: number;
}

/** Fahrzeit zu den kommenden Terminen mit Ort und daraus die Losfahrzeit. */
export async function travelPlan(events: EventItem[], o: TravelOptions, now = new Date()) {
  const upcoming = events
    .filter((e) => !e.all_day && e.location && isPhysicalLocation(e.location) && new Date(e.start) > now)
    .slice(0, 5);
  const buffer = o.bufferMinutes ?? 5;
  return Promise.all(upcoming.map(async (e) => {
    try {
      const r = await runHelper<{ minutes: number; distance_km: number }>(
        "maps.route", { from: o.from, to: e.location, transport: o.transport, arrive_at: e.start.slice(0, 16) }, 45_000);
      const leave = new Date(new Date(e.start).getTime() - (r.minutes + buffer) * 60_000);
      return { event: e.title, start: e.start, location: e.location, minutes: r.minutes, distance_km: r.distance_km, leave_at: toLocalIso(leave), late: leave < now };
    } catch (err) {
      return { event: e.title, start: e.start, location: e.location, error: err instanceof Error ? err.message : String(err) };
    }
  }));
}

/** Sammelt die Daten für den Tagesüberblick (auch für die Resource mac://today). */
export async function buildBrief(date?: string, mailLimit = 5, travel?: TravelOptions) {
  const range = dayRange(date);
  const endIso = toLocalIso(range.end);
  const [events, reminders, mail, messages, calls] = await Promise.all([
    section(runHelper<{ events: EventItem[] }>("calendar.events", { start: range.day, end: range.day, limit: 100 })),
    section(runHelper<{ reminders: Reminder[] }>("reminders.list", { due_before: endIso, limit: 100 })),
    section(runJxa<{ account: string; unread?: number; latest?: unknown[] }[]>("mail", "unread_summary", { limit: mailLimit })),
    section(runHelper<{ total: number; chats: unknown[] }>("messages.unread", { limit: 10 })),
    section(runHelper<{ missed: number; calls: unknown[] }>("calls.list", { since: range.day, missed_only: true, limit: 20 })),
  ]);
  const brief = composeBrief(range, events, reminders, mail, messages, calls);
  if (!travel || isErr(events)) return brief;
  const plan = await travelPlan(events.events, travel);
  if (!plan.length) return brief;
  // Scheitert alles am selben Grund (z. B. keine Adresse auf der eigenen Kontaktkarte), nur einmal melden.
  const errors = new Set(plan.map((p) => ("error" in p ? p.error : null)));
  if (plan.length > 1 && errors.size === 1 && !errors.has(null)) return { ...brief, travel: { error: [...errors][0] } };
  const next = plan.find((p) => "leave_at" in p);
  return {
    ...brief,
    summary: next && "leave_at" in next ? `${brief.summary} · los um ${next.leave_at!.slice(11, 16)} zu „${next.event}“` : brief.summary,
    travel: { from: travel.from, transport: travel.transport, buffer_minutes: travel.bufferMinutes ?? 5, events: plan },
  };
}

// ---------- Wochenüberblick ----------

const pad2 = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

/** Woche Montag bis Sonntag: "this" | "next" | "last" oder ein Datum in der Woche. Exportiert für Tests. */
export function weekRange(week: string = "this", now = new Date()) {
  let ref: Date;
  if (week === "this" || week === "next" || week === "last") {
    ref = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (week === "next" ? 7 : week === "last" ? -7 : 0));
  } else {
    const m = week.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) throw new Error(`Ungültige Woche: ${week} (this, next, last oder YYYY-MM-DD)`);
    ref = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const monday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - ((ref.getDay() + 6) % 7));
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59);
  const kw = isoWeek(monday);
  const past = sunday < now;
  return { start: monday, end: sunday, first: ymd(monday), last: ymd(sunday), label: `KW ${kw} (${ymd(monday)} bis ${ymd(sunday)})`, past };
}

function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** Baut den Wochenüberblick aus den Einzelergebnissen. Exportiert für Tests. */
export function composeWeek(
  range: ReturnType<typeof weekRange>,
  events: Section<{ events: EventItem[] }>,
  reminders: Section<{ reminders: Reminder[] }>,
  mail: Section<{ account: string; unread?: number }[]>,
  now = new Date(),
) {
  const days: { date: string; weekday: string; busy_minutes: number; events: unknown[] }[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(range.start.getFullYear(), range.start.getMonth(), range.start.getDate() + i);
    days.push({ date: ymd(d), weekday: WEEKDAYS[d.getDay()], busy_minutes: 0, events: [] });
  }
  let busyTotal = 0;
  let eventCount = 0;
  if (!isErr(events)) {
    for (const e of events.events) {
      const day = days.find((x) => e.start.startsWith(x.date)) ?? (e.all_day ? days.find((x) => x.date >= e.start.slice(0, 10)) : undefined);
      if (!day) continue;
      eventCount++;
      day.events.push({ title: e.title, start: e.all_day ? e.start.slice(0, 10) : e.start.slice(11, 16), end: e.all_day ? undefined : e.end.slice(11, 16), all_day: e.all_day || undefined, location: e.location || undefined, calendar: e.calendar });
      if (!e.all_day && e.busy !== false) {
        const mins = Math.max(0, (new Date(e.end).getTime() - new Date(e.start).getTime()) / 60_000);
        day.busy_minutes += mins;
        busyTotal += mins;
      }
    }
  }
  const busiest = [...days].sort((a, b) => b.busy_minutes - a.busy_minutes)[0];

  let free: unknown = undefined;
  if (!range.past && !isErr(events)) {
    const r = findFreeSlots(events.events, { start: range.first, end: range.last, duration_minutes: 30, limit: 1000 }, now);
    const minutes = r.slots.reduce((n, s) => n + s.minutes, 0);
    free = {
      workday_hours: Math.round(minutes / 6) / 10,
      note: "freie Zeit Mo–Fr 9–18 Uhr ab jetzt, Fenster ab 30 Minuten",
      longest: [...r.slots].sort((a, b) => b.minutes - a.minutes).slice(0, 5),
    };
  }

  let rem: unknown = reminders;
  let remSummary = "";
  if (!isErr(reminders)) {
    if (range.past) {
      const done = reminders.reminders.filter((r) => r.completed && r.completed_at && new Date(r.completed_at) >= range.start && new Date(r.completed_at) <= range.end);
      rem = { completed: done.map((r) => ({ name: r.name, list: r.list, completed_at: r.completed_at })) };
      remSummary = `${done.length} Erinnerung${done.length === 1 ? "" : "en"} erledigt`;
    } else {
      const open = reminders.reminders.filter((r) => !r.completed && r.due);
      const overdue = open.filter((r) => new Date(r.due!) < range.start && new Date(r.due!) < now);
      const due = open.filter((r) => new Date(r.due!) >= range.start && new Date(r.due!) <= range.end);
      rem = { due_this_week: due, overdue };
      remSummary = `${due.length} Erinnerung${due.length === 1 ? "" : "en"} fällig${overdue.length ? `, ${overdue.length} überfällig` : ""}`;
    }
  }
  const unread = isErr(mail) ? undefined : mail.reduce((n, a) => n + (a.unread ?? 0), 0);

  const summary = [
    isErr(events) ? null : `${eventCount} Termin${eventCount === 1 ? "" : "e"}, ${Math.round(busyTotal / 6) / 10} Stunden belegt` + (busiest?.busy_minutes ? `, am vollsten: ${busiest.weekday}` : ""),
    free ? `${(free as { workday_hours: number }).workday_hours} Stunden frei (Arbeitszeit)` : null,
    remSummary || null,
    unread !== undefined ? `${unread} ungelesene Mail${unread === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");

  return {
    week: range.label,
    generated: toLocalIso(now),
    summary,
    days: isErr(events) ? events : days.map((d) => ({ ...d, busy_minutes: Math.round(d.busy_minutes) })),
    free_time: free,
    reminders: rem,
    mail: isErr(mail) ? mail : { unread_total: unread, accounts: mail.map((a) => ({ account: a.account, unread: a.unread })) },
  };
}

export async function buildWeek(week?: string) {
  const range = weekRange(week);
  const [events, reminders, mail] = await Promise.all([
    section(runHelper<{ events: EventItem[] }>("calendar.events", { start: range.first, end: range.last, limit: 1000 })),
    section(runHelper<{ reminders: Reminder[] }>("reminders.list", range.past
      ? { include_completed: true, limit: 1000 } // auch erledigte ohne Fälligkeit; gefiltert wird nach completed_at
      : { due_before: toLocalIso(range.end), limit: 500 })),
    section(runJxa<{ account: string; unread?: number }[]>("mail", "unread_summary", { limit: 0 })),
  ]);
  return composeWeek(range, events, reminders, mail);
}
