import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

export function registerNotes(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_note_folders",
    description: "Listet alle Notizordner aller Konten mit Anzahl Notizen.",
    kind: "read",
    handler: () => runJxa("notes", "folders"),
  });

  defineTool(ctx, {
    name: "list_notes",
    description: "Listet Notizen, zuletzt geänderte zuerst.",
    kind: "read",
    input: {
      folder: z.string().optional().describe("Ordnername; leer = alle"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 25"),
    },
    handler: (a) => runJxa("notes", "list", a),
  });

  defineTool(ctx, {
    name: "read_note",
    description: "Liest eine Notiz als Text.",
    kind: "read",
    input: { id: z.string(), max_chars: z.number().int().min(100).optional().describe("Standard 50000") },
    untrusted: true,
    handler: (a) => runJxa("notes", "read", a),
  });

  defineTool(ctx, {
    name: "search_notes",
    description: "Sucht Notizen nach Text in Titel oder Inhalt (mit titles_only nur in Titeln, deutlich schneller).",
    kind: "read",
    input: {
      query: z.string().min(2).describe("Mindestens 2 Zeichen"),
      titles_only: z.boolean().optional().describe("Nur in Titeln suchen"),
      limit: z.number().int().min(1).max(200).optional(),
    },
    handler: (a) => runJxa("notes", "search", a),
  });

  defineTool(ctx, {
    name: "create_note",
    description: "Legt eine Notiz an. Zeilenumbrüche im Text bleiben erhalten.",
    kind: "write",
    input: {
      title: z.string().min(1),
      body: z.string().optional(),
      folder: z.string().optional().describe("Ordnername; leer = Standardordner"),
    },
    handler: (a) => runJxa("notes", "create", a),
  });

  defineTool(ctx, {
    name: "update_note",
    description: "Hängt Text an eine Notiz an (mode=append, Standard) oder ersetzt ihren Inhalt (mode=replace).",
    kind: "destructive",
    input: {
      id: z.string(),
      body: z.string(),
      mode: z.enum(["append", "replace"]).optional(),
      title: z.string().optional().describe("Neuer Titel, nur bei mode=replace"),
    },
    handler: (a) => runJxa("notes", "update", a),
  });

  defineTool(ctx, {
    name: "create_note_folder",
    description: "Legt einen neuen Notizordner an.",
    kind: "write",
    input: { name: z.string().min(1), account: z.string().optional().describe("Konto, z. B. iCloud; Standard: Standardkonto") },
    handler: (a) => runJxa("notes", "create_folder", a),
  });

  defineTool(ctx, {
    name: "move_note",
    description: "Verschiebt eine Notiz in einen anderen Ordner.",
    kind: "write",
    input: { id: z.string(), folder: z.string().describe("Name des Zielordners") },
    handler: (a) => runJxa("notes", "move", a),
  });

  defineTool(ctx, {
    name: "delete_note",
    description: "Löscht eine Notiz (landet in 'Zuletzt gelöscht').",
    kind: "destructive",
    input: { id: z.string() },
    handler: (a) => runJxa("notes", "delete", a),
  });
}
