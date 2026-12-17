import { z } from "zod";
import { cloudFetch } from "../lib/oauth.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { downloadAndExtract } from "./cloudfiles.js";

/** Microsoft 365 über Microsoft Graph: Outlook-Mail, Kalender, OneDrive, Teams-Chats. Anmeldung in der App. */

const GRAPH = "https://graph.microsoft.com/v1.0";
const g = <T>(path: string, init: RequestInit & { raw?: boolean } = {}) => cloudFetch<T>("microsoft", `${GRAPH}${path}`, init);
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

interface GraphMail {
  id: string; subject?: string; receivedDateTime?: string; isRead?: boolean; hasAttachments?: boolean; bodyPreview?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  toRecipients?: { emailAddress?: { name?: string; address?: string } }[];
  ccRecipients?: { emailAddress?: { name?: string; address?: string } }[];
  body?: { contentType?: string; content?: string };
}

const who = (r?: { emailAddress?: { name?: string; address?: string } }) =>
  r?.emailAddress ? (r.emailAddress.name ? `${r.emailAddress.name} <${r.emailAddress.address}>` : r.emailAddress.address ?? "") : "";

const shapeMail = (m: GraphMail) => ({
  id: m.id, subject: m.subject ?? "", from: who(m.from), date: m.receivedDateTime, read: m.isRead,
  attachments: m.hasAttachments || undefined, preview: m.bodyPreview,
});

const recipients = (list?: string[]) => (list ?? []).map((address) => ({ emailAddress: { address } }));

function message(a: { to: string[]; cc?: string[]; bcc?: string[]; subject?: string; body?: string }) {
  return {
    subject: a.subject ?? "",
    body: { contentType: "Text", content: a.body ?? "" },
    toRecipients: recipients(a.to), ccRecipients: recipients(a.cc), bccRecipients: recipients(a.bcc),
  };
}

const SELECT = "id,subject,from,receivedDateTime,isRead,hasAttachments,bodyPreview";

