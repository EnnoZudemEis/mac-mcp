#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startHttpServer } from "./http.js";
import { createServer } from "./server.js";

const httpPort = Number(process.env.MAC_MCP_HTTP_PORT);
if (httpPort) {
  // HTTP-Modus (localhost, Bearer-Token). Die App startet ihn, wenn „HTTP-Zugang“ eingeschaltet ist.
  try {
    await startHttpServer(httpPort, process.env.MAC_MCP_HTTP_TOKEN ?? "");
    process.stderr.write(`Mac MCP: HTTP auf http://127.0.0.1:${httpPort}/mcp\n`);
  } catch (e) {
    process.stderr.write(`Mac MCP: HTTP-Start fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
} else {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
