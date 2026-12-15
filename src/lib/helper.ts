import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const HELPER_PATH = process.env.MAC_MCP_HELPER ?? path.resolve(here, "..", "bin", "mac-mcp-helper");

/** Parse the helper's stderr ({"error": "..."}) into a message. Exported for tests. */
export function parseHelperError(stderr: string, fallback: string): string {
  try {
    const parsed = JSON.parse(stderr);
    if (parsed && typeof parsed.error === "string") return parsed.error;
  } catch {
    /* not JSON */
  }
  return stderr.trim() || fallback;
}

/** Run the native EventKit helper: mac-mcp-helper <area.action> '<json>'. */
export function runHelper<T = unknown>(action: string, args: unknown = {}, timeoutMs = 30_000): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      HELPER_PATH,
      [action, JSON.stringify(args ?? {})],
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") {
            return reject(new Error(`Helfer nicht gefunden (${HELPER_PATH}). Bitte "npm run build" ausführen.`));
          }
          return reject(new Error(parseHelperError(stderr, err.message)));
        }
        try {
          resolve(JSON.parse(stdout) as T);
        } catch {
          reject(new Error(`Unerwartete Ausgabe des Helfers: ${stdout.slice(0, 200)}`));
        }
      },
    );
  });
}
