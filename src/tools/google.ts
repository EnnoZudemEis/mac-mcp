import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { cloudFetch } from "../lib/oauth.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { downloadAndExtract, htmlToText } from "./cloudfiles.js";

/** Google über die offiziellen APIs: Gmail, Kalender, Drive. Anmeldung in der App. */

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CAL = "https://www.googleapis.com/calendar/v3";
const DRIVE = "https://www.googleapis.com/drive/v3";
const gg = <T>(url: string, init: RequestInit & { raw?: boolean } = {}) => cloudFetch<T>("google", url, init);
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] }
interface GMessage { id: string; threadId?: string; snippet?: string; labelIds?: string[]; payload?: Part; internalDate?: string }

const b64url = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const header = (m: GMessage, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

/** Text-Teil einer Mail (text/plain bevorzugt, sonst HTML in Text). Exportiert für Tests. */
export function gmailBody(p?: Part): string {
  if (!p) return "";
  const find = (part: Part, type: string): string | null => {
    if (part.mimeType === type && part.body?.data) return b64url(part.body.data);
    for (const c of part.parts ?? []) { const r = find(c, type); if (r !== null) return r; }
    return null;
  };
  const plain = find(p, "text/plain");
  if (plain !== null) return plain;
  const html = find(p, "text/html");
  return html !== null ? htmlToText(html) : "";
}

/** RFC-822-Nachricht (UTF-8) als base64url für Gmail. Exportiert für Tests. */
export function buildRawMail(a: { to: string[]; cc?: string[]; bcc?: string[]; subject?: string; body?: string }): string {
  const enc = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
  const lines = [
    `To: ${a.to.join(", ")}`,
    ...(a.cc?.length ? [`Cc: ${a.cc.join(", ")}`] : []),
    ...(a.bcc?.length ? [`Bcc: ${a.bcc.join(", ")}`] : []),
    `Subject: ${enc(a.subject ?? "")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(a.body ?? "", "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

const shapeHeader = (m: GMessage) => ({
  id: m.id, thread: m.threadId, subject: header(m, "Subject"), from: header(m, "From"), date: header(m, "Date"),
  unread: m.labelIds?.includes("UNREAD") || undefined, snippet: m.snippet,
});

const rfc3339 = (s: string, endOfDay = false) => {
  if (/T/.test(s)) return toLocalIso(new Date(s));
  const [y, m, d] = s.split("-").map(Number);
  return toLocalIso(endOfDay ? new Date(y, m - 1, d, 23, 59, 59) : new Date(y, m - 1, d));
};

export function registerGoogle(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "gmail_search",
    description: "Durchsucht Gmail mit der Gmail-Suchsyntax (z. B. „from:anna is:unread newer_than:7d Rechnung“); leer = neueste im Posteingang.",
    kind: "read",
    untrusted: true,
    input: { query: z.string().optional(), limit: z.number().int().min(1).max(50).optional().describe("Standard 20") },
    handler: async (a) => {
      const q = new URLSearchParams({ maxResults: String(a.limit ?? 20), q: a.query ?? "in:inbox" });
      const list = await gg<{ messages?: { id: string }[] }>(`${GMAIL}/messages?${q}`);
      const meta = "format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date";
      return Promise.all((list.messages ?? []).map(async (m) => shapeHeader(await gg<GMessage>(`${GMAIL}/messages/${m.id}?${meta}`))));
    },
  });

  defineTool(ctx, {
    name: "gmail_read",
    description: "Liest eine Gmail-Nachricht vollständig als Text (id aus gmail_search).",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1) },
    handler: async (a) => {
      const m = await gg<GMessage>(`${GMAIL}/messages/${encodeURIComponent(a.id)}?format=full`);
      return { ...shapeHeader(m), to: header(m, "To"), cc: header(m, "Cc") || undefined, body: gmailBody(m.payload).slice(0, 100_000) };
    },
  });

  const compose = {
    to: z.array(z.string().min(3)).min(1),
    cc: z.array(z.string().min(3)).optional(),
    bcc: z.array(z.string().min(3)).optional(),
    subject: z.string().optional(),
    body: z.string().optional(),
  };

  defineTool(ctx, {
    name: "gmail_create_draft",
    description: "Legt einen Gmail-Entwurf an, ohne zu senden. Bevorzugt vor gmail_send.",
    kind: "write",
    input: compose,
    handler: async (a) => {
      const r = await gg<{ id: string }>(`${GMAIL}/drafts`, { method: "POST", body: JSON.stringify({ message: { raw: buildRawMail(a) } }) });
      return { draft: r.id };
    },
  });

  defineTool(ctx, {
    name: "gmail_send",
    description: "Sendet eine Mail über Gmail sofort. Nur nach ausdrücklicher Bestätigung des Nutzers.",
    kind: "destructive",
    input: compose,
    handler: async (a) => {
      const r = await gg<{ id: string }>(`${GMAIL}/messages/send`, { method: "POST", body: JSON.stringify({ raw: buildRawMail(a) }) });
      return { sent: true, id: r.id, to: a.to };
    },
  });

  defineTool(ctx, {
    name: "gcal_list_events",
    description: "Listet Termine aus dem Google Kalender im Zeitraum (Serien einzeln aufgelöst).",
    kind: "read",
    untrusted: true,
    input: {
      start: z.string().describe("Beginn, z. B. 2026-12-18 oder 2026-12-18T08:00"),
      end: z.string().describe("Ende; reines Datum zählt inklusive"),
      calendar: z.string().optional().describe("Kalender-ID, Standard primary"),
      limit: z.number().int().min(1).max(250).optional().describe("Standard 50"),
    },
    handler: async (a) => {
      const q = new URLSearchParams({ timeMin: rfc3339(a.start), timeMax: rfc3339(a.end, true), singleEvents: "true", orderBy: "startTime", maxResults: String(a.limit ?? 50) });
      const r = await gg<{ items: { id: string; summary?: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string }; location?: string; hangoutLink?: string; htmlLink?: string; transparency?: string }[] }>(
        `${CAL}/calendars/${encodeURIComponent(a.calendar ?? "primary")}/events?${q}`);
      return r.items.map((e) => ({
        id: e.id, title: e.summary ?? "", start: e.start.dateTime ?? e.start.date, end: e.end.dateTime ?? e.end.date,
        all_day: !e.start.dateTime || undefined, location: e.location, online: e.hangoutLink, busy: e.transparency !== "transparent", link: e.htmlLink,
      }));
    },
  });

  defineTool(ctx, {
    name: "gcal_create_event",
    description: "Legt einen Termin im Google Kalender an.",
    kind: "write",
    input: {
      title: z.string().min(1),
      start: z.string().describe("z. B. 2026-12-18T10:00"),
      end: z.string().optional().describe("Standard: 1 Stunde nach Beginn"),
      location: z.string().optional(),
      description: z.string().optional(),
      calendar: z.string().optional().describe("Kalender-ID, Standard primary"),
    },
    handler: async (a) => {
      const start = new Date(a.start);
      if (Number.isNaN(start.getTime())) throw new Error(`Ungültiger Beginn: ${a.start}`);
      const end = a.end ? new Date(a.end) : new Date(start.getTime() + 3_600_000);
      const r = await gg<{ id: string; htmlLink?: string }>(`${CAL}/calendars/${encodeURIComponent(a.calendar ?? "primary")}/events`, {
        method: "POST",
        body: JSON.stringify({ summary: a.title, location: a.location, description: a.description,
          start: { dateTime: toLocalIso(start), timeZone: TZ }, end: { dateTime: toLocalIso(end), timeZone: TZ } }),
      });
      return { created: r.id, link: r.htmlLink };
    },
  });

  defineTool(ctx, {
    name: "gdrive_search",
    description: "Sucht Dateien in Google Drive nach Name und Inhalt.",
    kind: "read",
    input: { query: z.string().min(2), limit: z.number().int().min(1).max(100).optional().describe("Standard 25") },
    handler: async (a) => {
      const term = a.query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const q = new URLSearchParams({
        q: `(name contains '${term}' or fullText contains '${term}') and trashed = false`,
        pageSize: String(a.limit ?? 25), fields: "files(id,name,mimeType,modifiedTime,size,webViewLink)", orderBy: "modifiedTime desc",
      });
      const r = await gg<{ files: { id: string; name: string; mimeType: string; modifiedTime?: string; size?: string; webViewLink?: string }[] }>(`${DRIVE}/files?${q}`);
      return r.files.map((f) => ({ id: f.id, name: f.name, type: f.mimeType.replace("application/vnd.google-apps.", "google-"), modified: f.modifiedTime, size: f.size ? Number(f.size) : undefined, url: f.webViewLink }));
    },
  });

  defineTool(ctx, {
    name: "gdrive_read_file",
    description: "Liest eine Google-Drive-Datei als Text: Google Docs/Präsentationen als Text, Tabellen als CSV, sonst wie file_read (PDF, Office …).",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1), max_chars: z.number().int().min(100).max(500_000).optional() },
    handler: async (a) => {
      const id = encodeURIComponent(a.id);
      const meta = await gg<{ name: string; mimeType: string }>(`${DRIVE}/files/${id}?fields=name,mimeType`);
      const exportAs: Record<string, [string, string]> = {
        "application/vnd.google-apps.document": ["text/plain", ".txt"],
        "application/vnd.google-apps.presentation": ["text/plain", ".txt"],
        "application/vnd.google-apps.spreadsheet": ["text/csv", ".csv"],
      };
      const ex = exportAs[meta.mimeType];
      if (meta.mimeType.startsWith("application/vnd.google-apps.") && !ex) throw new Error(`Dieser Google-Dateityp lässt sich nicht als Text lesen: ${meta.mimeType}`);
      const url = ex ? `${DRIVE}/files/${id}/export?mimeType=${encodeURIComponent(ex[0])}` : `${DRIVE}/files/${id}?alt=media`;
      return downloadAndExtract("google", url, ex ? `${meta.name}${ex[1]}` : meta.name, a.max_chars);
    },
  });
}
