import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const REF = "Mail-Referenz (ref) aus list_emails oder search_emails";
const addresses = z.array(z.string().min(3));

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
      limit: z.number().int().min(1).max(200).optional().describe("Standard 25"),
    },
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
    handler: (a) => runJxa("mail", "read", a),
  });

  defineTool(ctx, {
    name: "search_emails",
    description:
      "Sucht Mails in einem Ordner nach Betreff/Absender (field=any), nur Betreff, nur Absender oder Text (body, langsam). Ohne Konto: gemeinsamer Posteingang.",
    kind: "read",
    input: {
      query: z.string().min(1),
      field: z.enum(["any", "subject", "from", "body"]).optional(),
      account: z.string().optional(),
      folder: z.string().optional().describe("Standard INBOX; nur zusammen mit account"),
      limit: z.number().int().min(1).max(200).optional(),
    },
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
  const checkAttachments = <T extends { attachments?: string[] }>(a: T): T => ({
    ...a,
    attachments: a.attachments?.map((p) => resolveAllowed(p)),
  });

  defineTool(ctx, {
    name: "create_draft",
    description: "Erstellt einen Mail-Entwurf und öffnet ihn in Mail, ohne zu senden. Bevorzugt vor send_email.",
    kind: "write",
    input: compose,
    handler: (a) => runJxa("mail", "draft", checkAttachments(a)),
  });

  defineTool(ctx, {
    name: "send_email",
    description: "Sendet eine Mail sofort. Nur nach ausdrücklicher Bestätigung des Nutzers verwenden.",
    kind: "destructive",
    input: compose,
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
    name: "move_email",
    description: "Verschiebt eine Mail in einen anderen Ordner (auch in ein anderes Konto).",
    kind: "write",
    input: {
      ref: z.string().describe(REF),
      target_folder: z.string(),
      target_account: z.string().optional().describe("Standard: gleiches Konto"),
    },
    handler: (a) => runJxa("mail", "move", a),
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
