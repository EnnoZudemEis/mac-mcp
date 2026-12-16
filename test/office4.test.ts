import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeAction } from "../src/lib/confirm.js";
import { colName, markdownToWordXml, parseRef, readPptx, readZip, text, writeXlsxCells } from "../src/lib/ooxml.js";
import { createDocx, createPptx, createXlsx, readXlsx } from "../src/tools/office.js";
import { appendToDocx } from "../src/lib/ooxml.js";

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-office-"));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("PowerPoint", () => {
  it("erzeugt eine Präsentation und liest Titel, Text und Notizen zurück", async () => {
    const file = path.join(dir, "test.pptx");
    fs.writeFileSync(file, await createPptx({
      title: "Quartal & Ziele",
      subtitle: "Überblick",
      slides: [
        { title: "Agenda", bullets: ["Rückblick", "Ausblick <2027>"], notes: "Kurz halten" },
        { title: "Zahlen", text: "Umsatz +12 %" },
      ],
    }));
    const { slides } = readPptx(file);
    expect(slides).toHaveLength(3);
    expect(slides[0].text.join(" ")).toContain("Quartal & Ziele");
    expect(slides[1]).toMatchObject({ number: 2, text: ["Agenda", "Rückblick", "Ausblick <2027>"], notes: "Kurz halten" });
    expect(slides[2].text).toContain("Umsatz +12 %");
  });
});

describe("Word anhängen", () => {
  it("hängt Absätze vor den Abschnittseinstellungen an und nutzt die Formatvorlagen", async () => {
    const file = path.join(dir, "test.docx");
    fs.writeFileSync(file, await createDocx("Bericht", "Erster Absatz"));
    const r = appendToDocx(file, "## Nachtrag\n- Punkt **fett** & mehr\nSchluss");
    expect(r.paragraphs).toBe(3);
    const doc = text(readZip(file), "word/document.xml")!;
    expect(doc.indexOf("Erster Absatz")).toBeLessThan(doc.indexOf("Nachtrag"));
    expect(doc).toContain("fett</w:t>");
    expect(doc).toContain("&amp; mehr");
    expect(doc.lastIndexOf("<w:sectPr")).toBeGreaterThan(doc.indexOf("Schluss"));
    expect(doc).toMatch(/<w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t xml:space="preserve">Nachtrag/);
  });

  it("findet lokalisierte Stil-IDs über den Stilnamen", () => {
    const styles = '<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style>';
    expect(markdownToWordXml("# Titel", styles)).toContain('<w:pStyle w:val="berschrift1"/>');
    expect(markdownToWordXml("- a", "")).toContain("• a");
  });
});

describe("Excel-Zellen schreiben", () => {
  it("setzt Werte und Formeln, behält Inhalte und Reihenfolge", async () => {
    const file = path.join(dir, "test.xlsx");
    await createXlsx(file, [
      { name: "Daten", rows: [["Name", "Wert"], ["A", 1], ["B", 2]] },
      { name: "Zweites", rows: [["x"]] },
    ]);
    const r = writeXlsxCells(file, [
      { cell: "B3", value: 42 },
      { cell: "D1", value: "Neu & <frei>" },
      { cell: "A6", value: true },
      { cell: "B5", formula: "=SUM(B2:B3)" },
      { cell: "a2", value: null },
    ], "Daten");
    expect(r).toEqual({ sheet: "Daten", cells: ["B3", "D1", "A6", "B5", "A2"] });
    const read = await readXlsx(file, "Daten");
    const rows = read.data[0].rows;
    expect(rows[0]).toEqual(["Name", "Wert", null, "Neu & <frei>"]);
    expect(rows[1][0]).toBeNull();
    expect(rows[2][1]).toBe(42);
    expect(rows[5][0]).toBe(true);
    expect(read.sheets).toEqual(["Daten", "Zweites"]);

    const entries = readZip(file);
    const sheet = text(entries, "xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain("<f>SUM(B2:B3)</f>");
    const order = [...sheet.matchAll(/<c r="([A-Z]+\d+)"/g)].map((m) => m[1]);
    expect(order.indexOf("B3")).toBeGreaterThan(order.indexOf("A3"));
    expect(order.indexOf("D1")).toBe(2);
    expect(text(entries, "xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
  });

  it("lehnt unbekannte Blätter und ungültige Zellen ab", async () => {
    const file = path.join(dir, "fehler.xlsx");
    await createXlsx(file, [{ name: "A", rows: [["x"]] }]);
    expect(() => writeXlsxCells(file, [{ cell: "B1", value: 1 }], "Fehlt")).toThrow(/Blatt nicht gefunden/);
    expect(() => writeXlsxCells(file, [{ cell: "1B", value: 1 }])).toThrow(/Ungültige Zellangabe/);
  });

  it("rechnet Zellangaben um", () => {
    expect(parseRef("AA10")).toEqual({ col: 27, row: 10 });
    expect(colName(27)).toBe("AA");
    expect(colName(16384)).toBe("XFD");
  });

  it("beschreibt das Überschreiben für Dialog und Testlauf", async () => {
    const d = await describeAction("excel_write_cell", { path: "/x.xlsx", cells: [{ cell: "B3", value: 42 }, { cell: "C1", formula: "=A1" }] });
    expect(d).toMatchObject({ title: "Excel-Zellen überschreiben", details: ["Datei: /x.xlsx", "B3 = 42", "C1 = =A1"] });
  });
});

describe("iWork", () => {
  it("beschreibt Ersetzen für Dialog und Testlauf", async () => {
    const d = await describeAction("iwork_replace_text", { path: "/a.key", find: "alt", replace: "" });
    expect(d).toMatchObject({ title: "Text im Dokument ersetzen", details: ["Datei: /a.key", "Suchen: alt", "Ersetzen durch: (nichts)"] });
  });
});
