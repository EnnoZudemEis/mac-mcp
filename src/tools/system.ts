import { readFocus } from "../lib/focus.js";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { auditPath, readAudit } from "../lib/audit.js";
import { diagnose } from "../lib/doctor.js";
import { findUndoable, presentAudit, runUndo, UNDO_MODULE } from "../lib/undo.js";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const exec = promisify(execFile);

/** Akkustand aus `pmset -g batt`; null bei Macs ohne Akku. */
export function parseBattery(out: string) {
  const source = out.match(/drawing from '([^']+)'/)?.[1] ?? null;
  const m = out.match(/(\d+)%;\s*([^;]+);\s*(?:(\d+:\d+) remaining)?/);
  if (!m) return { present: false, power_source: source };
  const time = m[3] && m[3] !== "0:00" ? m[3] : null;
  return { present: true, percent: Number(m[1]), state: m[2].trim(), time_remaining: time, power_source: source };
}

/** Lautstärke aus `get volume settings`. */
export function parseVolume(out: string) {
  const num = (k: string) => {
    const v = out.match(new RegExp(`${k}:(\\d+|missing value)`))?.[1];
    return v && v !== "missing value" ? Number(v) : null;
  };
  return { output: num("output volume"), input: num("input volume"), muted: /output muted:true/.test(out) };
}

/** AppleScript mit festem Code; Werte nur über argv (kein Einsetzen in Skriptcode). */
async function osa(script: string, args: string[] = []): Promise<string> {
  const { stdout } = await exec("osascript", ["-e", script, ...args], { timeout: 15_000 });
  return stdout.trim();
}

const settle = <T>(p: Promise<T>) => p.catch((e: Error) => ({ error: e.message.split("\n")[0] }));

/** Ausgabe von `shortcuts list --show-identifiers`: "Name (UUID)" je Zeile. */
export function parseShortcutList(stdout: string): { name: string; id: string | null }[] {
  return stdout.split("\n").filter(Boolean).map((line) => {
    const m = line.match(/^(.*) \(([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})\)$/i);
    return m ? { name: m[1], id: m[2] } : { name: line, id: null };
  });
}

