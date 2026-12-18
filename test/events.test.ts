import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { classifyError, countItems, setEventSink, socketSink, type ToolEvent } from "../src/lib/events.js";
import { clientLabel } from "../src/lib/tool.js";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv, name = "claude-code") {
  const server = createServer(env);
  const client = new Client({ name, version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function capture() {
  const events: ToolEvent[] = [];
  setEventSink({ send: (e) => events.push(e) });
  return events;
}

afterEach(() => setEventSink(null));

describe("Ereignisstrom", () => {
  it("zählt Einträge in Listen und Objekten", () => {
    expect(countItems([1, 2, 3])).toBe(3);
    expect(countItems({ total: 9, emails: [1, 2] })).toBe(2);
    expect(countItems({ ok: true })).toBeUndefined();
    // Ein einzelner Termin mit (leerer) Teilnehmerliste ist kein Listenergebnis.
    expect(countItems({ id: "x", title: "Termin", attendees: [] })).toBeUndefined();
    expect(countItems("text")).toBeUndefined();
  });

  it("ordnet Fehler grob ein", () => {
    expect(classifyError("Keine Freigabe für Kalender. Bitte in den Systemeinstellungen erlauben.")).toBe("permission");
    expect(classifyError("Zu viele Änderungen in kurzer Zeit")).toBe("ratelimit");
    expect(classifyError("Mail ist nicht geöffnet.")).toBe("unavailable");
    expect(classifyError("Datei nicht gefunden")).toBe("other");
  });

  it("übersetzt Client-Namen", () => {
    expect(clientLabel("claude-code")).toBe("Claude Code");
    expect(clientLabel("claude-ai")).toBe("Claude Desktop");
    expect(clientLabel("cursor-vscode")).toBe("Cursor");
    expect(clientLabel("eigener-client")).toBe("eigener-client");
    expect(clientLabel(undefined)).toBeUndefined();
  });

  it("meldet jeden Aufruf mit Client, Dauer und Größe", async () => {
    const events = capture();
    const client = await connect({ MAC_MCP_MODULES: "system" });
    await client.callTool({ name: "get_datetime", arguments: {} });
    expect(events).toHaveLength(1);
    const ev = events[0];
    expect(ev).toMatchObject({ v: 1, client: "Claude Code", tool: "get_datetime", module: "system", kind: "read", status: "ok" });
    expect(ev.bytes).toBeGreaterThan(0);
    expect(ev.ms).toBeGreaterThanOrEqual(0);
    expect(ev.session).toMatch(/^[0-9a-f]{8}$/);
    expect(ev.ext).toBeUndefined();
  });

  it("enthält bei Fehlern weder Argumente noch Fehlertext", async () => {
    const events = capture();
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: "/nonexistent-root" }, "cursor");
    const secret = "/etc/geheimes-projekt-xyz.txt";
    await client.callTool({ name: "file_read", arguments: { path: secret } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ client: "Cursor", tool: "file_read", status: "error", error: "other" });
    expect(JSON.stringify(events[0])).not.toContain("geheimes-projekt");
  });

  it("markiert Ergebnisse mit Inhalten Dritter, ohne den Inhalt zu melden", async () => {
    const events = capture();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-ev-"));
    try {
      fs.writeFileSync(path.join(dir, "brief.txt"), "streng vertraulicher Inhalt");
      const client = await connect({ MAC_MCP_MODULES: "files,system", MAC_MCP_ROOTS: dir });
      await client.callTool({ name: "file_read", arguments: { path: path.join(dir, "brief.txt") } });
      await client.callTool({ name: "get_datetime", arguments: {} });
      expect(events[0]).toMatchObject({ tool: "file_read", status: "ok", untrusted: true });
      expect(events[1].untrusted).toBeUndefined();
      expect(JSON.stringify(events)).not.toContain("vertraulich");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

    it("kennzeichnet Testläufe", async () => {
    const events = capture();
    const client = await connect({ MAC_MCP_MODULES: "files" });
    await client.callTool({ name: "file_trash", arguments: { path: path.join(os.tmpdir(), "gibt-es-nicht"), preview: true } });
    expect(events[0]).toMatchObject({ tool: "file_trash", kind: "destructive", status: "preview" });
  });

  it("schickt JSON-Zeilen an den Socket der App", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-ev-"));
    const sockPath = path.join(dir, "events.sock");
    const received: string[] = [];
    const srv = net.createServer((s) => s.on("data", (d) => received.push(d.toString())));
    await new Promise<void>((r) => srv.listen(sockPath, r));
    const sink = socketSink(sockPath);
    const ev: ToolEvent = { v: 1, time: "t", session: "s", client: "c", tool: "get_datetime", module: "system", kind: "read", status: "ok", ms: 1, bytes: 2 };
    sink.send(ev);
    sink.send({ ...ev, tool: "list_emails" });
    await new Promise((r) => setTimeout(r, 150));
    const lines = received.join("").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.tool)).toEqual(["get_datetime", "list_emails"]);
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("verkraftet einen fehlenden Socket ohne Fehler", () => {
    const sink = socketSink(path.join(os.tmpdir(), "gibt-es-nicht-xyz.sock"));
    expect(() => sink.send({ v: 1, time: "t", session: "s", client: "c", tool: "x", module: "m", kind: "read", status: "ok", ms: 0, bytes: 0 })).not.toThrow();
  });
});
