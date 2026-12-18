import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setEventSink, type ToolEvent } from "../src/lib/events.js";
import { checkArgs, checkPaused, checkTarget, configurePolicy, filterResult, type Policy, setTargetLookup } from "../src/lib/policy.js";
import { createServer } from "../src/server.js";

let dir: string;
let policyFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-policy-test-"));
  policyFile = path.join(dir, "policy.json");
});

afterEach(() => {
  setEventSink(null);
  setTargetLookup(undefined);
  configurePolicy({});
  fs.rmSync(dir, { recursive: true, force: true });
});

function writePolicy(p: Policy) {
  fs.writeFileSync(policyFile, JSON.stringify(p));
  // Änderungszeit sicher verschieben, damit der Zwischenspeicher neu liest.
  const t = new Date(Date.now() + Math.random() * 1000);
  fs.utimesSync(policyFile, t, t);
}

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "claude-code", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0]?.text ?? "");

describe("Pause", () => {
  it("blockiert bis zum Ende der Pause", () => {
    const now = new Date("2026-12-18T10:00:00");
    expect(() => checkPaused({ paused_until: "2026-12-18T10:30:00" }, now)).toThrow(/pausiert bis 10:30 Uhr/);
    expect(() => checkPaused({ paused_until: "2026-12-18T09:30:00" }, now)).not.toThrow();
    expect(() => checkPaused({ paused_until: "kaputt" }, now)).not.toThrow();
    expect(() => checkPaused({}, now)).not.toThrow();
  });

  it("wirkt sofort auf einen verbundenen Client und meldet „paused“", async () => {
    const events: ToolEvent[] = [];
    setEventSink({ send: (e) => events.push(e) });
    writePolicy({});
    const client = await connect({ MAC_MCP_MODULES: "system", MAC_MCP_POLICY_FILE: policyFile });
    expect((await client.callTool({ name: "get_datetime", arguments: {} })).isError).toBeFalsy();
    writePolicy({ paused_until: new Date(Date.now() + 60_000).toISOString() });
    const res = await client.callTool({ name: "get_datetime", arguments: {} });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("pausiert");
    expect(events[1]).toMatchObject({ status: "paused" });
    expect(events[1].error).toBeUndefined();
  });
});

