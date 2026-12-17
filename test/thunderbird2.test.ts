import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeWords, parseMail } from "../src/lib/mime.js";
import { imapUtf7Decode, listFolderFiles, readFileMessage, searchFiles } from "../src/lib/mbox.js";
import { expand, parseRule } from "../src/lib/recurrence.js";
import { calendarsFromPrefs, eventsInRange, parsePrefs, tbTime } from "../src/tools/thunderbird.js";

const crlf = (s: string) => s.replace(/\n/g, "\r\n");

describe("MIME", () => {
  it("dekodiert kodierte Wörter (B und Q, verschiedene Zeichensätze)", () => {
    expect(decodeWords("=?UTF-8?B?R3LDvMOfZQ==?=")).toBe("Grüße");
    expect(decodeWords("=?ISO-8859-1?Q?M=FCller?= <m@example.org>")).toBe("Müller <m@example.org>");
    expect(decodeWords("=?utf-8?q?Hallo_?= =?utf-8?q?Welt?=")).toBe("Hallo Welt");
  });

  it("liest multipart mit Quoted-Printable, Base64 und RFC-2231-Dateinamen", () => {
    const raw = Buffer.from(crlf(`From: =?utf-8?q?J=C3=BCrgen?= <j@example.org>
To: a@example.org
Subject: =?utf-8?B?VGVzdCDDpMO2w7w=?=
Date: Tue, 15 Dec 2026 10:00:00 +0100
Message-ID: <abc@example.org>
Content-Type: multipart/mixed; boundary="XX"

--XX
Content-Type: multipart/alternative; boundary=YY

--YY
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

Sch=F6ne Gr=FC=DFe, eine lange Zeile mit weichem =
Umbruch.
--YY
Content-Type: text/html; charset=utf-8

<p>HTML</p>
--YY--
--XX
Content-Type: application/pdf
Content-Disposition: attachment; filename*=utf-8''Rechnung%20M%C3%A4rz.pdf
Content-Transfer-Encoding: base64

JVBERi0=
--XX--
`));
    const m = parseMail(raw);
    expect(m.subject).toBe("Test äöü");
    expect(m.from).toBe("Jürgen <j@example.org>");
    expect(m.text).toBe("Schöne Grüße, eine lange Zeile mit weichem Umbruch.");
    expect(m.attachments).toEqual(["Rechnung März.pdf"]);
    expect(m.messageId).toBe("abc@example.org");
    expect(m.date?.toISOString()).toBe("2026-12-15T09:00:00.000Z");
  });

  it("nimmt HTML, wenn es keinen Text-Teil gibt", () => {
    const m = parseMail(Buffer.from("Subject: x\nContent-Type: text/html; charset=utf-8\nContent-Transfer-Encoding: base64\n\n" +
      Buffer.from("<p>Hallo <b>Welt</b></p><p>Zweite</p>").toString("base64") + "\n"));
    expect(m.text).toContain("Hallo Welt");
    expect(m.text).toContain("Zweite");
  });
});

function makeProfile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-mcp-tb-"));
  const server = path.join(dir, "ImapMail", "imap.example.org");
  fs.mkdirSync(path.join(server, "INBOX.sbd"), { recursive: true });
  const mail = (i: number, subject: string, date: string, extra = "", body = "Text") =>
    `From - Mon Jan  1 00:00:00 2026\nX-Mozilla-Status: ${extra || "0001"}\nFrom: Absender ${i} <s${i}@example.org>\nTo: ich@example.org\n` +
    `Subject: ${subject}\nDate: ${date}\nMessage-ID: <m${i}@example.org>\n\n${body}\n\n`;
  fs.writeFileSync(path.join(server, "INBOX"),
    mail(1, "Erste", "Mon, 14 Dec 2026 08:00:00 +0100", "", "Inhalt mit Zauberwort\n>From escaped line") +
    mail(2, "Gelöscht", "Mon, 14 Dec 2026 09:00:00 +0100", "0009") +
    mail(3, "=?utf-8?q?Dritte_=C3=A4?=", "Tue, 15 Dec 2026 10:00:00 +0100"));
  fs.writeFileSync(path.join(server, "INBOX.msf"), "mork");
  fs.writeFileSync(path.join(server, "Entw&APw-rfe"), mail(4, "Entwurf", "Wed, 16 Dec 2026 10:00:00 +0100"));
  fs.writeFileSync(path.join(server, "INBOX.sbd", "Projekte"), mail(5, "Projekt", "Thu, 17 Dec 2026 10:00:00 +0100"));
  fs.writeFileSync(path.join(server, "msgFilterRules.dat"), "x");
  return dir;
}

