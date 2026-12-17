import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { resolvePhoneOrEmail } from "../lib/recipients.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, ToolContent, type ToolContext } from "../lib/tool.js";
import { uniquePath } from "./mail.js";

const CHAT = "Chat-ID aus list_message_chats, oder Telefonnummer/E-Mail eines Kontakts";
const SINCE = "Nur Nachrichten ab diesem Zeitpunkt, z. B. 2026-12-14 oder 2026-12-14T08:00";

export function registerMessages(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_message_chats",
    description:
      "Listet iMessage-/SMS-Chats nach letzter Aktivität: Name (aus Kontakten), Teilnehmer, ungelesene Nachrichten, letzte Nachricht. Einstiegspunkt für Nachrichten.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Nach Name, Telefonnummer oder E-Mail filtern"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 20"),
    },
    handler: (a) => runHelper("messages.chats", a, 60_000),
  });

  defineTool(ctx, {
    name: "read_messages",
    description: "Liest die Nachrichten eines Chats in zeitlicher Reihenfolge (neueste zuletzt), inkl. Absender und Anhangnamen.",
    kind: "read",
    untrusted: true,
    input: {
      chat: z.string().describe(CHAT),
      limit: z.number().int().min(1).max(1000).optional().describe("Standard 50 (die neuesten)"),
      since: z.string().optional().describe(SINCE),
    },
    handler: (a) => runHelper("messages.read", a, 60_000),
  });

  defineTool(ctx, {
    name: "search_messages",
    description: "Durchsucht iMessages/SMS nach Text (die letzten ~20.000 Nachrichten), neueste zuerst.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().min(1),
      since: z.string().optional().describe(SINCE),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 30"),
    },
    handler: (a) => runHelper("messages.search", a, 90_000),
  });

  defineTool(ctx, {
    name: "send_message",
    description:
      "Sendet eine iMessage (oder SMS) über die Nachrichten-App. Nur nach ausdrücklicher Bestätigung des Nutzers. " +
      "Bevorzugt an einen bestehenden Chat (chat), sonst an eine Telefonnummer/E-Mail (to).",
    kind: "destructive",
    input: {
      text: z.string().min(1),
      chat: z.string().optional().describe("Chat-ID aus list_message_chats (empfohlen, auch für Gruppen)"),
      to: z.string().optional().describe("Telefonnummer (+49…), E-Mail oder Name aus den Kontakten (eindeutig, sonst Rückfrage), wenn kein Chat angegeben ist"),
      service: z.enum(["iMessage", "SMS"]).optional().describe("Standard iMessage"),
    },
    prepare: async (a) => (a.to && !a.chat ? { ...a, to: await resolvePhoneOrEmail(a.to) } : a),
    handler: async (a) => {
      if (!a.chat && !a.to) throw new Error("Bitte chat oder to angeben.");
      return runJxa("messages", "send", a);
    },
  });

  defineTool(ctx, {
    name: "get_message_attachment",
    description:
      "Zeigt ein Bild aus einem iMessage-Chat (du siehst es direkt, verkleinert; HEIC wird umgewandelt). Die id steht bei den attachments in read_messages. " +
      "Andere Anhänge (PDF, Audio …) mit save_message_attachment speichern.",
    kind: "read",
    untrusted: true,
    input: {
      id: z.number().int().describe("Anhang-ID aus read_messages (attachments[].id)"),
      max_size: z.number().int().min(200).max(3000).optional().describe("Längste Kante in Pixeln, Standard 1600"),
    },
    handler: async (a) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-att-"));
      try {
        const out = path.join(dir, "bild.jpg");
        const info = await runHelper<Record<string, unknown>>("messages.attachment", { id: a.id, out, max_size: a.max_size ?? 1600 }, 60_000);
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
    name: "save_message_attachment",
    description: "Speichert einen iMessage-Anhang (Bild, PDF, Audio …) im Original in einen Ordner (Standard ~/Downloads). Überschreibt nichts.",
    kind: "write",
    input: {
      id: z.number().int().describe("Anhang-ID aus read_messages (attachments[].id)"),
      folder: z.string().optional().describe("Zielordner, Standard ~/Downloads"),
    },
    handler: async (a) => {
      const dir = resolveAllowed(a.folder ?? "~/Downloads");
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Ordner existiert nicht: ${dir}`);
      const f = await runHelper<{ path: string; name: string; type: string }>("messages.attachment", { id: a.id, path_only: true });
      const target = uniquePath(dir, f.name);
      fs.copyFileSync(f.path, target, fs.constants.COPYFILE_EXCL);
      return { saved: target, type: f.type, size: fs.statSync(target).size };
    },
  });

  defineTool(ctx, {
    name: "list_calls",
    description:
      "Anrufliste (Telefon über das iPhone, FaceTime): Datum, ein- oder ausgehend, verpasst, Dauer, Nummer und Name aus den Kontakten, neueste zuerst. " +
      "Standard: letzte 7 Tage. Braucht Festplattenvollzugriff.",
    kind: "read",
    untrusted: true,
    input: {
      since: z.string().optional().describe("Ab diesem Zeitpunkt, z. B. 2026-12-17 (Standard: vor 7 Tagen)"),
      missed_only: z.boolean().optional().describe("Nur verpasste Anrufe"),
      query: z.string().optional().describe("Name oder Nummer"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 50"),
    },
    handler: (a) => runHelper("calls.list", a, 60_000),
  });
}
