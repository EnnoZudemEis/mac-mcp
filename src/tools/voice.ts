import path from "node:path";
import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { resolveAllowed } from "../lib/paths.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const AUDIO_EXT = new Set([".m4a", ".mp3", ".wav", ".aif", ".aiff", ".caf", ".aac", ".mp4", ".mov", ".qta"]);
const LANGUAGE = z.string().optional().describe("Sprache der Aufnahme, z. B. de-DE (Standard) oder en-US");
const TRANSCRIBE_TIMEOUT = 26 * 60_000;

/** Sprachmemos (Festplattenvollzugriff) und Transkription mit der Spracherkennung auf dem Gerät. */
export function registerVoice(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "list_voice_memos",
    description: "Listet Sprachmemos (neueste zuerst) mit Titel, Datum und Dauer. Die id dient für transcribe_voice_memo. Braucht Festplattenvollzugriff.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Text im Titel"),
      since: z.string().optional().describe("Nur Aufnahmen ab diesem Datum, z. B. 2026-12-01"),
      limit: z.number().int().min(1).max(500).optional().describe("Standard 30"),
    },
    handler: (a) => runHelper("voicememos.list", a),
  });

  defineTool(ctx, {
    name: "transcribe_voice_memo",
    description:
      "Wandelt ein Sprachmemo in Text um (Spracherkennung auf dem Gerät, nichts verlässt den Mac). Dauert etwa so lange wie ein Bruchteil der Aufnahme. " +
      "Braucht die Freigabe „Spracherkennung“.",
    kind: "read",
    untrusted: true,
    input: { id: z.string().describe("id aus list_voice_memos"), language: LANGUAGE },
    handler: (a) => runHelper("voicememos.transcribe", a, TRANSCRIBE_TIMEOUT),
  });

  defineTool(ctx, {
    name: "transcribe_audio",
    description:
      "Wandelt eine Audio- oder Videodatei (m4a, mp3, wav, aiff, caf, mp4, mov) in Text um, mit der Spracherkennung auf dem Gerät.",
    kind: "read",
    untrusted: true,
    input: { path: z.string(), language: LANGUAGE },
    handler: async (a) => {
      const file = resolveAllowed(a.path);
      if (!AUDIO_EXT.has(path.extname(file).toLowerCase())) {
        throw new Error(`Kein unterstütztes Audioformat: ${path.basename(file)} (erwartet: ${[...AUDIO_EXT].join(", ")})`);
      }
      return { file, ...(await runHelper<Record<string, unknown>>("speech.transcribe", { path: file, language: a.language }, TRANSCRIBE_TIMEOUT)) };
    },
  });
}
