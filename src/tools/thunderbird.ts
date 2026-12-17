import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Thunderbird: lesen und suchen über den globalen Suchindex, Kontakte aus dem Adressbuch, Konten aus prefs.js.
 * Thunderbird hat keine Skript-Schnittstelle; Mails werden deshalb nie automatisch gesendet, nur als Fenster geöffnet.
 */

const exec = promisify(execFile);
const BASE = path.join(os.homedir(), "Library/Thunderbird");
const PROFILE = z.string().optional().describe("Profilordner; Standard: Standardprofil");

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

export function registerThunderbird(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "thunderbird_list_accounts",
    description: "Listet die in Thunderbird eingerichteten Mailkonten (Name, Typ, Server, Adressen).",
    kind: "read",
    input: { profile: PROFILE },
    handler: async (a) => {
      const profile = a.profile ? path.join(BASE, "Profiles", path.basename(a.profile)) : defaultProfile();
      const prefs = parsePrefs(fs.readFileSync(path.join(profile, "prefs.js"), "utf8"));
      const accounts = accountsFromPrefs(prefs);
      return { profile: path.basename(profile), accounts, ...(accounts.length ? {} : { note: "Noch kein Konto in Thunderbird eingerichtet." }) };
    },
  });

  defineTool(ctx, {
    name: "thunderbird_list_folders",
    description: "Listet die Thunderbird-Ordner, die im Suchindex sind, mit Anzahl der indexierten Mails.",
    kind: "read",
    input: { profile: PROFILE },
    handler: (a) => runHelper("thunderbird.folders", a, 60_000),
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
    },
    handler: (a) => runHelper("thunderbird.list", a, 60_000),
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
    },
    handler: (a) => runHelper("thunderbird.search", a, 60_000),
  });

  defineTool(ctx, {
    name: "thunderbird_read_email",
    description: "Liest eine Thunderbird-Mail als Text (id aus thunderbird_list_emails oder thunderbird_search_emails).",
    kind: "read",
    untrusted: true,
    input: { profile: PROFILE, id: z.number().int() },
    handler: (a) => runHelper("thunderbird.read", a, 60_000),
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
