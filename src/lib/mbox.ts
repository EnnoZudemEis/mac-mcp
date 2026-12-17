/**
 * Thunderbird-Postfachdateien direkt lesen (mbox und maildir), unabhängig vom Suchindex.
 * Nur lesend. IDs haben die Form "<Ordnerpfad relativ zum Profil>#<Byte-Offset>" (mbox) bzw.
 * "<Ordnerpfad>/cur/<Datei>#0" (maildir) und werden beim Lesen gegen die echten Ordner geprüft.
 */
import fs from "node:fs";
import path from "node:path";
import { parseMail, splitHeaders, decodeWords } from "./mime.js";

export interface FolderFile {
  account: string;
  name: string;
  technical: string;
  rel: string;
  kind: "mbox" | "maildir";
  size: number;
}

/** IMAP-Ordnernamen (modifiziertes UTF-7, RFC 3501): „Entw&APw-rfe“ → „Entwürfe“. */
export function imapUtf7Decode(s: string): string {
  return s.replace(/&([^-]*)-/g, (_m, chunk: string) => {
    if (!chunk) return "&";
    const b = Buffer.from(chunk.replace(/,/g, "/"), "base64");
    let out = "";
    for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return out;
  });
}

const SKIP_EXT = new Set([".msf", ".dat", ".json", ".html", ".sqlite", ".mozmsgs", ".sbd", ".log", ".bak"]);

/** Alle Mailordner-Dateien eines Profils. */
export function listFolderFiles(profile: string): FolderFile[] {
  const out: FolderFile[] = [];
  const walk = (dir: string, account: string, rel: string, depth: number) => {
    if (depth > 12) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      const r = path.join(rel, e.name);
      if (e.isDirectory()) {
        if (e.name.endsWith(".sbd")) { walk(full, account, r, depth + 1); continue; }
        if (fs.existsSync(path.join(full, "cur"))) {
          out.push({ account, name: imapUtf7Decode(e.name), technical: e.name, rel: r, kind: "maildir", size: 0 });
          walk(full, account, r, depth + 1); // Unterordner liegen bei maildir im Ordner selbst
        }
        continue;
      }
      if (!e.isFile() || SKIP_EXT.has(path.extname(e.name).toLowerCase())) continue;
      if (["msgFilterRules", "popstate", "filterlog", "junklog", "feeds", "feeditems"].some((n) => e.name.startsWith(n))) continue;
      let size = 0;
      try { size = fs.statSync(full).size; } catch { continue; }
      out.push({ account, name: imapUtf7Decode(e.name), technical: e.name, rel: r, kind: "mbox", size });
    }
  };
  for (const root of ["ImapMail", "Mail"]) {
    let servers: fs.Dirent[];
    try { servers = fs.readdirSync(path.join(profile, root), { withFileTypes: true }); } catch { continue; }
    for (const s of servers) {
      if (s.isDirectory()) walk(path.join(profile, root, s.name), s.name, path.join(root, s.name), 0);
    }
  }
  return out;
}

/** Ordner nach Anzeigename oder technischem Namen (Groß-/Kleinschreibung egal). */
export function matchFolders(all: FolderFile[], folder?: string): FolderFile[] {
  if (!folder) return all;
  const f = folder.toLowerCase();
  return all.filter((x) => x.name.toLowerCase() === f || x.technical.toLowerCase() === f || x.rel.toLowerCase() === f);
}

