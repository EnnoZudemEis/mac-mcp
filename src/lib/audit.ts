import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UndoSpec } from "./undo.js";

/** Protokoll aller schreibenden Aktionen: eine JSON-Zeile pro Aufruf. */
export function auditPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.MAC_MCP_AUDIT_LOG ?? path.join(os.homedir(), "Library/Logs/MacMCP/audit.log");
}

/** Inhalte (Mail-Text, Notiz-Text, Dateiinhalt …) werden nicht protokolliert, nur ihre Länge. */
const CONTENT_KEYS = new Set(["body", "content", "input", "notes", "note", "text"]);
const MAX_STRING = 200;
const MAX_FILE = 5_000_000;

export function redact(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (CONTENT_KEYS.has(key)) return `[${value.length} Zeichen]`;
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, key));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redact(v, k);
    return out;
  }
  return value;
}

export interface AuditEntry {
  /** Kurze ID, z. B. für undo_action. */
  id?: string;
  time: string;
  tool: string;
  kind: string;
  ok: boolean;
  args: unknown;
  error?: string;
  /** Umkehr-Anweisung (nur IDs, Referenzen, Pfade; keine Inhalte). */
  undo?: UndoSpec;
  /** Bei undo_action: ID des rückgängig gemachten Eintrags. */
  undo_of?: string;
}

export function writeAudit(entry: Omit<AuditEntry, "time" | "args" | "id"> & { args: unknown }, env = process.env): string | undefined {
  if (env.MAC_MCP_AUDIT === "0") return undefined;
  const id = randomUUID().slice(0, 8);
  const file = auditPath(env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      if (fs.statSync(file).size > MAX_FILE) fs.renameSync(file, `${file}.1`);
    } catch {
      /* Datei existiert noch nicht */
    }
    const line: AuditEntry = { id, time: new Date().toISOString(), ...entry, args: redact(entry.args) };
    fs.appendFileSync(file, JSON.stringify(line) + "\n", { mode: 0o600 });
    return id;
  } catch {
    /* Protokollfehler dürfen die Aktion nie verhindern */
    return undefined;
  }
}

export function readAudit(limit: number, tool?: string, env = process.env): AuditEntry[] {
  let text = "";
  try {
    text = fs.readFileSync(auditPath(env), "utf8");
  } catch {
    return [];
  }
  const entries = text
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as AuditEntry;
      } catch {
        return null;
      }
    })
    .filter((e): e is AuditEntry => !!e && (!tool || e.tool === tool));
  return entries.slice(-limit).reverse();
}
