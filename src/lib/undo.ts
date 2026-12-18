import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AuditEntry, readAudit } from "./audit.js";
import { runCockpit } from "./cockpit.js";
import { runHelper } from "./helper.js";
import { runJxa } from "./jxa.js";
import { resolveAllowed } from "./paths.js";

/**
 * Rückgängig-Log: Umkehrbare Aktionen legen im Änderungsprotokoll eine Umkehr-Anweisung ab.
 * undo_action führt sie aus (destruktiv, also mit Bestätigungsdialog). Gespeichert werden nur
 * IDs, Referenzen und Pfade, keine Inhalte.
 */

export type UndoAction =
  | "file_move_back"
  | "restore_trash"
  | "mail_move_back"
  | "mail_set_read"
  | "mail_set_flag"
  | "reminder_set_completed"
  | "note_move_back"
  | "delete_event"
  | "delete_reminder"
  | "delete_note"
  | "delete_mail_rule"
  | "trash_file"
  | "things_delete"
  | "things_set_status"
  | "omnifocus_delete"
  | "omnifocus_set_completed"
  | "cockpit_delete_entry"
  | "cockpit_stop";

export interface UndoSpec {
  action: UndoAction;
  label: string;
  data: Record<string, unknown>;
}

/** Bereich, dessen Schreibrechte für die Umkehr nötig sind. */
export const UNDO_MODULE: Record<UndoAction, string> = {
  file_move_back: "files",
  restore_trash: "files",
  mail_move_back: "mail",
  mail_set_read: "mail",
  mail_set_flag: "mail",
  reminder_set_completed: "reminders",
  note_move_back: "notes",
  delete_event: "calendar",
  delete_reminder: "reminders",
  delete_note: "notes",
  delete_mail_rule: "mail",
  trash_file: "obsidian",
  things_delete: "things",
  things_set_status: "things",
  omnifocus_delete: "omnifocus",
  omnifocus_set_completed: "omnifocus",
  cockpit_delete_entry: "cockpit",
  cockpit_stop: "cockpit",
};

type R = Record<string, unknown>;
const s = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/** "Konto/Ordner/ID" (URI-kodiert) → Konto und Ordner. */
export function parseMailRef(ref: string): { account: string; folder: string } | null {
  const p = ref.split("/");
  if (p.length !== 3) return null;
  try {
    return { account: decodeURIComponent(p[0]), folder: decodeURIComponent(p[1]) };
  } catch {
    return null;
  }
}

