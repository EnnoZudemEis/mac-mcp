import fs from "node:fs";
import path from "node:path";
import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import readXlsxFile from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import { z } from "zod";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

// ---------- Word ----------

/** **fett** und *kursiv* → TextRuns. */
export function inlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) runs.push(new TextRun(text.slice(last, m.index)));
    const t = m[0];
    runs.push(t.startsWith("**") ? new TextRun({ text: t.slice(2, -2), bold: true }) : new TextRun({ text: t.slice(1, -1), italics: true }));
    last = m.index! + t.length;
  }
  if (last < text.length) runs.push(new TextRun(text.slice(last)));
  return runs;
}

/** Einfache Auszeichnung → Absätze: #/##/### Überschriften, "- " Aufzählung, "1. " Nummerierung, Leerzeile = Absatzende. */
export function markdownToParagraphs(content: string): Paragraph[] {
  const out: Paragraph[] = [];
  for (const raw of content.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const level = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][h[1].length - 1];
      out.push(new Paragraph({ heading: level, children: inlineRuns(h[2]) }));
      continue;
    }
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bullet) {
      out.push(new Paragraph({ bullet: { level: 0 }, children: inlineRuns(bullet[1]) }));
      continue;
    }
    const num = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (num) {
      out.push(new Paragraph({ numbering: { reference: "nummern", level: 0 }, children: inlineRuns(num[1]) }));
      continue;
    }
    out.push(new Paragraph({ children: inlineRuns(line), spacing: { after: 120 } }));
  }
  return out;
}

export async function createDocx(title: string | undefined, content: string): Promise<Buffer> {
  const children: Paragraph[] = [];
  if (title) children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }));
  children.push(...markdownToParagraphs(content));
  const doc = new Document({
    creator: "Mac MCP",
    title: title ?? "",
    styles: { default: { document: { run: { font: "Helvetica Neue", size: 22 } } } },
    numbering: {
      config: [{
        reference: "nummern",
        levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START }],
      }],
    },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

// ---------- Excel ----------

type CellInput = string | number | boolean | null;

export async function createXlsx(file: string, sheets: { name: string; rows: CellInput[][]; header?: boolean }[]): Promise<void> {
  const prepared = sheets.map((s) => {
    const header = s.header !== false && s.rows.length > 1;
    const cols = Math.max(0, ...s.rows.map((r) => r.length));
    const widths = Array.from({ length: cols }, (_, c) =>
      Math.min(60, Math.max(8, ...s.rows.map((r) => String(r[c] ?? "").length + 2))),
    );
    const data = s.rows.map((r, i) =>
      Array.from({ length: cols }, (_, c) => {
        const v = r[c];
        if (v === null || v === undefined || v === "") return null;
        return header && i === 0 ? { value: String(v), fontWeight: "bold" as const } : { value: v };
      }),
    );
    return {
      sheet: s.name.slice(0, 31) || "Tabelle",
      data,
      columns: widths.map((width) => ({ width })),
      ...(header ? { stickyRowsCount: 1 } : {}),
    };
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await writeXlsxFile(prepared as any, { fontFamily: "Calibri", fontSize: 11 }).toFile(file);
}

export async function readXlsx(file: string, sheet?: string, maxRows = 200) {
  const sheets = await readXlsxFile(file);
  const chosen = sheet ? sheets.filter((s) => s.sheet === sheet) : sheets;
  if (sheet && !chosen.length) throw new Error(`Blatt nicht gefunden: ${sheet}. Vorhanden: ${sheets.map((s) => s.sheet).join(", ")}`);
  return {
    sheets: sheets.map((s) => s.sheet),
    data: chosen.map((s) => ({
      sheet: s.sheet,
      total_rows: s.data.length,
      rows: s.data.slice(0, maxRows).map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c))),
      truncated: s.data.length > maxRows,
    })),
  };
}

/** Für file_read: Tabelle als tab-getrennter Text. */
export async function xlsxToText(file: string): Promise<string> {
  const r = await readXlsx(file, undefined, 5000);
  return r.data
    .map((s) => `## ${s.sheet}\n` + s.rows.map((row) => row.map((c) => (c === null ? "" : String(c))).join("\t")).join("\n"))
    .join("\n\n");
}

function prepareTarget(p: string, overwrite?: boolean, ext?: string): string {
  let file = resolveAllowed(p);
  if (ext && path.extname(file).toLowerCase() !== ext) file += ext;
  file = resolveAllowed(file);
  if (fs.existsSync(file) && !overwrite) throw new Error(`Datei existiert bereits: ${file} (overwrite=true zum Ersetzen).`);
  if (!fs.existsSync(path.dirname(file))) throw new Error(`Ordner existiert nicht: ${path.dirname(file)}`);
  return file;
}

export function registerOffice(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "word_create",
    description:
      "Erstellt ein Word-Dokument (.docx). Inhalt mit einfacher Auszeichnung: # Überschrift, ## Unterüberschrift, - Aufzählung, 1. Nummerierung, **fett**, *kursiv*.",
    kind: "write",
    input: {
      path: z.string().describe("Zieldatei, z. B. ~/Documents/Bericht.docx"),
      content: z.string().describe("Text mit einfacher Auszeichnung"),
      title: z.string().optional().describe("Dokumenttitel (große Überschrift oben)"),
      overwrite: z.boolean().optional(),
    },
    handler: async (a) => {
      const file = prepareTarget(a.path, a.overwrite, ".docx");
      fs.writeFileSync(file, await createDocx(a.title, a.content));
      return { created: file, size: fs.statSync(file).size };
    },
  });

  defineTool(ctx, {
    name: "excel_create",
    description:
      "Erstellt eine Excel-Datei (.xlsx) mit einem oder mehreren Blättern. Erste Zeile wird als fette, fixierte Kopfzeile formatiert; Spaltenbreiten passen sich an.",
    kind: "write",
    input: {
      path: z.string().describe("Zieldatei, z. B. ~/Documents/Liste.xlsx"),
      sheets: z.array(z.object({
        name: z.string().describe("Blattname (max. 31 Zeichen)"),
        rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).describe("Zeilen; erste Zeile = Kopfzeile"),
        header: z.boolean().optional().describe("Erste Zeile als Kopfzeile formatieren (Standard: ja)"),
      })).min(1),
      overwrite: z.boolean().optional(),
    },
    handler: async (a) => {
      const file = prepareTarget(a.path, a.overwrite, ".xlsx");
      await createXlsx(file, a.sheets);
      return { created: file, sheets: a.sheets.map((s) => s.name), size: fs.statSync(file).size };
    },
  });

  defineTool(ctx, {
    name: "excel_read",
    description: "Liest eine Excel-Datei (.xlsx): Blattnamen und Zeilen (Formeln als berechneter Wert).",
    kind: "read",
    untrusted: true,
    input: {
      path: z.string(),
      sheet: z.string().optional().describe("Nur dieses Blatt; Standard: alle"),
      max_rows: z.number().int().min(1).max(10000).optional().describe("Standard 200 pro Blatt"),
    },
    handler: async (a) => readXlsx(resolveAllowed(a.path), a.sheet, a.max_rows ?? 200),
  });
}
