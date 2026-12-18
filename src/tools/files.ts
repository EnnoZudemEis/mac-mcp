import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { allowedRoots, resolveAllowed } from "../lib/paths.js";
import { isPrivatePath } from "../lib/policy.js";
import { defineTool, type ToolContext } from "../lib/tool.js";
import { pptxToText } from "../lib/ooxml.js";
import { iworkToText, xlsxToText } from "./office.js";

const exec = promisify(execFile);
const TEXTUTIL_EXT = new Set([".docx", ".doc", ".rtf", ".rtfd", ".odt", ".html", ".htm", ".webarchive", ".pages"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".heic", ".heif", ".tif", ".tiff", ".gif", ".bmp", ".webp"]);

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/** Text aus einer Datei (PDF mit Texterkennung, Bilder, Office, iWork, RTF/HTML, Text). Auch für Cloud-Dateien nach dem Download. */
export async function extractText(
  file: string,
  a: { first_page?: number; last_page?: number; ocr?: "auto" | "always" | "never" } = {},
): Promise<{ text: string; extra: Record<string, unknown> }> {
  const ext = path.extname(file).toLowerCase();
  let text: string;
  let extra: Record<string, unknown> = {};
  if (ext === ".pdf") {
    const r = await runHelper<{ text: string; pages: number; first_page: number; last_page: number; ocr_pages: number[]; ocr_skipped_pages?: number[] }>(
      "files.pdf_text",
      { path: file, first_page: a.first_page, last_page: a.last_page, ocr: a.ocr ?? "auto" },
      300_000,
    );
    text = r.text;
    extra = {
      pages: r.pages,
      page_range: [r.first_page, r.last_page],
      ...(r.ocr_pages.length ? { ocr_pages: r.ocr_pages } : {}),
      ...(r.ocr_skipped_pages ? { note: `Seiten ohne Text nicht erkannt (Grenze 30 pro Aufruf): ${r.ocr_skipped_pages.join(", ")}. Mit first_page/last_page weiterlesen.` } : {}),
    };
  } else if (IMAGE_EXT.has(ext)) {
    const r = await runHelper<{ text: string; width: number; height: number }>("files.ocr_image", { path: file }, 120_000);
    text = r.text;
    extra = { ocr: true, size: `${r.width}×${r.height}` };
  } else if (ext === ".xlsx") {
    text = await xlsxToText(file);
  } else if (ext === ".pptx") {
    text = pptxToText(file);
  } else if (ext === ".numbers" || ext === ".key") {
    text = await iworkToText(file);
  } else if (TEXTUTIL_EXT.has(ext)) {
    try {
      const { stdout } = await exec("textutil", ["-convert", "txt", "-stdout", file], { maxBuffer: 64 * 1024 * 1024 });
      text = stdout;
    } catch (e) {
      // Neuere Pages-Dokumente kann textutil nicht lesen; dann exportiert Pages selbst.
      if (ext !== ".pages") throw e;
      text = await iworkToText(file);
    }
  } else {
    const buf = await fs.readFile(file);
    if (looksBinary(buf)) throw new Error(`Binärdatei (${ext || "ohne Endung"}), kann nicht als Text gelesen werden.`);
    text = buf.toString("utf8");
  }
  return { text, extra };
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
          .filter((e) => !isPrivatePath(path.join(dir, e.name))) // Privatmodus: ausgeschlossene Ordner nicht einmal nennen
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
      return { path: dir, total: entries.filter((e) => !isPrivatePath(path.join(dir, e.name))).length, entries: rows };
    },
  });

  defineTool(ctx, {
    name: "file_read",
    description:
      "Liest eine Datei als Text. Unterstützt Textdateien, PDF (auch gescannte, per Texterkennung), Bilder (Texterkennung), " +
      "Word (.docx/.doc), Excel (.xlsx), PowerPoint (.pptx), Pages/Numbers/Keynote, RTF, HTML. Lange Inhalte werden abgeschnitten (offset für Folgeteile).",
    kind: "read",
    input: {
      path: z.string(),
      offset: z.number().int().min(0).optional().describe("Startzeichen, Standard 0"),
      max_chars: z.number().int().min(100).max(1_000_000).optional().describe("Standard 100000"),
      first_page: z.number().int().min(1).optional().describe("PDF: erste Seite"),
      last_page: z.number().int().min(1).optional().describe("PDF: letzte Seite"),
      ocr: z
        .enum(["auto", "always", "never"])
        .optional()
        .describe("PDF: Texterkennung für Seiten ohne Textebene (auto, Standard), für alle Seiten (always) oder nie (never)"),
    },
    untrusted: true,
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      const { text, extra } = await extractText(file, a);
      const offset = a.offset ?? 0;
      const max = a.max_chars ?? 100_000;
      const part = text.slice(offset, offset + max);
      return {
        path: file,
        ...extra,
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

  defineTool(ctx, {
    name: "file_info",
    description: "Details zu einer Datei oder einem Ordner: Größe, Datum, Art und (bei Downloads) die Herkunft.",
    kind: "read",
    input: { path: z.string() },
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      const st = await fs.stat(file);
      const info: Record<string, unknown> = {
        path: file,
        type: st.isDirectory() ? "dir" : "file",
        size: st.size,
        created: st.birthtime.toISOString(),
        modified: st.mtime.toISOString(),
      };
      try {
        const { stdout } = await exec("mdls", ["-name", "kMDItemKind", "-name", "kMDItemWhereFroms", "-name", "kMDItemContentType", file]);
        const kind = stdout.match(/kMDItemKind\s+=\s+"([^"]*)"/);
        const type = stdout.match(/kMDItemContentType\s+=\s+"([^"]*)"/);
        const froms = [...(stdout.split("kMDItemWhereFroms")[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        if (kind) info.kind = kind[1];
        if (type) info.content_type = type[1];
        if (froms.length) info.where_from = froms;
      } catch {
        /* Spotlight-Daten optional */
      }
      if (st.isDirectory()) info.entries = (await fs.readdir(file)).length;
      return info;
    },
  });

  defineTool(ctx, {
    name: "file_create_folder",
    description: "Legt einen Ordner an (auch verschachtelt).",
    kind: "write",
    input: { path: z.string() },
    handler: async (a) => {
      const dir = resolveAllowed(a.path);
      await fs.mkdir(dir, { recursive: true });
      return { created: dir };
    },
  });

  const transfer = (mode: "move" | "copy") =>
    async (a: { source: string; destination: string; overwrite?: boolean }) => {
      const src = resolveAllowed(a.source);
      let dest = resolveAllowed(a.destination);
      await fs.access(src).catch(() => { throw new Error(`Quelle existiert nicht: ${src}`); });
      // Ziel ist ein vorhandener Ordner → Datei hineinlegen
      const destStat = await fs.stat(dest).catch(() => null);
      if (destStat?.isDirectory()) dest = resolveAllowed(path.join(dest, path.basename(src)));
      if (dest === src) throw new Error("Quelle und Ziel sind identisch.");
      if (await fs.stat(dest).catch(() => null)) {
        if (!a.overwrite) throw new Error(`Ziel existiert bereits: ${dest} (overwrite=true zum Ersetzen).`);
        await runHelper("files.trash", { path: dest });  // altes Ziel in den Papierkorb statt löschen
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      if (mode === "copy") await fs.cp(src, dest, { recursive: true, errorOnExist: true, preserveTimestamps: true });
      else await fs.rename(src, dest).catch(async (e) => {
        if (e.code !== "EXDEV") throw e;
        await fs.cp(src, dest, { recursive: true, preserveTimestamps: true });
        await runHelper("files.trash", { path: src });
      });
      return { [mode === "copy" ? "copied" : "moved"]: src, to: dest };
    };

  defineTool(ctx, {
    name: "file_move",
    description: "Verschiebt oder benennt eine Datei/einen Ordner um. Ist das Ziel ein Ordner, wird hineinverschoben. Überschreibt nur mit overwrite=true (das alte Ziel kommt dann in den Papierkorb).",
    kind: "write",
    input: { source: z.string(), destination: z.string(), overwrite: z.boolean().optional() },
    handler: transfer("move"),
  });

  defineTool(ctx, {
    name: "file_copy",
    description: "Kopiert eine Datei oder einen Ordner. Ist das Ziel ein Ordner, wird hineinkopiert. Überschreibt nur mit overwrite=true.",
    kind: "write",
    input: { source: z.string(), destination: z.string(), overwrite: z.boolean().optional() },
    handler: transfer("copy"),
  });

  defineTool(ctx, {
    name: "file_trash",
    description: "Legt eine Datei oder einen Ordner in den Papierkorb (wiederherstellbar). Endgültiges Löschen gibt es bewusst nicht.",
    kind: "destructive",
    input: { path: z.string() },
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      if (allowedRoots().includes(file)) throw new Error("Ein erlaubter Hauptordner selbst kann nicht in den Papierkorb gelegt werden.");
      await fs.access(file).catch(() => { throw new Error(`Existiert nicht: ${file}`); });
      return runHelper("files.trash", { path: file });
    },
  });

  defineTool(ctx, {
    name: "file_open",
    description: "Öffnet eine Datei oder einen Ordner mit der Standard-App (oder einer angegebenen App), bzw. zeigt sie im Finder.",
    kind: "write",
    input: {
      path: z.string(),
      app: z.string().optional().describe("App-Name, z. B. Preview oder Microsoft Word"),
      reveal: z.boolean().optional().describe("Nur im Finder anzeigen statt öffnen"),
    },
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      await fs.access(file).catch(() => { throw new Error(`Existiert nicht: ${file}`); });
      const args = a.reveal ? ["-R", file] : a.app ? ["-a", a.app, file] : [file];
      await exec("open", args);
      return { opened: file, ...(a.app ? { app: a.app } : {}), ...(a.reveal ? { reveal: true } : {}) };
    },
  });
}
