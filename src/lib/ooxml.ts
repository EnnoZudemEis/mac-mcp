import fs from "node:fs";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";

/**
 * Kleine OOXML-Werkzeuge (docx, xlsx, pptx sind ZIP-Archive mit XML).
 * Bewusst minimal: lesen, gezielt ändern, Rest unverändert zurückschreiben.
 */

export type ZipEntries = Record<string, Uint8Array>;

export function readZip(file: string): ZipEntries {
  try {
    return unzipSync(new Uint8Array(fs.readFileSync(file)));
  } catch (e) {
    throw new Error(`Datei ist kein gültiges Office-Dokument (ZIP): ${path.basename(file)} (${(e as Error).message})`);
  }
}

/** Schreibt erst in eine temporäre Datei und benennt dann um, damit bei Fehlern das Original bleibt. */
export function writeZip(file: string, entries: ZipEntries): void {
  const tmp = `${file}.macmcp-tmp`;
  fs.writeFileSync(tmp, zipSync(entries as Zippable, { level: 6 }));
  fs.renameSync(tmp, file);
}

export function text(entries: ZipEntries, name: string): string | undefined {
  const e = entries[name];
  return e ? strFromU8(e) : undefined;
}

export function setText(entries: ZipEntries, name: string, value: string): void {
  entries[name] = strToU8(value);
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function unesc(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

/** Beziehungen (…/_rels/x.rels): Id → Ziel, relativ zum Ordner des Quelldokuments aufgelöst. */
export function rels(entries: ZipEntries, source: string): Record<string, string> {
  const dir = path.posix.dirname(source);
  const relsName = path.posix.join(dir, "_rels", `${path.posix.basename(source)}.rels`);
  const out: Record<string, string> = {};
  for (const m of (text(entries, relsName) ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (!id || !target || attr(m[0], "TargetMode") === "External") continue;
    out[id] = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join(dir, target));
  }
  return out;
}

// ---------- PowerPoint lesen ----------

/** Absätze eines Shape-Baums als Text (je <a:p> eine Zeile). */
function paragraphs(xml: string): string[] {
  const out: string[] = [];
  for (const p of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const t = [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:t\s[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => unesc(m[1] ?? m[2] ?? "")).join("");
    if (t.trim()) out.push(t);
  }
  return out;
}

function shapes(xml: string): string[] {
  return [...xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)].map((m) => m[0]);
}

const isTitle = (sp: string) => /<p:ph\b[^>]*type="(title|ctrTitle)"/.test(sp);

export interface PptSlide {
  number: number;
  title: string;
  text: string[];
  notes?: string;
}

export function readPptx(file: string, withNotes = true): { slides: PptSlide[] } {
  const entries = readZip(file);
  const pres = text(entries, "ppt/presentation.xml");
  if (!pres) throw new Error("Keine PowerPoint-Präsentation (ppt/presentation.xml fehlt).");
  const presRels = rels(entries, "ppt/presentation.xml");
  const ids = [...pres.matchAll(/<p:sldId\b[^>]*>/g)].map((m) => attr(m[0], "r:id")).filter(Boolean) as string[];
  const slides: PptSlide[] = [];
  ids.forEach((rid, i) => {
    const name = presRels[rid];
    const xml = name && text(entries, name);
    if (!xml) return;
    const sps = shapes(xml);
    const titleSp = sps.find(isTitle);
    const title = titleSp ? paragraphs(titleSp).join(" ") : "";
    const body = sps.filter((s) => s !== titleSp).flatMap(paragraphs);
    // Tabellen und Gruppen stehen nicht in <p:sp>; deren Text separat ergänzen.
    for (const g of xml.matchAll(/<a:tbl>[\s\S]*?<\/a:tbl>/g)) body.push(...paragraphs(g[0]));
    const slide: PptSlide = { number: i + 1, title, text: body };
    if (withNotes) {
      const notesName = Object.values(rels(entries, name)).find((t) => t.includes("notesSlides/"));
      const notesXml = notesName && text(entries, notesName);
      if (notesXml) {
        const notes = shapes(notesXml)
          .filter((s) => /<p:ph\b[^>]*type="body"/.test(s))
          .flatMap(paragraphs)
          .join("\n");
        if (notes) slide.notes = notes;
      }
    }
    slides.push(slide);
  });
  return { slides };
}

export function pptxToText(file: string): string {
  return readPptx(file)
    .slides.map((s) =>
      [`--- Folie ${s.number}${s.title ? `: ${s.title}` : ""} ---`, ...s.text, ...(s.notes ? [`[Notizen] ${s.notes}`] : [])].join("\n"),
    )
    .join("\n\n");
}

// ---------- Word: Text anhängen ----------

/** Style-ID zu einem (englischen, sprachunabhängigen) Stilnamen, z. B. "heading 1" → "Heading1" bzw. "berschrift1". */
function styleId(stylesXml: string, name: string): string | undefined {
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g)) {
    const n = m[0].match(/<w:name w:val="([^"]*)"/)?.[1];
    if (n?.toLowerCase() === name) return attr(m[0].slice(0, m[0].indexOf(">") + 1), "w:styleId");
  }
  return undefined;
}

