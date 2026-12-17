import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { runHelper } from "../lib/helper.js";
import { listFolderFiles, readFileMessage, searchFiles } from "../lib/mbox.js";
import { expand, parseIcalDate, parseRule } from "../lib/recurrence.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Thunderbird: lesen und suchen über den globalen Suchindex, Kontakte aus dem Adressbuch, Konten aus prefs.js.
 * Thunderbird hat keine Skript-Schnittstelle; Mails werden deshalb nie automatisch gesendet, nur als Fenster geöffnet.
 */

const exec = promisify(execFile);
/** Für Tests umlenkbar (MAC_MCP_THUNDERBIRD_DIR); der Helfer liest dieselbe Variable. */
const BASE = process.env.MAC_MCP_THUNDERBIRD_DIR || path.join(os.homedir(), "Library/Thunderbird");
const PROFILE = z.string().optional().describe("Profilordner (Name unter Profiles); Standard: Standardprofil");
const SOURCE = z.enum(["auto", "index", "files"]).optional().describe(
  "auto (Standard): Suchindex, falls er Mails enthält, sonst die Postfachdateien; files: immer die Postfachdateien lesen (findet auch nicht indexierte Mails, langsamer)",
);

/** user_pref("key", value); aus prefs.js. Exportiert für Tests. */
export function parsePrefs(text: string): Map<string, string | number | boolean> {
  const out = new Map<string, string | number | boolean>();
  for (const m of text.matchAll(/^user_pref\("([^"]+)",\s*(.+?)\);\s*$/gm)) {
    const raw = m[2];
    try {
      out.set(m[1], JSON.parse(raw));
    } catch {
      out.set(m[1], raw);
    }
  }
  return out;
}

/** Konten mit Server und Identitäten. Exportiert für Tests. */
export function accountsFromPrefs(p: Map<string, string | number | boolean>) {
  const ids = String(p.get("mail.accountmanager.accounts") ?? "").split(",").filter(Boolean);
  return ids.map((acc) => {
    const server = String(p.get(`mail.account.${acc}.server`) ?? "");
    const identities = String(p.get(`mail.account.${acc}.identities`) ?? "").split(",").filter(Boolean);
    const type = String(p.get(`mail.server.${server}.type`) ?? "");
    return {
      id: acc,
      name: String(p.get(`mail.server.${server}.name`) ?? ""),
      type: type === "none" ? "Lokale Ordner" : type,
      host: String(p.get(`mail.server.${server}.hostname`) ?? "") || undefined,
      emails: identities.map((i) => String(p.get(`mail.identity.${i}.useremail`) ?? "")).filter(Boolean),
    };
  }).filter((a) => a.type);
}

/** Profilordner: Name unter Profiles/ (keine Pfade) oder Standardprofil. */
function profileDir(name?: string): string {
  if (name) {
    if (name.includes("/") || name === ".." || name === ".") throw new Error(`Ungültiger Profilname: ${name}`);
    const p = path.join(BASE, "Profiles", name);
    if (!fs.existsSync(p)) throw new Error(`Thunderbird-Profil nicht gefunden: ${name}`);
    return p;
  }
  return defaultProfile();
}

/** Eingabe YYYY-MM-DD oder YYYY-MM-DDTHH:mm in lokaler Zeit. */
function parseInputDate(v: string, endOfDay = false): Date {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!m) throw new Error(`Ungültiges Datum: ${v} (erwartet YYYY-MM-DD oder YYYY-MM-DDTHH:mm)`);
  const [, y, mo, d, h, mi] = m;
  if (h === undefined) return endOfDay ? new Date(+y, +mo - 1, +d, 23, 59, 59, 999) : new Date(+y, +mo - 1, +d);
  return new Date(+y, +mo - 1, +d, +h, +mi);
}

/** Kalender aus prefs.js (calendar.registry.<id>.*). Exportiert für Tests. */
export function calendarsFromPrefs(p: Map<string, string | number | boolean>) {
  const ids = new Set<string>();
  for (const k of p.keys()) {
    const m = k.match(/^calendar\.registry\.([^.]+)\./);
    if (m) ids.add(m[1]);
  }
  return [...ids].map((id) => {
    const uri = String(p.get(`calendar.registry.${id}.uri`) ?? "");
    let host: string | undefined;
    try { host = new URL(uri).host || undefined; } catch { /* moz-storage-calendar:// u. a. */ }
    return {
      id,
      name: String(p.get(`calendar.registry.${id}.name`) ?? id),
      type: String(p.get(`calendar.registry.${id}.type`) ?? ""),
      ...(host ? { server: host } : {}),
      disabled: p.get(`calendar.registry.${id}.disabled`) === true,
    };
  });
}