/** Geht eine mbox-Datei durch; ruft onMessage(offset, rohe Mail ohne "From "-Zeile) auf. false bricht ab. */
export function scanMbox(file: string, onMessage: (offset: number, raw: Buffer) => boolean | void, maxMessageBytes = 2_000_000): void {
  const fd = fs.openSync(file, "r");
  try {
    const chunk = Buffer.alloc(1 << 20);
    let carry = Buffer.alloc(0);
    let carryPos = 0;
    let msgStart = -1;
    let parts: Buffer[] = [];
    let partsLen = 0;
    let prevBlank = true;
    let stop = false;
    const flush = () => {
      if (msgStart >= 0 && !stop) stop = onMessage(msgStart, Buffer.concat(parts)) === false;
      msgStart = -1;
    };
    const line = (l: Buffer, off: number) => {
      if (prevBlank && l.length >= 5 && l.subarray(0, 5).toString("latin1") === "From ") {
        flush();
        msgStart = off;
        parts = [];
        partsLen = 0;
      } else if (msgStart >= 0 && partsLen < maxMessageBytes) {
        parts.push(l);
        partsLen += l.length;
      }
      prevBlank = l.length <= 2 && (l.toString("latin1") === "\n" || l.toString("latin1") === "\r\n");
    };
    for (;;) {
      if (stop) return;
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n <= 0) break;
      const data = Buffer.concat([carry, chunk.subarray(0, n)]);
      let start = 0;
      for (let i = data.indexOf(10, start); i >= 0; i = data.indexOf(10, start)) {
        line(data.subarray(start, i + 1), carryPos + start);
        start = i + 1;
        if (stop) return;
      }
      carry = data.subarray(start);
      carryPos += start;
    }
    if (carry.length) line(carry, carryPos);
    flush();
  } finally {
    fs.closeSync(fd);
  }
}

/** Thunderbird markiert gelöschte, noch nicht komprimierte Mails mit X-Mozilla-Status 0x0008. */
function isExpunged(headers: Map<string, string>): boolean {
  const s = headers.get("x-mozilla-status");
  return !!s && (parseInt(s, 16) & 0x0008) !== 0;
}

interface Hit { id: string; folder: FolderFile; date: Date | null; raw: Buffer }

function eachMessage(profile: string, folder: FolderFile, cb: (id: string, raw: Buffer) => boolean | void): void {
  const full = path.join(profile, folder.rel);
  if (folder.kind === "mbox") {
    scanMbox(full, (off, raw) => cb(`${folder.rel}#${off}`, raw));
    return;
  }
  let files: string[] = [];
  try { files = fs.readdirSync(path.join(full, "cur")); } catch { return; }
  for (const f of files) {
    if (f.startsWith(".")) continue;
    let raw: Buffer;
    try {
      const fd = fs.openSync(path.join(full, "cur", f), "r");
      try {
        raw = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 2_000_000));
        fs.readSync(fd, raw, 0, raw.length, 0);
      } finally { fs.closeSync(fd); }
    } catch { continue; }
    if (cb(`${folder.rel}/cur/${f}#0`, raw) === false) return;
  }
}

export interface FileSearch {
  folder?: string;
  since?: Date;
  query?: string;
  field?: "any" | "subject" | "from" | "to" | "body";
  limit: number;
  maxBytes?: number;
}

/** Mails aus den Postfachdateien, neueste zuerst. */
export function searchFiles(profile: string, s: FileSearch) {
  const all = listFolderFiles(profile);
  const folders = matchFolders(all, s.folder);
  if (s.folder && !folders.length) throw new Error(`Ordner nicht gefunden: ${s.folder}. Verfügbare Ordner zeigt thunderbird_list_folders.`);
  const budget = s.maxBytes ?? 3_000_000_000;
  const total = folders.reduce((n, f) => n + f.size, 0);
  if (total > budget) {
    throw new Error(`Die Postfachdateien sind zusammen ${Math.round(total / 1e6)} MB groß. Bitte einen Ordner angeben (folder).`);
  }
  const q = s.query?.toLowerCase();
  const field = s.field ?? "any";
  const hits: Hit[] = [];
  let scanned = 0;
  for (const folder of folders) {
    eachMessage(profile, folder, (id, raw) => {
      scanned++;
      const { headers } = splitHeaders(raw);
      if (isExpunged(headers)) return;
      const dateRaw = headers.get("date");
      const d = dateRaw ? new Date(dateRaw.replace(/\s*\([^)]*\)\s*$/, "")) : null;
      const date = d && !isNaN(d.getTime()) ? d : null;
      if (s.since && (!date || date < s.since)) return;
      if (q) {
        const h = (k: string) => decodeWords(headers.get(k) ?? "").toLowerCase();
        const head = field === "subject" ? h("subject") : field === "from" ? h("from")
          : field === "to" ? h("to") + " " + h("cc") : field === "any" ? [h("subject"), h("from"), h("to"), h("cc")].join(" ") : "";
        if (!head.includes(q)) {
          if (field !== "any" && field !== "body") return;
          const m = parseMail(raw);
          if (!(m.text.toLowerCase().includes(q) || m.attachments.some((a) => a.toLowerCase().includes(q)))) return;
        }
      }
      hits.push({ id, folder, date, raw });
      // Speicher begrenzen: nur die neuesten behalten
      if (hits.length > s.limit * 4 + 200) {
        hits.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
        hits.length = s.limit;
      }
    });
  }
  hits.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
  const messages = hits.slice(0, s.limit).map((h) => {
    const m = parseMail(h.raw);
    return {
      id: h.id,
      date: m.date ?? h.date,
      folder: h.folder.name,
      account: h.folder.account,
      subject: m.subject,
      from: m.from,
      to: m.to,
      preview: m.text.replace(/\s+/g, " ").slice(0, 200),
      ...(m.attachments.length ? { attachments: m.attachments } : {}),
    };
  });
  return { count: messages.length, scanned_messages: scanned, folders: folders.length, messages };
}

