import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { jxaDate } from "./things.js";

/**
 * Microsoft Outlook für Mac über AppleScript (JXA), ohne Azure- bzw. Graph-Anmeldung.
 * Funktioniert nur mit dem klassischen Outlook; das „neue Outlook“ unterstützt kein AppleScript.
 * Bewusst kein Senden: Entwürfe öffnen sich in Outlook, der Nutzer schickt sie selbst ab.
 */

const exec = promisify(execFile);

export const NEW_OUTLOOK_HINT =
  "Das „neue Outlook“ ist aktiv, und es lässt sich nicht per AppleScript steuern. Möglichkeiten: in Outlook unter " +
  "„Outlook › Legacy Outlook“ zurückschalten, das Konto in Apple Mail und Kalender hinzufügen (dann gehen die Mail- und Kalender-Tools) " +
  "oder in Mac MCP Microsoft 365 verbinden.";

/** Läuft das neue Outlook (ohne AppleScript)? Exportiert für Tests (über parseNewOutlook). */
export function parseNewOutlook(stdout: string): boolean {
  return /^\s*1\s*$/.test(stdout);
}

async function ensureLegacy(): Promise<void> {
  try {
    const { stdout } = await exec("/usr/bin/defaults", ["read", "com.microsoft.Outlook", "IsRunningNewOutlook"], { timeout: 5000 });
    if (parseNewOutlook(stdout)) throw new Error(NEW_OUTLOOK_HINT);
  } catch (e) {
    if (e instanceof Error && e.message === NEW_OUTLOOK_HINT) throw e;
    // Schlüssel fehlt: klassisches Outlook (oder noch nie gestartet)
  }
}

async function outlook<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  await ensureLegacy();
  return runJxa<T>("outlook", action, args);
}

export function registerOutlook(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "outlook_list_folders",
    description: "Outlook für Mac (klassisch): Mailordner.",
    kind: "read",
    handler: () => outlook("folders"),
  });

  defineTool(ctx, {
    name: "outlook_list_emails",
    description: "Outlook für Mac (klassisch): neueste Mails eines Ordners (Standard Posteingang), optional nur ungelesene.",
    kind: "read",
    untrusted: true,
    input: {
      folder: z.string().optional(),
      unread_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 20"),
    },
    handler: (a) => outlook("list", a),
  });

  defineTool(ctx, {
    name: "outlook_search_emails",
    description: "Outlook für Mac (klassisch): Mails eines Ordners (Standard Posteingang) nach Text in Betreff oder Inhalt suchen.",
    kind: "read",
    untrusted: true,
    input: { query: z.string(), folder: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
    handler: (a) => outlook("search", a),
  });

  defineTool(ctx, {
    name: "outlook_read_email",
    description: "Outlook für Mac (klassisch): eine Mail als Text mit Absender und Empfängern.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().describe("id aus outlook_list_emails"), max_chars: z.number().int().min(100).max(200_000).optional() },
    handler: (a) => outlook("read", a),
  });

  defineTool(ctx, {
    name: "outlook_list_events",
    description: "Outlook für Mac (klassisch): Termine im Zeitraum.",
    kind: "read",
    untrusted: true,
    input: {
      start: z.string().describe("YYYY-MM-DD oder YYYY-MM-DDTHH:mm"),
      end: z.string().describe("YYYY-MM-DD (inklusive) oder YYYY-MM-DDTHH:mm"),
      limit: z.number().int().min(1).max(500).optional(),
    },
    handler: (a) => {
      const end = /T\d/.test(a.end) ? jxaDate(a.end) : jxaDate(`${a.end}T23:59`);
      return outlook("events", { start: jxaDate(a.start), end, limit: a.limit });
    },
  });

  defineTool(ctx, {
    name: "outlook_create_draft",
    description: "Outlook für Mac (klassisch): öffnet einen neuen Mail-Entwurf in Outlook. Gesendet wird nichts; das macht der Nutzer selbst.",
    kind: "write",
    input: {
      to: z.array(z.string()).optional(),
      cc: z.array(z.string()).optional(),
      subject: z.string().optional(),
      body: z.string().optional().describe("Text (ohne HTML)"),
    },
    handler: (a) => outlook("draft", a),
  });
}
