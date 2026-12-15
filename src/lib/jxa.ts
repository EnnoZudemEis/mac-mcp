import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localizeDates } from "./dates.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/**
 * Directory holding the JXA scripts: MAC_MCP_JXA_DIR (set by the app), else jxa/ next to the bundle (server.mjs),
 * else ../jxa (dist/lib → dist/jxa, src/lib → src/jxa).
 */
export const JXA_DIR =
  process.env.MAC_MCP_JXA_DIR ??
  (fs.existsSync(path.join(here, "jxa")) ? path.join(here, "jxa") : path.resolve(here, "..", "jxa"));

export class JxaError extends Error {
  constructor(message: string, public readonly code?: number) {
    super(message);
    this.name = "JxaError";
  }
}

const KNOWN_CODES: Record<number, string> = {
  [-1743]:
    "Automation-Berechtigung fehlt. Bitte in Systemeinstellungen › Datenschutz & Sicherheit › Automation dem aufrufenden Programm (Terminal/Claude) den Zugriff auf die App erlauben.",
  [-1728]: "Objekt nicht gefunden (falsche ID oder Name?).",
  [-1712]: "Zeitüberschreitung: Die App hat nicht rechtzeitig geantwortet.",
  [-600]: "Die App läuft nicht oder ist nicht erreichbar.",
};

/** Turn osascript stderr into a readable message. Exported for tests. */
export function mapOsascriptError(stderr: string): JxaError {
  const text = stderr.trim();
  const codeMatch = text.match(/\((-?\d+)\)\s*$/);
  const code = codeMatch ? Number(codeMatch[1]) : undefined;
  // "execution error: Error: <message> (-2700)" → "<message>"
  let msg = text
    .replace(/^.*?execution error:\s*/s, "")
    .replace(/^(Error:\s*)+/, "")
    .replace(/\s*\(-?\d+\)\s*$/, "")
    .trim();
  if (code !== undefined && KNOWN_CODES[code]) {
    msg = `${KNOWN_CODES[code]}${msg ? ` (Detail: ${msg})` : ""}`;
  }
  return new JxaError(msg || "Unbekannter osascript-Fehler", code);
}

/** Build the argv for osascript. Arguments travel as one JSON string, never spliced into script source. */
export function buildOsascriptArgs(module: string, action: string, args: unknown): string[] {
  if (!/^[a-z_]+$/.test(module)) throw new Error(`Ungültiger Modulname: ${module}`);
  return ["-l", "JavaScript", path.join(JXA_DIR, `${module}.js`), JSON.stringify({ action, args: args ?? {} })];
}

/**
 * Ergänzt Steuerfelder für die Skripte: `_launch` = App darf für lesende Aktionen gestartet werden
 * (MAC_MCP_AUTOLAUNCH=0 schaltet das ab). Exportiert für Tests.
 */
export function withControlArgs(args: unknown, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const base = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  return { ...base, _launch: env.MAC_MCP_AUTOLAUNCH !== "0" };
}

export function runJxa<T = unknown>(
  module: string,
  action: string,
  args: unknown = {},
  timeoutMs = 90_000,
): Promise<T> {
  const argv = buildOsascriptArgs(module, action, withControlArgs(args));
  return new Promise((resolve, reject) => {
    execFile(
      "osascript",
      argv,
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          if ((err as NodeJS.ErrnoException & { killed?: boolean }).killed) {
            return reject(new JxaError(`Zeitüberschreitung nach ${timeoutMs / 1000}s (${module}.${action}).`));
          }
          return reject(mapOsascriptError(stderr || err.message));
        }
        const out = stdout.trim();
        if (!out) return resolve(null as T);
        try {
          resolve(localizeDates(JSON.parse(out)) as T);
        } catch {
          resolve(out as T);
        }
      },
    );
  });
}