describe("Privatmodus", () => {
  const policy: Policy = {
    exclude: { mail_folders: ["Privat"], note_folders: ["Tagebuch"], paths: ["/Users/test/Finanzen"], contacts: ["Max Muster"] },
  };

  it("lehnt Argumente ab, die auf Ausgeschlossenes zeigen", () => {
    expect(() => checkArgs("mail", { mailbox: "privat" }, policy)).toThrow(/Privat ausgeschlossen/);
    expect(() => checkArgs("mail", { ref: "iCloud/Privat/123" }, policy)).toThrow(/Mailordner/);
    expect(() => checkArgs("mail", { ref: "iCloud/INBOX/123" }, policy)).not.toThrow();
    expect(() => checkArgs("notes", { folder: "Tagebuch" }, policy)).toThrow(/Notizordner/);
    expect(() => checkArgs("files", { path: "/Users/test/Finanzen/2026/steuer.pdf" }, policy)).toThrow(/Pfad/);
    expect(() => checkArgs("files", { path: "/Users/test/Finanzen-alt" }, policy)).not.toThrow();
  });

  it("filtert ausgeschlossene Einträge aus Ergebnissen", () => {
    const mails = { emails: [{ ref: "iCloud/INBOX/1" }, { ref: "iCloud/Privat/2" }, { ref: "Arbeit/Privat%20Alt/3" }] };
    const r = filterResult("mail", mails, policy);
    expect(r.removed).toBe(1);
    expect(r.result.emails).toHaveLength(2);

    const notes = [{ folder: "Notizen" }, { folder: "tagebuch" }];
    expect(filterResult("notes", notes, policy).result).toHaveLength(1);

    const hits = { results: [{ source: "notes", folder: "Tagebuch" }, { source: "mail", ref: "x/Privat/9" }, { source: "notes", folder: "Ideen" }] };
    expect(filterResult("search", hits, policy).result.results).toEqual([{ source: "notes", folder: "Ideen" }]);

    const files = { results: ["/Users/test/Finanzen/a.pdf", "/Users/test/Dokumente/b.pdf"] };
    expect(filterResult("files", files, policy).result.results).toEqual(["/Users/test/Dokumente/b.pdf"]);

    const contacts = [{ name: "Max Muster" }, { name: "Erika Beispiel" }];
    expect(filterResult("contacts", contacts, policy).result).toEqual([{ name: "Erika Beispiel" }]);
    // Gleicher Name in einem anderen Bereich bleibt unberührt.
    expect(filterResult("calendar", contacts, policy).result).toHaveLength(2);
  });

  it("wirft, wenn das Ergebnis selbst ausgeschlossen ist", () => {
    expect(() => filterResult("notes", { id: "x", folder: "Tagebuch", body: "…" }, policy)).toThrow(/Privat ausgeschlossen/);
  });

  it("sperrt private Ordner in der Pfad-Sandbox", async () => {
    const secret = path.join(dir, "Finanzen");
    fs.mkdirSync(secret);
    fs.writeFileSync(path.join(secret, "steuer.txt"), "geheim");
    writePolicy({ exclude: { paths: [fs.realpathSync(secret)] } });
    const events: ToolEvent[] = [];
    setEventSink({ send: (e) => events.push(e) });
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_POLICY_FILE: policyFile });
    const res = await client.callTool({ name: "file_read", arguments: { path: path.join(secret, "steuer.txt") } });
    expect(res.isError).toBe(true);
    expect(text(res)).not.toContain("geheim\n");
    expect(events[0]).toMatchObject({ status: "error", error: "private" });
  });

  it("nennt private Ordner nicht einmal in Ordnerlisten", async () => {
    fs.mkdirSync(path.join(dir, "Geheim"));
    fs.mkdirSync(path.join(dir, "Offen"));
    writePolicy({ exclude: { paths: [path.join(fs.realpathSync(dir), "Geheim")] } });
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_POLICY_FILE: policyFile });
    const res = await client.callTool({ name: "file_list", arguments: { path: dir } });
    expect(text(res)).toContain("Offen");
    expect(text(res)).not.toContain("Geheim");
  });

  it("blockiert Änderungen an privaten Notizen und Kontakten über ihre ID", async () => {
    const lookups: string[] = [];
    setTargetLookup(async (module, id) => {
      lookups.push(`${module}:${id}`);
      if (module === "notes") return { id, name: "x", folder: id === "geheim" ? "Tagebuch" : "Notizen" };
      return { id, name: id === "k1" ? "Max Muster" : "Erika Beispiel" };
    });
    await expect(checkTarget("notes", "destructive", { id: "geheim" }, policy)).rejects.toThrow(/Diese Notiz/);
    await expect(checkTarget("notes", "write", { id: "offen" }, policy)).resolves.toBeUndefined();
    await expect(checkTarget("contacts", "write", { id: "k1" }, policy)).rejects.toThrow(/Diesen Kontakt/);
    await expect(checkTarget("contacts", "write", { contact_id: "k1", group: "g" }, policy)).rejects.toThrow(/Diesen Kontakt/);
    // Lesende Tools und Bereiche ohne Ausschluss schlagen nichts nach.
    const n = lookups.length;
    await checkTarget("notes", "read", { id: "geheim" }, policy);
    await checkTarget("notes", "destructive", { id: "geheim" }, { exclude: { mail_folders: ["x"] } });
    expect(lookups.length).toBe(n);
  });

  it("bricht einen schreibenden Aufruf auf eine private Notiz vor dem Ausführen ab", async () => {
    writePolicy({ exclude: { note_folders: ["Tagebuch"] } });
    const events: ToolEvent[] = [];
    setEventSink({ send: (e) => events.push(e) });
    const client = await connect({ MAC_MCP_MODULES: "notes", MAC_MCP_POLICY_FILE: policyFile });
    setTargetLookup(async (_m, id) => ({ id, folder: "Tagebuch" }));
    const res = await client.callTool({ name: "delete_note", arguments: { id: "x-coredata://abc", preview: true } });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain("Privat ausgeschlossen");
    expect(events[0]).toMatchObject({ tool: "delete_note", error: "private" });
  });
});