describe("Postfachdateien", () => {
  it("dekodiert IMAP-Ordnernamen", () => {
    expect(imapUtf7Decode("Entw&APw-rfe")).toBe("Entwürfe");
    expect(imapUtf7Decode("A&-B")).toBe("A&B");
  });

  it("findet Ordner samt Unterordnern, ohne .msf und Filterregeln", () => {
    const p = makeProfile();
    const names = listFolderFiles(p).map((f) => f.name).sort();
    expect(names).toEqual(["Entwürfe", "INBOX", "Projekte"]);
  });

  it("listet neueste zuerst, überspringt gelöschte, sucht im Text", () => {
    const p = makeProfile();
    const all = searchFiles(p, { limit: 10 });
    expect(all.messages.map((m) => m.subject)).toEqual(["Projekt", "Entwurf", "Dritte ä", "Erste"]);
    const inbox = searchFiles(p, { folder: "inbox", limit: 10 });
    expect(inbox.messages).toHaveLength(2);
    const hit = searchFiles(p, { query: "zauberwort", limit: 10 });
    expect(hit.messages.map((m) => m.subject)).toEqual(["Erste"]);
    expect(searchFiles(p, { query: "dritte", field: "subject", limit: 10 }).messages).toHaveLength(1);
    expect(searchFiles(p, { query: "zauberwort", field: "subject", limit: 10 }).messages).toHaveLength(0);
    expect(() => searchFiles(p, { folder: "gibtsnicht", limit: 1 })).toThrow(/Ordner nicht gefunden/);
  });

  it("liest eine Mail über ihre ID und lehnt fremde Pfade ab", () => {
    const p = makeProfile();
    const first = searchFiles(p, { query: "zauberwort", limit: 1 }).messages[0];
    const m = readFileMessage(p, first.id);
    expect(m.subject).toBe("Erste");
    expect(m.body).toContain(">From escaped line");
    expect(m.body).not.toContain("Gelöscht");
    expect(() => readFileMessage(p, "../../../etc/passwd#0")).toThrow(/nicht gefunden/);
    expect(() => readFileMessage(p, "ImapMail/imap.example.org/INBOX.msf#0")).toThrow(/nicht gefunden/);
    expect(() => readFileMessage(p, "ImapMail/imap.example.org/INBOX#7")).toThrow(/geändert/);
  });
});

