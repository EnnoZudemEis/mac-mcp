import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Pause und Privatmodus. Die App schreibt eine kleine JSON-Datei (MAC_MCP_POLICY_FILE), der Server liest sie
 * bei jedem Aufruf (zwischengespeichert nach Änderungszeit). So wirken Pause und Ausschlüsse sofort,
 * auch für bereits verbundene Clients, ohne Neustart.
 *
 * {
 *   "paused_until": "2026-12-18T15:30:00.000Z",
 *   "exclude": { "mail_folders": ["Privat"], "note_folders": ["Tagebuch"], "paths": ["~/Finanzen"], "contacts": ["Max Muster"] }
 * }
 */

export interface Policy {
  paused_until?: string;
  exclude?: {
    mail_folders?: string[];
    note_folders?: string[];
    paths?: string[];
    contacts?: string[];
  };
}

export const PAUSED_PREFIX = "Mac MCP ist pausiert";
export const PRIVATE_PREFIX = "Privat ausgeschlossen";

let file: string | undefined;
let cache: { key: string; policy: Policy } | undefined;

export function configurePolicy(env: NodeJS.ProcessEnv): void {
  file = env.MAC_MCP_POLICY_FILE || undefined;
  cache = undefined;
}

/** Aktuelle Richtlinie; fehlt die Datei oder ist sie kaputt, gilt: keine Pause, keine Ausschlüsse. */
export function currentPolicy(): Policy {
  if (!file) return {};
  try {
    // Inode, Größe, mtime und ctime: Die App ersetzt die Datei atomar (neue Inode); ctime ändert sich bei jedem Schreiben.
    const st = fs.statSync(file);
    const key = `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    if (cache?.key === key) return cache.policy;
    const policy = JSON.parse(fs.readFileSync(file, "utf8")) as Policy;
    cache = { key, policy: policy && typeof policy === "object" ? policy : {} };
    return cache.policy;
  } catch {
    return {};
  }
}

/** Wirft, wenn der Zugriff gerade pausiert ist. */
export function checkPaused(policy: Policy, now = new Date()): void {
  if (!policy.paused_until) return;
  const until = new Date(policy.paused_until);
  if (Number.isNaN(until.getTime()) || until <= now) return;
  const sameDay = until.toDateString() === now.toDateString();
  const time = until.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const when = sameDay ? `${time} Uhr` : `${until.toLocaleDateString("de-DE")} ${time} Uhr`;
  throw new Error(
    `${PAUSED_PREFIX} bis ${when}. Der Nutzer hat den Zugriff vorübergehend angehalten; ` +
      "bitte nicht erneut versuchen. Beenden lässt sich die Pause im Menü von Mac MCP.",
  );
}

const norm = (s: string) => s.trim().toLocaleLowerCase("de-DE");

function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function excludedPath(p: string, prefixes: string[]): boolean {
  if (!p.startsWith("/") && !p.startsWith("~")) return false;
  const abs = path.resolve(expandHome(p));
  return prefixes.some((raw) => {
    const pre = path.resolve(expandHome(raw.trim()));
    return abs === pre || abs.startsWith(pre.endsWith(path.sep) ? pre : pre + path.sep);
  });
}

/** Für die Pfad-Sandbox: Liegt dieser (absolute) Pfad in einem privat ausgeschlossenen Ordner? */
export function isPrivatePath(abs: string): boolean {
  const paths = (currentPolicy().exclude?.paths ?? []).filter((p) => p.trim());
  return paths.length > 0 && excludedPath(abs, paths);
}

/** Ordner aus einer Mail-Referenz „konto/ordner/id“. */
function mailboxOfRef(ref: unknown): string | undefined {
  if (typeof ref !== "string") return undefined;
  const parts = ref.split("/");
  if (parts.length !== 3 || !/^\d+$/.test(parts[2])) return undefined;
  try {
    return decodeURIComponent(parts[1]);
  } catch {
    return parts[1];
  }
}

/** Bereiche, deren Ergebnisse Mails bzw. Notizen enthalten können. */
const MAIL_MODULES = new Set(["mail", "search", "brief"]);
const NOTE_MODULES = new Set(["notes", "search", "brief"]);

/** Ist dieses Objekt (Mail, Notiz, Datei, Kontakt) durch die Richtlinie ausgeschlossen? */
export function isExcluded(module: string, obj: Record<string, unknown>, policy: Policy): boolean {
  const ex = policy.exclude;
  if (!ex) return false;
  const mailFolders = (ex.mail_folders ?? []).map(norm).filter(Boolean);
  const noteFolders = (ex.note_folders ?? []).map(norm).filter(Boolean);
  const paths = (ex.paths ?? []).filter((p) => p.trim());
  const contacts = (ex.contacts ?? []).map(norm).filter(Boolean);

  if (paths.length) {
    for (const key of ["path", "file", "source_path"]) {
      const v = obj[key];
      if (typeof v === "string" && excludedPath(v, paths)) return true;
    }
  }
  if (mailFolders.length && MAIL_MODULES.has(module)) {
    const box = mailboxOfRef(obj.ref) ?? (typeof obj.mailbox === "string" ? obj.mailbox : undefined);
    if (box && mailFolders.includes(norm(box))) return true;
  }
  if (noteFolders.length && NOTE_MODULES.has(module)) {
    const isNote = module === "notes" || obj.source === "notes";
    if (isNote && typeof obj.folder === "string" && noteFolders.includes(norm(obj.folder))) return true;
  }
  if (contacts.length && module === "contacts" && typeof obj.name === "string" && contacts.includes(norm(obj.name))) return true;
  return false;
}

const privateError = (what: string) =>
  new Error(`${PRIVATE_PREFIX}: ${what} hat der Nutzer in Mac MCP als privat markiert. Bitte nicht danach suchen oder erneut versuchen.`);

/** Wirft, wenn die Argumente direkt auf einen ausgeschlossenen Ordner, Pfad oder Kontakt zeigen. */
export function checkArgs(module: string, args: Record<string, unknown>, policy: Policy): void {
  const ex = policy.exclude;
  if (!ex || !args) return;
  const paths = (ex.paths ?? []).filter((p) => p.trim());
  const values = Object.entries(args);
  if (paths.length) {
    for (const [, v] of values) {
      const list = Array.isArray(v) ? v : [v];
      for (const s of list) if (typeof s === "string" && excludedPath(s, paths)) throw privateError("Dieser Pfad");
    }
  }
  if (module === "mail") {
    const folders = (ex.mail_folders ?? []).map(norm).filter(Boolean);
    for (const key of ["mailbox", "folder", "target_folder"]) {
      const v = args[key];
      if (typeof v === "string" && folders.includes(norm(v))) throw privateError("Diesen Mailordner");
    }
    for (const key of ["ref", "refs"]) {
      const list = Array.isArray(args[key]) ? (args[key] as unknown[]) : [args[key]];
      for (const r of list) {
        const box = mailboxOfRef(r);
        if (box && folders.includes(norm(box))) throw privateError("Diesen Mailordner");
      }
    }
  }
  if (module === "notes") {
    const folders = (ex.note_folders ?? []).map(norm).filter(Boolean);
    const v = args.folder;
    if (typeof v === "string" && folders.includes(norm(v))) throw privateError("Diesen Notizordner");
  }
}

/**
 * Entfernt ausgeschlossene Einträge aus einem Ergebnis (rekursiv in Listen und Objekten).
 * Ist das Ergebnis selbst ein ausgeschlossener Eintrag (z. B. read_note), wird ein Fehler geworfen.
 */
export function filterResult<T>(module: string, result: T, policy: Policy): { result: T; removed: number } {
  if (!policy.exclude) return { result, removed: 0 };
  let removed = 0;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 6) return v;
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      const paths = (policy.exclude?.paths ?? []).filter((p) => p.trim());
      for (const item of v) {
        if (typeof item === "string" && paths.length && excludedPath(item, paths)) {
          removed++;
          continue;
        }
        if (item && typeof item === "object" && !Array.isArray(item) && isExcluded(module, item as Record<string, unknown>, policy)) {
          removed++;
          continue;
        }
        out.push(walk(item, depth + 1));
      }
      return out;
    }
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) out[k] = walk(val, depth + 1);
      return out;
    }
    return v;
  };
  if (result && typeof result === "object" && !Array.isArray(result) && Object.getPrototypeOf(result) === Object.prototype) {
    if (isExcluded(module, result as Record<string, unknown>, policy)) throw privateError("Diesen Eintrag");
  }
  return { result: walk(result, 0) as T, removed };
}

/** Schlägt einen Eintrag über seine ID nach (Notiz → Ordner, Kontakt → Name). Austauschbar für Tests. */
export type TargetLookup = (module: "notes" | "contacts", id: string) => Promise<Record<string, unknown> | null>;
let lookup: TargetLookup | undefined;
export function setTargetLookup(fn: TargetLookup | undefined): void {
  lookup = fn;
}

/**
 * Schreibende Tools, die einen Eintrag nur über seine ID ansprechen (Notiz ändern, verschieben, löschen;
 * Kontakt ändern): vorher nachschlagen, ob er ausgeschlossen ist. Ohne Ausschlüsse in diesem Bereich kein Nachschlagen.
 */
export async function checkTarget(module: string, kind: string, args: Record<string, unknown>, policy: Policy): Promise<void> {
  if (kind === "read" || !lookup || !args) return;
  const ex = policy.exclude;
  if (module === "notes" && ex?.note_folders?.some((f) => f.trim()) && typeof args.id === "string") {
    const note = await lookup("notes", args.id).catch(() => null);
    if (note && isExcluded("notes", note, policy)) throw privateError("Diese Notiz");
  }
  const contactId = typeof args.id === "string" ? args.id : typeof args.contact_id === "string" ? args.contact_id : undefined;
  if (module === "contacts" && ex?.contacts?.some((c) => c.trim()) && contactId) {
    const c = await lookup("contacts", contactId).catch(() => null);
    if (c && isExcluded("contacts", c, policy)) throw privateError("Diesen Kontakt");
  }
}
