import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloudFetch, type OAuthService } from "../lib/oauth.js";
import { extractText } from "./files.js";

/** Lädt eine Cloud-Datei temporär herunter und liest sie wie file_read (PDF, Office, Text …). */
export async function downloadAndExtract(service: OAuthService, url: string, name: string, maxChars = 100_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-cloud-"));
  try {
    const res = await cloudFetch<Response>(service, url, { raw: true });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 50 * 1024 * 1024) throw new Error("Datei ist größer als 50 MB.");
    const file = path.join(dir, path.basename(name).replace(/[/\u0000-\u001f]/g, "_") || "datei");
    fs.writeFileSync(file, buf, { mode: 0o600 });
    const { text, extra } = await extractText(file);
    return { name, size: buf.length, ...extra, total_chars: text.length, truncated: text.length > maxChars, text: text.slice(0, maxChars) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** HTML einer Mail grob in Text umwandeln (Fallback, wenn kein Text-Teil vorliegt). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n").trim();
}
