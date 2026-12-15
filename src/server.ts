import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "./lib/tool.js";
import { VERSION } from "./version.js";
import { registerCalendar } from "./tools/calendar.js";
import { registerContacts } from "./tools/contacts.js";
import { registerFiles } from "./tools/files.js";
import { registerMail } from "./tools/mail.js";
import { registerNotes } from "./tools/notes.js";
import { registerReminders } from "./tools/reminders.js";
import { registerSystem } from "./tools/system.js";

const MODULES = {
  mail: registerMail,
  reminders: registerReminders,
  notes: registerNotes,
  calendar: registerCalendar,
  contacts: registerContacts,
  files: registerFiles,
  system: registerSystem,
} as const;

export function createServer(env: NodeJS.ProcessEnv = process.env): McpServer {
  const server = new McpServer(
    { name: "mac-mcp", version: VERSION },
    {
      instructions:
        "Zugriff auf Apple Mail, Erinnerungen, Notizen, Kalender, Kontakte, Dateien, Kurzbefehle und Musik dieses Macs. " +
        "Für relative Zeitangaben ('heute', 'morgen') zuerst get_datetime aufrufen. " +
        "Mails nur nach ausdrücklicher Bestätigung senden; sonst create_draft verwenden.",
    },
  );
  const ctx: ToolContext = { server, readonly: env.MAC_MCP_READONLY === "1" };
  const enabled = env.MAC_MCP_MODULES?.split(",").map((s) => s.trim()).filter(Boolean);
  for (const [name, register] of Object.entries(MODULES)) {
    if (!enabled || enabled.includes(name)) register(ctx);
  }
  return server;
}