export function registerMicrosoft(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "m365_list_emails",
    description: "Listet Outlook-Mails (Microsoft 365) eines Ordners, neueste zuerst: Betreff, Absender, Datum, gelesen, Vorschau.",
    kind: "read",
    untrusted: true,
    input: {
      folder: z.string().optional().describe("inbox (Standard), sentitems, drafts, archive oder Ordner-ID"),
      unread_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional().describe("Standard 25"),
    },
    handler: async (a) => {
      const q = new URLSearchParams({ $top: String(a.limit ?? 25), $select: SELECT, $orderby: "receivedDateTime desc" });
      if (a.unread_only) q.set("$filter", "isRead eq false");
      const r = await g<{ value: GraphMail[] }>(`/me/mailFolders/${encodeURIComponent(a.folder ?? "inbox")}/messages?${q}`);
      return r.value.map(shapeMail);
    },
  });

  defineTool(ctx, {
    name: "m365_search_emails",
    description: "Durchsucht Outlook-Mails (Microsoft 365) nach Text in Betreff, Inhalt, Absender (Microsoft-Suchsyntax, z. B. from:anna Rechnung).",
    kind: "read",
    untrusted: true,
    input: { query: z.string().min(2), limit: z.number().int().min(1).max(100).optional().describe("Standard 25") },
    handler: async (a) => {
      const q = new URLSearchParams({ $search: `"${a.query.replace(/"/g, "")}"`, $top: String(a.limit ?? 25), $select: SELECT });
      return (await g<{ value: GraphMail[] }>(`/me/messages?${q}`)).value.map(shapeMail);
    },
  });

  defineTool(ctx, {
    name: "m365_read_email",
    description: "Liest eine Outlook-Mail (Microsoft 365) vollständig als Text.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1) },
    handler: async (a) => {
      const m = await g<GraphMail>(`/me/messages/${encodeURIComponent(a.id)}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments`, {
        headers: { Prefer: 'outlook.body-content-type="text"' },
      });
      return { ...shapeMail(m), to: (m.toRecipients ?? []).map(who), cc: (m.ccRecipients ?? []).map(who), body: (m.body?.content ?? "").slice(0, 100_000) };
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
    name: "m365_create_draft",
    description: "Legt einen Outlook-Entwurf (Microsoft 365) an, ohne zu senden. Bevorzugt vor m365_send_email.",
    kind: "write",
    input: compose,
    handler: async (a) => {
      const r = await g<{ id: string; webLink?: string }>("/me/messages", { method: "POST", body: JSON.stringify(message(a)) });
      return { draft: r.id, link: r.webLink };
    },
  });

  defineTool(ctx, {
    name: "m365_send_email",
    description: "Sendet eine Mail über Outlook (Microsoft 365) sofort. Nur nach ausdrücklicher Bestätigung des Nutzers.",
    kind: "destructive",
    input: compose,
    handler: async (a) => {
      await g("/me/sendMail", { method: "POST", body: JSON.stringify({ message: message(a), saveToSentItems: true }) });
      return { sent: true, to: a.to, subject: a.subject ?? "" };
    },
  });

  defineTool(ctx, {
    name: "m365_list_events",
    description: "Listet Termine des Outlook-Kalenders (Microsoft 365) im Zeitraum, Serien einzeln aufgelöst.",
    kind: "read",
    untrusted: true,
    input: {
      start: z.string().describe("Beginn, z. B. 2026-12-18 oder 2026-12-18T08:00"),
      end: z.string().describe("Ende; reines Datum zählt inklusive"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 50"),
    },
    handler: async (a) => {
      const end = /T/.test(a.end) ? a.end : `${a.end}T23:59:59`;
      const start = /T/.test(a.start) ? a.start : `${a.start}T00:00:00`;
      const q = new URLSearchParams({ startDateTime: start, endDateTime: end, $top: String(a.limit ?? 50), $orderby: "start/dateTime",
        $select: "id,subject,start,end,isAllDay,location,organizer,onlineMeeting,webLink,showAs" });
      const r = await g<{ value: { id: string; subject: string; start: { dateTime: string }; end: { dateTime: string }; isAllDay: boolean; location?: { displayName?: string }; organizer?: { emailAddress?: { name?: string } }; onlineMeeting?: { joinUrl?: string } | null; showAs?: string }[] }>(
        `/me/calendarView?${q}`, { headers: { Prefer: `outlook.timezone="${TZ}"` } });
      return r.value.map((e) => ({
        id: e.id, title: e.subject, start: e.start.dateTime.slice(0, 16), end: e.end.dateTime.slice(0, 16), all_day: e.isAllDay || undefined,
        location: e.location?.displayName || undefined, organizer: e.organizer?.emailAddress?.name, online: e.onlineMeeting?.joinUrl, busy: e.showAs !== "free",
      }));
    },
  });

  defineTool(ctx, {
    name: "m365_create_event",
    description: "Legt einen Termin im Outlook-Kalender (Microsoft 365) an.",
    kind: "write",
    input: {
      title: z.string().min(1),
      start: z.string().describe("z. B. 2026-12-18T10:00"),
      end: z.string().optional().describe("Standard: 1 Stunde nach Beginn"),
      location: z.string().optional(),
      body: z.string().optional(),
    },
    handler: async (a) => {
      const startD = new Date(a.start);
      if (Number.isNaN(startD.getTime())) throw new Error(`Ungültiger Beginn: ${a.start}`);
      const end = a.end ?? new Date(startD.getTime() + 3_600_000).toISOString().slice(0, 16);
      const r = await g<{ id: string; webLink?: string }>("/me/events", {
        method: "POST",
        body: JSON.stringify({
          subject: a.title, start: { dateTime: a.start, timeZone: TZ }, end: { dateTime: a.end ?? end, timeZone: TZ },
          location: a.location ? { displayName: a.location } : undefined, body: a.body ? { contentType: "Text", content: a.body } : undefined,
        }),
      });
      return { created: r.id, link: r.webLink };
    },
  });

  defineTool(ctx, {
    name: "onedrive_search",
    description: "Sucht Dateien in OneDrive bzw. SharePoint-Bibliotheken (Microsoft 365) nach Name und Inhalt.",
    kind: "read",
    input: { query: z.string().min(2), limit: z.number().int().min(1).max(100).optional().describe("Standard 25") },
    handler: async (a) => {
      const r = await g<{ value: { id: string; name: string; webUrl?: string; size?: number; lastModifiedDateTime?: string; folder?: unknown; parentReference?: { path?: string } }[] }>(
        `/me/drive/root/search(q='${encodeURIComponent(a.query.replace(/'/g, "''"))}')?$top=${a.limit ?? 25}&$select=id,name,webUrl,size,lastModifiedDateTime,folder,parentReference`);
      return r.value.map((f) => ({ id: f.id, name: f.name, folder: f.folder ? true : undefined, size: f.size, modified: f.lastModifiedDateTime,
        path: f.parentReference?.path?.replace(/^\/drive\/root:?/, "") || "/", url: f.webUrl }));
    },
  });

  defineTool(ctx, {
    name: "onedrive_read_file",
    description: "Liest eine OneDrive-Datei als Text (Word, Excel, PowerPoint, PDF, Text …); id aus onedrive_search.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1), max_chars: z.number().int().min(100).max(500_000).optional() },
    handler: async (a) => {
      const meta = await g<{ name: string; size?: number; folder?: unknown }>(`/me/drive/items/${encodeURIComponent(a.id)}?$select=name,size,folder`);
      if (meta.folder) throw new Error("Das ist ein Ordner, keine Datei.");
      return downloadAndExtract("microsoft", `${GRAPH}/me/drive/items/${encodeURIComponent(a.id)}/content`, meta.name, a.max_chars);
    },
  });

  defineTool(ctx, {
    name: "teams_list_chats",
    description: "Listet die eigenen Microsoft-Teams-Chats (1:1 und Gruppen), zuletzt aktive zuerst.",
    kind: "read",
    untrusted: true,
    input: { limit: z.number().int().min(1).max(50).optional().describe("Standard 20") },
    handler: async (a) => {
      const r = await g<{ value: { id: string; topic?: string | null; chatType: string; lastUpdatedDateTime?: string; members?: { displayName?: string }[] }[] }>(
        `/me/chats?$top=${a.limit ?? 20}&$expand=members&$orderby=lastMessagePreview/createdDateTime desc`);
      return r.value.map((c) => ({ id: c.id, name: c.topic || (c.members ?? []).map((m) => m.displayName).filter(Boolean).join(", "), type: c.chatType, updated: c.lastUpdatedDateTime }));
    },
  });

  defineTool(ctx, {
    name: "teams_read_chat",
    description: "Liest die neuesten Nachrichten eines Teams-Chats (Microsoft 365); id aus teams_list_chats.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1), limit: z.number().int().min(1).max(50).optional().describe("Standard 30") },
    handler: async (a) => {
      const r = await g<{ value: { createdDateTime: string; from?: { user?: { displayName?: string } } | null; body?: { contentType?: string; content?: string }; messageType?: string }[] }>(
        `/me/chats/${encodeURIComponent(a.id)}/messages?$top=${a.limit ?? 30}`);
      const { htmlToText } = await import("./cloudfiles.js");
      return r.value.filter((m) => m.messageType === "message").reverse().map((m) => ({
        date: m.createdDateTime, from: m.from?.user?.displayName ?? "",
        text: m.body?.contentType === "html" ? htmlToText(m.body.content ?? "") : m.body?.content ?? "",
      }));
    },
  });
}
