import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseMailRef, undoFor } from "../src/lib/undo.js";
import { createServer } from "../src/server.js";

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-undo-"));
  process.env.MAC_MCP_ROOTS = dir;
  process.env.MAC_MCP_AUDIT_LOG = path.join(dir, "audit.log");
});
afterAll(() => {
  delete process.env.MAC_MCP_ROOTS;
  delete process.env.MAC_MCP_AUDIT_LOG;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function connect(env: NodeJS.ProcessEnv = {}) {
  const server = createServer({ MAC_MCP_MODULES: "files,system", ...env });
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const json = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content)[0].text);

describe("Rückgängig-Log", () => {
  it("leitet Umkehr-Anweisungen aus den Ergebnissen ab", () => {
    expect(parseMailRef("Privat%2FKonto/INBOX%2FAlt/42")).toEqual({ account: "Privat/Konto", folder: "INBOX/Alt" });
    expect(undoFor("move_email", { ref: "A/INBOX/1" }, { ref: "A/Archiv/9" })).toMatchObject({
      action: "mail_move_back", data: { ref: "A/Archiv/9", account: "A", folder: "INBOX" },
    });
    expect(undoFor("mark_email_read", { ref: "x" }, { ref: "x", subject: "S", previous_read: false })).toMatchObject({ data: { read: false } });
    expect(undoFor("create_calendar_event", {}, { id: "E1", title: "T", recurring: true })).toMatchObject({ action: "delete_event", data: { id: "E1", recurring: true } });
    expect(undoFor("send_email", {}, {})).toBeUndefined();
    expect(undoFor("file_move", {}, { error: "x" })).toBeUndefined();
  });

  it("verschiebt eine Datei zurück und merkt sich, dass das erledigt ist", async () => {
    const src = path.join(dir, "test-undo.txt");
    fs.writeFileSync(src, "inhalt");
    fs.mkdirSync(path.join(dir, "ziel"));
    const client = await connect();

    const moved = json(await client.callTool({ name: "file_move", arguments: { source: src, destination: path.join(dir, "ziel") } }));
    expect(moved.undo_id).toMatch(/^[0-9a-f]{8}$/);
    expect(fs.existsSync(src)).toBe(false);

    const log = json(await client.callTool({ name: "get_audit_log", arguments: { limit: 5 } }));
    const entry = log.entries.find((e: { id: string }) => e.id === moved.undo_id);
    expect(entry).toMatchObject({ tool: "file_move", undone: false });
    expect(entry.undo).toMatch(/zurück nach/);

    const preview = json(await client.callTool({ name: "undo_action", arguments: { preview: true } }));
    expect(preview).toMatchObject({ executed: false, action: "Rückgängig machen" });
    expect(fs.existsSync(src)).toBe(false);

    const undone = json(await client.callTool({ name: "undo_action", arguments: {} }));
    expect(undone.undo_of).toBe(moved.undo_id);
    expect(fs.readFileSync(src, "utf8")).toBe("inhalt");

    const again = await client.callTool({ name: "undo_action", arguments: { id: moved.undo_id } });
    expect(again.isError).toBe(true);
    expect(((again.content as { text: string }[])[0]).text).toMatch(/bereits rückgängig/);
    const after = json(await client.callTool({ name: "get_audit_log", arguments: { limit: 5, tool: "file_move" } }));
    expect(after.entries[0]).toMatchObject({ id: moved.undo_id, undone: true });
  });

  it("überschreibt beim Zurückverschieben nichts", async () => {
    const src = path.join(dir, "kollision.txt");
    fs.writeFileSync(src, "alt");
    const client = await connect();
    const moved = json(await client.callTool({ name: "file_move", arguments: { source: src, destination: path.join(dir, "neu.txt") } }));
    fs.writeFileSync(src, "neu angelegt");
    const res = await client.callTool({ name: "undo_action", arguments: { id: moved.undo_id } });
    expect(res.isError).toBe(true);
    expect(fs.readFileSync(src, "utf8")).toBe("neu angelegt");
  });

  it("respektiert gesperrte Bereiche", async () => {
    const src = path.join(dir, "gesperrt.txt");
    fs.writeFileSync(src, "x");
    const moved = json(await (await connect()).callTool({ name: "file_move", arguments: { source: src, destination: path.join(dir, "g2.txt") } }));
    const locked = await connect({ MAC_MCP_READONLY_MODULES: "files" });
    const res = await locked.callTool({ name: "undo_action", arguments: { id: moved.undo_id } });
    expect(res.isError).toBe(true);
    expect(((res.content as { text: string }[])[0]).text).toMatch(/nur lesen/);
  });
});
