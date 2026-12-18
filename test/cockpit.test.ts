import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cockpitInstalled, runCockpit, toCamel } from "../src/lib/cockpit.js";
import { undoFor } from "../src/lib/undo.js";
import { createServer } from "../src/server.js";
import { limitProjects, withOverlapNote } from "../src/tools/cockpit.js";

/**
 * Fake-CLI: protokolliert Argumentanzahl und Argumente (je eine Datei pro Aufruf),
 * antwortet mit $DIR/<befehl>.json und beendet sich mit dem Code aus $DIR/exit (falls vorhanden).
 */
const FAKE = `#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
n=$(ls "$DIR"/calls 2>/dev/null | wc -l | tr -d ' ')
{ echo "$#"; for a in "$@"; do printf '%s\\n' "$a"; done; } > "$DIR/calls/$n"
if [ -f "$DIR/$1.json" ]; then cat "$DIR/$1.json"; else echo '{"ok":true,"rev":1,"status":{"running":null}}'; fi
if [ -f "$DIR/exit" ]; then exit "$(cat "$DIR/exit")"; fi
exit 0
`;

let dir: string;
let cli: string;
const saved = process.env.MAC_MCP_COCKPIT_CLI;

function reply(cmd: string, body: unknown) {
  fs.writeFileSync(path.join(dir, `${cmd}.json`), typeof body === "string" ? body : JSON.stringify(body));
}
function calls(): { argc: number; args: string[] }[] {
  const d = path.join(dir, "calls");
  return fs.readdirSync(d).sort((a, b) => Number(a) - Number(b)).map((f) => {
    const [argc, ...args] = fs.readFileSync(path.join(d, f), "utf8").replace(/\n$/, "").split("\n");
    return { argc: Number(argc), args };
  });
}
const last = () => calls().at(-1)!;

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text);

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-cockpit-"));
  cli = path.join(dir, "cockpit-time");
  fs.writeFileSync(cli, FAKE, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, "calls"));
  process.env.MAC_MCP_COCKPIT_CLI = cli;
});
afterEach(() => {
  for (const f of fs.readdirSync(dir)) if (f !== "cockpit-time") fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "calls"));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  if (saved === undefined) delete process.env.MAC_MCP_COCKPIT_CLI;
  else process.env.MAC_MCP_COCKPIT_CLI = saved;
});