/** Umkehr-Anweisung für ein erfolgreich ausgeführtes Tool; undefined = nicht umkehrbar. */
export function undoFor(tool: string, a: R, result: unknown): UndoSpec | undefined {
  const r = (result && typeof result === "object" ? result : {}) as R;
  switch (tool) {
    case "file_move":
      if (!r.moved || !r.to) return undefined;
      return { action: "file_move_back", label: `„${path.basename(s(r.to))}“ zurück nach ${path.dirname(s(r.moved))} verschieben`, data: { from: r.moved, to: r.to } };
    case "things_add_todo":
      if (!r.id) return undefined;
      return { action: "things_delete", label: `Aufgabe „${s(r.name)}“ in Things löschen`, data: { id: r.id } };
    case "things_complete_todo":
      if (!r.id) return undefined;
      return a.status === "open"
        ? { action: "things_set_status", label: `Aufgabe „${s(r.name)}“ in Things wieder abschließen`, data: { id: r.id, status: "completed" } }
        : { action: "things_set_status", label: `Aufgabe „${s(r.name)}“ in Things wieder öffnen`, data: { id: r.id, status: "open" } };
    case "omnifocus_add_task":
      if (!r.id) return undefined;
      return { action: "omnifocus_delete", label: `Aufgabe „${s(r.name)}“ in OmniFocus löschen`, data: { id: r.id } };
    case "omnifocus_complete_task":
      if (!r.id) return undefined;
      return { action: "omnifocus_set_completed", label: `Aufgabe „${s(r.name)}“ in OmniFocus ${a.undo ? "wieder abschließen" : "wieder öffnen"}`, data: { id: r.id, undo: !a.undo } };
    case "cockpit_add_entry": {
      const e = (r.entry ?? {}) as R;
      if (!e.id) return undefined;
      const what = [e.project, e.task].filter(Boolean).map(s).join(" › ");
      return { action: "cockpit_delete_entry", label: `Nachgetragenen Cockpit-Eintrag „${what}“${e.minutes !== undefined ? ` (${s(e.minutes)} min)` : ""} löschen`, data: { id: e.id } };
    }
    case "cockpit_time_start": {
      const what = [a.project, a.task].filter(Boolean).map(s).join(" › ");
      return { action: "cockpit_stop", label: `Cockpit-Timer „${what}“ stoppen (ein vorher laufender Timer wird nicht wiederhergestellt)`, data: {} };
    }
    case "obsidian_create_note":
      if (!r.file) return undefined;
      return { action: "trash_file", label: `Notiz „${path.basename(s(r.file))}“ in den Papierkorb legen`, data: { path: r.file } };
    case "file_trash":
      if (!r.trash_path) return undefined;
      return { action: "restore_trash", label: `„${path.basename(s(r.path))}“ aus dem Papierkorb zurücklegen`, data: { path: r.path, trash_path: r.trash_path } };
    case "move_email": {
      const orig = parseMailRef(s(a.ref));
      if (!orig || !r.ref) return undefined;
      return { action: "mail_move_back", label: `Mail zurück nach ${orig.account}/${orig.folder} verschieben`, data: { ref: r.ref, ...orig } };
    }
    case "mark_email_read":
      if (typeof r.previous_read !== "boolean") return undefined;
      return { action: "mail_set_read", label: `Mail „${s(r.subject)}“ wieder als ${r.previous_read ? "gelesen" : "ungelesen"} markieren`, data: { ref: r.ref ?? a.ref, read: r.previous_read } };
    case "flag_email":
      if (typeof r.previous_flagged !== "boolean") return undefined;
      return { action: "mail_set_flag", label: `Fähnchen bei „${s(r.subject)}“ ${r.previous_flagged ? "wieder setzen" : "wieder entfernen"}`, data: { ref: r.ref ?? a.ref, flagged: r.previous_flagged } };
    case "complete_reminder":
      if (typeof r.previous_completed !== "boolean") return undefined;
      return { action: "reminder_set_completed", label: `Erinnerung „${s(r.name)}“ wieder als ${r.previous_completed ? "erledigt" : "offen"} markieren`, data: { id: r.id ?? a.id, completed: r.previous_completed } };
    case "move_note":
      if (!r.from_folder) return undefined;
      return { action: "note_move_back", label: `Notiz „${s(r.name)}“ zurück in „${s(r.from_folder)}“ verschieben`, data: { id: r.id ?? a.id, folder: r.from_folder } };
    case "create_calendar_event":
      if (!r.id) return undefined;
      return { action: "delete_event", label: `Angelegten Termin „${s(r.title)}“ (${s(r.start)}) wieder löschen`, data: { id: r.id, recurring: !!r.recurring } };
    case "create_reminder":
      if (!r.id) return undefined;
      return { action: "delete_reminder", label: `Angelegte Erinnerung „${s(r.name)}“ wieder löschen`, data: { id: r.id } };
    case "create_note":
      if (!r.id) return undefined;
      return { action: "delete_note", label: `Angelegte Notiz „${s(r.name)}“ wieder löschen`, data: { id: r.id } };
    case "create_mail_rule":
      if (!r.name) return undefined;
      return { action: "delete_mail_rule", label: `Angelegte Mail-Regel „${s(r.name)}“ wieder löschen`, data: { name: r.name } };
    default:
      return undefined;
  }
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false);
}

function inTrash(p: string): boolean {
  const resolved = path.resolve(p);
  return resolved.startsWith(path.join(os.homedir(), ".Trash") + path.sep) || /^\/Volumes\/[^/]+\/\.Trashes\//.test(resolved);
}

async function moveBack(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await fs.cp(from, to, { recursive: true, preserveTimestamps: true });
    await runHelper("files.trash", { path: from });
  }
}

