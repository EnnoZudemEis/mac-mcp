import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

describe("server", () => {
  it("registers all modules", async () => {
    const client = await connect({});
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of ["list_emails", "list_reminders", "create_note", "list_calendar_events", "search_contacts", "file_read", "get_datetime"]) {
      expect(names).toContain(n);
    }
  });

  it("hides write tools in read-only mode", async () => {
    const client = await connect({ MAC_MCP_READONLY: "1" });
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name)).not.toContain("send_email");
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("limits modules via MAC_MCP_MODULES", async () => {
    const client = await connect({ MAC_MCP_MODULES: "system" });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_datetime");
    expect(names).not.toContain("list_emails");
  });

  it("get_datetime returns structured data", async () => {
    const client = await connect({ MAC_MCP_MODULES: "system" });
    const res = await client.callTool({ name: "get_datetime", arguments: {} });
    const data = JSON.parse((res.content as { text: string }[])[0].text);
    expect(data.timezone).toBeTruthy();
    expect(data.local).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("returns tool errors as isError instead of crashing", async () => {
    const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: "/nonexistent-root" });
    const res = await client.callTool({ name: "file_read", arguments: { path: "/etc/hosts" } });
    expect(res.isError).toBe(true);
  });

  it("bietet Prompts passend zu den geladenen Modulen", async () => {
    const all = (await (await connect({})).listPrompts()).prompts.map((p) => p.name);
    expect(all).toEqual(expect.arrayContaining(["morning_briefing", "triage_inbox", "schedule_meeting", "summarize_thread", "weekly_review"]));
    const mailOnly = (await (await connect({ MAC_MCP_MODULES: "mail" })).listPrompts()).prompts.map((p) => p.name);
    expect(mailOnly.sort()).toEqual(["summarize_thread", "triage_inbox"]);
  });

  it("füllt Prompt-Argumente ein und enthält die Schutzregel", async () => {
    const client = await connect({});
    const r = await client.getPrompt({ name: "schedule_meeting", arguments: { person: "Anna Beispiel", duration_minutes: "30" } });
    const text = (r.messages[0].content as { text: string }).text;
    expect(text).toContain("Anna Beispiel");
    expect(text).toContain("30 Minuten");
    expect(text).toContain("find_free_time");
    expect(text).toMatch(/ohne meine ausdrückliche Bestätigung/);
  });

  it("stellt Resources bereit", async () => {
    const client = await connect({ MAC_MCP_MODULES: "system" });
    const uris = (await client.listResources()).resources.map((r) => r.uri);
    expect(uris).toEqual(["mac://audit-log"]);
    const r = await client.readResource({ uri: "mac://audit-log" });
    expect(Array.isArray(JSON.parse((r.contents[0] as { text: string }).text))).toBe(true);
    const full = (await (await connect({})).listResources()).resources.map((r) => r.uri);
    expect(full).toContain("mac://today");
  });
});
