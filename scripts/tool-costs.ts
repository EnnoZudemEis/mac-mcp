/**
 * Misst, wie viel Kontext die Tool-Definitionen je Bereich kosten (so, wie ein Client sie über tools/list sieht).
 * Ergebnis: build/server/tool-costs.json, die App zeigt es bei den Tool-Profilen an.
 * Wird von `npm run bundle` mit esbuild gebaut und ausgeführt.
 */
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

const MODULES = [
  "brief", "mail", "maps", "messages", "reminders", "notes", "obsidian", "things", "omnifocus", "bear", "outlook", "ai", "calendar", "contacts", "files", "office", "photos",
  "safari", "chrome", "firefox", "thunderbird", "screen", "search", "system", "voice", "weather", "cockpit",
  "todoist", "notion", "microsoft", "google", "slack",
];

/** Grobe Schätzung: JSON mit deutschem Text ≈ 3,5 Zeichen pro Token. */
const tokens = (chars: number) => Math.round(chars / 3.5);

async function measure(module: string) {
  const env: NodeJS.ProcessEnv = {
    MAC_MCP_MODULES: module,
    MAC_MCP_TODOIST_TOKEN: "x",
    MAC_MCP_NOTION_TOKEN: "x",
    MAC_MCP_CONNECTED: "microsoft,google,slack",
    MAC_MCP_COCKPIT_CLI: "/usr/bin/true", // nur Tool-Liste, keine Aufrufe
  };
  const server = createServer(env);
  const client = new Client({ name: "tool-costs", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  const chars = JSON.stringify(tools).length;
  await client.close();
  return { tools: tools.length, chars, tokens: tokens(chars) };
}

const out: Record<string, { tools: number; chars: number; tokens: number }> = {};
for (const m of MODULES) out[m] = await measure(m);
const target = process.argv[2] ?? "build/server/tool-costs.json";
fs.writeFileSync(target, `${JSON.stringify({ v: 1, modules: out }, null, 1)}\n`);
const total = Object.values(out).reduce((n, c) => n + c.tokens, 0);
process.stdout.write(`Tool-Kosten: ${Object.keys(out).length} Bereiche, zusammen ≈ ${total} Token → ${target}\n`);
