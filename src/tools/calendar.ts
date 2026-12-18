import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runHelper } from "../lib/helper.js";
import { addMeeting, type MeetingLink } from "../lib/meeting.js";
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

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
type Weekday = (typeof WEEKDAYS)[number];

/** Liest YYYY-MM-DD oder YYYY-MM-DDTHH:mm als lokale Zeit. */
/** Lehnt zu lange Zeiträume ab, bevor EventKit tausende Termine auflöst. Exportiert für Tests. */
export function checkRange(start: string, end: string, maxDays: number, what: string): void {
  const a = parseLocal(start).date;
  const b = parseLocal(end).date;
  const days = (b.getTime() - a.getTime()) / 86_400_000;
  if (days > maxDays) {
    throw new Error(`Zeitraum zu lang für ${what} (${Math.round(days)} Tage, höchstens ${maxDays}). Bitte in kleinere Abschnitte teilen oder mit query eingrenzen.`);
  }
}

export function parseLocal(s: string): { date: Date; hasTime: boolean } {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) throw new Error(`Ungültiges Datum: ${s} (erwartet z. B. 2026-12-16 oder 2026-12-16T14:00)`);
  const hasTime = m[4] !== undefined;
  const date = new Date(+m[1], +m[2] - 1, +m[3], hasTime ? +m[4] : 0, hasTime ? +m[5] : 0);
  return { date, hasTime };
}

function parseClock(s: string): number {
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[1] > 24 || +m[2] > 59) throw new Error(`Ungültige Uhrzeit: ${s} (erwartet z. B. 09:00)`);
  return +m[1] * 60 + +m[2];
}

export interface BusyEvent {
  start: string;
  end: string;
  all_day: boolean;
  calendar: string;
  busy?: boolean;
}

export interface FreeTimeOptions {
  start: string;
  end: string;
  duration_minutes?: number;
  day_start?: string;
  day_end?: string;
  days?: Weekday[];
  include_all_day?: boolean;
  ignore_calendars?: string[];
  limit?: number;
}

