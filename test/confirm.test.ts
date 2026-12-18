import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askConfirmation, describeAction, preview } from "../src/lib/confirm.js";
import { diffStats, lineDiff } from "../src/lib/diff.js";
import { createServer } from "../src/server.js";

let dir: string;
let sockPath: string;
let fake: net.Server;
let answer = "deny";
const seen: { tool: string; title: string; details: string[]; diff?: { op: string; text: string }[]; client?: string; session?: string }[] = [];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-confirm-"));
  sockPath = path.join(dir, "c.sock");
  fake = net.createServer((s) => {
    let buf = "";
    s.on("data", (d) => {
      buf += d.toString();
      if (!buf.includes("\n")) return;
      seen.push(JSON.parse(buf.slice(0, buf.indexOf("\n"))));
      s.end(`${JSON.stringify({ decision: answer })}\n`);
    });
  });
  await new Promise<void>((r) => fake.listen(sockPath, r));
});
afterAll(() => {
  fake.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("Bestätigung vor destruktiven Aktionen", () => {
  it("beschreibt Aktionen und überspringt harmlose Varianten", async () => {
    const send = await describeAction("send_email", { to: ["a@b.de"], subject: "Hallo", body: "Text  mit\nUmbruch" });
    expect(send).toEqual({ tool: "send_email", title: "Mail senden", details: ["An: a@b.de", "Betreff: Hallo", "Text: Text mit Umbruch"] });
    expect(await describeAction("reply_email", { ref: "x", body: "hi" })).toBeNull();
    expect(await describeAction("forward_email", { ref: "x", to: ["a@b.de"] })).toBeNull();
    expect(await describeAction("file_write", { path: "/x", content: "y" })).toBeNull();
    expect(await describeAction("file_write", { path: "/x", content: "y", overwrite: true })).toMatchObject({ title: "Datei überschreiben" });
    expect(await describeAction("update_note", { id: "n", body: "b" })).toBeNull();
    expect(preview("x".repeat(500), 10)).toBe("xxxxxxxxxx …");
  });

  it("wertet die Antwort der App aus", async () => {
    const req = { tool: "t", title: "T", details: [] };
    answer = "allow";
    expect(await askConfirmation(sockPath, req)).toBe("allow");
    answer = "deny";
    expect(await askConfirmation(sockPath, req)).toBe("deny");
    expect(await askConfirmation(path.join(dir, "fehlt.sock"), req)).toBe("unavailable");
  });

  it("führt nach Ablehnung nichts aus, nach Zustimmung schon", async () => {
    const file = path.join(dir, "notiz.txt");
    fs.writeFileSync(file, "alt");
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_CONFIRM_SOCKET: sockPath });
    const call = () => client.callTool({ name: "file_write", arguments: { path: file, content: "neu", overwrite: true } });

    answer = "deny";
    const denied = await call();
    expect(denied.isError).toBe(true);
    expect((denied.content as { text: string }[])[0].text).toMatch(/abgelehnt/);
    expect(fs.readFileSync(file, "utf8")).toBe("alt");
    expect(seen.at(-1)).toMatchObject({ tool: "file_write", title: "Datei überschreiben" });

    answer = "allow";
    const ok = await call();
    expect((ok.content as { text: string }[])[0].text).not.toMatch(/Fehler/);
    expect(fs.readFileSync(file, "utf8")).toBe("neu");
  });

  it("fragt ohne App-Socket nicht nach (Entwicklungsmodus)", async () => {
    const file = path.join(dir, "frei.txt");
    fs.writeFileSync(file, "alt");
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir });
    const n = seen.length;
    await client.callTool({ name: "file_write", arguments: { path: file, content: "neu", overwrite: true } });
    expect(fs.readFileSync(file, "utf8")).toBe("neu");
    expect(seen.length).toBe(n);
  });

  it("Testlauf (preview) führt nichts aus, fragt nicht und beschreibt das Ziel", async () => {
    const file = path.join(dir, "test.txt");
    fs.writeFileSync(file, "alt");
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_CONFIRM_SOCKET: sockPath });
    const n = seen.length;
    const res = await client.callTool({ name: "file_write", arguments: { path: file, content: "neu", overwrite: true, preview: true } });
    const out = JSON.parse((res.content as { text: string }[])[0].text);
    expect(out).toMatchObject({ preview: true, executed: false, action: "Datei überschreiben", needs_confirmation: true });
    expect(fs.readFileSync(file, "utf8")).toBe("alt");
    expect(seen.length).toBe(n);

    const trash = await client.callTool({ name: "file_trash", arguments: { path: file, preview: true } });
    expect(JSON.parse((trash.content as { text: string }[])[0].text)).toMatchObject({ action: "In den Papierkorb legen", executed: false });
    expect(fs.existsSync(file)).toBe(true);

    const append = await client.callTool({ name: "file_write", arguments: { path: file, content: "x", mode: "append", preview: true } });
    expect(JSON.parse((append.content as { text: string }[])[0].text)).toMatchObject({ needs_confirmation: false, executed: false });
    expect(fs.readFileSync(file, "utf8")).toBe("alt");
  });

  it("bietet preview nur bei destruktiven Tools an", async () => {
    const client = await connect({ MAC_MCP_MODULES: "files" });
    const { tools } = await client.listTools();
    const props = (name: string) => Object.keys((tools.find((t) => t.name === name)!.inputSchema.properties ?? {}) as object);
    expect(props("file_trash")).toContain("preview");
    expect(props("file_write")).toContain("preview");
    expect(props("file_move")).not.toContain("preview");
    expect(props("file_read")).not.toContain("preview");
  });
});

