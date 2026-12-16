import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineTool, ToolContent, UNTRUSTED_NOTICE } from "../src/lib/tool.js";
import { createServer } from "../src/server.js";
import { composeBrief, dayRange } from "../src/tools/brief.js";
import { createDocx, createXlsx, inlineRuns, markdownToParagraphs, readXlsx, xlsxToText } from "../src/tools/office.js";

async function connect(server: McpServer) {
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const text = (r: { content: unknown }) => (r.content as { text: string }[])[0].text;

describe("Tagesüberblick", () => {
  it("berechnet Tagesgrenzen in lokaler Zeit", () => {
    const r = dayRange("2026-12-16");
    expect(r.day).toBe("2026-12-16");
    expect(r.start.getHours()).toBe(0);
    expect(r.end.getHours()).toBe(23);
    expect(r.start.getDate()).toBe(16);
    expect(dayRange(undefined, new Date(2026, 0, 5, 14)).day).toBe("2026-01-05");
    expect(() => dayRange("morgen")).toThrow(/Ungültiges Datum/);
  });

  it("trennt überfällig und heute fällig, Fehler bleiben pro Abschnitt", () => {
    const range = dayRange("2026-12-16");
    const brief = composeBrief(
      range,
      { events: [{ title: "Meeting", start: "2026-12-16T10:00:00+01:00", end: "2026-12-16T11:00:00+01:00", all_day: false, location: "", calendar: "Arbeit" }] },
      { reminders: [
        { name: "alt", due: "2026-12-10T09:00:00+01:00", list: "L", priority: 0 },
        { name: "heute", due: "2026-12-16T15:00:00+01:00", list: "L", priority: 0 },
        { name: "ohne Datum", due: null, list: "L", priority: 0 },
      ] },
      [{ account: "A", unread: 3, latest: [] }, { account: "B", unread: 2, latest: [] }],
      { error: "Kein Zugriff auf iMessage" },
    );
    expect((brief.reminders as { overdue: unknown[] }).overdue).toHaveLength(1);
    expect((brief.reminders as { due_today: unknown[] }).due_today).toHaveLength(1);
    expect((brief.mail as { unread_total: number }).unread_total).toBe(5);
    expect(brief.messages).toEqual({ error: "Kein Zugriff auf iMessage" });
    expect(brief.summary).toBe("1 Termin · 1 Erinnerung fällig · 1 überfällig · 5 ungelesene Mails");
  });
});

describe("Office", () => {
  let dir: string;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-office-")); });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("wandelt einfache Auszeichnung in Absätze", () => {
    expect(markdownToParagraphs("# Titel\n\nText\n- Punkt\n1. Eins\n")).toHaveLength(4);
    expect(inlineRuns("a **b** *c* d")).toHaveLength(5);
  });

  it("erzeugt ein gültiges Word-Dokument", async () => {
    const buf = await createDocx("Bericht", "# Kapitel\nHallo **Welt**");
    expect(buf.subarray(0, 2).toString()).toBe("PK");  // .docx ist ein Zip-Archiv
    expect(buf.length).toBeGreaterThan(1000);
  });

  it("Excel: erzeugen und wieder lesen", async () => {
    const file = path.join(dir, "test.xlsx");
    await createXlsx(file, [
      { name: "Kunden", rows: [["Name", "Umsatz", "Aktiv"], ["Müller", 1200.5, true], ["Schmidt", 800, false]] },
      { name: "Leer", rows: [["nur Kopf"]] },
    ]);
    const r = await readXlsx(file);
    expect(r.sheets).toEqual(["Kunden", "Leer"]);
    expect(r.data[0].rows).toEqual([["Name", "Umsatz", "Aktiv"], ["Müller", 1200.5, true], ["Schmidt", 800, false]]);
    expect(await xlsxToText(file)).toContain("## Kunden\nName\tUmsatz\tAktiv\nMüller\t1200.5\ttrue");
    await expect(readXlsx(file, "Gibtsnicht")).rejects.toThrow(/Blatt nicht gefunden/);
  });
});

