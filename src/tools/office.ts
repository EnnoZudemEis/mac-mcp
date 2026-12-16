import fs from "node:fs";
import path from "node:path";
import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import readXlsxFile from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import PptxGenJSModule from "pptxgenjs";
import { z } from "zod";
import { appendToDocx, readPptx, writeXlsxCells } from "../lib/ooxml.js";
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

// ---------- PowerPoint ----------

// pptxgenjs ist CommonJS; je nach Lader liegt die Klasse direkt oder unter .default.
const PptxGenJS = ((PptxGenJSModule as unknown as { default?: unknown }).default ?? PptxGenJSModule) as typeof PptxGenJSModule.default;

export interface SlideInput {
  title?: string;
  bullets?: string[];
  text?: string;
  notes?: string;
}

/** Schlichte Präsentation im 16:9-Format: optionale Titelfolie, dann Folien mit Überschrift, Text/Aufzählung, Notizen. */
export async function createPptx(opts: { title?: string; subtitle?: string; slides: SlideInput[] }): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13,33 × 7,5 Zoll
  pptx.author = "Mac MCP";
  if (opts.title) pptx.title = opts.title;
  const font = "Helvetica Neue";
  if (opts.title) {
    const s = pptx.addSlide();
    s.addText(opts.title, { x: 0.8, y: 2.4, w: 11.7, h: 1.4, fontFace: font, fontSize: 40, bold: true, color: "1F2937" });
    if (opts.subtitle) s.addText(opts.subtitle, { x: 0.8, y: 3.9, w: 11.7, h: 0.8, fontFace: font, fontSize: 22, color: "6B7280" });
  }
  for (const sl of opts.slides) {
    const s = pptx.addSlide();
    if (sl.title) s.addText(sl.title, { x: 0.6, y: 0.4, w: 12.1, h: 1.0, fontFace: font, fontSize: 30, bold: true, color: "1F2937" });
    const top = sl.title ? 1.6 : 0.6;
    const body: { text: string; options?: Record<string, unknown> }[] = [];
    if (sl.text) body.push({ text: sl.text, options: { breakLine: true } });
    for (const b of sl.bullets ?? []) body.push({ text: b, options: { bullet: true, breakLine: true } });
    if (body.length) {
      s.addText(body as never, { x: 0.8, y: top, w: 11.7, h: 7.5 - top - 0.5, fontFace: font, fontSize: 20, color: "374151", valign: "top", paraSpaceAfter: 8 });
    }
    if (sl.notes) s.addNotes(sl.notes);
  }
  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}

function existingFile(p: string, exts: string[]): string {
  const file = resolveAllowed(p);
  if (!fs.existsSync(file)) throw new Error(`Datei nicht gefunden: ${file}`);
  if (!exts.includes(path.extname(file).toLowerCase())) throw new Error(`Erwartet wird eine ${exts.join("/")}-Datei: ${file}`);
  return file;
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

  defineTool(ctx, {
    name: "word_append",
    description:
      "Hängt Text an ein bestehendes Word-Dokument (.docx) an, ohne den vorhandenen Inhalt zu verändern. " +
      "Einfache Auszeichnung: # Überschrift (Formatvorlagen des Dokuments), - Aufzählung, **fett**, *kursiv*.",
    kind: "write",
    input: {
      path: z.string().describe("Vorhandene .docx-Datei"),
      content: z.string().describe("Anzuhängender Text mit einfacher Auszeichnung"),
    },
    handler: async (a) => {
      const file = existingFile(a.path, [".docx"]);
      return { file, ...appendToDocx(file, a.content) };
    },
  });

  defineTool(ctx, {
    name: "excel_write_cell",
    description:
      "Schreibt Werte oder Formeln in einzelne Zellen einer bestehenden Excel-Datei (.xlsx). Formatierung und alle anderen Inhalte bleiben erhalten; " +
      "Formeln werden beim nächsten Öffnen in Excel/Numbers berechnet (bis dahin liefert excel_read für sie keinen Wert). Überschreibt vorhandene Zellwerte.",
    kind: "destructive",
    input: {
      path: z.string().describe("Vorhandene .xlsx-Datei"),
      sheet: z.string().optional().describe("Blattname; Standard: erstes Blatt"),
      cells: z.array(z.object({
        cell: z.string().describe("Zelle, z. B. B3"),
        value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional().describe("Wert; null leert die Zelle"),
        formula: z.string().optional().describe("Formel statt Wert, z. B. =SUMME(A1:A3) bzw. =SUM(A1:A3)"),
      })).min(1).max(500),
    },
    handler: async (a) => {
      const file = existingFile(a.path, [".xlsx"]);
      return { file, ...writeXlsxCells(file, a.cells, a.sheet) };
    },
  });

  defineTool(ctx, {
    name: "ppt_read",
    description: "Liest eine PowerPoint-Präsentation (.pptx): pro Folie Titel, Text (auch Tabellen) und Sprechernotizen.",
    kind: "read",
    untrusted: true,
    input: {
      path: z.string(),
      notes: z.boolean().optional().describe("Sprechernotizen mitlesen (Standard: ja)"),
    },
    handler: async (a) => {
      const file = existingFile(a.path, [".pptx"]);
      const r = readPptx(file, a.notes !== false);
      return { file, slide_count: r.slides.length, slides: r.slides };
    },
  });

  defineTool(ctx, {
    name: "ppt_create",
    description:
      "Erstellt eine schlichte PowerPoint-Präsentation (.pptx, 16:9): optionale Titelfolie, dann Folien mit Überschrift, Text oder Aufzählungspunkten und Sprechernotizen.",
    kind: "write",
    input: {
      path: z.string().describe("Zieldatei, z. B. ~/Documents/Vortrag.pptx"),
      title: z.string().optional().describe("Titel für die Titelfolie (ohne: keine Titelfolie)"),
      subtitle: z.string().optional(),
      slides: z.array(z.object({
        title: z.string().optional(),
        text: z.string().optional().describe("Fließtext oben auf der Folie"),
        bullets: z.array(z.string()).optional(),
        notes: z.string().optional().describe("Sprechernotizen"),
      })).min(1).max(200),
      overwrite: z.boolean().optional(),
    },
    handler: async (a) => {
      const file = prepareTarget(a.path, a.overwrite, ".pptx");
      fs.writeFileSync(file, await createPptx(a));
      return { created: file, slides: a.slides.length + (a.title ? 1 : 0), size: fs.statSync(file).size };
    },
  });
}
