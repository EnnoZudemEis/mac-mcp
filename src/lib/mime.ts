/**
 * Kleiner MIME-Leser für einzelne Mails (RFC 5322, 2045–2047, 2231): Kopfzeilen, Zeichensätze,
 * Base64/Quoted-Printable, multipart. Liefert Text (text/plain, sonst text/html als Text) und Anhangnamen.
 */
import { htmlToText } from "../tools/cloudfiles.js";

export interface ParsedMail {
  headers: Map<string, string>;
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: Date | null;
  messageId: string;
  text: string;
  attachments: string[];
}

function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  const cs = (charset || "utf-8").trim().toLowerCase().replace(/^"|"$/g, "");
  try {
    return new TextDecoder(cs === "us-ascii" ? "utf-8" : cs).decode(bytes);
  } catch {
    return bytes.toString("latin1");
  }
}

/** =?charset?B|Q?text?= in Kopfzeilen (RFC 2047); benachbarte kodierte Wörter ohne Leerraum dazwischen. */
export function decodeWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?[^?]+\?[bq]\?)/gi, "$1")
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (_m, cs: string, enc: string, text: string) => {
      const bytes = enc.toLowerCase() === "b"
        ? Buffer.from(text, "base64")
        : Buffer.from(text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
      return decodeCharset(bytes, cs);
    });
}

/** Kopfzeilen (mit Fortsetzungszeilen) und Rumpf trennen. */
export function splitHeaders(raw: Buffer): { headers: Map<string, string>; body: Buffer } {
  let end = raw.indexOf("\r\n\r\n");
  let sep = 4;
  const lf = raw.indexOf("\n\n");
  if (end < 0 || (lf >= 0 && lf < end)) { end = lf; sep = 2; }
  const head = (end < 0 ? raw : raw.subarray(0, end)).toString("latin1");
  const body = end < 0 ? Buffer.alloc(0) : raw.subarray(end + sep);
  const headers = new Map<string, string>();
  let last = "";
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && last) {
      headers.set(last, headers.get(last) + " " + line.trim());
      continue;
    }
    const i = line.indexOf(":");
    if (i <= 0) continue;
    last = line.slice(0, i).trim().toLowerCase();
    // Erste Kopfzeile gewinnt (Received usw. sind für uns egal)
    if (!headers.has(last)) headers.set(last, line.slice(i + 1).trim());
    else last = "";
  }
  return { headers, body };
}

/** Parameter aus Content-Type/Content-Disposition, inkl. RFC 2231 (name*=utf-8''…, name*0=…). */
export function headerParams(value: string): { value: string; params: Map<string, string> } {
  const parts = value.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params = new Map<string, string>();
  const continued = new Map<string, string[]>();
  for (const p of parts.slice(1)) {
    const m = p.match(/^\s*([^=\s]+)\s*=\s*(.*)$/s);
    if (!m) continue;
    let key = m[1].toLowerCase();
    let v = m[2].trim().replace(/^"(.*)"$/s, "$1");
    const cont = key.match(/^(.+?)\*(\d+)\*?$/);
    if (cont) {
      const arr = continued.get(cont[1]) ?? [];
      arr[Number(cont[2])] = key.endsWith("*") ? v : encodeURIComponent(v);
      continued.set(cont[1], arr);
      continue;
    }
    if (key.endsWith("*")) {
      key = key.slice(0, -1);
      const ext = v.match(/^([^']*)'[^']*'(.*)$/);
      v = ext ? decodeCharset(Buffer.from(decodeURIComponentBytes(ext[2])), ext[1]) : v;
    } else {
      v = decodeWords(v);
    }
    params.set(key, v);
  }
  for (const [key, arr] of continued) {
    const joined = arr.join("");
    const ext = joined.match(/^([^']*)'[^']*'(.*)$/);
    params.set(key, ext ? decodeCharset(Buffer.from(decodeURIComponentBytes(ext[2])), ext[1]) : decodeURIComponent(joined));
  }
  return { value: parts[0].trim().toLowerCase(), params };
}

function decodeURIComponentBytes(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "%" && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(...Buffer.from(s[i], "utf8"));
  }
  return out;
}

function decodeTransfer(body: Buffer, encoding: string | undefined): Buffer {
  const enc = (encoding || "").trim().toLowerCase();
  if (enc === "base64") return Buffer.from(body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (enc === "quoted-printable") {
    const s = body.toString("latin1").replace(/=\r?\n/g, "");
    const out: number[] = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
      else out.push(s.charCodeAt(i) & 0xff);
    }
    return Buffer.from(out);
  }
  return body;
}

interface Collected { plain: string[]; html: string[]; attachments: string[] }

function walk(raw: Buffer, acc: Collected, depth: number): void {
  if (depth > 10) return;
  const { headers, body } = splitHeaders(raw);
  const ct = headerParams(headers.get("content-type") ?? "text/plain");
  const disp = headerParams(headers.get("content-disposition") ?? "");
  const filename = disp.params.get("filename") ?? ct.params.get("name");
  if (ct.value.startsWith("multipart/")) {
    const boundary = ct.params.get("boundary");
    if (!boundary) return;
    const delim = Buffer.from("--" + boundary);
    let pos = body.indexOf(delim);
    while (pos >= 0) {
      let start = pos + delim.length;
      if (body.subarray(start, start + 2).toString() === "--") break;
      start = body.indexOf("\n", start) + 1;
      if (start <= 0) break;
      const next = body.indexOf(delim, start);
      let part = body.subarray(start, next < 0 ? body.length : next);
      part = part.subarray(0, part.length - (part.subarray(-2).toString() === "\r\n" ? 2 : part.subarray(-1).toString() === "\n" ? 1 : 0));
      walk(part, acc, depth + 1);
      pos = next;
    }
    return;
  }
  if (ct.value === "message/rfc822") { walk(decodeTransfer(body, headers.get("content-transfer-encoding")), acc, depth + 1); return; }
  const isAttachment = disp.value === "attachment" || (!!filename && !ct.value.startsWith("text/"));
  if (isAttachment || !ct.value.startsWith("text/")) {
    if (filename) acc.attachments.push(filename);
    return;
  }
  const text = decodeCharset(decodeTransfer(body, headers.get("content-transfer-encoding")), ct.params.get("charset"));
  if (ct.value === "text/html") acc.html.push(text);
  else acc.plain.push(text);
}

export function parseMail(raw: Buffer): ParsedMail {
  const { headers } = splitHeaders(raw);
  const acc: Collected = { plain: [], html: [], attachments: [] };
  walk(raw, acc, 0);
  const text = acc.plain.length ? acc.plain.join("\n\n") : acc.html.map(htmlToText).join("\n\n");
  const dateRaw = headers.get("date");
  const date = dateRaw ? new Date(dateRaw.replace(/\s*\([^)]*\)\s*$/, "")) : null;
  const h = (k: string) => decodeWords(headers.get(k) ?? "");
  return {
    headers,
    subject: h("subject"),
    from: h("from"),
    to: h("to"),
    cc: h("cc"),
    date: date && !isNaN(date.getTime()) ? date : null,
    messageId: (headers.get("message-id") ?? "").replace(/[<>]/g, ""),
    text: text.replace(/\r\n/g, "\n").trim(),
    attachments: acc.attachments,
  };
}
