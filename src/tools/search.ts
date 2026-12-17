import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Semantische Suche über Notizen, Mails und iMessages. Die Vektoren berechnet NaturalLanguage auf dem Gerät,
 * der Index liegt lokal (~/Library/Application Support/MacMCP/semantic-index.sqlite, nur für den Nutzer lesbar).
 */

const SOURCES = ["notes", "mail", "messages"] as const;
type Source = (typeof SOURCES)[number];

async function exportSource(source: Source, mailDays: number): Promise<Record<string, unknown>[]> {
  switch (source) {
    case "notes":
      return runJxa("notes", "export", { max_chars: 1500 }, 600_000);
    case "mail":
      return runJxa("mail", "export", { days: mailDays, per_box: 500, max_chars: 1500 }, 900_000);
    case "messages": {
      const since = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
      return runHelper("messages.export", { since, max_docs: 3000 }, 300_000);
    }
  }
}

export function registerSearch(ctx: ToolContext): void {
  // Nur Quellen, deren Bereich geladen ist (Tool-Profil).
  const available = SOURCES.filter((s) => !ctx.modules || ctx.modules.includes(s));

  defineTool(ctx, {
    name: "semantic_index_update",
    description:
      "Baut den lokalen Suchindex für semantic_search auf bzw. aktualisiert ihn: Notizen, Mails (Posteingang und Gesendet der letzten Tage) " +
      "und iMessages (letztes Jahr, pro Chat und Tag). Unveränderte Einträge werden übersprungen. Erstes Mal kann einige Minuten dauern.",
    kind: "read",
    input: {
      sources: z.array(z.enum(SOURCES)).optional().describe(`Standard: alle verfügbaren (${available.join(", ")})`),
      mail_days: z.number().int().min(1).max(365).optional().describe("Mails der letzten n Tage, Standard 60"),
    },
    handler: async (a) => {
      const wanted = (a.sources ?? available).filter((s) => available.includes(s));
      if (!wanted.length) throw new Error("Keine Quelle verfügbar (Bereiche Notizen, Mail oder Nachrichten sind im Tool-Profil aus).");
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-index-"));
      fs.chmodSync(dir, 0o700);
      const report: Record<string, unknown> = {};
      try {
        for (const source of wanted) {
          const t0 = Date.now();
          try {
            const docs = await exportSource(source, a.mail_days ?? 60);
            const file = path.join(dir, `${source}.json`);
            fs.writeFileSync(file, JSON.stringify(docs), { mode: 0o600 });
            const r = await runHelper<Record<string, number>>("semantic.index", { file, replace_source: source }, 900_000);
            report[source] = { documents: docs.length, ...r, seconds: Math.round((Date.now() - t0) / 1000) };
          } catch (e) {
            report[source] = { error: e instanceof Error ? e.message : String(e) };
          }
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      return { sources: report, index: await runHelper("semantic.status", {}) };
    },
  });

  defineTool(ctx, {
    name: "semantic_search",
    description:
      "Sucht nach Bedeutung statt nach genauem Wortlaut in Notizen, Mails und iMessages (z. B. „Was hatte ich mit dem Vermieter wegen der Heizung besprochen?“). " +
      "Liefert Treffer mit Quelle, Titel, Ausschnitt und ref zum Öffnen (read_note, read_email, read_messages). Braucht einen Index (semantic_index_update).",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().min(3),
      sources: z.array(z.enum(SOURCES)).optional(),
      limit: z.number().int().min(1).max(50).optional().describe("Standard 10"),
    },
    handler: (a) => runHelper("semantic.search", a, 120_000),
  });

  defineTool(ctx, {
    name: "semantic_index_status",
    description: "Zeigt, ob ein Suchindex existiert, wie viele Einträge je Quelle er hat und wann er zuletzt aktualisiert wurde.",
    kind: "read",
    handler: () => runHelper("semantic.status", {}),
  });
}
