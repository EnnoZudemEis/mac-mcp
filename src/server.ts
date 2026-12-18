import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { configureRoots } from "./lib/paths.js";
import { configurePolicy, setTargetLookup } from "./lib/policy.js";
import { runJxa } from "./lib/jxa.js";
import { DEFAULT_LIMITS, parseLimit, RateLimiter } from "./lib/ratelimit.js";
import type { ToolContext } from "./lib/tool.js";
import { registerPrompts, registerResources } from "./prompts.js";
import { VERSION } from "./version.js";
import { registerBrief } from "./tools/brief.js";
import { registerChrome } from "./tools/chrome.js";
import { registerCalendar } from "./tools/calendar.js";
import { socketTokenSource, setTokenSource } from "./lib/oauth.js";
import { registerNotion, registerTodoist } from "./tools/cloud.js";
import { registerGoogle } from "./tools/google.js";
import { registerMicrosoft } from "./tools/m365.js";
import { registerSlack } from "./tools/slack.js";
import { registerContacts } from "./tools/contacts.js";
import { registerFiles } from "./tools/files.js";
import { registerFirefox } from "./tools/firefox.js";
import { registerMail } from "./tools/mail.js";
import { registerMaps } from "./tools/maps.js";
import { registerMessages } from "./tools/messages.js";
import { registerNotes } from "./tools/notes.js";
import { registerObsidian } from "./tools/obsidian.js";
import { registerThings } from "./tools/things.js";
import { registerOmniFocus } from "./tools/omnifocus.js";
import { registerBear } from "./tools/bear.js";
import { registerOutlook } from "./tools/outlook.js";
import { registerAi } from "./tools/ai.js";
import { registerOffice } from "./tools/office.js";
import { registerPhotos } from "./tools/photos.js";
import { registerReminders } from "./tools/reminders.js";
import { registerSafari } from "./tools/safari.js";
import { registerScreen } from "./tools/screen.js";
import { registerSearch } from "./tools/search.js";
import { registerSystem } from "./tools/system.js";
import { registerThunderbird } from "./tools/thunderbird.js";
import { registerVoice } from "./tools/voice.js";
import { registerWeather } from "./tools/weather.js";
import { registerCockpit } from "./tools/cockpit.js";
import { cockpitInstalled } from "./lib/cockpit.js";

const MODULES = {
  brief: registerBrief,
  mail: registerMail,
  maps: registerMaps,
  messages: registerMessages,
  reminders: registerReminders,
  notes: registerNotes,
  obsidian: registerObsidian,
  things: registerThings,
  omnifocus: registerOmniFocus,
  bear: registerBear,
  outlook: registerOutlook,
  ai: registerAi,
  calendar: registerCalendar,
  contacts: registerContacts,
  files: registerFiles,
  office: registerOffice,
  photos: registerPhotos,
  safari: registerSafari,
  chrome: registerChrome,
  firefox: registerFirefox,
  thunderbird: registerThunderbird,
  screen: registerScreen,
  search: registerSearch,
  system: registerSystem,
  voice: registerVoice,
  weather: registerWeather,
  cockpit: registerCockpit,
} as const;

/** Bereiche, die nur geladen werden, wenn MAC_MCP_MODULES sie ausdrücklich nennt (Dienste außerhalb von Apple). */
export const DEFAULT_OFF = new Set(["weather"]);

/**
 * Bereiche für Apps anderer Hersteller: ohne ausdrückliche Nennung in MAC_MCP_MODULES nur geladen,
 * wenn die App installiert ist (sonst kosten ihre Tools Kontext, ohne zu funktionieren).
 */
const APP_PATHS: Record<string, string[]> = {
  things: ["Things3.app", "Setapp/Things.app"],
  omnifocus: ["OmniFocus.app", "OmniFocus 4.app", "OmniFocus 3.app", "Setapp/OmniFocus.app"],
  bear: ["Bear.app", "Setapp/Bear.app"],
  outlook: ["Microsoft Outlook.app"],
};

/** Ist die App eines Bereichs installiert (in /Applications oder ~/Applications)? Exportiert für Tests. */
export function appInstalled(module: string, roots = ["/Applications", path.join(os.homedir(), "Applications")]): boolean {
  const apps = APP_PATHS[module];
  if (!apps) return true;
  return roots.some((r) => apps.some((a) => fs.existsSync(path.join(r, a))));
}

const list = (v?: string) => v?.split(",").map((s) => s.trim()).filter(Boolean);

