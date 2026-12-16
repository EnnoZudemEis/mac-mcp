import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askConfirmation, describeAction, preview } from "../src/lib/confirm.js";
import { createServer } from "../src/server.js";

let dir: string;
let sockPath: string;
let fake: net.Server;
let answer = "deny";
const seen: { tool: string; title: string; details: string[] }[] = [];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-confirm-"));
  // Die Pfad-Sandbox liest MAC_MCP_ROOTS aus process.env (siehe Roadmap „Qualität“).
  process.env.MAC_MCP_ROOTS = dir;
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
  delete process.env.MAC_MCP_ROOTS;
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
});
