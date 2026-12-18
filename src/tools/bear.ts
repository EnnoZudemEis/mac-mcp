import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Bear: lesen direkt aus der Datenbank (nur lesend, über den Helfer; braucht Festplattenvollzugriff),
 * schreiben über Bears URL-Schema bear://x-callback-url/… (create, add-text), ohne Bear in den Vordergrund zu holen.
 */

const exec = promisify(execFile);

/** Baut eine Bear-URL; jeder Wert wird einzeln kodiert. Exportiert für Tests. */
export function bearUrl(action: "create" | "add-text", params: Record<string, string | undefined>): string {
  const q = Object.entries({ ...params, open_note: "no", show_window: "no" })
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v as string)}`)
    .join("&");
  return `bear://x-callback-url/${action}?${q}`;
}

async function openBear(url: string): Promise<void> {
  // -g: im Hintergrund öffnen. Die URL ist ein einzelnes Argument, nichts wird von einer Shell ausgewertet.
  await exec("/usr/bin/open", ["-g", url], { timeout: 15_000 });
}

interface BearHit {
  id: string;
  title: string;
  modified?: string;
}

export function registerBear(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "bear_search",
    description:
      "Bear: Notizen nach Text (alle Wörter, Titel und Inhalt) und/oder Tag suchen (Tag inklusive Unter-Tags). " +
      "Ohne Archiv und Papierkorb; verschlüsselte Notizen nur mit Titel.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional(),
      tag: z.string().optional().describe("Tag ohne #, z. B. arbeit oder arbeit/projekte"),
      include_archived: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 20"),
    },
    handler: (a) => {
      if (!a.query?.trim() && !a.tag?.trim()) throw new Error("query oder tag angeben.");
      return runHelper("bear.search", a);
    },
  });

  defineTool(ctx, {
    name: "bear_read",
    description: "Bear: liest eine Notiz (Markdown) mit Tags und Datum.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().describe("id aus bear_search"), max_chars: z.number().int().min(100).max(200_000).optional() },
    handler: (a) => runHelper("bear.read", a),
  });

  defineTool(ctx, {
    name: "bear_tags",
    description: "Bear: alle Tags mit Anzahl der Notizen.",
    kind: "read",
    handler: () => runHelper("bear.tags"),
  });

  defineTool(ctx, {
    name: "bear_create_note",
    description: "Bear: legt eine neue Notiz an (Markdown), optional mit Tags. Bear öffnet sich dabei nicht im Vordergrund.",
    kind: "write",
    input: {
      title: z.string(),
      text: z.string().optional().describe("Markdown-Inhalt ohne Titelzeile"),
      tags: z.array(z.string()).optional(),
    },
    handler: async (a) => {
      await openBear(bearUrl("create", { title: a.title, text: a.text, tags: a.tags?.map((t) => t.replace(/^#/, "")).join(",") }));
      // Die neue ID steht erst nach dem Speichern in der Datenbank; kurz danach suchen.
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const r = await runHelper<{ notes: BearHit[] }>("bear.search", { query: a.title, limit: 5 });
          const hit = r.notes.find((n) => n.title === a.title);
          if (hit) return { created: true, id: hit.id, title: hit.title };
        } catch {
          break; // z. B. kein Festplattenvollzugriff: Anlegen hat trotzdem funktioniert
        }
      }
      return { created: true, title: a.title, note: "Notiz an Bear übergeben; ID noch nicht ermittelbar (Bear speichert verzögert oder Festplattenvollzugriff fehlt)." };
    },
  });

  defineTool(ctx, {
    name: "bear_append",
    description: "Bear: hängt Text an eine Notiz an (mode=prepend fügt ihn oben ein).",
    kind: "write",
    input: {
      id: z.string().describe("id aus bear_search"),
      text: z.string(),
      mode: z.enum(["append", "prepend"]).optional(),
    },
    handler: async (a) => {
      await openBear(bearUrl("add-text", { id: a.id, text: a.text, mode: a.mode ?? "append", new_line: "yes" }));
      return { appended: true, id: a.id, mode: a.mode ?? "append" };
    },
  });
}
