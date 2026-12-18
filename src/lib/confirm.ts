import fs from "node:fs/promises";
import net from "node:net";
import { type DiffLine, lineDiff } from "./diff.js";
import { runHelper } from "./helper.js";
import { runJxa } from "./jxa.js";
import { resolveAllowed } from "./paths.js";
import { findUndoable } from "./undo.js";

/**
 * Bestätigung durch den Nutzer vor destruktiven Aktionen (Senden, Löschen, Überschreiben, Ausführen).
 * Die Menüleisten-App öffnet dafür einen eigenen Socket (MAC_MCP_CONFIRM_SOCKET) und zeigt einen Dialog.
 * Ohne App (Entwicklung, direkter Start) gibt es keine Rückfrage; die Tools bleiben dann wie bisher.
 * Kann die App nicht gefragt werden, wird abgebrochen (fail closed).
 */

export interface ConfirmRequest {
  tool: string;
  title: string;
  details: string[];
  /** Was sich ändert (Notiz ersetzen, Datei überschreiben): Zeilen mit op " ", "-", "+" oder "…". */
  diff?: DiffLine[];
  /** Anzeigename des Clients („Claude Code“) und Kennung der Sitzung (für „Für diese Sitzung erlauben“). */
  client?: string;
  session?: string;
}

/** Bestehenden Textinhalt einer Datei für die Diff-Vorschau lesen (nur kleine Textdateien). */
async function readTextForDiff(input: string): Promise<string | null> {
  try {
    // Nur innerhalb der Pfad-Sandbox (und außerhalb privater Ordner); sonst gibt es eben keine Vorschau.
    const file = resolveAllowed(input);
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > 512_000) return null;
    const buf = await fs.readFile(file);
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

export type Decision = "allow" | "deny" | "timeout" | "unavailable";

type Args = Record<string, unknown>;

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).join(", ") : str(v));

