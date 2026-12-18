import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Zeiterfassung des Desktop-Widgets „Die Partner - Cockpit“ über dessen Kommandozeile:
 * `cockpit-time <befehl> '<json>'` → eine Zeile JSON `{ ok, error?, rev, status, … }`.
 * Das JSON ist genau ein argv-Argument (keine Shell, kein Einsetzen in Skriptcode).
 * Exit-Code 2 = Cockpit nicht installiert (die Meldung steht trotzdem als JSON auf stdout).
 */

export const COCKPIT_NOT_INSTALLED = "Die Partner - Cockpit ist nicht installiert – App ‚Die Partner - Cockpit‘ einmal starten.";

/** Pfad der CLI (MAC_MCP_COCKPIT_CLI überschreibt, z. B. für Tests). */
export function cockpitCli(env: NodeJS.ProcessEnv = process.env): string {
  return env.MAC_MCP_COCKPIT_CLI || path.join(os.homedir(), "Library/Application Support/Die Partner - Cockpit/bin/cockpit-time");
}

/** Liegt die CLI auf diesem Mac? Nur dann bietet der Server das Modul an. */
export function cockpitInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    fs.accessSync(cockpitCli(env), fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** snake_case-Schlüssel → camelCase, undefined weglassen (troi_project → troiProject). */
export function toCamel(a: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined) continue;
    out[k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  return out;
}

type R = Record<string, unknown>;

export function runCockpit<T = R>(cmd: string, args: R = {}, timeout = 15_000): Promise<T> {
  const cli = cockpitCli();
  return new Promise((resolve, reject) => {
    execFile(cli, [cmd, JSON.stringify(args)], { timeout, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      const e = err as { code?: unknown; killed?: boolean; message?: string } | null;
      if (e && (e.code === "ENOENT" || e.code === "EACCES" || e.code === 2)) return reject(new Error(COCKPIT_NOT_INSTALLED));
      if (e?.killed) return reject(new Error(`Die Cockpit-Zeiterfassung hat nicht innerhalb von ${timeout / 1000} s geantwortet. Bitte erneut versuchen.`));
      let data: R;
      try {
        const line = String(stdout).trim().split("\n").pop() ?? "";
        data = JSON.parse(line) as R;
      } catch {
        const detail = String(stderr || e?.message || stdout).trim().slice(0, 300);
        return reject(new Error(`Unerwartete Antwort der Cockpit-CLI${detail ? `: ${detail}` : ""}. Ist „Die Partner - Cockpit“ aktuell?`));
      }
      if (data.ok !== true) return reject(new Error(String(data.error || "Die Cockpit-Zeiterfassung meldet einen unbekannten Fehler.")));
      const { ok: _ok, rev: _rev, now: _now, ...rest } = data;
      resolve(rest as T);
    });
  });
}
