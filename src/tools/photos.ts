import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, ToolContent, type ToolContext } from "../lib/tool.js";

const DATE = "z. B. 2026-12-16 oder 2026-12-16T14:00 (lokale Zeit)";
const ID = "Foto-ID (id) aus search_photos";

export function registerPhotos(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_photo_albums",
    description: "Listet die Alben der Fotos-Mediathek (eigene Alben und intelligente Alben wie Favoriten, Bildschirmfotos) mit Anzahl.",
    kind: "read",
    handler: () => runHelper("photos.albums", {}, 60_000),
  });

  defineTool(ctx, {
    name: "search_photos",
    description:
      "Sucht Fotos und Videos in der Fotos-Mediathek nach Zeitraum, Album, Favoriten, Typ und Ort (Koordinaten + Umkreis), neueste zuerst. " +
      "Liefert IDs für get_photo und export_photo. Eine Suche nach Bildinhalt oder Personen bietet macOS nicht an.",
    kind: "read",
    input: {
      start: z.string().optional().describe(`Aufgenommen ab, ${DATE}`),
      end: z.string().optional().describe(`Aufgenommen bis (reines Datum inklusive), ${DATE}`),
      album: z.string().optional().describe("Albumname aus list_photo_albums"),
      favorites: z.boolean().optional().describe("Nur Favoriten"),
      type: z.enum(["photo", "video", "screenshot"]).optional(),
      near: z
        .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), radius_km: z.number().positive().max(20000).optional() })
        .optional()
        .describe("Nur Aufnahmen in der Nähe, z. B. {lat: 52.52, lon: 13.40, radius_km: 5}"),
      oldest_first: z.boolean().optional(),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runHelper("photos.search", a, 120_000),
  });

  defineTool(ctx, {
    name: "get_photo",
    description: "Zeigt ein Foto als Bild (du siehst es direkt), verkleinert. Bei Videos das Vorschaubild.",
    kind: "read",
    input: {
      id: z.string().describe(ID),
      max_size: z.number().int().min(200).max(3000).optional().describe("Längste Kante in Pixeln, Standard 1600"),
    },
    handler: async (a) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-photo-"));
      try {
        const out = path.join(dir, "photo.jpg");
        const info = await runHelper<Record<string, unknown>>("photos.image", { id: a.id, out, max_size: a.max_size ?? 1600 }, 120_000);
        return new ToolContent([
          { type: "image", data: fs.readFileSync(out).toString("base64"), mimeType: "image/jpeg" },
          { type: "text", text: JSON.stringify(info, null, 2) },
        ]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  });

  defineTool(ctx, {
    name: "export_photo",
    description: "Speichert das Original eines Fotos oder Videos in einen Ordner (Standard ~/Downloads). Vorhandene Dateien werden nicht überschrieben.",
    kind: "write",
    input: { id: z.string().describe(ID), folder: z.string().optional().describe("Zielordner, Standard ~/Downloads") },
    handler: async (a) => {
      const dir = resolveAllowed(a.folder ?? "~/Downloads");
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Ordner nicht gefunden: ${dir}`);
      return runHelper("photos.export", { id: a.id, dir }, 330_000);
    },
  });
}