describe("Schreibrechte pro Bereich", () => {
  it("blendet in gesperrten Bereichen nur die schreibenden Tools aus", async () => {
    const client = await connect({ MAC_MCP_MODULES: "mail,files", MAC_MCP_READONLY_MODULES: "mail" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("read_email");
    expect(names).toContain("search_emails");
    expect(names).not.toContain("send_email");
    expect(names).not.toContain("create_draft");
    expect(names).not.toContain("delete_email");
    expect(names).toContain("file_write");
    expect(names).toContain("file_trash");
  });

  it("schickt Diff, Client und Sitzung an den Dialog", async () => {
    const file = path.join(dir, "liste.txt");
    fs.writeFileSync(file, "eins\nzwei\ndrei\n");
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_CONFIRM_SOCKET: sockPath });
    answer = "deny";
    await client.callTool({ name: "file_write", arguments: { path: file, content: "eins\nZWEI\ndrei\n", overwrite: true } });
    const req = seen.at(-1)!;
    expect(req.client).toBe("t");
    expect(req.session).toMatch(/^[0-9a-f]{8}/);
    expect(req.diff).toEqual([
      { op: " ", text: "eins" },
      { op: "-", text: "zwei" },
      { op: "+", text: "ZWEI" },
      { op: " ", text: "drei" },
      { op: " ", text: "" },
    ]);
  });

  it("liest für die Vorschau keine Dateien außerhalb der Sandbox und gibt das Diff im Testlauf nicht heraus", async () => {
    const outside = path.join(os.tmpdir(), `macmcp-aussen-${process.pid}.txt`);
    fs.writeFileSync(outside, "geheimer inhalt");
    try {
      const sandboxed = path.join(dir, "sandbox");
      fs.mkdirSync(sandboxed, { recursive: true });
      const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: sandboxed, MAC_MCP_CONFIRM_SOCKET: sockPath });
      const res = await client.callTool({ name: "file_write", arguments: { path: outside, content: "x", overwrite: true, preview: true } });
      expect(JSON.stringify(res)).not.toContain("geheimer");
      const inside = path.join(sandboxed, "a.txt");
      fs.writeFileSync(inside, "vertraulich");
      const res2 = await client.callTool({ name: "file_write", arguments: { path: inside, content: "neu", overwrite: true, preview: true } });
      expect(JSON.stringify(res2)).not.toContain("vertraulich");
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });
});

describe("Zeilen-Diff", () => {
  it("fasst lange unveränderte Strecken zusammen", () => {
    const old = Array.from({ length: 30 }, (_, i) => `Zeile ${i}`).join("\n");
    const neu = old.replace("Zeile 15", "Zeile fünfzehn");
    const d = lineDiff(old, neu);
    expect(diffStats(d)).toEqual({ removed: 1, added: 1 });
    expect(d[0]).toEqual({ op: "…", text: "13 unveränderte Zeilen" });
    expect(d.at(-1)).toEqual({ op: "…", text: "12 unveränderte Zeilen" });
    expect(d.length).toBe(8);
  });

  it("begrenzt die Ausgabe", () => {
    const d = lineDiff("", Array.from({ length: 500 }, (_, i) => `n${i}`).join("\n"), 50);
    expect(d.length).toBe(51);
    expect(d.at(-1)!.op).toBe("…");
  });
});
