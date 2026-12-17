import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { toLocalIso } from "../lib/dates.js";
import { runHelper } from "../lib/helper.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, ToolContent, type ToolContext } from "../lib/tool.js";

const exec = promisify(execFile);

interface WindowInfo {
  id: number;
  app: string;
  title: string;
  width: number;
  height: number;
}

const NO_ACCESS =
  "Keine Freigabe für Bildschirmaufnahme. Bitte in Systemeinstellungen › Datenschutz & Sicherheit › Bildschirm- & Systemaudioaufnahme „Mac MCP“ aktivieren und die App neu starten.";

export function registerScreen(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_windows",
    description: "Listet die sichtbaren Fenster (App, Titel, Größe, ID). Die ID kann an screenshot_capture übergeben werden.",
    kind: "read",
    input: { app: z.string().optional().describe("Nur Fenster dieser App") },
    handler: async (a) => {
      const r = await runHelper<{ titles_visible: boolean; windows: WindowInfo[] }>("system.windows");
      const windows = a.app ? r.windows.filter((w) => w.app.toLowerCase().includes(a.app!.toLowerCase())) : r.windows;
      return { ...r, windows, ...(r.titles_visible ? {} : { note: "Fenstertitel erst mit Freigabe für Bildschirmaufnahme sichtbar." }) };
    },
  });

  defineTool(ctx, {
    name: "screenshot_capture",
    description:
      "Macht einen Screenshot und gibt ihn als Bild zurück (du siehst ihn direkt). Ganzer Bildschirm, ein bestimmter Bildschirm, " +
      "das vorderste Fenster einer App oder ein Fenster per ID. Optional dauerhaft speichern.",
    kind: "read",
    input: {
      app: z.string().optional().describe("Vorderstes Fenster dieser App, z. B. Safari"),
      window_id: z.number().int().optional().describe("Fenster-ID aus list_windows"),
      display: z.number().int().min(1).optional().describe("Bildschirm-Nummer (1 = Hauptbildschirm)"),
      save_to: z.string().optional().describe("Zusätzlich als PNG hier speichern, z. B. ~/Desktop/screenshot.png"),
      max_size: z.number().int().min(400).max(3000).optional().describe("Längste Kante des zurückgegebenen Bildes in Pixeln (Standard 1600)"),
    },
    handler: async (a) => {
      const access = await runHelper<{ granted: boolean }>("system.screen_access");
      if (!access.granted) throw new Error(NO_ACCESS);

      let windowId = a.window_id;
      let label = a.display ? `Bildschirm ${a.display}` : "Bildschirm";
      if (a.app && windowId === undefined) {
        const r = await runHelper<{ windows: WindowInfo[] }>("system.windows");
        const w = r.windows.find((x) => x.app.toLowerCase().includes(a.app!.toLowerCase()) && x.width > 50 && x.height > 50);
        if (!w) throw new Error(`Kein sichtbares Fenster von „${a.app}“ gefunden.`);
        windowId = w.id;
        label = `${w.app}${w.title ? ` – ${w.title}` : ""}`;
      } else if (windowId !== undefined) {
        label = `Fenster ${windowId}`;
      }

      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-shot-"));
      try {
        const png = path.join(dir, "shot.png");
        const args = ["-x", "-t", "png"];
        if (windowId !== undefined) args.push("-o", "-l", String(windowId));
        else if (a.display) args.push("-D", String(a.display));
        args.push(png);
        await exec("/usr/sbin/screencapture", args, { timeout: 30_000 });
        if (!fs.existsSync(png) || fs.statSync(png).size === 0) throw new Error("Screenshot fehlgeschlagen (leeres Bild).");

        let saved: string | undefined;
        if (a.save_to) {
          saved = resolveAllowed(a.save_to.toLowerCase().endsWith(".png") ? a.save_to : `${a.save_to}.png`);
          if (fs.existsSync(saved)) throw new Error(`Datei existiert bereits: ${saved}`);
          fs.copyFileSync(png, saved);
        }
        // Für die Übertragung verkleinern und als JPEG komprimieren.
        const jpg = path.join(dir, "shot.jpg");
        await exec("/usr/bin/sips", ["-Z", String(a.max_size ?? 1600), "-s", "format", "jpeg", "-s", "formatOptions", "75", png, "--out", jpg]);
        const data = fs.readFileSync(jpg).toString("base64");
        const info = { captured: label, time: toLocalIso(new Date()), ...(saved ? { saved } : {}) };
        return new ToolContent([
          { type: "image", data, mimeType: "image/jpeg" },
          { type: "text", text: JSON.stringify(info, null, 2) },
        ]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  });

  defineTool(ctx, {
    name: "window_focus",
    description: "Holt ein Fenster einer laufenden App nach vorne (optional per Titel auswählen). Braucht die Freigabe „Bedienungshilfen“.",
    kind: "write",
    input: {
      app: z.string().describe("App-Name, z. B. Safari, Mail, Finder"),
      title: z.string().optional().describe("Teil des Fenstertitels; Standard: vorderstes Fenster der App"),
    },
    handler: (a) => runHelper("windows.focus", a),
  });

  defineTool(ctx, {
    name: "window_set_frame",
    description:
      "Verschiebt ein Fenster oder ändert seine Größe: Vorgaben left/right/top/bottom (Bildschirmhälften), maximize, center, " +
      "oder x/y/width/height in Punkten (Ursprung oben links). Braucht die Freigabe „Bedienungshilfen“.",
    kind: "write",
    input: {
      app: z.string(),
      title: z.string().optional(),
      preset: z.enum(["left", "right", "top", "bottom", "maximize", "center"]).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().min(100).optional(),
      height: z.number().min(100).optional(),
    },
    handler: (a) => runHelper("windows.set_frame", a),
  });
}
