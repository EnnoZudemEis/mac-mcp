import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { auditPath, readAudit } from "../lib/audit.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const exec = promisify(execFile);

export function registerSystem(ctx: ToolContext): void {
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
    handler: async (a) => ({ file: auditPath(), entries: readAudit(a.limit ?? 50, a.tool) }),
  });

  defineTool(ctx, {
    name: "shortcuts_list",
    description: "Listet die Kurzbefehle (Shortcuts) dieses Macs.",
    kind: "read",
    input: { folder: z.string().optional().describe("Nur Kurzbefehle aus diesem Ordner") },
    handler: async (a) => {
      const { stdout } = await exec("shortcuts", ["list", ...(a.folder ? ["--folder-name", a.folder] : [])]);
      return stdout.split("\n").filter(Boolean);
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
    description: "Steuert Apple Music: play (optional mit Suchbegriff aus der Mediathek), pause, next, previous, volume.",
    kind: "write",
    input: {
      command: z.enum(["play", "pause", "next", "previous", "volume"]),
      query: z.string().optional().describe("Bei play: Titel, Künstler oder Album"),
      level: z.number().int().min(0).max(100).optional().describe("Bei volume: 0–100"),
    },
    handler: async (a) => {
      if (a.command === "volume" && a.level === undefined) throw new Error("level fehlt");
      return runJxa("music", a.command, a);
    },
  });
}