/** Liest ab offset (dort steht die "From "-Zeile) bis zur nächsten Mail, höchstens 30 MB. */
function readMboxMessage(file: string, offset: number, id: string): Buffer {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(5);
    fs.readSync(fd, head, 0, 5, offset);
    if (head.toString("latin1") !== "From ") throw new Error(`Mail nicht gefunden (das Postfach wurde inzwischen geändert): ${id}`);
    const parts: Buffer[] = [];
    const chunk = Buffer.alloc(1 << 20);
    let pos = offset;
    let len = 0;
    while (len < 30_000_000) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
      if (n <= 0) break;
      parts.push(Buffer.from(chunk.subarray(0, n)));
      len += n;
      pos += n;
      const all = Buffer.concat(parts);
      const end = all.indexOf("\n\nFrom ", 5) >= 0 ? all.indexOf("\n\nFrom ", 5) : all.indexOf("\r\n\r\nFrom ", 5);
      if (end >= 0) return all.subarray(all.indexOf(10) + 1, end + 1);
    }
    const all = Buffer.concat(parts);
    return all.subarray(all.indexOf(10) + 1);
  } finally {
    fs.closeSync(fd);
  }
}

/** Eine Mail über ihre ID lesen. Die ID muss zu einem echten Mailordner des Profils gehören. */
export function readFileMessage(profile: string, id: string) {
  const m = id.match(/^(.+)#(\d+)$/);
  if (!m) throw new Error(`Ungültige Mail-ID: ${id}`);
  const [, ref, offStr] = m;
  const all = listFolderFiles(profile);
  let folder = all.find((f) => f.kind === "mbox" && f.rel === ref);
  let file: string;
  if (folder) {
    file = path.join(profile, folder.rel);
  } else {
    const md = ref.match(/^(.+)\/cur\/([^/]+)$/);
    folder = md ? all.find((f) => f.kind === "maildir" && f.rel === md[1]) : undefined;
    if (!folder || !md || md[2].startsWith(".")) throw new Error(`Mail nicht gefunden: ${id}`);
    file = path.join(profile, folder.rel, "cur", md[2]);
  }
  let raw: Buffer | null = null;
  if (folder.kind === "mbox") {
    raw = readMboxMessage(file, Number(offStr), id);
  } else {
    raw = fs.readFileSync(file);
  }
  const mail = parseMail(raw);
  return {
    id,
    folder: folder.name,
    account: folder.account,
    date: mail.date,
    subject: mail.subject,
    from: mail.from,
    to: mail.to,
    ...(mail.cc ? { cc: mail.cc } : {}),
    message_id: mail.messageId,
    body: mail.text.slice(0, 100_000),
    ...(mail.attachments.length ? { attachments: mail.attachments } : {}),
  };
}