interface RawEvent {
  calendar_id: string; id: string; title: string; start: number; end: number; tz: string; flags: number;
  recurrence_id?: number; status?: string; props?: Record<string, string>; recurrence?: string[];
}

/** Mikrosekunden → Date. Ganztägige und „floating“ Zeiten sind als Wandzeit in UTC gespeichert. */
export function tbTime(us: number, tz: string, allDay: boolean): Date {
  const d = new Date(us / 1000);
  if (allDay || tz === "floating" || tz === "") {
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  return d;
}

/** Termine im Zeitraum, Serien aufgeklappt, Ausnahmen (geänderte/gelöschte Vorkommen) berücksichtigt. Exportiert für Tests. */
export function eventsInRange(raw: RawEvent[], from: Date, to: Date): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const overrides = new Map<string, RawEvent[]>();
  for (const e of raw) if (e.recurrence_id !== undefined) overrides.set(`${e.calendar_id}|${e.id}`, [...(overrides.get(`${e.calendar_id}|${e.id}`) ?? []), e]);
  const shape = (e: RawEvent, start: Date, end: Date, extra: Record<string, unknown> = {}) => {
    const allDay = (e.flags & 8) !== 0;
    return {
      title: e.title,
      start: allDay ? toLocalIso(start).slice(0, 10) : toLocalIso(start),
      end: allDay ? toLocalIso(new Date(end.getTime() - 1)).slice(0, 10) : toLocalIso(end),
      ...(allDay ? { all_day: true } : {}),
      ...(e.props?.location ? { location: e.props.location } : {}),
      ...(e.props?.description ? { description: e.props.description.slice(0, 2000) } : {}),
      ...(e.props?.url ? { url: e.props.url } : {}),
      ...(e.status ? { status: e.status } : {}),
      calendar_id: e.calendar_id,
      id: e.id,
      _t: start.getTime(),
      ...extra,
    };
  };
  for (const e of raw) {
    if (e.recurrence_id !== undefined) continue;
    const allDay = (e.flags & 8) !== 0;
    const start = tbTime(e.start, e.tz, allDay);
    const end = tbTime(e.end, e.tz, allDay);
    const dur = end.getTime() - start.getTime();
    const rrule = e.recurrence?.find((r) => /^RRULE:/i.test(r));
    if (!rrule) {
      if (end >= from && start <= to) out.push(shape(e, start, end));
      continue;
    }
    const { rule, supported } = parseRule(rrule);
    const exdates = (e.recurrence ?? []).filter((r) => /^EXDATE/i.test(r)).flatMap((r) =>
      r.slice(r.indexOf(":") + 1).split(",").map((v) => parseIcalDate(v)).filter((d): d is Date => !!d));
    const ovs = overrides.get(`${e.calendar_id}|${e.id}`) ?? [];
    const ovByStart = new Map(ovs.map((o) => [tbTime(o.recurrence_id!, o.tz, allDay).getTime(), o]));
    if (!rule) {
      if (end >= from && start <= to) out.push(shape(e, start, end, { recurrence: rrule.slice(6), note: "Serie konnte nicht aufgeklappt werden" }));
      continue;
    }
    for (const occ of expand(rule, start, dur, from, to, exdates)) {
      const ov = ovByStart.get(occ.getTime());
      if (ov) {
        const os = tbTime(ov.start, ov.tz, (ov.flags & 8) !== 0);
        const oe = tbTime(ov.end, ov.tz, (ov.flags & 8) !== 0);
        if (oe >= from && os <= to) out.push(shape({ ...e, ...ov, props: { ...e.props, ...ov.props } }, os, oe, { recurring: true, changed: true }));
        ovByStart.delete(occ.getTime());
        continue;
      }
      out.push(shape(e, occ, new Date(occ.getTime() + dur), { recurring: true, ...(supported ? {} : { note: "Serienregel nur teilweise ausgewertet" }) }));
    }
    // Verschobene Vorkommen, deren neuer Termin im Zeitraum liegt, das ursprüngliche aber nicht
    for (const ov of ovByStart.values()) {
      const os = tbTime(ov.start, ov.tz, (ov.flags & 8) !== 0);
      const oe = tbTime(ov.end, ov.tz, (ov.flags & 8) !== 0);
      if (oe >= from && os <= to) out.push(shape({ ...e, ...ov, props: { ...e.props, ...ov.props } }, os, oe, { recurring: true, changed: true }));
    }
  }
  return out.sort((a, b) => (a._t as number) - (b._t as number)).map(({ _t, ...rest }) => { void _t; return rest; });
}