export function createServer(env: NodeJS.ProcessEnv = process.env): McpServer {
  const server = new McpServer(
    { name: "mac-mcp", version: VERSION },
    {
      instructions:
        "Zugriff auf Apple Mail, iMessage, Erinnerungen, Notizen, Kalender, Kontakte, Dateien (inkl. Word/Excel/PDF), " +
        "Fotos, Safari (Tabs, Verlauf, Lesezeichen, Leseliste), Sprachmemos (mit Transkription), Karten (Orte, Fahrzeiten), Screenshots, Kurzbefehle und Musik dieses Macs. " +
        "Für Überblicksfragen ('Was steht heute an?', 'Was habe ich verpasst?') zuerst daily_brief aufrufen. " +
        "Für relative Zeitangaben ('heute', 'morgen') get_datetime aufrufen. " +
        "Mails und Nachrichten nur nach ausdrücklicher Bestätigung senden; bei Mails sonst create_draft verwenden. " +
        "Dateien nie endgültig löschen, nur mit file_trash in den Papierkorb legen. " +
        "Für Terminvorschläge find_free_time verwenden, für Mail-Verläufe get_email_thread, für Suchen nach Bedeutung semantic_search. " +
        "Mailkonten (auch Gmail, Outlook) sind ohne Cloud-Anmeldung nutzbar, wenn sie in Apple Mail oder Thunderbird eingerichtet sind. " +
        "Destruktive Tools kennen preview: true (nur beschreiben, nichts ausführen); viele Änderungen lassen sich mit undo_action zurücknehmen.",
    },
  );
  configureRoots(env);
  configurePolicy(env);
  // Privatmodus: Ordner einer Notiz bzw. Name eines Kontakts vor schreibenden Aufrufen über die ID nachschlagen.
  setTargetLookup((module, id) =>
    module === "notes"
      ? runJxa<Record<string, unknown>>("notes", "read", { id, max_chars: 1 }, 30_000)
      : runJxa<Record<string, unknown>>("contacts", "get", { id }, 30_000),
  );
  const ctx: ToolContext = {
    server,
    readonly: env.MAC_MCP_READONLY === "1",
    confirmSocket: env.MAC_MCP_CONFIRM_SOCKET || undefined,
    readonlyModules: list(env.MAC_MCP_READONLY_MODULES),
    limits: {
      write: new RateLimiter(parseLimit(env.MAC_MCP_RATE_LIMIT_WRITE, DEFAULT_LIMITS.write), "Änderungen"),
      destructive: new RateLimiter(parseLimit(env.MAC_MCP_RATE_LIMIT_DESTRUCTIVE, DEFAULT_LIMITS.destructive), "Sende-, Lösch- und Überschreib-Aktionen"),
    },
  };
  const enabled = list(env.MAC_MCP_MODULES);
  ctx.modules = enabled;
  // Apple Intelligence nur, wenn die App sie als verfügbar meldet (MAC_MCP_AI=1) oder der Bereich ausdrücklich genannt ist.
  // Cockpit-Zeiterfassung (interne Agentur-App): nur, wenn ihre CLI auf dem Mac liegt, auch nicht auf ausdrücklichen Wunsch.
  const isEnabled = (name: string) =>
    (name !== "cockpit" || cockpitInstalled(env)) &&
    (enabled ? enabled.includes(name) : !DEFAULT_OFF.has(name) && appInstalled(name) && (name !== "ai" || env.MAC_MCP_AI === "1"));
  for (const [name, register] of Object.entries(MODULES)) {
    if (isEnabled(name)) register({ ...ctx, module: name });
  }
  // Cloud-Dienste nur mit Token (die App übergibt es aus dem Schlüsselbund).
  if (env.MAC_MCP_TODOIST_TOKEN && isEnabled("todoist")) registerTodoist({ ...ctx, module: "todoist" }, env.MAC_MCP_TODOIST_TOKEN);
  if (env.MAC_MCP_NOTION_TOKEN && isEnabled("notion")) registerNotion({ ...ctx, module: "notion" }, env.MAC_MCP_NOTION_TOKEN);
  // Dienste mit Browser-Anmeldung: Die App nennt die verbundenen (MAC_MCP_CONNECTED) und liefert Tokens über den Socket.
  const connected = list(env.MAC_MCP_CONNECTED) ?? [];
  if (env.MAC_MCP_TOKEN_SOCKET) setTokenSource(socketTokenSource(env.MAC_MCP_TOKEN_SOCKET));
  if (connected.includes("microsoft") && isEnabled("microsoft")) registerMicrosoft({ ...ctx, module: "microsoft" });
  if (connected.includes("google") && isEnabled("google")) registerGoogle({ ...ctx, module: "google" });
  if (connected.includes("slack") && isEnabled("slack")) registerSlack({ ...ctx, module: "slack" });
  registerPrompts(server, isEnabled);
  registerResources(server, isEnabled);
  return server;
}