/** Berechnet freie Zeitfenster zwischen den belegten Terminen (reine Logik, ohne Kalenderzugriff). */
export function findFreeSlots(events: BusyEvent[], o: FreeTimeOptions, now = new Date()) {
  const from = parseLocal(o.start);
  const to = parseLocal(o.end);
  const rangeStart = from.date;
  // Reines Datum als Ende zählt inklusive (wie bei list_calendar_events).
  const rangeEnd = to.hasTime ? to.date : new Date(to.date.getFullYear(), to.date.getMonth(), to.date.getDate() + 1);
  if (rangeEnd <= rangeStart) throw new Error("Ende liegt vor dem Beginn.");
  const duration = o.duration_minutes ?? 30;
  const dayStart = parseClock(o.day_start ?? "09:00");
  const dayEnd = parseClock(o.day_end ?? "18:00");
  if (dayEnd <= dayStart) throw new Error("day_end muss nach day_start liegen.");
  const days = new Set<Weekday>(o.days ?? ["mon", "tue", "wed", "thu", "fri"]);
  const ignore = new Set((o.ignore_calendars ?? []).map((c) => c.toLowerCase()));
  const limit = o.limit ?? 20;

  const busy = events
    .filter((e) => e.busy !== false && (o.include_all_day || !e.all_day) && !ignore.has(e.calendar.toLowerCase()))
    .map((e) => ({ start: new Date(e.start).getTime(), end: new Date(e.end).getTime() }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);

  const quarter = 15 * 60_000;
  const earliest = Math.ceil(now.getTime() / quarter) * quarter;  // ab jetzt, auf die Viertelstunde aufgerundet
  const slots: { start: string; end: string; minutes: number }[] = [];
  let total = 0;
  const day = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate());
  for (; day < rangeEnd; day.setDate(day.getDate() + 1)) {
    if (!days.has(WEEKDAYS[day.getDay()])) continue;
    const at = (min: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min).getTime();
    let cursor = Math.max(at(dayStart), rangeStart.getTime(), earliest);
    const windowEnd = Math.min(at(dayEnd), rangeEnd.getTime());
    const emit = (until: number) => {
      if (until - cursor >= duration * 60_000) {
        total++;
        if (slots.length < limit) {
          slots.push({ start: toLocalIso(new Date(cursor)), end: toLocalIso(new Date(until)), minutes: Math.round((until - cursor) / 60_000) });
        }
      }
    };
    for (const b of busy) {
      if (cursor >= windowEnd) break;
      if (b.end <= cursor || b.start >= windowEnd) continue;
      if (b.start > cursor) emit(b.start);
      cursor = Math.max(cursor, b.end);
    }
    if (cursor < windowEnd) emit(windowEnd);
  }
  return {
    range: { start: toLocalIso(rangeStart), end: toLocalIso(new Date(rangeEnd)) },
    duration_minutes: duration,
    total,
    slots,
  };
}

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
    handler: async (a) => {
      checkRange(a.start, a.end, 366, "list_calendar_events");
      const r = await runHelper<{ total: number; events: CalEvent[] }>("calendar.events", a);
      r.events.forEach((e) => addMeeting(e, !!a.details));
      return r;
    },
  });

  defineTool(ctx, {
    name: "get_calendar_event",
    description:
      "Zeigt einen Termin mit allen Details: Notizen, URL, Organisator, Teilnehmer (Name, E-Mail, Zusage-Status, Rolle, is_me), " +
      "eigener Status (my_status) und erkannter Meeting-Link (meeting: Zoom, Teams, Meet, Webex …).",
    kind: "read",
    input: { id: z.string(), occurrence_start: z.string().optional().describe(OCC) },
    untrusted: true,
    handler: async (a) => addMeeting(await runHelper<CalEvent>("calendar.get", a), true),
  });

  defineTool(ctx, {
    name: "join_next_meeting",
    description:
      "Öffnet den Meeting-Link (Zoom, Teams, Meet, Webex, FaceTime …) des laufenden oder nächsten Termins. " +
      "Berücksichtigt Termine, die gerade laufen oder in den nächsten within_minutes beginnen (Standard 15). " +
      "Geöffnet werden nur Links bekannter Meeting-Dienste. Mit id gezielt einen Termin wählen.",
    kind: "write",
    input: {
      within_minutes: z.number().int().min(1).max(720).optional().describe("Vorlauf in Minuten, Standard 15"),
      id: z.string().optional().describe("Bestimmten Termin öffnen (id aus list_calendar_events)"),
      occurrence_start: z.string().optional().describe(OCC),
      dry_run: z.boolean().optional().describe("Nur anzeigen, welches Meeting geöffnet würde"),
    },
    handler: async (a) => {
      const pick = await nextMeeting(a);
      if (!a.dry_run) await openUrl(pick.meeting.url);
      return { opened: !a.dry_run, title: pick.title, start: pick.start, end: pick.end, provider: pick.meeting.provider, url: pick.meeting.url };
    },
  });

  defineTool(ctx, {
    name: "find_free_time",
    description:
      "Findet freie Zeitfenster im Kalender, z. B. „Wann habe ich nächste Woche 2 Stunden frei?“. Berücksichtigt nur belegte Termine " +
      "(als „frei“ markierte, abgesagte und abgelehnte zählen nicht), standardmäßig Mo–Fr 09:00–18:00 und nur Zeiten ab jetzt.",
    kind: "read",
    input: {
      start: z.string().describe(`Beginn des Suchzeitraums. ${DATE}`),
      end: z.string().describe(`Ende des Suchzeitraums; reines Datum zählt inklusive. ${DATE}`),
      duration_minutes: z.number().int().min(5).max(1440).optional().describe("Mindestlänge eines Fensters; Standard 30"),
      day_start: z.string().optional().describe("Arbeitsbeginn, Standard 09:00"),
      day_end: z.string().optional().describe("Arbeitsende, Standard 18:00"),
      days: z.array(z.enum(WEEKDAYS)).optional().describe("Wochentage, Standard ['mon','tue','wed','thu','fri']"),
      include_all_day: z.boolean().optional().describe("Ganztägige Termine als belegt zählen (Standard: nein, z. B. Feiertage, Geburtstage)"),
      ignore_calendars: z.array(z.string()).optional().describe("Diese Kalender nicht berücksichtigen"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 20"),
    },
    handler: async (a) => {
      checkRange(a.start, a.end, 92, "find_free_time");
      const r = await runHelper<{ total: number; events: BusyEvent[] }>("calendar.events", { start: a.start, end: a.end, limit: 5000 });
      return findFreeSlots(r.events, a);
    },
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

interface CalEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day?: boolean;
  my_status?: string;
  links?: string[];
  meeting?: MeetingLink;
}

const exec = promisify(execFile);

/** Öffnet einen (bereits geprüften) Meeting-Link mit der zuständigen App bzw. dem Browser. */
async function openUrl(url: string): Promise<void> {
  await exec("/usr/bin/open", [url], { timeout: 15_000 });
}

/** Laufender oder nächster Termin mit Meeting-Link. Exportiert für Tests (über chooseMeeting). */
async function nextMeeting(a: { within_minutes?: number; id?: string; occurrence_start?: string }) {
  if (a.id) {
    const e = addMeeting(await runHelper<CalEvent>("calendar.get", { id: a.id, occurrence_start: a.occurrence_start }));
    if (!e.meeting) throw new Error(`Der Termin „${e.title}“ enthält keinen Link eines bekannten Meeting-Dienstes (Zoom, Teams, Meet, Webex …).`);
    return e as CalEvent & { meeting: MeetingLink };
  }
  const now = new Date();
  const start = toLocalIso(new Date(now.getTime() - 12 * 3600_000)).slice(0, 16);
  const end = toLocalIso(new Date(now.getTime() + (a.within_minutes ?? 15) * 60_000)).slice(0, 16);
  const r = await runHelper<{ events: CalEvent[] }>("calendar.events", { start, end, limit: 200 });
  const pick = chooseMeeting(r.events.map((e) => addMeeting(e)), now, a.within_minutes ?? 15);
  if (!pick) {
    throw new Error(
      `Kein laufender Termin und keiner in den nächsten ${a.within_minutes ?? 15} Minuten mit Meeting-Link gefunden. ` +
        "within_minutes erhöhen oder mit id einen bestimmten Termin wählen.",
    );
  }
  return pick;
}

/**
 * Wählt das Meeting: laufende Termine (der zuletzt begonnene zuerst), sonst der nächste innerhalb des Vorlaufs.
 * Ganztägige und abgelehnte Termine zählen nicht. Exportiert für Tests.
 */
export function chooseMeeting(events: CalEvent[], now: Date, withinMinutes: number): (CalEvent & { meeting: MeetingLink }) | null {
  const candidates = events.filter(
    (e): e is CalEvent & { meeting: MeetingLink } => !!e.meeting && !e.all_day && e.my_status !== "declined",
  );
  const t = now.getTime();
  const running = candidates
    .filter((e) => new Date(e.start).getTime() <= t && new Date(e.end).getTime() > t)
    .sort((x, y) => new Date(y.start).getTime() - new Date(x.start).getTime());
  if (running.length) return running[0];
  const limit = t + withinMinutes * 60_000;
  const upcoming = candidates
    .filter((e) => new Date(e.start).getTime() > t && new Date(e.start).getTime() <= limit)
    .sort((x, y) => new Date(x.start).getTime() - new Date(y.start).getTime());
  return upcoming[0] ?? null;
}
