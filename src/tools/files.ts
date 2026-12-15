import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { allowedRoots, resolveAllowed } from "../lib/paths.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const exec = promisify(execFile);
const TEXTUTIL_EXT = new Set([".docx", ".doc", ".rtf", ".rtfd", ".odt", ".html", ".htm", ".webarchive", ".pages"]);

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export function registerFiles(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "file_list",
    description: `Listet den Inhalt eines Ordners. Erlaubte Bereiche: ${allowedRoots().join(", ")}.`,
    kind: "read",
    input: {
      path: z.string().describe("Ordnerpfad, ~ erlaubt"),
      show_hidden: z.boolean().optional(),
      limit: z.number().int().min(1).max(5000).optional().describe("Standard 500"),
    },
    handler: async (a) => {
      const dir = resolveAllowed(a.path);
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const rows = await Promise.all(
        entries
          .filter((e) => a.show_hidden || !e.name.startsWith("."))
          .slice(0, a.limit ?? 500)
          .map(async (e) => {
            const full = path.join(dir, e.name);
            const st = await fs.stat(full).catch(() => null);
            return {
              name: e.name,
              type: e.isDirectory() ? "dir" : e.isSymbolicLink() ? "link" : "file",
              size: st?.size ?? null,
              modified: st?.mtime.toISOString() ?? null,
            };
          }),
      );
      return { path: dir, total: entries.length, entries: rows };
    },
  });

  defineTool(ctx, {
    name: "file_read",
    description:
      "Liest eine Datei als Text. Unterstützt Textdateien, PDF, Word (.docx/.doc), RTF, Pages, HTML. Lange Inhalte werden abgeschnitten (offset für Folgeteile).",
    kind: "read",
    input: {
      path: z.string(),
      offset: z.number().int().min(0).optional().describe("Startzeichen, Standard 0"),
      max_chars: z.number().int().min(100).max(1_000_000).optional().describe("Standard 100000"),
    },
    untrusted: true,
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      const ext = path.extname(file).toLowerCase();
      let text: string;
      let pages: number | undefined;
      if (ext === ".pdf") {
        const r = await runHelper<{ text: string; pages: number }>("files.pdf_text", { path: file }, 120_000);
        text = r.text;
        pages = r.pages;
      } else if (TEXTUTIL_EXT.has(ext)) {
        const { stdout } = await exec("textutil", ["-convert", "txt", "-stdout", file], { maxBuffer: 64 * 1024 * 1024 });
        text = stdout;
      } else {
        const buf = await fs.readFile(file);
        if (looksBinary(buf)) throw new Error(`Binärdatei (${ext || "ohne Endung"}), kann nicht als Text gelesen werden.`);
        text = buf.toString("utf8");
      }
      const offset = a.offset ?? 0;
      const max = a.max_chars ?? 100_000;
      const part = text.slice(offset, offset + max);
      return {
        path: file,
        ...(pages !== undefined ? { pages } : {}),
        total_chars: text.length,
        offset,
        next_offset: offset + part.length < text.length ? offset + part.length : null,
        text: part,
      };
    },
  });

  defineTool(ctx, {
    name: "file_search",
    description: "Sucht Dateien per Spotlight nach Name (name_only) oder Name und Inhalt.",
    kind: "read",
    input: {
      query: z.string().min(1),
      path: z.string().optional().describe("Nur in diesem Ordner suchen; Standard: erlaubte Bereiche"),
      name_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(1000).optional().describe("Standard 50"),
    },
    handler: async (a) => {
      const dirs = a.path ? [resolveAllowed(a.path)] : allowedRoots();
      const limit = a.limit ?? 50;
      const results: string[] = [];
      for (const dir of dirs) {
        const args = ["-onlyin", dir, ...(a.name_only ? ["-name", a.query] : [a.query])];
        const { stdout } = await exec("mdfind", args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
        for (const line of stdout.split("\n")) {
          if (!line) continue;
          try {
            resolveAllowed(line);
          } catch {
            continue; // skip denied areas
          }
          results.push(line);
          if (results.length >= limit) break;
        }
        if (results.length >= limit) break;
      }
      return { count: results.length, results };
    },
  });

  defineTool(ctx, {
    name: "file_write",
    description: "Schreibt Text in eine Datei. Vorhandene Dateien nur mit overwrite=true oder mode=append.",
    kind: "destructive",
    input: {
      path: z.string(),
      content: z.string(),
      mode: z.enum(["create", "append"]).optional().describe("Standard create"),
      overwrite: z.boolean().optional().describe("Bestehende Datei ersetzen"),
      create_dirs: z.boolean().optional().describe("Fehlende Ordner anlegen"),
    },
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      if (a.create_dirs) await fs.mkdir(path.dirname(file), { recursive: true });
      if (a.mode === "append") {
        await fs.appendFile(file, a.content, "utf8");
      } else {
        await fs.writeFile(file, a.content, { encoding: "utf8", flag: a.overwrite ? "w" : "wx" }).catch((e) => {
          if (e.code === "EEXIST") throw new Error(`Datei existiert bereits: ${file} (overwrite=true zum Ersetzen).`);
          throw e;
        });
      }
      const st = await fs.stat(file);
      return { path: file, size: st.size };
    },
  });
}
