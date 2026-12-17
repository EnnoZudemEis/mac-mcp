import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const json = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content)[0].text);

describe("Diagnose", () => {
  it("meldet Konfiguration und Probleme, auch ohne Helfer", async () => {
    const client = await connect({ MAC_MCP_MODULES: "system,mail", MAC_MCP_READONLY_MODULES: "mail" });
    const r = json(await client.callTool({ name: "mac_mcp_doctor", arguments: {} }));
    expect(r.configuration).toMatchObject({ modules: ["system", "mail"], read_only: false, read_only_modules: ["mail"] });
    expect(Array.isArray(r.problems)).toBe(true);
    expect(r.status).toMatch(/Probleme|Ordnung/);
  });
});
