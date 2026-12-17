import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { resolveEmails } from "../lib/recipients.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const REF = "Mail-Referenz (ref) aus list_emails oder search_emails";
const addresses = z.array(z.string().min(2)).describe("E-Mail-Adressen oder Namen aus den Kontakten (eindeutige Namen werden aufgelöst)");

const PREFIX = /^\s*((re|aw|wg|fwd?|fw|antw|sv|vs|tr|rif|r)(\[\d+\])?\s*:\s*)/i;

/** Betreffkern ohne Re:/AW:/Fwd:/WG:-Präfixe, für den Vergleich klein geschrieben und mit einfachen Leerzeichen. */
export function normalizeSubject(subject: string): string {
  let s = subject ?? "";
  for (let i = 0; i < 10; i++) {
    const next = s.replace(PREFIX, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export interface ThreadCandidate {
  ref: string;
  subject: string;
  date: string;
  message_id?: string;
  folder?: string;
  [k: string]: unknown;
}

/** Wählt aus den Kandidaten die Mails mit gleichem Betreffkern, entfernt Doppel (gleiche Message-ID) und sortiert chronologisch. */
export function composeThread(subject: string, candidates: ThreadCandidate[], limit = 20) {
  const core = normalizeSubject(subject);
  const seen = new Set<string>();
  const messages = candidates
    .filter((c) => normalizeSubject(c.subject) === core)
    .filter((c) => {
      const key = c.message_id || c.ref;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return {
    subject: core,
    count: messages.length,
    messages: messages.slice(-limit),  // die neuesten, chronologisch
    ...(messages.length > limit ? { note: `Nur die letzten ${limit} von ${messages.length} Mails.` } : {}),
  };
}

export function registerMail(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_email_accounts",
    description: "Listet die in Apple Mail eingerichteten Konten. Einstiegspunkt für alle Mail-Tools.",
    kind: "read",
    handler: () => runJxa("mail", "accounts"),
  });

  defineTool(ctx, {
    name: "list_email_folders",
    description: "Listet die Ordner eines Kontos (oder aller Konten) mit Anzahl ungelesener Mails.",
    kind: "read",
    input: { account: z.string().optional() },
    handler: (a) => runJxa("mail", "folders", a),
  });

  defineTool(ctx, {
    name: "list_emails",
    description: "Listet die neuesten Mails eines Ordners. Ohne Konto: gemeinsamer Posteingang aller Konten.",
    kind: "read",
    input: {
      account: z.string().optional().describe("Kontoname oder E-Mail-Adresse"),
      folder: z.string().optional().describe("Ordner, Standard INBOX"),
      unread_only: z.boolean().optional(),
      since: z.string().optional().describe("Nur Mails ab diesem Zeitpunkt, z. B. 2026-12-14 oder 2026-12-14T08:00"),
      before: z.string().optional().describe("Nur Mails vor diesem Zeitpunkt"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 25"),
    },
    untrusted: true,
    handler: (a) => runJxa("mail", "list", a),
  });

  defineTool(ctx, {
    name: "read_email",
    description: "Liest eine Mail komplett (Kopf, Empfänger, Anhänge, Text).",
    kind: "read",
    input: {
      ref: z.string().describe(REF),
      max_chars: z.number().int().min(200).optional().describe("Standard 20000"),
      mark_read: z.boolean().optional().describe("Danach als gelesen markieren"),
    },
    untrusted: true,
    handler: (a) => runJxa("mail", "read", a),
  });

  defineTool(ctx, {
    name: "search_emails",
    description:
      "Sucht Mails nach Betreff/Absender (field=any), nur Betreff, nur Absender oder Text (body, langsam). Ohne Konto: gemeinsamer Posteingang aller Konten; mit folder ohne Konto: dieser Ordner in allen Konten.",
    kind: "read",
    input: {
      query: z.string().min(1),
      field: z.enum(["any", "subject", "from", "body"]).optional(),
      account: z.string().optional(),
      folder: z.string().optional().describe("Standard INBOX"),
      since: z.string().optional().describe("Nur Mails ab diesem Zeitpunkt, z. B. 2026-12-14 oder 2026-12-14T08:00"),
      before: z.string().optional().describe("Nur Mails vor diesem Zeitpunkt"),
      limit: z.number().int().min(1).max(200).optional(),
    },
    untrusted: true,
    handler: (a) => runJxa("mail", "search", a, 180_000),
  });

  const compose = {
    to: addresses.min(1).describe("Empfänger"),
    subject: z.string().optional(),
    body: z.string().optional().describe("Text (Klartext)"),
    cc: addresses.optional(),
    bcc: addresses.optional(),
    from: z.string().optional().describe("Absenderadresse eines eingerichteten Kontos"),
    attachments: z.array(z.string()).optional().describe("Dateipfade für Anhänge"),
  };
  const resolveCompose = async <T extends { to: string[]; cc?: string[]; bcc?: string[] }>(a: T): Promise<T> => ({
    ...a,
    to: (await resolveEmails(a.to))!,
    cc: await resolveEmails(a.cc),
    bcc: await resolveEmails(a.bcc),
  });
  const checkAttachments = <T extends { attachments?: string[] }>(a: T): T => ({
    ...a,
    attachments: a.attachments?.map((p) => resolveAllowed(p)),
  });

  defineTool(ctx, {
    name: "create_draft",
    description: "Erstellt einen Mail-Entwurf und öffnet ihn in Mail, ohne zu senden. Bevorzugt vor send_email.",
    kind: "write",
    input: compose,
    prepare: resolveCompose,
    handler: (a) => runJxa("mail", "draft", checkAttachments(a)),
  });

  defineTool(ctx, {
    name: "send_email",
    description: "Sendet eine Mail sofort. Nur nach ausdrücklicher Bestätigung des Nutzers verwenden.",
    kind: "destructive",
    input: compose,
    prepare: resolveCompose,
    handler: (a) => runJxa("mail", "send", checkAttachments(a)),
  });

  defineTool(ctx, {
    name: "reply_email",
    description: "Antwortet auf eine Mail. Standard: Antwort wird in Mail geöffnet; mit send=true sofort gesendet.",
    kind: "destructive",
    input: {
      ref: z.string().describe(REF),
      body: z.string(),
      reply_all: z.boolean().optional(),
      send: z.boolean().optional().describe("Sofort senden (nur nach Bestätigung)"),
    },
    handler: (a) => runJxa("mail", "reply", a),
  });

  defineTool(ctx, {
    name: "forward_email",
    description:
      "Leitet eine Mail mit Anhängen weiter. Standard: Weiterleitung wird in Mail geöffnet; mit send=true sofort gesendet (nur nach Bestätigung).",
    kind: "destructive",
    input: {
      ref: z.string().describe(REF),
      to: addresses.min(1).describe("Empfänger"),
      cc: addresses.optional(),
      body: z.string().optional().describe("Text über der weitergeleiteten Mail"),
      send: z.boolean().optional().describe("Sofort senden (nur nach Bestätigung)"),
    },
    prepare: async (a) => ({ ...a, to: (await resolveEmails(a.to))!, cc: await resolveEmails(a.cc) }),
    handler: (a) => runJxa("mail", "forward", a),
  });

  defineTool(ctx, {
    name: "get_email_thread",
    description:
      "Zeigt den Verlauf (Konversation) zu einer Mail: alle Mails mit gleichem Betreff (ohne Re:/AW:/Fwd:) aus Posteingang, " +
      "Gesendet und dem Ordner der Mail, chronologisch. Mit all_folders alle Ordner des Kontos (langsamer).",
    kind: "read",
    input: {
      ref: z.string().describe(REF),
      include_body: z.boolean().optional().describe("Text jeder Mail mitliefern (gekürzt auf max_chars)"),
      max_chars: z.number().int().min(200).max(20000).optional().describe("Pro Mail, Standard 2000"),
      all_folders: z.boolean().optional().describe("Alle Ordner des Kontos außer Papierkorb und Werbung durchsuchen"),
      limit: z.number().int().min(1).max(100).optional().describe("Höchstens so viele Mails (die neuesten), Standard 20"),
    },
    untrusted: true,
    handler: async (a) => {
      const r = await runJxa<{ subject: string; folders: string[]; candidates: ThreadCandidate[] }>(
        "mail", "thread", { ...a, scan_limit: 50 }, 180_000,
      );
      return { ...composeThread(r.subject, r.candidates, a.limit ?? 20), folders: r.folders };
    },
  });

  defineTool(ctx, {
    name: "save_attachment",
    description:
      "Speichert Anhänge einer Mail in einen Ordner (Standard: ~/Downloads). Ohne name werden alle Anhänge gespeichert. Vorhandene Dateien werden nicht überschrieben.",
    kind: "write",
    input: {
      ref: z.string().describe(REF),
      name: z.string().optional().describe("Dateiname des Anhangs (aus read_email)"),
      folder: z.string().optional().describe("Zielordner, Standard ~/Downloads"),
    },
    handler: async (a) => {
      const dir = resolveAllowed(a.folder ?? "~/Downloads");
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Zielordner existiert nicht: ${dir}`);
      const list = await runJxa<{ name: string }[]>("mail", "attachments", { ref: a.ref });
      const wanted = a.name ? list.filter((x) => x.name === a.name) : list;
      if (!wanted.length) throw new Error(a.name ? `Anhang nicht gefunden: ${a.name}` : "Die Mail hat keine Anhänge.");
      const saved: string[] = [];
      for (const att of wanted) {
        const target = uniquePath(dir, att.name);
        await runJxa("mail", "save_attachment", { ref: a.ref, name: att.name, path: target });
        saved.push(target);
      }
      return { saved };
    },
  });

  defineTool(ctx, {
    name: "delete_email",
    description: "Löscht eine Mail (verschiebt sie in den Papierkorb des Kontos). Nur nach Bestätigung des Nutzers.",
    kind: "destructive",
    input: { ref: z.string().describe(REF) },
    handler: (a) => runJxa("mail", "delete", a),
  });

  defineTool(ctx, {
    name: "create_email_folder",
    description: "Legt in einem Mail-Konto einen neuen Ordner an.",
    kind: "write",
    input: { account: z.string(), name: z.string().min(1) },
    handler: (a) => runJxa("mail", "create_folder", a),
  });

  defineTool(ctx, {
    name: "move_email",
    description: "Verschiebt eine Mail in einen anderen Ordner (auch in ein anderes Konto). Gibt die neue ref zurück.",
    kind: "write",
    input: {
      ref: z.string().describe(REF),
      target_folder: z.string(),
      target_account: z.string().optional().describe("Standard: gleiches Konto"),
    },
    handler: (a) => runJxa("mail", "move", a),
  });

  const folderRef = z.object({ account: z.string(), folder: z.string() });

  defineTool(ctx, {
    name: "list_mail_rules",
    description: "Listet die Regeln von Apple Mail mit Bedingungen und Aktionen.",
    kind: "read",
    handler: () => runJxa("mail", "rules", {}),
  });

  defineTool(ctx, {
    name: "create_mail_rule",
    description:
      "Legt eine Regel in Apple Mail an, die künftig eingehende Mails automatisch verschiebt, kopiert, als gelesen markiert oder markiert. " +
      "Weiterleiten, Umleiten, automatische Antworten, Löschen und Skripte sind aus Sicherheitsgründen nicht möglich.",
    kind: "destructive",
    input: {
      name: z.string().min(1).max(100),
      conditions: z.array(z.object({
        field: z.enum(["from", "to", "cc", "any_recipient", "subject", "content"]),
        operator: z.enum(["contains", "not_contains", "begins_with", "ends_with", "equals"]).optional().describe("Standard contains"),
        value: z.string().min(1),
      })).min(1).max(10),
      match: z.enum(["all", "any"]).optional().describe("Alle Bedingungen (Standard) oder eine davon"),
      move_to: folderRef.optional().describe("In diesen Ordner verschieben"),
      copy_to: folderRef.optional().describe("In diesen Ordner kopieren"),
      mark_read: z.boolean().optional(),
      mark_flagged: z.boolean().optional(),
      enabled: z.boolean().optional().describe("Standard: aktiv"),
    },
    handler: async (a) => {
      if (!a.move_to && !a.copy_to && !a.mark_read && !a.mark_flagged) throw new Error("Bitte mindestens eine Aktion angeben (move_to, copy_to, mark_read, mark_flagged).");
      return runJxa("mail", "create_rule", a);
    },
  });

  defineTool(ctx, {
    name: "delete_mail_rule",
    description: "Löscht eine Regel in Apple Mail (Name aus list_mail_rules).",
    kind: "destructive",
    input: { name: z.string().min(1) },
    handler: (a) => runJxa("mail", "delete_rule", a),
  });

  defineTool(ctx, {
    name: "mark_email_read",
    description: "Markiert eine Mail als gelesen oder ungelesen.",
    kind: "write",
    input: { ref: z.string().describe(REF), read: z.boolean().optional() },
    handler: (a) => runJxa("mail", "mark_read", a),
  });

  defineTool(ctx, {
    name: "flag_email",
    description: "Markiert eine Mail mit Fähnchen oder entfernt es.",
    kind: "write",
    input: { ref: z.string().describe(REF), flagged: z.boolean().optional() },
    handler: (a) => runJxa("mail", "flag", a),
  });
}

/** Dateiname ohne Pfadanteile; bei Kollision „name (2).ext“ usw. */
export function uniquePath(dir: string, name: string): string {
  const base = path.basename(name).replace(/[\u0000-\u001f]/g, "_") || "Anhang";
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let candidate = path.join(dir, base);
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`);
  return resolveAllowed(candidate);
}