function runsXml(line: string): string {
  const out: string[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  const run = (t: string, props = "") =>
    out.push(`<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`);
  for (const m of line.matchAll(re)) {
    if (m.index! > last) run(line.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) run(t.slice(2, -2), "<w:b/>");
    else run(t.slice(1, -1), "<w:i/>");
    last = m.index! + t.length;
  }
  if (last < line.length) run(line.slice(last));
  return out.join("");
}

/** Einfache Auszeichnung (# Überschrift, - Aufzählung, **fett**, *kursiv*) → WordprocessingML-Absätze. */
export function markdownToWordXml(content: string, stylesXml = ""): string {
  const heading = [1, 2, 3].map((n) => styleId(stylesXml, `heading ${n}`));
  const listBullet = styleId(stylesXml, "list bullet");
  const para = (inner: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;
  const out: string[] = [];
  for (const raw of content.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      const id = heading[h[1].length - 1];
      out.push(id ? para(runsXml(h[2]), id) : para(runsXml(`**${h[2]}**`)));
      continue;
    }
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bullet) {
      out.push(listBullet ? para(runsXml(bullet[1]), listBullet) : para(runsXml(`• ${bullet[1]}`)));
      continue;
    }
    out.push(para(runsXml(line)));
  }
  return out.join("");
}

export function appendToDocx(file: string, content: string): { paragraphs: number } {
  const entries = readZip(file);
  const doc = text(entries, "word/document.xml");
  if (!doc) throw new Error("Kein Word-Dokument (word/document.xml fehlt).");
  const xml = markdownToWordXml(content, text(entries, "word/styles.xml") ?? "");
  const bodyEnd = doc.lastIndexOf("</w:body>");
  if (bodyEnd < 0) throw new Error("Word-Dokument ohne Inhaltsbereich.");
  // Die abschließenden Abschnittseinstellungen (<w:sectPr> direkt im body) müssen am Ende bleiben.
  const sect = doc.lastIndexOf("<w:sectPr");
  const lastBlock = Math.max(doc.lastIndexOf("</w:p>"), doc.lastIndexOf("</w:tbl>"));
  const at = sect > lastBlock && sect < bodyEnd ? sect : bodyEnd;
  setText(entries, "word/document.xml", doc.slice(0, at) + xml + doc.slice(at));
  writeZip(file, entries);
  return { paragraphs: (xml.match(/<w:p>/g) ?? []).length };
}

// ---------- Excel: Zellen schreiben ----------

export interface CellWrite {
  cell: string;
  value?: string | number | boolean | null;
  formula?: string;
}

/** "B3" → { col: 2, row: 3 } */
export function parseRef(ref: string): { col: number; row: number } {
  const m = ref.trim().toUpperCase().match(/^([A-Z]{1,3})([1-9]\d{0,6})$/);
  if (!m) throw new Error(`Ungültige Zellangabe: ${ref} (erwartet z. B. B3)`);
  const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  if (col > 16384) throw new Error(`Spalte außerhalb des Bereichs: ${ref}`);
  return { col, row: Number(m[2]) };
}

export function colName(col: number): string {
  let s = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function cellXml(ref: string, w: CellWrite, style?: string): string {
  const s = style ? ` s="${style}"` : "";
  if (w.formula !== undefined) {
    return `<c r="${ref}"${s}><f>${esc(w.formula.replace(/^=/, ""))}</f></c>`;
  }
  const v = w.value;
  if (v === null || v === undefined || v === "") return `<c r="${ref}"${s}/>`;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`Ungültige Zahl für ${ref}`);
    return `<c r="${ref}"${s}><v>${v}</v></c>`;
  }
  if (typeof v === "boolean") return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

interface Row { r: number; open: string; cells: { col: number; xml: string }[] }