describe("Cockpit-Zeiterfassung", () => {
  it("übergibt Befehl und genau ein JSON-Argument in camelCase", async () => {
    reply("createProject", { ok: true, rev: 3, created: { project: "Web" } });
    const r = await runCockpit("createProject", toCamel({ project: `Web "site" $(rm -rf ~) 'x'`, troi_project: "T-1", customer: undefined }));
    expect(r).toEqual({ created: { project: "Web" } }); // ok/rev entfernt
    const c = last();
    expect(c.argc).toBe(2);
    expect(c.args[0]).toBe("createProject");
    expect(JSON.parse(c.args[1])).toEqual({ project: `Web "site" $(rm -rf ~) 'x'`, troiProject: "T-1" });
  });

  it("meldet ok:false mit dem Text der CLI", async () => {
    reply("startByName", { ok: false, error: "Projekt „Web“ ist mehrdeutig: Website, Webshop", rev: 1 });
    await expect(runCockpit("startByName", { project: "Web" })).rejects.toThrow(/mehrdeutig: Website, Webshop/);
  });

  it("meldet Exit-Code 2 und fehlende CLI als „nicht installiert“", async () => {
    reply("status", { ok: false, error: "Cockpit nicht gefunden" });
    fs.writeFileSync(path.join(dir, "exit"), "2");
    await expect(runCockpit("status")).rejects.toThrow(/nicht installiert.*einmal starten/);
    process.env.MAC_MCP_COCKPIT_CLI = path.join(dir, "fehlt");
    try {
      await expect(runCockpit("status")).rejects.toThrow(/nicht installiert/);
    } finally {
      process.env.MAC_MCP_COCKPIT_CLI = cli;
    }
  });

  it("meldet unverständliche Antworten verständlich", async () => {
    reply("status", "kein json");
    await expect(runCockpit("status")).rejects.toThrow(/Unerwartete Antwort der Cockpit-CLI/);
  });

  it("registriert die Tools mit passender Art", async () => {
    const client = await connect({ MAC_MCP_MODULES: "cockpit", MAC_MCP_COCKPIT_CLI: cli });
    const { tools } = await client.listTools();
    const kind = (n: string) => {
      const t = tools.find((x) => x.name === n);
      return t?.annotations?.destructiveHint ? "destructive" : t?.annotations?.readOnlyHint ? "read" : t ? "write" : "fehlt";
    };
    for (const n of ["cockpit_time_status", "cockpit_list_projects", "cockpit_time_report"]) expect(kind(n)).toBe("read");
    for (const n of ["cockpit_time_start", "cockpit_time_stop", "cockpit_time_comment", "cockpit_create_project", "cockpit_create_task", "cockpit_add_entry"]) {
      expect(kind(n)).toBe("write");
    }
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toContain("track_time_for_task");
  });

  it("blendet mit MAC_MCP_READONLY=1 die schreibenden Tools aus", async () => {
    const client = await connect({ MAC_MCP_MODULES: "cockpit", MAC_MCP_COCKPIT_CLI: cli, MAC_MCP_READONLY: "1" });
    const names = (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("cockpit_")).sort();
    expect(names).toEqual(["cockpit_list_projects", "cockpit_time_report", "cockpit_time_status"]);
  });

  it("bietet ohne CLI weder Tools noch Prompt an, auch nicht auf ausdrücklichen Wunsch", async () => {
    const missing = path.join(dir, "fehlt");
    expect(cockpitInstalled({ MAC_MCP_COCKPIT_CLI: missing })).toBe(false);
    expect(cockpitInstalled({ MAC_MCP_COCKPIT_CLI: cli })).toBe(true);
    for (const env of [{ MAC_MCP_COCKPIT_CLI: missing }, { MAC_MCP_COCKPIT_CLI: missing, MAC_MCP_MODULES: "cockpit,system" }]) {
      const client = await connect(env);
      expect((await client.listTools()).tools.some((t) => t.name.startsWith("cockpit_"))).toBe(false);
      // Ohne registrierte Prompts kennt der Server die Methode gar nicht – auch das heißt: kein Cockpit-Prompt.
      const prompts = await client.listPrompts().then((r) => r.prompts, () => []);
      expect(prompts.some((p) => p.name === "track_time_for_task")).toBe(false);
    }
  });

  it("startet per Tool mit create:false als Standard", async () => {
    reply("startByName", { ok: true, rev: 2, status: { running: { project: "Website", task: "Konzeption" } }, createdProject: false, createdTask: false });
    const client = await connect({ MAC_MCP_MODULES: "cockpit", MAC_MCP_COCKPIT_CLI: cli });
    const r = await client.callTool({ name: "cockpit_time_start", arguments: { project: "Website", task: "Konzeption" } });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(last().args[1])).toEqual({ project: "Website", task: "Konzeption", create: false });
  });

  it("hebt Überschneidungen beim Nachtragen hervor", async () => {
    reply("addEntryByName", {
      ok: true, rev: 5, entry: { id: "e1", project: "Website", task: "Konzeption", minutes: 60 },
      overlaps: [{ start: "2026-12-18T09:30", end: "2026-12-18T10:15", label: "Intern › Meeting" }],
    });
    const client = await connect({ MAC_MCP_MODULES: "cockpit", MAC_MCP_COCKPIT_CLI: cli });
    const r = await client.callTool({
      name: "cockpit_add_entry",
      arguments: { project: "Website", task: "Konzeption", start: "2026-12-18T09:00", end: "2026-12-18T10:00" },
    });
    expect(text(r)).toMatch(/Achtung: Der Eintrag überschneidet sich.*Intern › Meeting/);
    expect(withOverlapNote({ overlaps: [] })).toEqual({ overlaps: [] });
    const bad = await client.callTool({ name: "cockpit_add_entry", arguments: { project: "W", start: "18.12.2026 9:00", end: "2026-12-18T10:00" } });
    expect(bad.isError).toBe(true);
  });

  it("kürzt die Projektliste und filtert nach Kunde", () => {
    const data = {
      customers: [
        { name: "Acme", projects: [{ name: "A1" }, { name: "A2" }, { name: "A3" }] },
        { name: "Beta", projects: [{ name: "B1" }] },
      ],
    };
    const r = limitProjects(data, 2) as { customers: { projects: unknown[] }[]; truncated?: boolean; total_projects: number };
    expect(r.truncated).toBe(true);
    expect(r.total_projects).toBe(4);
    expect(r.customers.flatMap((c) => c.projects)).toHaveLength(2);
    expect(limitProjects(data, 100, "bet")).toEqual({ customers: [data.customers[1]], total_projects: 1 });
  });

  it("kennt die Umkehr von Nachtragen und Starten", () => {
    expect(undoFor("cockpit_add_entry", {}, { entry: { id: "e1", project: "Website", minutes: 60 } })).toMatchObject({
      action: "cockpit_delete_entry",
      data: { id: "e1" },
    });
    expect(undoFor("cockpit_add_entry", {}, {})).toBeUndefined();
    const u = undoFor("cockpit_time_start", { project: "Website", task: "Konzeption" }, {});
    expect(u?.action).toBe("cockpit_stop");
    expect(u?.label).toMatch(/nicht wiederhergestellt/);
  });
});