function defaultProfile(): string {
  for (const ini of ["installs.ini", "profiles.ini"]) {
    try {
      const m = fs.readFileSync(path.join(BASE, ini), "utf8").match(/^Default=(.*\/.*)$/m);
      if (m) return path.isAbsolute(m[1]) ? m[1] : path.join(BASE, m[1]);
    } catch { /* nächste Datei */ }
  }
  throw new Error("Thunderbird ist auf diesem Mac nicht eingerichtet.");
}

/** mailto-Link (alles kodiert, keine Einschleusung möglich). Exportiert für Tests. */
export function mailtoUrl(a: { to: string[]; cc?: string[]; bcc?: string[]; subject?: string; body?: string }): string {
  for (const addr of [...a.to, ...(a.cc ?? []), ...(a.bcc ?? [])]) {
    if (!/^[^\s@<>,;'"]+@[^\s@<>,;'"]+$/.test(addr)) throw new Error(`Ungültige Adresse: ${addr}`);
  }
  const q = new URLSearchParams();
  if (a.cc?.length) q.set("cc", a.cc.join(","));
  if (a.bcc?.length) q.set("bcc", a.bcc.join(","));
  if (a.subject) q.set("subject", a.subject);
  if (a.body) q.set("body", a.body);
  const query = q.toString().replace(/\+/g, "%20");
  return `mailto:${a.to.map(encodeURIComponent).join(",")}${query ? `?${query}` : ""}`;
}

interface MailQuery {
  profile?: string; folder?: string; since?: string; limit?: number;
  query?: string; field?: "any" | "subject" | "from" | "to" | "body"; source?: "auto" | "index" | "files";
}

/** Suchindex oder Postfachdateien; auto nimmt den Index, wenn er Mails enthält (und den Ordner kennt). */
async function listOrSearch(action: "list" | "search", a: MailQuery) {
  const profile = profileDir(a.profile);
  const source = a.source ?? "auto";
  const helperArgs = { ...a, profile: path.basename(profile) };
  delete (helperArgs as { source?: string }).source;
  if (source !== "files") {
    try {
      const r = await runHelper<{ count: number; indexed_total?: number }>(`thunderbird.${action}`, helperArgs, 60_000);
      if (source === "index" || (r.indexed_total ?? 0) > 0) return { source: "index", ...r };
    } catch (e) {
      // auto: Index fehlt oder kennt den Ordner nicht → Postfachdateien
      if (source === "index") throw e;
    }
  }
  const r = searchFiles(profile, {
    folder: a.folder,
    since: a.since ? parseInputDate(a.since) : undefined,
    query: action === "search" ? a.query : undefined,
    field: a.field,
    limit: a.limit ?? 25,
  });
  return {
    source: "files",
    ...r,
    messages: r.messages.map((m) => ({ ...m, date: m.date ? toLocalIso(m.date) : null })),
    note: "Gelesen aus den Postfachdateien. Bei IMAP-Konten enthalten sie nur Mails, die Thunderbird für die Offline-Nutzung geladen hat.",
  };
}

export function registerThunderbird(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "thunderbird_list_accounts",
    description: "Listet die in Thunderbird eingerichteten Mailkonten (Name, Typ, Server, Adressen).",
    kind: "read",
    input: { profile: PROFILE },
    handler: async (a) => {
      const profile = profileDir(a.profile);
      const prefs = parsePrefs(fs.readFileSync(path.join(profile, "prefs.js"), "utf8"));
      const accounts = accountsFromPrefs(prefs);
      return { profile: path.basename(profile), accounts, ...(accounts.length ? {} : { note: "Noch kein Konto in Thunderbird eingerichtet." }) };
    },
  });

  defineTool(ctx, {
    name: "thunderbird_list_folders",
    description: "Listet die Thunderbird-Ordner: aus dem Suchindex (mit Anzahl indexierter Mails) und aus den Postfachdateien (mit Größe).",
    kind: "read",
    input: { profile: PROFILE },
    handler: async (a) => {
      const profile = profileDir(a.profile);
      let indexed: unknown = [];
      try { indexed = await runHelper("thunderbird.folders", { profile: path.basename(profile) }, 60_000); } catch (e) { indexed = { error: (e as Error).message }; }
      const files = listFolderFiles(profile).map((f) => ({
        account: f.account, name: f.name, ...(f.technical !== f.name ? { technical_name: f.technical } : {}),
        format: f.kind, ...(f.kind === "mbox" ? { size_kb: Math.round(f.size / 1024) } : {}),
      }));
      return { indexed, files };
    },
  });

  defineTool(ctx, {
    name: "thunderbird_list_emails",
    description: "Listet Thunderbird-Mails, neueste zuerst (Betreff, Von, An, Datum, Ordner, Vorschau). Nutzt den globalen Suchindex von Thunderbird.",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      folder: z.string().optional().describe("Ordner: Anzeigename (z. B. Posteingang) oder technischer Name (z. B. INBOX), siehe thunderbird_list_folders"),
      since: z.string().optional().describe("Ab diesem Datum, z. B. 2026-12-01"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 25"),
      source: SOURCE,
    },
    handler: (a) => listOrSearch("list", a),
  });

  defineTool(ctx, {
    name: "thunderbird_search_emails",
    description: "Durchsucht Thunderbird-Mails nach Text in Betreff, Absender, Empfänger, Inhalt oder Anhangnamen.",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      query: z.string().min(2),
      field: z.enum(["any", "subject", "from", "to", "body"]).optional().describe("Standard any"),
      folder: z.string().optional().describe("Ordner: Anzeigename oder technischer Name (z. B. INBOX)"),
      since: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 25"),
      source: SOURCE,
    },
    handler: (a) => listOrSearch("search", a),
  });

  defineTool(ctx, {
    name: "thunderbird_read_email",
    description: "Liest eine Thunderbird-Mail als Text (id aus thunderbird_list_emails oder thunderbird_search_emails, Zahl oder Text).",
    kind: "read",
    untrusted: true,
    input: { profile: PROFILE, id: z.union([z.number().int(), z.string().min(3)]) },
    handler: async (a) => {
      const profile = profileDir(a.profile);
      if (typeof a.id === "number" || /^\d+$/.test(a.id)) {
        return runHelper("thunderbird.read", { profile: path.basename(profile), id: Number(a.id) }, 60_000);
      }
      return readFileMessage(profile, a.id);
    },
  });

  defineTool(ctx, {
    name: "thunderbird_search_contacts",
    description: "Sucht im Thunderbird-Adressbuch und in den gesammelten Adressen (Name, E-Mail, Telefon, Firma).",
    kind: "read",
    untrusted: true,
    input: { profile: PROFILE, query: z.string().min(2), limit: z.number().int().min(1).max(100).optional() },
    handler: (a) => runHelper("thunderbird.contacts", a, 60_000),
  });

  defineTool(ctx, {
    name: "thunderbird_list_calendars",
    description: "Listet die Kalender in Thunderbird (Name, Typ: storage = lokal, caldav, ics).",
    kind: "read",
    input: { profile: PROFILE },
    handler: async (a) => {
      const prefs = parsePrefs(fs.readFileSync(path.join(profileDir(a.profile), "prefs.js"), "utf8"));
      return calendarsFromPrefs(prefs);
    },
  });

  defineTool(ctx, {
    name: "thunderbird_list_events",
    description:
      "Listet Termine aus den Thunderbird-Kalendern in einem Zeitraum, Serien aufgeklappt (Titel, Beginn, Ende, Ort, Beschreibung). " +
      "Netzwerkkalender erscheinen, soweit Thunderbird sie zwischengespeichert hat.",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      start: z.string().describe("YYYY-MM-DD oder YYYY-MM-DDTHH:mm"),
      end: z.string().optional().describe("Standard: Ende des Starttags"),
      calendar: z.string().optional().describe("Kalendername oder -ID"),
      query: z.string().optional().describe("Nur Termine, deren Titel, Ort oder Beschreibung diesen Text enthält"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 100"),
    },
    handler: async (a) => {
      const profile = profileDir(a.profile);
      const from = parseInputDate(a.start);
      const to = a.end ? parseInputDate(a.end, true) : parseInputDate(a.start.slice(0, 10), true);
      if (to < from) throw new Error("end liegt vor start.");
      if (to.getTime() - from.getTime() > 366 * 864e5) throw new Error("Zeitraum höchstens ein Jahr.");
      const cals = calendarsFromPrefs(parsePrefs(fs.readFileSync(path.join(profile, "prefs.js"), "utf8")));
      const names = new Map(cals.map((c) => [c.id, c.name]));
      // Fenster großzügig erweitern: ganztägige/floating Zeiten sind als UTC-Wandzeit gespeichert
      const raw = await runHelper<{ events: RawEvent[] }>("thunderbird.calendar", {
        profile: path.basename(profile), from: from.getTime() - 864e5, to: to.getTime() + 864e5,
      }, 60_000);
      let events = eventsInRange(raw.events, from, to).map((e): Record<string, unknown> => ({ ...e, calendar: names.get(e.calendar_id as string) ?? e.calendar_id }));
      if (a.calendar) {
        const c = a.calendar.toLowerCase();
        events = events.filter((e) => String(e.calendar).toLowerCase() === c || String(e.calendar_id).toLowerCase() === c);
      }
      if (a.query) {
        const q = a.query.toLowerCase();
        events = events.filter((e) => [e.title, e.location, e.description].some((v) => String(v ?? "").toLowerCase().includes(q)));
      }
      const limit = a.limit ?? 100;
      return {
        count: Math.min(events.length, limit), events: events.slice(0, limit),
        ...(events.length > limit ? { truncated: true } : {}),
        ...(cals.length ? {} : { note: "In Thunderbird ist kein Kalender eingerichtet." }),
      };
    },
  });

  defineTool(ctx, {
    name: "thunderbird_list_tasks",
    description: "Listet Aufgaben aus den Thunderbird-Kalendern (Titel, Fälligkeit, erledigt, Fortschritt).",
    kind: "read",
    untrusted: true,
    input: {
      profile: PROFILE,
      include_completed: z.boolean().optional().describe("Auch erledigte Aufgaben (Standard nein)"),
      calendar: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 100"),
    },
    handler: async (a) => {
      const profile = profileDir(a.profile);
      const cals = calendarsFromPrefs(parsePrefs(fs.readFileSync(path.join(profile, "prefs.js"), "utf8")));
      const names = new Map(cals.map((c) => [c.id, c.name]));
      const raw = await runHelper<{ todos: { calendar_id: string; id: string; title: string; percent: number; tz: string;
        priority: number; entry?: number; due?: number; completed?: number; status?: string; props?: Record<string, string> }[] }>(
        "thunderbird.calendar", { profile: path.basename(profile), from: 0, to: 0 }, 60_000);
      const c = a.calendar?.toLowerCase();
      const tasks = raw.todos
        .map((t) => {
          const done = t.completed !== undefined || t.percent >= 100 || t.status === "COMPLETED";
          return {
            title: t.title,
            ...(t.due !== undefined ? { due: toLocalIso(tbTime(t.due, t.tz, false)) } : {}),
            ...(t.entry !== undefined ? { start: toLocalIso(tbTime(t.entry, t.tz, false)) } : {}),
            completed: done,
            ...(t.completed !== undefined ? { completed_at: toLocalIso(new Date(t.completed / 1000)) } : {}),
            ...(t.percent ? { percent: t.percent } : {}),
            ...(t.priority ? { priority: t.priority } : {}),
            ...(t.props?.description ? { description: t.props.description.slice(0, 2000) } : {}),
            calendar: names.get(t.calendar_id) ?? t.calendar_id,
            calendar_id: t.calendar_id,
            id: t.id,
          };
        })
        .filter((t) => (a.include_completed || !t.completed) && (!c || t.calendar.toLowerCase() === c || t.calendar_id.toLowerCase() === c))
        .sort((x, y) => String(x.due ?? "9999").localeCompare(String(y.due ?? "9999")));
      const limit = a.limit ?? 100;
      return { count: Math.min(tasks.length, limit), tasks: tasks.slice(0, limit) };
    },
  });

  defineTool(ctx, {
    name: "thunderbird_compose",
    description: "Öffnet in Thunderbird ein neues Mail-Fenster mit Empfänger, Betreff und Text. Gesendet wird nur, wenn der Nutzer dort auf Senden klickt.",
    kind: "write",
    input: {
      to: z.array(z.string().min(3)).min(1),
      cc: z.array(z.string().min(3)).optional(),
      bcc: z.array(z.string().min(3)).optional(),
      subject: z.string().optional(),
      body: z.string().max(8000).optional().describe("Text (bis 8000 Zeichen)"),
    },
    handler: async (a) => {
      if (!fs.existsSync("/Applications/Thunderbird.app")) throw new Error("Thunderbird ist nicht installiert.");
      await exec("open", ["-a", "Thunderbird", mailtoUrl(a)]);
      return { opened: true, to: a.to, note: "Das Fenster ist in Thunderbird geöffnet; gesendet wird erst nach Klick auf Senden." };
    },
  });
}