function parseRows(sheetData: string): Row[] {
  const rows: Row[] = [];
  for (const m of sheetData.matchAll(/<row\b([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(`<row${m[1]}>`, "r"));
    const open = `<row${m[1].replace(/\s+spans="[^"]*"/, "")}>`;
    const cells = [...(m[3] ?? "").matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)].map((c) => {
      const ref = attr(c[0].slice(0, c[0].indexOf(">") + 1), "r") ?? "";
      return { col: parseRef(ref).col, xml: c[0] };
    });
    rows.push({ r, open, cells });
  }
  return rows;
}

/** Ändert einzelne Zellen eines Blatts; Formatierung, andere Blätter und Inhalte bleiben erhalten. */
export function writeXlsxCells(file: string, cells: CellWrite[], sheetName?: string): { sheet: string; cells: string[] } {
  const entries = readZip(file);
  const wb = text(entries, "xl/workbook.xml");
  if (!wb) throw new Error("Keine Excel-Arbeitsmappe (xl/workbook.xml fehlt).");
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: unesc(attr(m[0], "name") ?? ""), rid: attr(m[0], "r:id") ?? "" }));
  const sheet = sheetName ? sheets.find((s) => s.name === sheetName) : sheets[0];
  if (!sheet) throw new Error(`Blatt nicht gefunden: ${sheetName}. Vorhanden: ${sheets.map((s) => s.name).join(", ")}`);
  const sheetPath = rels(entries, "xl/workbook.xml")[sheet.rid];
  let xml = sheetPath && text(entries, sheetPath);
  if (!xml) throw new Error(`Blatt ${sheet.name} konnte nicht gelesen werden.`);

  if (/<sheetData\s*\/>/.test(xml)) xml = xml.replace(/<sheetData\s*\/>/, "<sheetData></sheetData>");
  const sdStart = xml.indexOf("<sheetData>");
  const sdEnd = xml.indexOf("</sheetData>");
  if (sdStart < 0 || sdEnd < 0) throw new Error("Blatt ohne Datenbereich (sheetData).");
  const rows = parseRows(xml.slice(sdStart + "<sheetData>".length, sdEnd));

  const written: string[] = [];
  for (const w of cells) {
    const { col, row } = parseRef(w.cell);
    const ref = `${colName(col)}${row}`;
    let r = rows.find((x) => x.r === row);
    if (!r) {
      r = { r: row, open: `<row r="${row}">`, cells: [] };
      rows.push(r);
    }
    const existing = r.cells.find((c) => c.col === col);
    const style = existing ? attr(existing.xml.slice(0, existing.xml.indexOf(">") + 1), "s") : undefined;
    const next = cellXml(ref, w, style);
    if (existing) existing.xml = next;
    else r.cells.push({ col, xml: next });
    written.push(ref);
  }
  rows.sort((a, b) => a.r - b.r);
  const body = rows
    .map((r) => {
      r.cells.sort((a, b) => a.col - b.col);
      return r.cells.length ? `${r.open}${r.cells.map((c) => c.xml).join("")}</row>` : r.open.replace(/>$/, "/>");
    })
    .join("");
  xml = xml.slice(0, sdStart) + `<sheetData>${body}</sheetData>` + xml.slice(sdEnd + "</sheetData>".length);

  // Benutzten Bereich erweitern.
  const all = rows.flatMap((r) => r.cells.map((c) => ({ col: c.col, row: r.r })));
  if (all.length) {
    const ref = `${colName(Math.min(...all.map((c) => c.col)))}${Math.min(...all.map((c) => c.row))}:` +
      `${colName(Math.max(...all.map((c) => c.col)))}${Math.max(...all.map((c) => c.row))}`;
    xml = /<dimension\b[^>]*\/>/.test(xml) ? xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="${ref}"/>`) : xml;
  }
  setText(entries, sheetPath, xml);

  // Berechnungskette verwerfen und Neuberechnung beim Öffnen anstoßen (sonst meldet Excel Reparaturen bzw. alte Werte).
  if (entries["xl/calcChain.xml"]) {
    delete entries["xl/calcChain.xml"];
    const ct = text(entries, "[Content_Types].xml");
    if (ct) setText(entries, "[Content_Types].xml", ct.replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/, ""));
    const wbRels = text(entries, "xl/_rels/workbook.xml.rels");
    if (wbRels) setText(entries, "xl/_rels/workbook.xml.rels", wbRels.replace(/<Relationship\b[^>]*Target="[^"]*calcChain\.xml"[^>]*\/>/, ""));
  }
  let wbXml = wb;
  if (/<calcPr\b[^>]*\/>/.test(wbXml)) {
    wbXml = wbXml.replace(/<calcPr\b([^>]*?)\s*\/>/, (_, a: string) => `<calcPr${a.replace(/\s+fullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"/>`);
  } else {
    // Reihenfolge im Schema: … sheets, externalReferences, definedNames, calcPr, …
    const anchor = ["</definedNames>", "</externalReferences>", "</sheets>"].find((t) => wbXml.includes(t));
    if (anchor) wbXml = wbXml.replace(anchor, `${anchor}<calcPr fullCalcOnLoad="1"/>`);
  }
  setText(entries, "xl/workbook.xml", wbXml);

  writeZip(file, entries);
  return { sheet: sheet.name, cells: written };
}