export function registerSystem(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "clipboard_read",
    description: "Liest den Text in der Zwischenablage.",
    kind: "read",
    input: { max_chars: z.number().int().min(100).max(1_000_000).optional().describe("Standard 100000") },
    untrusted: true,
    handler: async (a) => {
      const { stdout } = await exec("pbpaste", [], { maxBuffer: 64 * 1024 * 1024 });
      if (!stdout) return { text: "", note: "Die Zwischenablage enthält keinen Text (evtl. ein Bild oder Dateien)." };
      const max = a.max_chars ?? 100_000;
      return { text: stdout.slice(0, max), total_chars: stdout.length, truncated: stdout.length > max };
    },
  });

  defineTool(ctx, {
    name: "clipboard_write",
    description: "Legt Text in die Zwischenablage (ersetzt den bisherigen Inhalt).",
    kind: "write",
    input: { text: z.string() },
    handler: (a) =>
      new Promise((resolve, reject) => {
        const p = spawn("pbcopy", [], { env: { ...process.env, LANG: "en_US.UTF-8" } });
        p.on("error", reject);
        p.on("close", (code) => (code === 0 ? resolve({ copied: true, chars: a.text.length }) : reject(new Error(`pbcopy endete mit ${code}`))));
        p.stdin.end(a.text, "utf8");
      }),
  });

  defineTool(ctx, {
    name: "get_system_status",
    description:
      "Systemzustand dieses Macs: Akku, WLAN, Lautstärke, Dunkelmodus, Fokus/„Nicht stören“ (focus), freier Speicherplatz, macOS-Version, Laufzeit. " +
      "Ist ein Fokus aktiv, den Nutzer nicht mit unnötigen Mitteilungen stören.",
    kind: "read",
    handler: async () => {
      const [battery, volume, dark, version, wifi, disk, focus] = await Promise.all([
        settle(exec("pmset", ["-g", "batt"]).then((r) => parseBattery(r.stdout))),
        settle(osa("get volume settings").then(parseVolume)),
        exec("defaults", ["read", "-g", "AppleInterfaceStyle"]).then((r) => r.stdout.trim() === "Dark", () => false),
        settle(exec("sw_vers", ["-productVersion"]).then((r) => r.stdout.trim())),
        settle(
          exec("ipconfig", ["getsummary", "en0"]).then((r) => {
            const ssid = r.stdout.match(/^\s+SSID : (.+)$/m)?.[1]?.trim() ?? null;
            if (ssid === "<redacted>") return { connected: true, ssid: null, note: "Netzwerkname nur mit Ortungsdienste-Freigabe sichtbar." };
            return { connected: ssid !== null, ssid };
          }),
        ),
        settle(
          fs.statfs(os.homedir()).then((st) => ({
            free_gb: Math.round((st.bavail * st.bsize) / 1e9),
            total_gb: Math.round((st.blocks * st.bsize) / 1e9),
          })),
        ),
        readFocus(),
      ]);
      return {
        macos: version,
        computer: os.hostname(),
        uptime_hours: Math.round(os.uptime() / 360) / 10,
        battery,
        wifi,
        volume,
        dark_mode: dark,
        focus,
        disk,
      };
    },
  });

  defineTool(ctx, {
    name: "system_set",
    description: "Ändert Lautstärke (0–100), Stummschaltung oder Dunkelmodus. Nur angegebene Werte werden geändert.",
    kind: "write",
    input: {
      volume: z.number().int().min(0).max(100).optional(),
      muted: z.boolean().optional(),
      dark_mode: z.boolean().optional().describe("Braucht die Freigabe „Automation › System Events“"),
    },
    handler: async (a) => {
      if (a.volume === undefined && a.muted === undefined && a.dark_mode === undefined) {
        throw new Error("Bitte mindestens volume, muted oder dark_mode angeben.");
      }
      if (a.volume !== undefined) await osa("on run argv\nset volume output volume ((item 1 of argv) as integer)\nend run", [String(a.volume)]);
      if (a.muted !== undefined) await osa("on run argv\nset volume output muted ((item 1 of argv) is \"true\")\nend run", [String(a.muted)]);
      if (a.dark_mode !== undefined) {
        await osa(
          "on run argv\ntell application \"System Events\" to tell appearance preferences to set dark mode to ((item 1 of argv) is \"true\")\nend run",
          [String(a.dark_mode)],
        );
      }
      return { volume: parseVolume(await osa("get volume settings")), ...(a.dark_mode !== undefined ? { dark_mode: a.dark_mode } : {}) };
    },
  });

  defineTool(ctx, {
    name: "show_notification",
    description: "Zeigt eine Mitteilung in der Mitteilungszentrale an, z. B. wenn eine längere Aufgabe fertig ist.",
    kind: "write",
    input: { message: z.string().min(1).max(500), title: z.string().max(100).optional(), sound: z.boolean().optional() },
    handler: async (a) => {
      const script = a.sound
        ? "on run argv\ndisplay notification (item 1 of argv) with title (item 2 of argv) sound name \"default\"\nend run"
        : "on run argv\ndisplay notification (item 1 of argv) with title (item 2 of argv)\nend run";
      await osa(script, [a.message, a.title ?? "Mac MCP"]);
      return { shown: true };
    },
  });

  defineTool(ctx, {
    name: "get_datetime",
    description: "Aktuelles Datum, Uhrzeit, Wochentag und Zeitzone dieses Macs.",
    kind: "read",
    handler: async () => {
      const now = new Date();
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const offsetMin = -now.getTimezoneOffset();
      const sign = offsetMin >= 0 ? "+" : "-";
      const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
      const local =
        `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T` +
        `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` +
        `${sign}${pad(Math.trunc(offsetMin / 60))}:${pad(offsetMin % 60)}`;
      return {
        local,
        utc: now.toISOString(),
        timezone: tz,
        weekday: now.toLocaleDateString("de-DE", { weekday: "long" }),
        readable: now.toLocaleString("de-DE", { dateStyle: "full", timeStyle: "short" }),
      };
    },
  });

  defineTool(ctx, {
    name: "get_audit_log",
    description:
      "Zeigt das Protokoll der Änderungen, die über Mac MCP gemacht wurden (gesendete Mails, angelegte/gelöschte Einträge …), neueste zuerst. Inhalte wie Mail-Texte werden nicht protokolliert.",
    kind: "read",
    input: {
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
      tool: z.string().optional().describe("Nur Einträge dieses Tools, z. B. send_email"),
    },
    handler: async (a) => ({
      file: auditPath(),
      entries: presentAudit(readAudit(a.limit ?? 50, a.tool), readAudit(5000)),
      hint: "Einträge mit „undo“ lassen sich mit undo_action (id) zurücknehmen.",
    }),
  });

  defineTool(ctx, {
    name: "mac_mcp_doctor",
    description:
      "Prüft Mac MCP selbst: fehlende macOS-Freigaben (mit betroffenen Tools und Ort in den Systemeinstellungen), Einstellungen " +
      "(nur lesen, gesperrte Bereiche, Bestätigungsdialog), Version. Aufrufen, wenn ein Tool mit Freigabe- oder Zugriffsfehler scheitert.",
    kind: "read",
    handler: async () => diagnose(ctx),
  });

  defineTool(ctx, {
    name: "undo_action",
    description:
      "Macht eine frühere Änderung über Mac MCP rückgängig: verschobene Dateien/Mails/Notizen zurückverschieben, Datei aus dem Papierkorb zurücklegen, " +
      "gelesen/Fähnchen/erledigt zurücksetzen, gerade angelegte Termine/Erinnerungen/Notizen wieder löschen. " +
      "Ohne id: die neueste noch nicht zurückgenommene Aktion. Welche Einträge umkehrbar sind, zeigt get_audit_log (undo); Tools geben dafür auch undo_id zurück.",
    kind: "destructive",
    input: { id: z.string().optional().describe("ID aus get_audit_log bzw. undo_id aus dem Tool-Ergebnis") },
    handler: async (a) => {
      const entry = findUndoable(a.id);
      const module = UNDO_MODULE[entry.undo.action];
      if (ctx.readonlyModules?.includes(module)) {
        throw new Error(`Der Bereich „${module}“ ist in Mac MCP auf „nur lesen“ gestellt; rückgängig machen ist dort nicht erlaubt.`);
      }
      const result = await runUndo(entry.undo);
      return { undone: entry.undo.label, undo_of: entry.id, original: { tool: entry.tool, time: entry.time }, result };
    },
  });

  defineTool(ctx, {
    name: "shortcuts_list",
    description: "Listet die Kurzbefehle (Shortcuts) dieses Macs.",
    kind: "read",
    input: { folder: z.string().optional().describe("Nur Kurzbefehle aus diesem Ordner") },
    handler: async (a) => {
      const { stdout } = await exec("shortcuts", ["list", "--show-identifiers", ...(a.folder ? ["--folder-name", a.folder] : [])]);
      return parseShortcutList(stdout);
    },
  });

  defineTool(ctx, {
    name: "shortcuts_view",
    description:
      "Zeigt Details zu einem Kurzbefehl: genauer Name, ID, Ordner, Anzahl Aktionen, ob er Eingaben annimmt, und die Liste seiner Aktionen " +
      "(mit wichtigen Parametern, Blöcke eingerückt; braucht Festplattenvollzugriff). Mit open=true wird er zusätzlich in der Kurzbefehle-App geöffnet.",
    kind: "read",
    untrusted: true,
    input: {
      name: z.string().min(1).describe("Name des Kurzbefehls (Groß-/Kleinschreibung egal)"),
      actions: z.boolean().optional().describe("Aktionsliste mitliefern (Standard ja)"),
      open: z.boolean().optional().describe("In der Kurzbefehle-App öffnen"),
    },
    handler: async (a) => {
      const all = parseShortcutList((await exec("shortcuts", ["list", "--show-identifiers"])).stdout);
      const wanted = a.name.trim().toLowerCase();
      let hits = all.filter((s) => s.name.toLowerCase() === wanted);
      if (!hits.length) hits = all.filter((s) => s.name.toLowerCase().includes(wanted));
      if (!hits.length) throw new Error(`Kein Kurzbefehl „${a.name}“ gefunden. shortcuts_list zeigt alle.`);
      if (hits.length > 1) throw new Error(`„${a.name}“ ist nicht eindeutig: ${hits.map((h) => h.name).join(", ")}`);
      const hit = hits[0];
      let info: Record<string, unknown> = {};
      try {
        info = await runJxa<Record<string, unknown>>("shortcuts", "info", { id: hit.id });
      } catch {
        // Ohne „Shortcuts Events“ (z. B. fehlende Automation-Freigabe): Ordner über die Kommandozeile
        const folders = (await exec("shortcuts", ["list", "--folders"])).stdout.split("\n").filter(Boolean);
        for (const f of folders) {
          const names = (await exec("shortcuts", ["list", "--folder-name", f])).stdout.split("\n");
          if (names.includes(hit.name)) { info.folder = f; break; }
        }
      }
      let actions: Record<string, unknown> = {};
      if (a.actions !== false) {
        try {
          const r = await runHelper<{ actions: unknown[]; note?: string }>("shortcuts.actions", { name: hit.name }, 30_000);
          actions = { actions: r.actions, ...(r.note ? { actions_note: r.note } : {}) };
        } catch (e) {
          actions = { actions_note: (e as Error).message };
        }
      }
      if (a.open) await exec("shortcuts", ["view", hit.name]);
      return { ...hit, folder: info.folder ?? null, ...info, ...actions, opened: !!a.open };
    },
  });

  defineTool(ctx, {
    name: "shortcuts_run",
    description: "Führt einen Kurzbefehl aus, optional mit Text als Eingabe, und gibt seine Text-Ausgabe zurück.",
    kind: "destructive",
    input: { name: z.string().min(1), input: z.string().optional() },
    handler: async (a) => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-"));
      try {
        const outFile = path.join(dir, "output");
        const args = ["run", a.name, "--output-path", outFile];
        if (a.input !== undefined) {
          const inFile = path.join(dir, "input.txt");
          await fs.writeFile(inFile, a.input, "utf8");
          args.push("--input-path", inFile);
        }
        await exec("shortcuts", args, { timeout: 300_000 });
        const output = await fs.readFile(outFile, "utf8").catch(() => "");
        return { ran: a.name, output };
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    },
  });

  defineTool(ctx, {
    name: "music_now_playing",
    description: "Was spielt gerade in Apple Music?",
    kind: "read",
    handler: () => runJxa("music", "now_playing"),
  });

  defineTool(ctx, {
    name: "music_control",
    description:
      "Steuert Apple Music: play (optional Playlist, Titel-ID aus music_search_library oder Suchbegriff), pause, next, previous, volume.",
    kind: "write",
    input: {
      command: z.enum(["play", "pause", "next", "previous", "volume"]),
      query: z.string().optional().describe("Bei play: Titel, Künstler oder Album"),
      playlist: z.string().optional().describe("Bei play: Name einer Playlist"),
      track_id: z.string().optional().describe("Bei play: Titel-ID aus music_search_library"),
      level: z.number().int().min(0).max(100).optional().describe("Bei volume: 0–100"),
    },
    handler: async (a) => {
      if (a.command === "volume" && a.level === undefined) throw new Error("level fehlt");
      return runJxa("music", a.command, a);
    },
  });

  defineTool(ctx, {
    name: "music_search_library",
    description: "Durchsucht die Apple-Music-Mediathek nach Titel, Künstler oder Album. Liefert Titel-IDs für music_control und music_add_to_playlist.",
    kind: "read",
    input: {
      query: z.string().min(1),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 25"),
    },
    handler: (a) => runJxa("music", "search", a, 120_000),
  });

  defineTool(ctx, {
    name: "music_list_playlists",
    description: "Listet die eigenen Playlists (Name, Dauer, intelligent ja/nein). Mit name: Anzahl und Titel dieser Playlist.",
    kind: "read",
    input: {
      name: z.string().optional().describe("Playlist, deren Titel gezeigt werden sollen"),
      limit: z.number().int().min(1).max(500).optional().describe("Bei name: höchstens so viele Titel (Standard 100)"),
    },
    handler: (a) => runJxa("music", "playlists", a, 120_000),
  });

  defineTool(ctx, {
    name: "music_add_to_playlist",
    description: "Fügt Titel (IDs aus music_search_library) zu einer eigenen Playlist hinzu. Intelligente Playlists lassen sich nicht ergänzen.",
    kind: "write",
    input: {
      playlist: z.string().min(1),
      track_ids: z.array(z.string()).min(1).max(100),
    },
    handler: (a) => runJxa("music", "add_to_playlist", a),
  });
}
