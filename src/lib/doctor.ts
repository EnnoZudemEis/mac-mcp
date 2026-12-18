import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import net from "node:net";
import path from "node:path";
import { auditPath } from "./audit.js";
import { HELPER_PATH, runHelper } from "./helper.js";
import { JXA_DIR } from "./jxa.js";
import { allowedRoots } from "./paths.js";
import { ALTERNATIVE, type OAuthService } from "./oauth.js";
import { DEFAULT_LIMITS } from "./ratelimit.js";
import type { ToolContext } from "./tool.js";
import { VERSION } from "../version.js";

/** Welche Tools hängen an welcher Freigabe, und wo wird sie erteilt. */
const PERMISSIONS: Record<string, { label: string; tools: string; where: string }> = {
  calendar: { label: "Kalender", tools: "list_calendar_events, find_free_time, create_calendar_event …", where: "Datenschutz & Sicherheit › Kalender › Mac MCP: Voller Zugriff" },
  reminders: { label: "Erinnerungen", tools: "list_reminders, create_reminder …", where: "Datenschutz & Sicherheit › Erinnerungen › Mac MCP" },
  contacts: { label: "Kontakte", tools: "search_contacts, Empfänger-Auflösung, Namen in iMessage", where: "Datenschutz & Sicherheit › Kontakte › Mac MCP" },
  photos: { label: "Fotos", tools: "search_photos, get_photo, export_photo", where: "Datenschutz & Sicherheit › Fotos › Mac MCP: Voller Zugriff" },
  speech_recognition: { label: "Spracherkennung", tools: "transcribe_voice_memo, transcribe_audio", where: "Datenschutz & Sicherheit › Spracherkennung › Mac MCP" },
  full_disk_access: { label: "Festplattenvollzugriff", tools: "iMessage lesen, list_calls, safari_history/bookmarks/reading_list, list_voice_memos, Fokus in get_system_status, bear_search/bear_read", where: "Datenschutz & Sicherheit › Festplattenvollzugriff › Mac MCP, danach Mac MCP neu starten" },
  accessibility: { label: "Bedienungshilfen", tools: "window_focus, window_set_frame", where: "Datenschutz & Sicherheit › Bedienungshilfen › Mac MCP" },
  screen_recording: { label: "Bildschirmaufnahme", tools: "screenshot_capture, list_windows (Fenstertitel)", where: "Datenschutz & Sicherheit › Bildschirm- & Systemaudioaufnahme › Mac MCP" },
};

/** Apps anderer Hersteller, die einzelne Bereiche brauchen (Bundle-IDs, Suche über Spotlight). */
const THIRD_PARTY_APPS: { module: string; name: string; ids: string[] }[] = [
  { module: "things", name: "Things 3", ids: ["com.culturedcode.ThingsMac"] },
  { module: "omnifocus", name: "OmniFocus", ids: ["com.omnigroup.OmniFocus4", "com.omnigroup.OmniFocus3"] },
  { module: "bear", name: "Bear", ids: ["net.shinyfrog.bear"] },
  { module: "outlook", name: "Microsoft Outlook", ids: ["com.microsoft.Outlook"] },
  { module: "obsidian", name: "Obsidian", ids: ["md.obsidian"] },
  { module: "thunderbird", name: "Thunderbird", ids: ["org.mozilla.thunderbird"] },
];

const execFileP = promisify(execFile);

/** Welche Drittanbieter-Apps sind installiert? Nur für geladene Bereiche. */
async function thirdPartyApps(modules?: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    THIRD_PARTY_APPS.filter((a) => !modules || modules.includes(a.module)).map(async (a) => {
      const query = a.ids.map((id) => `kMDItemCFBundleIdentifier == '${id}'`).join(" || ");
      try {
        const { stdout } = await execFileP("mdfind", [query], { timeout: 5000 });
        out[a.name] = stdout.trim() ? "installiert" : "nicht installiert";
      } catch {
        out[a.name] = "unbekannt";
      }
    }),
  );
  return out;
}