/** Kürzt Text für die Vorschau im Dialog. */
export function preview(text: unknown, max = 400): string {
  const t = str(text).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)} …` : t;
}

async function lookup<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

async function mailLabel(ref: unknown): Promise<string[]> {
  const m = await lookup(runJxa<{ subject?: string; from?: string }>("mail", "read", { ref, max_chars: 200 }, 30_000));
  return m ? [`Betreff: ${m.subject ?? ""}`, `Von: ${m.from ?? ""}`] : [`Mail: ${str(ref)}`];
}

/**
 * Beschreibt eine destruktive Aktion für den Dialog. null = keine Rückfrage nötig
 * (z. B. Antwort nur öffnen statt senden, Datei anhängen statt überschreiben).
 */
export async function describeAction(tool: string, a: Args): Promise<ConfirmRequest | null> {
  const req = (title: string, details: string[]) => ({ tool, title, details: details.filter((d) => d && !/:\s*$/.test(d)) });
  switch (tool) {
    case "send_email":
      return req("Mail senden", [
        `An: ${list(a.to)}`, `Cc: ${list(a.cc)}`, `Bcc: ${list(a.bcc)}`, `Von: ${str(a.from)}`,
        `Betreff: ${str(a.subject)}`, `Anhänge: ${list(a.attachments)}`, `Text: ${preview(a.body)}`,
      ]);
    case "reply_email":
      if (!a.send) return null;
      return req(a.reply_all ? "Antwort an alle senden" : "Antwort senden", [...(await mailLabel(a.ref)), `Text: ${preview(a.body)}`]);
    case "forward_email":
      if (!a.send) return null;
      return req("Mail weiterleiten und senden", [`An: ${list(a.to)}`, `Cc: ${list(a.cc)}`, ...(await mailLabel(a.ref)), `Text: ${preview(a.body)}`]);
    case "create_mail_rule": {
      const conds = Array.isArray(a.conditions) ? (a.conditions as { field: string; operator?: string; value: string }[]) : [];
      const folder = (f: unknown) => (f && typeof f === "object" ? `${str((f as Args).account)}/${str((f as Args).folder)}` : "");
      return req("Mail-Regel anlegen (wirkt auf künftige Mails)", [
        `Name: ${str(a.name)}`,
        ...conds.map((c) => `Wenn ${c.field} ${c.operator ?? "contains"} „${preview(c.value, 80)}“`),
        `Verknüpfung: ${a.match === "any" ? "eine Bedingung reicht" : "alle Bedingungen"}`,
        `Verschieben nach: ${folder(a.move_to)}`, `Kopieren nach: ${folder(a.copy_to)}`,
        a.mark_read ? "Als gelesen markieren" : "", a.mark_flagged ? "Markieren" : "",
      ]);
    }
    case "delete_mail_rule":
      return req("Mail-Regel löschen", [`Regel: ${str(a.name)}`]);
    case "delete_email":
      return req("Mail in den Papierkorb legen", await mailLabel(a.ref));
    case "m365_send_email":
    case "gmail_send":
      return req(tool === "gmail_send" ? "Mail über Gmail senden" : "Mail über Outlook senden", [
        `An: ${list(a.to)}`, `Cc: ${list(a.cc)}`, `Bcc: ${list(a.bcc)}`, `Betreff: ${str(a.subject)}`, `Text: ${preview(a.body)}`,
      ]);
    case "slack_send_message":
      return req("Slack-Nachricht senden", [`An: ${str(a.channel)}`, `Text: ${preview(a.text)}`]);
    case "send_message":
      return req(`${str(a.service) || "iMessage"} senden`, [`An: ${str(a.to) || str(a.chat)}`, `Text: ${preview(a.text)}`]);
    case "delete_calendar_event": {
      const e = await lookup(runHelper<{ title: string; start: string; calendar: string; recurring: boolean }>(
        "calendar.get", { id: a.id, occurrence_start: a.occurrence_start },
      ));
      return req(a.span === "future" ? "Termin und alle folgenden löschen" : "Termin löschen",
        e ? [`Titel: ${e.title}`, `Beginn: ${e.start}`, `Kalender: ${e.calendar}`] : [`Termin: ${str(a.id)}`]);
    }
    case "delete_reminder": {
      const r = await lookup(runHelper<{ name: string; list: string }>("reminders.get", { id: a.id }));
      return req("Erinnerung löschen", r ? [`Erinnerung: ${r.name}`, `Liste: ${r.list}`] : [`Erinnerung: ${str(a.id)}`]);
    }
    case "delete_note":
    case "update_note": {
      if (tool === "update_note" && a.mode !== "replace") return null;
      const n = await lookup(runJxa<{ name: string; folder: string; text?: string }>(
        "notes", "read", { id: a.id, max_chars: tool === "update_note" ? 60_000 : 1 }, 30_000,
      ));
      const label = n ? [`Notiz: ${n.name}`, `Ordner: ${n.folder}`] : [`Notiz: ${str(a.id)}`];
      if (tool === "delete_note") return req("Notiz löschen", label);
      if (n?.text !== undefined) return { ...req("Notiz-Inhalt ersetzen", label), diff: lineDiff(n.text, str(a.body)) };
      return req("Notiz-Inhalt ersetzen", [...label, `Neuer Text: ${preview(a.body)}`]);
    }
    case "file_write":
      if (!a.overwrite || a.mode === "append") return null;
      {
        const old = await readTextForDiff(str(a.path));
        if (old !== null) return { ...req("Datei überschreiben", [`Datei: ${str(a.path)}`]), diff: lineDiff(old, str(a.content)) };
        return req("Datei überschreiben", [`Datei: ${str(a.path)}`, `Neuer Inhalt: ${preview(a.content, 200)}`]);
      }
    case "iwork_replace_text":
      return req("Text im Dokument ersetzen", [`Datei: ${str(a.path)}`, `Suchen: ${preview(a.find, 100)}`, `Ersetzen durch: ${preview(a.replace, 100) || "(nichts)"}`]);
    case "excel_write_cell": {
      const cells = Array.isArray(a.cells) ? (a.cells as { cell?: string; value?: unknown; formula?: string }[]) : [];
      const shown = cells.slice(0, 8).map((c) => `${str(c.cell)} = ${c.formula !== undefined ? str(c.formula) : preview(c.value ?? "(leer)", 60)}`);
      if (cells.length > 8) shown.push(`… und ${cells.length - 8} weitere Zellen`);
      return req("Excel-Zellen überschreiben", [`Datei: ${str(a.path)}`, `Blatt: ${str(a.sheet)}`, ...shown]);
    }
    case "undo_action": {
      const e = findUndoable(a.id === undefined ? undefined : str(a.id));
      return req("Rückgängig machen", [e.undo.label, `Ursprüngliche Aktion: ${e.tool} am ${new Date(e.time).toLocaleString("de-DE")}`]);
    }
    case "file_trash":
      return req("In den Papierkorb legen", [`Pfad: ${str(a.path)}`]);
    case "shortcuts_run":
      return req("Kurzbefehl ausführen", [`Kurzbefehl: ${str(a.name)}`, `Eingabe: ${preview(a.input, 200)}`]);
    default:
      return genericAction(tool, a);
  }
}

/** Allgemeine Beschreibung: Tool-Name und gekürzte Argumente. */
export function genericAction(tool: string, a: Args): ConfirmRequest {
  const details = Object.entries(a)
    .map(([k, v]) => `${k}: ${preview(typeof v === "string" ? v : JSON.stringify(v), 200)}`)
    .filter((d) => !/:\s*$/.test(d));
  return { tool, title: `Aktion „${tool}“ ausführen`, details };
}

/** Fragt die App über den Bestätigungs-Socket (eine JSON-Zeile hin, eine zurück). */
export function askConfirmation(socketPath: string, req: ConfirmRequest, timeoutMs = 150_000): Promise<Decision> {
  return new Promise((resolve) => {
    let buf = "";
    let done = false;
    const finish = (d: Decision) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(d);
    };
    const timer = setTimeout(() => finish("timeout"), timeoutMs);
    const sock = net.createConnection(socketPath);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(`${JSON.stringify(req)}\n`));
    sock.on("data", (chunk: string) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      try {
        const d = JSON.parse(buf.slice(0, nl)).decision;
        finish(d === "allow" ? "allow" : d === "timeout" ? "timeout" : "deny");
      } catch {
        finish("unavailable");
      }
    });
    sock.on("error", () => finish("unavailable"));
    sock.on("close", () => finish("unavailable"));
  });
}

export const DECISION_ERRORS: Record<Exclude<Decision, "allow">, string> = {
  deny: "Vom Nutzer im Bestätigungsdialog abgelehnt. Nicht erneut versuchen, sondern den Nutzer fragen, was stattdessen passieren soll.",
  timeout: "Keine Bestätigung im Dialog (Zeit abgelaufen). Die Aktion wurde nicht ausgeführt.",
  unavailable:
    "Bestätigung nicht möglich, weil Mac MCP nicht antwortet. Aus Sicherheitsgründen nicht ausgeführt. Bitte die Mac-MCP-App prüfen.",
};
