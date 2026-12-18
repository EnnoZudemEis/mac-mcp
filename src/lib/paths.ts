import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isPrivatePath, PRIVATE_PREFIX } from "./policy.js";

/** Paths below these (relative to $HOME) are never served, even inside an allowed root. */
const DENIED_RELATIVE = [".ssh", ".gnupg", ".aws", "Library/Keychains", "Library/Cookies"];

function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** Resolve symlinks of the longest existing prefix, keep the non-existing rest as is. */
function realpathLoose(p: string): string {
  let current = p;
  const rest: string[] = [];
  while (true) {
    try {
      const real = fs.realpathSync(current);
      return rest.length ? path.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return p;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** Von createServer(env) gesetzt; ohne Angabe gilt process.env. */
let configured: string | undefined;

/** Übernimmt MAC_MCP_ROOTS aus der Server-Konfiguration (fehlt sie dort, gilt process.env). */
export function configureRoots(env: NodeJS.ProcessEnv): void {
  configured = env.MAC_MCP_ROOTS ?? process.env.MAC_MCP_ROOTS;
}

export function allowedRoots(env?: NodeJS.ProcessEnv): string[] {
  const raw = (env ? env.MAC_MCP_ROOTS : (configured ?? process.env.MAC_MCP_ROOTS))?.trim();
  const roots = raw ? raw.split(":").filter(Boolean) : [os.homedir()];
  return roots.map((r) => realpathLoose(path.resolve(expandHome(r))));
}

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
}

/**
 * Resolve a user-supplied path and make sure it stays inside an allowed root
 * (after following symlinks) and outside the deny list. Throws otherwise.
 */
export function resolveAllowed(input: string, roots: string[] = allowedRoots()): string {
  if (!input || typeof input !== "string") throw new Error("Pfad fehlt.");
  const abs = realpathLoose(path.resolve(expandHome(input)));
  if (!roots.some((r) => isInside(abs, r))) {
    throw new Error(`Zugriff verweigert: ${abs} liegt außerhalb der erlaubten Verzeichnisse (${roots.join(", ")}).`);
  }
  const home = realpathLoose(os.homedir());
  for (const rel of DENIED_RELATIVE) {
    if (isInside(abs, path.join(home, rel))) {
      throw new Error(`Zugriff verweigert: ${abs} ist ein geschützter Bereich.`);
    }
  }
  if (isPrivatePath(abs)) {
    throw new Error(`${PRIVATE_PREFIX}: Diesen Ordner hat der Nutzer in Mac MCP als privat markiert. Bitte nicht danach suchen oder erneut versuchen.`);
  }
  return abs;
}
