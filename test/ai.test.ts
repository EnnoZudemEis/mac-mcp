import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, describe, expect, it } from "vitest";
import { configurePolicy } from "../src/lib/policy.js";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const names = async (env: NodeJS.ProcessEnv) => (await (await connect(env)).listTools()).tools.map((t) => t.name);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-ai-"));
afterAll(() => {
  configurePolicy({});
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("Apple Intelligence", () => {
  it("bietet die Tools nur an, wenn die App sie als verfügbar meldet oder der Bereich genannt ist", async () => {
    expect((await names({})).some((n) => n.startsWith("ai_"))).toBe(false);
    expect(await names({ MAC_MCP_AI: "1" })).toContain("ai_summarize");
    expect(await names({ MAC_MCP_MODULES: "ai" })).toEqual(expect.arrayContaining(["ai_status", "ai_summarize", "ai_classify"]));
  });

  it("verlangt eine Quelle und beachtet den Privatmodus bei Mails", async () => {
    const policy = path.join(dir, "policy.json");
    fs.writeFileSync(policy, JSON.stringify({ exclude: { mail_folders: ["Privat"] } }));
    const client = await connect({ MAC_MCP_MODULES: "ai", MAC_MCP_POLICY_FILE: policy });
    const none = await client.callTool({ name: "ai_summarize", arguments: {} });
    expect((none.content as { text: string }[])[0].text).toMatch(/Eine Quelle angeben/);
    const priv = await client.callTool({ name: "ai_summarize", arguments: { mail_ref: "iCloud/Privat/42" } });
    expect(priv.isError).toBe(true);
    expect((priv.content as { text: string }[])[0].text).toMatch(/Privat ausgeschlossen/);
    const outside = await client.callTool({ name: "ai_summarize", arguments: { file: "/etc/hosts" } });
    expect(outside.isError).toBe(true); // außerhalb der Pfad-Sandbox (Standard: Home)
  });
});
