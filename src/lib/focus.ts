import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Fokus („Nicht stören“, „Arbeit“, …) aus der Datenbank von macOS lesen (nur lesend):
 * ~/Library/DoNotDisturb/DB/Assertions.json (aktive, manuell oder per Kurzbefehl gesetzte Fokusse) und
 * ModeConfigurations.json (Namen). Braucht den Festplattenvollzugriff. Per Zeitplan aktive Fokusse stehen
 * dort nicht; dann meldet das Ergebnis „kein manuell aktivierter Fokus“.
 */

export interface FocusStatus {
  active: boolean;
  mode?: string;
  mode_id?: string;
  note?: string;
}

const DIR = path.join(os.homedir(), "Library/DoNotDisturb/DB");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** Wertet die beiden Dateien aus. Exportiert für Tests. */
export function parseFocus(assertions: Json, modes: Json): FocusStatus {
  const records = assertions?.data?.[0]?.storeAssertionRecords;
  if (!Array.isArray(records) || records.length === 0) {
    return { active: false, note: "Kein manuell aktivierter Fokus. Fokusse, die nur per Zeitplan aktiv sind, erkennt macOS hier nicht." };
  }
  const id: unknown = records[0]?.assertionDetails?.assertionDetailsModeIdentifier;
  if (typeof id !== "string") return { active: true, note: "Fokus aktiv, Art unbekannt." };
  const name: unknown = modes?.data?.[0]?.modeConfigurations?.[id]?.mode?.name;
  const fallback = id === "com.apple.donotdisturb.mode.default" ? "Nicht stören" : id.split(".").pop();
  return { active: true, mode: typeof name === "string" && name ? name : fallback, mode_id: id };
}

export async function readFocus(dir = DIR): Promise<FocusStatus> {
  try {
    const [a, m] = await Promise.all([
      fs.readFile(path.join(dir, "Assertions.json"), "utf8").then(JSON.parse),
      fs.readFile(path.join(dir, "ModeConfigurations.json"), "utf8").then(JSON.parse).catch(() => null),
    ]);
    return parseFocus(a, m);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      return { active: false, note: "Fokus-Status nur mit Festplattenvollzugriff lesbar (Mac MCP › Einrichtung & Freigaben)." };
    }
    if (code === "ENOENT") return { active: false, note: "Keine Fokus-Daten gefunden." };
    return { active: false, note: `Fokus-Status nicht lesbar: ${e instanceof Error ? e.message : String(e)}` };
  }
}
