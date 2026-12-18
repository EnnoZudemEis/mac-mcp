import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { undoFor } from "../src/lib/undo.js";
import { ofDates } from "../src/tools/omnifocus.js";
import { jxaDate, thingsDates } from "../src/tools/things.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appInstalled, createServer } from "../src/server.js";

describe("Things und OmniFocus", () => {
  it("übergibt Daten mit Zeitzone (kein UTC-Tagessprung)", () => {
    const d = jxaDate("2026-12-18");
    expect(d).toMatch(/^2026-12-18T00:00:00[+-]\d{2}:\d{2}$/);
    expect(new Date(d).getDate()).toBe(18);
    expect(thingsDates({ when: "today", deadline: "2026-12-24" })).toMatchObject({ when: "today" });
    expect(thingsDates({ when: "2026-12-20" }).when).toMatch(/^2026-12-20T00:00:00/);
    expect(thingsDates({ deadline: null }).deadline).toBeNull();
    expect(ofDates({ due: "2026-12-18T17:30", defer: null })).toMatchObject({ defer: null });
    expect(ofDates({ due: "2026-12-18T17:30" }).due).toMatch(/^2026-12-18T17:30:00/);
    expect(() => jxaDate("morgen")).toThrow(/Ungültiges Datum/);
  });

  it("registriert die Tools mit passender Art", async () => {
    const server = createServer({ MAC_MCP_MODULES: "things,omnifocus" });
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    const kind = (n: string) => {
      const t = tools.find((x) => x.name === n);
      return t?.annotations?.destructiveHint ? "destructive" : t?.annotations?.readOnlyHint ? "read" : t ? "write" : "fehlt";
    };
    expect(kind("things_list")).toBe("read");
    expect(kind("things_add_todo")).toBe("write");
    expect(kind("things_delete_todo")).toBe("destructive");
    expect(kind("omnifocus_list")).toBe("read");
    expect(kind("omnifocus_add_task")).toBe("write");
    expect(kind("omnifocus_delete_task")).toBe("destructive");
  });

  it("kennt die Umkehr von Anlegen und Erledigen", () => {
    expect(undoFor("things_add_todo", {}, { id: "T1", name: "Milch" })?.action).toBe("things_delete");
    expect(undoFor("things_complete_todo", {}, { id: "T1", name: "x" })?.data).toEqual({ id: "T1", status: "open" });
    expect(undoFor("things_complete_todo", { status: "open" }, { id: "T1", name: "x" })?.data).toEqual({ id: "T1", status: "completed" });
    expect(undoFor("omnifocus_complete_task", {}, { id: "O1", name: "x" })?.data).toEqual({ id: "O1", undo: true });
  });

  it("lädt App-Bereiche nur, wenn die App installiert ist", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-apps-"));
    try {
      expect(appInstalled("things", [dir])).toBe(false);
      fs.mkdirSync(path.join(dir, "Things3.app"));
      expect(appInstalled("things", [dir])).toBe(true);
      expect(appInstalled("mail", [dir])).toBe(true); // Apple-Bereiche immer
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { bearUrl } from "../src/tools/bear.js";

describe("Bear", () => {
  it("kodiert jeden Wert einzeln und öffnet im Hintergrund", () => {
    const u = bearUrl("create", { title: "A&B=C?", text: "Zeile 1\nZeile 2 #x", tags: "arbeit,privat/haus" });
    expect(u.startsWith("bear://x-callback-url/create?")).toBe(true);
    const p = new URL(u).searchParams;
    expect(p.get("title")).toBe("A&B=C?");
    expect(p.get("text")).toBe("Zeile 1\nZeile 2 #x");
    expect(p.get("tags")).toBe("arbeit,privat/haus");
    expect(p.get("open_note")).toBe("no");
    expect(p.get("show_window")).toBe("no");
    expect(bearUrl("add-text", { id: "X", text: "t", mode: "append", tags: undefined })).not.toContain("tags=");
  });
});

import { parseNewOutlook } from "../src/tools/outlook.js";

describe("Outlook", () => {
  it("erkennt das neue Outlook (ohne AppleScript)", () => {
    expect(parseNewOutlook("1\n")).toBe(true);
    expect(parseNewOutlook("0\n")).toBe(false);
    expect(parseNewOutlook("")).toBe(false);
  });

  it("bietet kein Senden an, nur Entwürfe", async () => {
    const server = createServer({ MAC_MCP_MODULES: "outlook" });
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("outlook_create_draft");
    expect(names.some((n) => n.startsWith("outlook_") && n.includes("send"))).toBe(false);
  });
});
