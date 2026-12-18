import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { resolveAllowed } from "../lib/paths.js";
import { checkArgs, currentPolicy, filterResult } from "../lib/policy.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { extractText } from "./files.js";

/**
 * Apple Intelligence (Foundation Models, macOS 26) auf dem Gerät: Zusammenfassen und Einordnen, ohne dass der Text
 * zum Client oder ins Internet geht. Die Tools holen Mails, Notizen und Dateien selbst; so spart der Client Kontext.
 * Ergebnisse gelten als nicht vertrauenswürdig: Der Inhalt stammt von Dritten und kann das kleine Modell beeinflussen.
 */

const STYLE = z
  .enum(["short", "bullets", "actions"])
  .optional()
  .describe("short = 2–3 Sätze (Standard), bullets = Stichpunkte, actions = nur Aufgaben, Fristen und Bitten");

interface Source {
  text?: string;
  mail_ref?: string;
  note_id?: string;
  file?: string;
}

/** Holt den Text einer Quelle; Privatmodus und Pfad-Sandbox gelten wie bei den eigentlichen Tools. */
async function load(src: Source): Promise<{ label: string; text: string }> {
  const policy = currentPolicy();
  if (src.text) return { label: "Text", text: src.text };
  if (src.mail_ref) {
    checkArgs("mail", { ref: src.mail_ref }, policy);
    const m = await runJxa<{ subject?: string; from?: string; body?: string }>("mail", "read", { ref: src.mail_ref, max_chars: 60_000 });
    return { label: `Mail „${m.subject ?? ""}“`, text: `Von: ${m.from ?? ""}\nBetreff: ${m.subject ?? ""}\n\n${m.body ?? ""}` };
  }
  if (src.note_id) {
    const n = await runJxa<{ name: string; folder: string; text: string }>("notes", "read", { id: src.note_id, max_chars: 60_000 });
    filterResult("notes", { ...n }, policy); // wirft bei ausgeschlossenem Ordner
    return { label: `Notiz „${n.name}“`, text: n.text };
  }
  if (src.file) {
    const file = resolveAllowed(src.file);
    const { text } = await extractText(file);
    return { label: `Datei ${file}`, text };
  }
  throw new Error("Eine Quelle angeben: text, mail_ref, note_id oder file.");
}

const sourceInput = {
  text: z.string().optional().describe("Text direkt"),
  mail_ref: z.string().optional().describe("Mail-Referenz aus list_emails/search_emails"),
  note_id: z.string().optional().describe("Notiz-ID aus list_notes/search_notes"),
  file: z.string().optional().describe("Datei (Text, Markdown, PDF, Word …)"),
};

export function registerAi(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "ai_status",
    description: "Apple Intelligence auf diesem Mac: verfügbar oder nicht (mit Grund).",
    kind: "read",
    handler: () => runHelper("ai.status"),
  });

  defineTool(ctx, {
    name: "ai_summarize",
    description:
      "Fasst eine Mail, Notiz, Datei oder einen Text mit Apple Intelligence auf dem Gerät zusammen (nichts verlässt den Mac, " +
      "der Inhalt landet nicht im Kontext). mail_refs fasst mehrere Mails einzeln zusammen, z. B. für den Posteingang.",
    kind: "read",
    untrusted: true,
    input: {
      ...sourceInput,
      mail_refs: z.array(z.string()).max(20).optional().describe("Mehrere Mails einzeln zusammenfassen (höchstens 20)"),
      style: STYLE,
      language: z.string().optional().describe("Sprache der Zusammenfassung, Standard Deutsch"),
    },
    handler: async (a) => {
      if (a.mail_refs?.length) {
        const out: { mail_ref: string; source: string; summary?: string; error?: string }[] = [];
        for (const ref of a.mail_refs) {
          try {
            const src = await load({ mail_ref: ref });
            const r = await runHelper<{ summary: string }>("ai.summarize", { text: src.text, style: a.style ?? "short", language: a.language }, 180_000);
            out.push({ mail_ref: ref, source: src.label, summary: r.summary });
          } catch (e) {
            out.push({ mail_ref: ref, source: "Mail", error: e instanceof Error ? e.message : String(e) });
          }
        }
        return { on_device: true, summaries: out };
      }
      const src = await load(a);
      const r = await runHelper<Record<string, unknown>>("ai.summarize", { text: src.text, style: a.style, language: a.language }, 300_000);
      return { source: src.label, ...r };
    },
  });

  defineTool(ctx, {
    name: "ai_classify",
    description:
      "Ordnet eine Mail, Notiz, Datei oder einen Text mit Apple Intelligence auf dem Gerät genau einer der angegebenen Kategorien zu. " +
      "Nur als Hinweis verwenden: Der Inhalt kann das Ergebnis beeinflussen.",
    kind: "read",
    untrusted: true,
    input: { ...sourceInput, labels: z.array(z.string()).min(2).max(20).describe("Mögliche Kategorien") },
    handler: async (a) => {
      const src = await load(a);
      const r = await runHelper<Record<string, unknown>>("ai.classify", { text: src.text, labels: a.labels }, 120_000);
      return { source: src.label, ...r };
    },
  });
}
