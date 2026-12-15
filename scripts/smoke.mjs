#!/usr/bin/env node
// Startet den gebauten Server über stdio und ruft lesende Tools auf.
// Aufruf: npm run smoke                       (Standard-Satz lesender Aufrufe gegen dist/index.js)
//         node scripts/smoke.mjs '[["list_reminders",{"limit":3}]]'
//         node scripts/smoke.mjs --bundle         (gegen build/server/server.mjs)
//         node scripts/smoke.mjs --bridge [pfad]  (über die installierte App, Standard /Applications/MacMCP.app)
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const today = new Date().toISOString().slice(0, 10);
const argv = process.argv.slice(2);
let command = process.execPath;
let args = [path.join(root, "dist/index.js")];
let env;
if (argv[0] === "--bundle") {
  argv.shift();
  args = [path.join(root, "build/server/server.mjs")];
  env = { ...process.env, MAC_MCP_HELPER: path.join(root, "dist/bin/mac-mcp-helper") };
} else if (argv[0] === "--bridge") {
  argv.shift();
  const app = argv[0] && !argv[0].startsWith("[") ? argv.shift() : "/Applications/MacMCP.app";
  command = path.join(app, "Contents/MacOS/mac-mcp-bridge");
  args = [];
}
const calls = argv[0]
  ? JSON.parse(argv[0])
  : [
      ["get_datetime", {}],
      ["list_reminder_lists", {}],
      ["list_reminders", { limit: 3 }],
      ["list_note_folders", {}],
      ["list_email_accounts", {}],
      ["list_emails", { limit: 3 }],
      ["list_calendars", {}],
      ["list_calendar_events", { start: today, end: today }],
      ["search_contacts", { query: "a", limit: 1 }],
      ["file_list", { path: "~", limit: 3 }],
      ["shortcuts_list", {}],
      ["music_now_playing", {}],
    ];

const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command, args, env }));
console.log(`Tools: ${(await client.listTools()).tools.length}`);
let failed = 0;
for (const [name, args] of calls) {
  const t0 = Date.now();
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) failed++;
  const text = r.content[0]?.text ?? "";
  console.log(`${r.isError ? "FEHLER" : "ok    "} ${name} (${Date.now() - t0} ms): ${text.replace(/\s+/g, " ").slice(0, 140)}`);
}
await client.close();
process.exit(failed ? 1 : 0);