describe("Bildinhalte in defineTool", () => {
  it("reicht Bild + Text durch und kennzeichnet nur den Text als fremd", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    defineTool({ server, readonly: false }, {
      name: "bild", description: "x", kind: "read", untrusted: true,
      handler: async () => new ToolContent([
        { type: "image", data: "aGFsbG8=", mimeType: "image/jpeg" },
        { type: "text", text: "Info" },
      ]),
    });
    const r = await (await connect(server)).callTool({ name: "bild", arguments: {} });
    const content = r.content as { type: string; data?: string; text?: string }[];
    expect(content[0]).toEqual({ type: "image", data: "aGFsbG8=", mimeType: "image/jpeg" });
    expect(content[1].text!.startsWith(UNTRUSTED_NOTICE)).toBe(true);
  });
});

describe("Dateiverwaltung", () => {
  let dir: string;
  const saved = { ...process.env };
  beforeAll(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), ".macmcp-files-")));
    process.env.MAC_MCP_ROOTS = dir;
    process.env.MAC_MCP_AUDIT = "0";
  });
  afterAll(() => {
    process.env = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("Ordner anlegen, kopieren, verschieben, Infos – ohne Überschreiben", async () => {
    const c = await connect(createServer({ MAC_MCP_MODULES: "files" }));
    const call = (name: string, args: Record<string, unknown>) => c.callTool({ name, arguments: args });
    fs.writeFileSync(path.join(dir, "a.txt"), "hallo");

    expect((await call("file_create_folder", { path: path.join(dir, "Archiv/2026") })).isError).toBeFalsy();
    expect(fs.statSync(path.join(dir, "Archiv/2026")).isDirectory()).toBe(true);

    expect((await call("file_copy", { source: path.join(dir, "a.txt"), destination: path.join(dir, "b.txt") })).isError).toBeFalsy();
    const again = await call("file_copy", { source: path.join(dir, "a.txt"), destination: path.join(dir, "b.txt") });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain("existiert bereits");

    // Ziel ist ein Ordner → hineinverschieben
    expect((await call("file_move", { source: path.join(dir, "b.txt"), destination: path.join(dir, "Archiv") })).isError).toBeFalsy();
    expect(fs.existsSync(path.join(dir, "Archiv/b.txt"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "b.txt"))).toBe(false);

    const info = JSON.parse(text(await call("file_info", { path: path.join(dir, "a.txt") })));
    expect(info).toMatchObject({ type: "file", size: 5 });

    const outside = await call("file_move", { source: path.join(dir, "a.txt"), destination: "/tmp/x.txt" });
    expect(outside.isError).toBe(true);
  });

  it("file_read liest Excel als Tabelle", async () => {
    await createXlsx(path.join(dir, "t.xlsx"), [{ name: "S", rows: [["A", "B"], [1, 2]] }]);
    const c = await connect(createServer({ MAC_MCP_MODULES: "files" }));
    const r = await c.callTool({ name: "file_read", arguments: { path: path.join(dir, "t.xlsx") } });
    expect(text(r)).toContain("A\\tB\\n1\\t2");
  });
});

describe("Registrierung 0.4.0", () => {
  it("enthält alle neuen Tools; Nur-Lese-Modus blendet schreibende aus", async () => {
    const all = (await (await connect(createServer({}))).listTools()).tools.map((t) => t.name);
    const fresh = ["daily_brief", "list_message_chats", "read_messages", "search_messages", "send_message",
      "list_contact_groups", "create_contact_group", "add_contact_to_group", "create_note_folder", "move_note",
      "file_info", "file_create_folder", "file_move", "file_copy", "file_trash", "file_open",
      "list_windows", "screenshot_capture", "word_create", "excel_create", "excel_read"];
    for (const n of fresh) expect(all).toContain(n);
    const ro = (await (await connect(createServer({ MAC_MCP_READONLY: "1" }))).listTools()).tools.map((t) => t.name);
    for (const n of ["send_message", "file_trash", "file_move", "word_create", "move_note"]) expect(ro).not.toContain(n);
    for (const n of ["daily_brief", "read_messages", "screenshot_capture", "excel_read"]) expect(ro).toContain(n);
  });
});
