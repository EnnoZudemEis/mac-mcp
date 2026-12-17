import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { resolvePhoneOrEmail } from "../lib/recipients.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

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
}