/** Führt eine Umkehr-Anweisung aus. */
export async function runUndo(spec: UndoSpec): Promise<unknown> {
  const d = spec.data;
  switch (spec.action) {
    case "file_move_back": {
      const original = resolveAllowed(s(d.from));
      const current = resolveAllowed(s(d.to));
      if (!(await exists(current))) throw new Error(`Nicht mehr vorhanden: ${current}`);
      if (await exists(original)) throw new Error(`Am ursprünglichen Ort liegt inzwischen etwas anderes: ${original}`);
      await moveBack(current, original);
      return { moved_back: original };
    }
    case "restore_trash": {
      const original = resolveAllowed(s(d.path));
      const trashed = path.resolve(s(d.trash_path));
      if (!inTrash(trashed)) throw new Error("Unerwarteter Papierkorb-Pfad.");
      if (!(await exists(trashed))) throw new Error("Nicht mehr im Papierkorb (evtl. geleert oder schon zurückgelegt).");
      if (await exists(original)) throw new Error(`Am ursprünglichen Ort liegt inzwischen etwas anderes: ${original}`);
      await fs.mkdir(path.dirname(original), { recursive: true });
      await moveBack(trashed, original);
      return { restored: original };
    }
    case "mail_move_back":
      return runJxa("mail", "move", { ref: d.ref, target_account: d.account, target_folder: d.folder });
    case "mail_set_read":
      return runJxa("mail", "mark_read", { ref: d.ref, read: d.read });
    case "mail_set_flag":
      return runJxa("mail", "flag", { ref: d.ref, flagged: d.flagged });
    case "reminder_set_completed":
      return runHelper("reminders.complete", { id: d.id, completed: d.completed });
    case "note_move_back":
      return runJxa("notes", "move", { id: d.id, folder: d.folder });
    case "delete_event":
      return runHelper("calendar.delete", { id: d.id, span: d.recurring ? "future" : "this" });
    case "delete_reminder":
      return runHelper("reminders.delete", { id: d.id });
    case "delete_note":
      return runJxa("notes", "delete", { id: d.id });
    case "delete_mail_rule":
      return runJxa("mail", "delete_rule", { name: d.name });
    case "things_delete":
      return runJxa("things", "delete", { id: d.id });
    case "things_set_status":
      return runJxa("things", "complete", { id: d.id, status: d.status });
    case "omnifocus_delete":
      return runJxa("omnifocus", "delete", { id: d.id });
    case "omnifocus_set_completed":
      return runJxa("omnifocus", "complete", { id: d.id, undo: d.undo });
    case "cockpit_delete_entry":
      return runCockpit("deleteEntry", { id: d.id });
    case "cockpit_stop":
      return runCockpit("stop", {});
    case "trash_file": {
      const file = resolveAllowed(s(d.path));
      if (!(await exists(file))) throw new Error(`Nicht mehr vorhanden: ${file}`);
      return runHelper("files.trash", { path: file });
    }
  }
}

/** IDs von Einträgen, die bereits rückgängig gemacht wurden. */
function undoneIds(entries: AuditEntry[]): Set<string> {
  return new Set(
    entries
      .filter((e) => e.tool === "undo_action" && e.ok)
      .map((e) => s(e.undo_of ?? (e.args as R | undefined)?.id))
      .filter(Boolean),
  );
}

/** Sucht den Eintrag zu id, ohne id den neuesten noch nicht rückgängig gemachten. */
export function findUndoable(id?: string, env = process.env): AuditEntry & { id: string; undo: UndoSpec } {
  const entries = readAudit(5000, undefined, env); // neueste zuerst
  const done = undoneIds(entries);
  const candidates = entries.filter((e): e is AuditEntry & { id: string; undo: UndoSpec } => !!e.id && !!e.undo && e.ok);
  if (id) {
    const hit = candidates.find((e) => e.id === id);
    if (!hit) {
      throw new Error(entries.some((e) => e.id === id)
        ? `Eintrag ${id} lässt sich nicht rückgängig machen.`
        : `Kein Eintrag ${id} im Änderungsprotokoll.`);
    }
    if (done.has(id)) throw new Error(`Eintrag ${id} wurde bereits rückgängig gemacht.`);
    return hit;
  }
  const hit = candidates.find((e) => !done.has(e.id));
  if (!hit) throw new Error("Keine Aktion gefunden, die sich rückgängig machen lässt.");
  return hit;
}

/** Für get_audit_log: Umkehr-Daten ausblenden, nur Beschreibung und Status zeigen. */
export function presentAudit(entries: AuditEntry[], all: AuditEntry[]): unknown[] {
  const done = undoneIds(all);
  return entries.map(({ undo, ...e }) =>
    undo && e.id ? { ...e, undo: undo.label, undone: done.has(e.id) } : e,
  );
}