function socketReachable(p: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection(p);
    const done = (ok: boolean) => { s.destroy(); resolve(ok); };
    s.on("connect", () => done(true));
    s.on("error", () => done(false));
    setTimeout(() => done(false), 1000);
  });
}

/** Zustand von Server und Freigaben, mit konkreten Hinweisen für fehlende Freigaben. */
export async function diagnose(ctx: ToolContext): Promise<Record<string, unknown>> {
  const problems: string[] = [];
  let permissions: Record<string, unknown> | null = null;
  try {
    permissions = await runHelper<Record<string, unknown>>("system.permissions", {}, 15_000);
  } catch (e) {
    problems.push(`Freigaben konnten nicht geprüft werden: ${(e as Error).message}`);
  }
  if (permissions) {
    for (const [key, info] of Object.entries(PERMISSIONS)) {
      const state = String(permissions[key] ?? "");
      if (state && state !== "erteilt") problems.push(`${info.label}: ${state}. Betrifft ${info.tools}. Erteilen: Systemeinstellungen › ${info.where}.`);
    }
    for (const [app, state] of Object.entries((permissions.automation ?? {}) as Record<string, string>)) {
      if (state === "verweigert") {
        problems.push(`Automation für ${app}: verweigert. Erteilen: Systemeinstellungen › Datenschutz & Sicherheit › Automation › Mac MCP › ${app}.`);
      }
    }
  }
  const confirm = ctx.confirmSocket ? await socketReachable(ctx.confirmSocket) : null;
  if (ctx.confirmSocket && !confirm) problems.push("Die Mac-MCP-App antwortet nicht auf Bestätigungsanfragen; Senden und Löschen werden deshalb abgelehnt.");
  const files = {
    helper: fs.existsSync(HELPER_PATH),
    jxa: fs.existsSync(path.join(JXA_DIR, "mail.js")),
  };
  if (!files.helper) problems.push(`Helfer fehlt: ${HELPER_PATH}`);
  if (!files.jxa) problems.push(`JXA-Skripte fehlen: ${JXA_DIR}`);
  return {
    version: VERSION,
    node: process.version,
    status: problems.length ? "Probleme gefunden" : "alles in Ordnung",
    problems,
    configuration: {
      modules: ctx.modules ?? "alle",
      read_only: ctx.readonly,
      read_only_modules: ctx.readonlyModules ?? [],
      write_calendars: process.env.MAC_MCP_WRITE_CALENDARS ? "eingeschränkt" : "alle",
      write_reminder_lists: process.env.MAC_MCP_WRITE_REMINDER_LISTS ? "eingeschränkt" : "alle",
      confirmation_dialog: ctx.confirmSocket ? (confirm ? "aktiv (App erreichbar)" : "App nicht erreichbar") : "aus (Entwicklungsmodus)",
      rate_limits: {
        write: process.env.MAC_MCP_RATE_LIMIT_WRITE ?? `${DEFAULT_LIMITS.write} (Anzahl/Minuten)`,
        destructive: process.env.MAC_MCP_RATE_LIMIT_DESTRUCTIVE ?? `${DEFAULT_LIMITS.destructive} (Anzahl/Minuten)`,
      },
      file_roots: allowedRoots(),
      audit_log: auditPath(),
    },
    permissions,
    apps: await thirdPartyApps(ctx.modules),
    cloud: {
      connected: (process.env.MAC_MCP_CONNECTED ?? "").split(",").filter(Boolean),
      token_services: ["todoist", "notion"].filter((s) => process.env[`MAC_MCP_${s.toUpperCase()}_TOKEN`]),
      note: "Cloud-Apps sind noch nicht von Microsoft/Google geprüft (Warnhinweis bei der Anmeldung, Google: Ablauf nach 7 Tagen).",
      alternatives: Object.fromEntries((Object.keys(ALTERNATIVE) as OAuthService[]).map((k) => [k, ALTERNATIVE[k]])),
    },
    files,
  };
}