describe("Serientermine", () => {
  const d = (s: string) => new Date(s);

  it("wöchentlich an zwei Tagen, mit Ausnahme", () => {
    const { rule } = parseRule("RRULE:FREQ=WEEKLY;BYDAY=MO,WE");
    const occ = expand(rule!, d("2026-12-07T09:00"), 3600e3, d("2026-12-07T00:00"), d("2026-12-20T23:59"), [d("2026-12-09T09:00")]);
    expect(occ.map((x) => x.getDate())).toEqual([7, 14, 16]);
  });

  it("monatlich am letzten Freitag, mit COUNT", () => {
    const { rule } = parseRule("RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3");
    const occ = expand(rule!, d("2026-10-30T15:00"), 0, d("2026-01-01T00:00"), d("2027-12-31T00:00"));
    expect(occ.map((x) => `${x.getMonth() + 1}-${x.getDate()}`)).toEqual(["10-30", "11-27", "12-25"]);
  });

  it("UNTIL als reines Datum schließt den Tag ein; Uhrzeit bleibt über die Zeitumstellung", () => {
    const { rule } = parseRule("RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261029");
    const occ = expand(rule!, d("2026-10-23T09:00"), 0, d("2026-10-01T00:00"), d("2026-11-30T00:00"));
    expect(occ.map((x) => x.getDate())).toEqual([23, 25, 27, 29]);
    expect(occ.every((x) => x.getHours() === 9)).toBe(true);
  });

  it("jährlich, Geburtstag", () => {
    const { rule } = parseRule("RRULE:FREQ=YEARLY");
    const occ = expand(rule!, d("2020-03-05T00:00"), 864e5, d("2026-01-01T00:00"), d("2026-12-31T00:00"));
    expect(occ.map((x) => x.getFullYear())).toEqual([2026]);
  });
});

describe("Thunderbird-Kalender", () => {
  it("liest Kalender aus prefs.js", () => {
    const prefs = parsePrefs([
      'user_pref("calendar.registry.abc.name", "Privat");',
      'user_pref("calendar.registry.abc.type", "storage");',
      'user_pref("calendar.registry.abc.uri", "moz-storage-calendar://");',
      'user_pref("calendar.registry.def.name", "Arbeit");',
      'user_pref("calendar.registry.def.type", "caldav");',
      'user_pref("calendar.registry.def.uri", "https://dav.example.org/cal/");',
    ].join("\n"));
    expect(calendarsFromPrefs(prefs)).toEqual([
      { id: "abc", name: "Privat", type: "storage", disabled: false },
      { id: "def", name: "Arbeit", type: "caldav", server: "dav.example.org", disabled: false },
    ]);
  });

  it("ganztägige Zeiten sind Wandzeit", () => {
    const us = Date.UTC(2026, 11, 24) * 1000;
    const t = tbTime(us, "UTC", true);
    expect([t.getFullYear(), t.getMonth(), t.getDate(), t.getHours()]).toEqual([2026, 11, 24, 0]);
  });

  it("klappt Serien auf, berücksichtigt verschobene Vorkommen", () => {
    const local = (s: string) => new Date(s).getTime() * 1000;
    const raw = [
      { calendar_id: "abc", id: "s1", title: "Jour fixe", start: local("2026-12-01T10:00"), end: local("2026-12-01T11:00"), tz: "Europe/Berlin", flags: 16,
        recurrence: ["RRULE:FREQ=WEEKLY"], props: { location: "Büro" } },
      { calendar_id: "abc", id: "s1", title: "Jour fixe (verschoben)", start: local("2026-12-16T14:00"), end: local("2026-12-16T15:00"), tz: "Europe/Berlin", flags: 0,
        recurrence_id: local("2026-12-15T10:00") },
      { calendar_id: "abc", id: "e1", title: "Einzeln", start: local("2026-12-17T09:00"), end: local("2026-12-17T09:30"), tz: "Europe/Berlin", flags: 0 },
      { calendar_id: "abc", id: "a1", title: "Heiligabend", start: Date.UTC(2026, 11, 24) * 1000, end: Date.UTC(2026, 11, 25) * 1000, tz: "UTC", flags: 8 },
    ];
    const ev = eventsInRange(raw, new Date("2026-12-14T00:00"), new Date("2026-12-24T23:59"));
    expect(ev.map((e) => e.title)).toEqual(["Jour fixe (verschoben)", "Einzeln", "Jour fixe", "Heiligabend"]);
    expect(ev[0]).toMatchObject({ changed: true, location: "Büro" });
    expect(ev[3]).toMatchObject({ all_day: true, start: "2026-12-24", end: "2026-12-24" });
  });
});
