import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const json = (r: unknown) => {
  const t = ((r as { content: { text: string }[] }).content)[0].text;
  const m = t.match(/<untrusted_content[^>]*>\n([\s\S]*)\n<\/untrusted_content>/);
  return JSON.parse(m ? m[1] : t);
};

describe("Diagnose", () => {
  it("meldet Konfiguration und Probleme, auch ohne Helfer", async () => {
    const client = await connect({ MAC_MCP_MODULES: "system,mail", MAC_MCP_READONLY_MODULES: "mail" });
    const r = json(await client.callTool({ name: "mac_mcp_doctor", arguments: {} }));
    expect(r.configuration).toMatchObject({ modules: ["system", "mail"], read_only: false, read_only_modules: ["mail"] });
    expect(Array.isArray(r.problems)).toBe(true);
    expect(r.status).toMatch(/Probleme|Ordnung/);
  });
});

import { type ContactHit, isPhone, resolveEmail, resolveEmails, resolvePhoneOrEmail } from "../src/lib/recipients.js";

const BOOK: ContactHit[] = [
  { name: "Anna Test", emails: [{ label: "Privat", value: "anna@example.org" }], phones: [{ label: "Mobil", value: "+49 170 1111111" }, { label: "Arbeit", value: "+49 30 222222" }] },
  { name: "Anna Beispiel", emails: [{ label: "", value: "anna.b@example.org" }, { label: "Arbeit", value: "ab@firma.example" }], phones: [] },
  { name: "Ben Muster", emails: [{ label: "", value: "ben@example.org" }], phones: [{ label: "Privat", value: "030 1234567" }] },
];
const lookup = async (q: string) => BOOK.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));

describe("Empfänger über Kontakte", () => {
  it("lässt Adressen und Nummern unverändert", async () => {
    expect(await resolveEmail("x@y.de", lookup)).toBe("x@y.de");
    expect(await resolveEmail("Max <max@y.de>", lookup)).toBe("Max <max@y.de>");
    expect(await resolvePhoneOrEmail("+49 (170) 123-45", lookup)).toBe("+49 (170) 123-45");
    expect(isPhone("1234")).toBe(false);
  });

  it("löst eindeutige Namen auf, bevorzugt exakte Treffer und Mobilnummern", async () => {
    expect(await resolveEmail("Ben", lookup)).toBe("ben@example.org");
    expect(await resolveEmail("anna test", lookup)).toBe("anna@example.org");
    expect(await resolvePhoneOrEmail("Anna Test", lookup)).toBe("+49 170 1111111");
    expect(await resolvePhoneOrEmail("Ben Muster", lookup)).toBe("030 1234567");
    expect(await resolveEmails(["Ben", "c@d.de"], lookup)).toEqual(["ben@example.org", "c@d.de"]);
  });

  it("fragt bei Mehrdeutigkeit nach statt zu raten", async () => {
    await expect(resolveEmail("Anna", lookup)).rejects.toThrow(/nicht eindeutig.*anna@example\.org.*anna\.b@example\.org/);
    await expect(resolveEmail("Anna Beispiel", lookup)).rejects.toThrow(/<ab@firma\.example> \(Arbeit\)/);
    await expect(resolvePhoneOrEmail("Anna", lookup)).rejects.toThrow(/Anna Test; Anna Beispiel/);
    await expect(resolveEmail("Zoe", lookup)).rejects.toThrow(/Kein Kontakt/);
  });

  it("zeigt im Testlauf die Adresse, ohne Kontakte zu brauchen, wenn schon eine angegeben ist", async () => {
    const client = await connect({ MAC_MCP_MODULES: "mail" });
    const r = json(await client.callTool({ name: "send_email", arguments: { to: ["a@b.de"], subject: "Hallo", preview: true } }));
    expect(r).toMatchObject({ executed: false, action: "Mail senden", details: ["An: a@b.de", "Betreff: Hallo"] });
  });
});

import { parseShortcutList } from "../src/tools/system.js";

describe("Kurzbefehle", () => {
  it("liest Namen und IDs aus der shortcuts-Ausgabe", () => {
    expect(parseShortcutList("Pause (Test) (B85A0A04-6F35-4A62-90F9-8E8254820F92)\nOhne ID\n")).toEqual([
      { name: "Pause (Test)", id: "B85A0A04-6F35-4A62-90F9-8E8254820F92" },
      { name: "Ohne ID", id: null },
    ]);
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseLimit, RateLimiter } from "../src/lib/ratelimit.js";

describe("Rate-Limits", () => {
  it("liest Limits und lässt sie abschalten", () => {
    expect(parseLimit("5/2", "30/10")).toEqual({ max: 5, windowMs: 120_000 });
    expect(parseLimit("0", "30/10")).toBeNull();
    expect(parseLimit("quatsch", "30/10")).toEqual({ max: 30, windowMs: 600_000 });
  });

  it("bremst nach dem Limit und gibt das Zeitfenster wieder frei", () => {
    const r = new RateLimiter({ max: 2, windowMs: 1000 }, "Tests");
    r.check(0); r.record(0);
    r.check(10); r.record(10);
    expect(() => r.check(20)).toThrow(/Zu viele Tests.*höchstens 2/);
    expect(() => r.check(999)).toThrow();
    r.check(1001); // erster Eintrag abgelaufen
  });

  it("greift im Server, Testläufe zählen nicht", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-rate-"));
    try {
      const client = await connect({ MAC_MCP_MODULES: "files", MAC_MCP_ROOTS: dir, MAC_MCP_RATE_LIMIT_WRITE: "2/10", MAC_MCP_AUDIT: "0" });
      const make = (n: number) => client.callTool({ name: "file_create_folder", arguments: { path: path.join(dir, `test-${n}`) } });
      for (let i = 0; i < 3; i++) await client.callTool({ name: "file_trash", arguments: { path: dir + "/x", preview: true } });
      expect((await make(1)).isError).toBeFalsy();
      expect((await make(2)).isError).toBeFalsy();
      const third = await make(3);
      expect(third.isError).toBe(true);
      expect(fs.existsSync(path.join(dir, "test-3"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { limitOutput } from "../src/lib/tool.js";

describe("Ausgabe-Budget", () => {
  it("kürzt nur zu lange Ergebnisse und sagt, wie es weitergeht", () => {
    expect(limitOutput("kurz", 10)).toBe("kurz");
    const out = limitOutput("x".repeat(50), 10);
    expect(out.startsWith("x".repeat(10) + "\n")).toBe(true);
    expect(out).toMatch(/nach 10 von 50 Zeichen gekürzt.*enger filtern/);
  });
});

import { composeWeek, weekRange } from "../src/tools/brief.js";

describe("Wochenüberblick", () => {
  const now = new Date(2026, 11, 16, 10, 0); // Mittwoch, 16.12.2026
  it("berechnet Wochen von Montag bis Sonntag mit Kalenderwoche", () => {
    expect(weekRange("this", now)).toMatchObject({ first: "2026-12-14", last: "2026-12-20", label: "KW 51 (2026-12-14 bis 2026-12-20)", past: false });
    expect(weekRange("next", now).first).toBe("2026-12-21");
    expect(weekRange("last", now)).toMatchObject({ first: "2026-12-07", past: true });
    expect(weekRange("2027-01-01", now)).toMatchObject({ first: "2026-12-28", label: "KW 53 (2026-12-28 bis 2027-01-03)" });
  });

  it("gruppiert Termine nach Tagen, zählt belegte Zeit und Erinnerungen", () => {
    const range = weekRange("this", now);
    const ev = (start: string, end: string, extra = {}) => ({ title: "T", start, end, all_day: false, location: "", calendar: "Arbeit", ...extra });
    const r = composeWeek(range,
      { events: [ev("2026-12-17T10:00:00+01:00", "2026-12-17T12:00:00+01:00"), ev("2026-12-17T14:00:00+01:00", "2026-12-17T15:00:00+01:00", { busy: false }), ev("2026-12-18T00:00:00+01:00", "2026-12-18T23:59:59+01:00", { all_day: true })] },
      { reminders: [{ name: "A", due: "2026-12-18T09:00:00+01:00", list: "L", priority: 0 }, { name: "B", due: "2026-12-01T09:00:00+01:00", list: "L", priority: 0 }] },
      [{ account: "X", unread: 3 }],
      now,
    );
    const days = r.days as { date: string; busy_minutes: number; events: unknown[] }[];
    expect(days.find((d) => d.date === "2026-12-17")).toMatchObject({ busy_minutes: 120 });
    expect(days.find((d) => d.date === "2026-12-18")!.events).toHaveLength(1);
    expect(r.summary).toMatch(/^3 Termine, 2 Stunden belegt, am vollsten: Donnerstag · .* Stunden frei .* · 1 Erinnerung fällig, 1 überfällig · 3 ungelesene Mails$/);
    expect((r.free_time as { workday_hours: number }).workday_hours).toBeGreaterThan(20);
  });
});

import { isPhysicalLocation } from "../src/tools/brief.js";

describe("Wann muss ich los?", () => {
  it("unterscheidet echte Orte von Online-Terminen", () => {
    expect(isPhysicalLocation("Hauptstraße 5, 10115 Berlin")).toBe(true);
    expect(isPhysicalLocation("Café Einstein")).toBe(true);
    expect(isPhysicalLocation("https://zoom.us/j/123")).toBe(false);
    expect(isPhysicalLocation("Microsoft Teams-Besprechung")).toBe(false);
    expect(isPhysicalLocation("Online")).toBe(false);
  });
});

import { describeAction } from "../src/lib/confirm.js";
import { undoFor } from "../src/lib/undo.js";

describe("Mail-Regeln", () => {
  it("beschreibt die Regel im Dialog und lässt sie zurücknehmen", async () => {
    const d = await describeAction("create_mail_rule", {
      name: "Rechnungen", conditions: [{ field: "subject", value: "Rechnung" }], move_to: { account: "A", folder: "Rechnungen" }, mark_read: true,
    });
    expect(d?.details).toEqual(["Name: Rechnungen", "Wenn subject contains „Rechnung“", "Verknüpfung: alle Bedingungen", "Verschieben nach: A/Rechnungen", "Als gelesen markieren"]);
    expect(undoFor("create_mail_rule", {}, { name: "Rechnungen" })).toMatchObject({ action: "delete_mail_rule", data: { name: "Rechnungen" } });
  });

  it("bietet keine Weiterleitung oder Auto-Antwort an", async () => {
    const client = await connect({ MAC_MCP_MODULES: "mail" });
    const tool = (await client.listTools()).tools.find((t) => t.name === "create_mail_rule")!;
    const props = Object.keys(tool.inputSchema.properties ?? {});
    expect(props).not.toContain("forward_to");
    expect(props.some((p) => /forward|redirect|reply|delete|script/.test(p))).toBe(false);
  });
});

import { checkRange } from "../src/tools/calendar.js";

describe("Zu große Abfragen", () => {
  it("lehnt zu lange Zeiträume mit Hinweis ab", () => {
    expect(() => checkRange("2026-01-01", "2026-12-31", 366, "x")).not.toThrow();
    expect(() => checkRange("2020-01-01", "2026-12-31", 366, "list_calendar_events")).toThrow(/Zeitraum zu lang für list_calendar_events.*höchstens 366/);
  });
});

import { weatherText } from "../src/tools/weather.js";

describe("Wetter", () => {
  it("ist standardmäßig aus und nur ausdrücklich ladbar", async () => {
    const off = await connect({});
    expect((await off.listTools()).tools.some((t) => t.name === "get_weather")).toBe(false);
    const on = await connect({ MAC_MCP_MODULES: "weather" });
    expect((await on.listTools()).tools.map((t) => t.name)).toEqual(["get_weather"]);
    expect(weatherText(61)).toBe("leichter Regen");
  });
});

describe("Semantische Suche", () => {
  it("bietet nur Quellen an, deren Bereich geladen ist", async () => {
    const client = await connect({ MAC_MCP_MODULES: "search,notes" });
    const tool = (await client.listTools()).tools.find((t) => t.name === "semantic_index_update")!;
    expect(tool.description).toBeTruthy();
    const sources = (tool.inputSchema.properties as Record<string, { description?: string }>).sources;
    expect(sources.description).toMatch(/Standard: alle verfügbaren \(notes\)/);
  });
});

import { hostAllowed, startHttpServer, tokenMatches } from "../src/http.js";

describe("HTTP-Zugang", () => {
  it("prüft Token und Host", () => {
    expect(tokenMatches("Bearer abc", "abc")).toBe(true);
    expect(tokenMatches("Bearer abd", "abc")).toBe(false);
    expect(tokenMatches(undefined, "abc")).toBe(false);
    expect(hostAllowed("127.0.0.1:47300", 47300)).toBe(true);
    expect(hostAllowed("localhost:47300", 47300)).toBe(true);
    expect(hostAllowed("evil.example:47300", 47300)).toBe(false);
  });

  it("verlangt ein langes Token und lehnt Anfragen ohne Token ab", async () => {
    await expect(startHttpServer(47399, "kurz")).rejects.toThrow(/mindestens 24/);
    const srv = await startHttpServer(47398, "x".repeat(32), { MAC_MCP_MODULES: "system" });
    try {
      const res = await fetch("http://127.0.0.1:47398/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      expect(res.status).toBe(401);
    } finally {
      srv.close();
    }
  });
});

import { notionBlocksToText, notionTitle, setFetch } from "../src/tools/cloud.js";

describe("Cloud-Dienste", () => {
  it("erscheinen nur mit Token", async () => {
    const none = (await (await connect({})).listTools()).tools.map((t) => t.name);
    expect(none.some((n) => n.startsWith("todoist_") || n.startsWith("notion_"))).toBe(false);
    const withTokens = (await (await connect({ MAC_MCP_TODOIST_TOKEN: "t", MAC_MCP_NOTION_TOKEN: "n" })).listTools()).tools.map((t) => t.name);
    expect(withTokens).toEqual(expect.arrayContaining(["todoist_list_tasks", "todoist_create_task", "notion_search", "notion_read_page", "notion_create_page"]));
  });

  it("Todoist: Filter, Projekte, Priorität und Anlegen", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    setFetch((async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const body = url.includes("/projects")
        ? { results: [{ id: "P1", name: "Arbeit" }] }
        : url.includes("/tasks/filter")
          ? { results: [{ id: "T1", content: "Angebot schicken", project_id: "P1", priority: 4, due: { date: "2026-12-17", string: "heute" } }] }
          : { id: "T2", content: JSON.parse(String(init?.body)).content, priority: 4 };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    try {
      const client = await connect({ MAC_MCP_MODULES: "todoist", MAC_MCP_TODOIST_TOKEN: "geheim" });
      const list = json(await client.callTool({ name: "todoist_list_tasks", arguments: {} }));
      expect(list.tasks[0]).toMatchObject({ content: "Angebot schicken", project: "Arbeit", priority: 1, due: "2026-12-17" });
      expect(calls[0].url).toContain("/api/v1/tasks/filter?query=today+%7C+overdue");
      expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer geheim");
      await client.callTool({ name: "todoist_create_task", arguments: { content: "Test", due: "morgen", priority: 1, project: "arbeit" } });
      const post = calls.find((c) => c.init?.method === "POST")!;
      expect(JSON.parse(String(post.init!.body))).toMatchObject({ content: "Test", due_string: "morgen", due_lang: "de", priority: 4, project_id: "P1" });
    } finally {
      setFetch((...a) => fetch(...a));
    }
  });

  it("Notion: Titel und Blöcke als Text", () => {
    expect(notionTitle({ properties: { Name: { type: "title", title: [{ plain_text: "Projektplan" }] } } })).toBe("Projektplan");
    expect(notionBlocksToText([
      { type: "heading_2", heading_2: { rich_text: [{ plain_text: "Ziele" }] } },
      { type: "to_do", to_do: { rich_text: [{ plain_text: "Budget" }], checked: true } },
      { type: "bulleted_list_item", bulleted_list_item: { rich_text: [{ plain_text: "Team" }] } },
    ])).toBe("## Ziele\n[x] Budget\n- Team");
  });

  it("meldet ungültige Tokens verständlich", async () => {
    setFetch((async () => new Response("{}", { status: 401 })) as typeof fetch);
    try {
      const client = await connect({ MAC_MCP_MODULES: "notion", MAC_MCP_NOTION_TOKEN: "x" });
      const r = await client.callTool({ name: "notion_search", arguments: {} });
      expect((r.content as { text: string }[])[0].text).toMatch(/Token ungültig.*Cloud-Dienste/);
    } finally {
      setFetch((...a) => fetch(...a));
    }
  });
});

import { accountsFromPrefs, mailtoUrl, parsePrefs } from "../src/tools/thunderbird.js";

describe("Thunderbird", () => {
  it("liest Konten aus prefs.js", () => {
    const prefs = parsePrefs([
      'user_pref("mail.accountmanager.accounts", "account1,account2");',
      'user_pref("mail.account.account1.server", "server1");',
      'user_pref("mail.account.account1.identities", "id1");',
      'user_pref("mail.server.server1.type", "imap");',
      'user_pref("mail.server.server1.hostname", "imap.example.org");',
      'user_pref("mail.server.server1.name", "Arbeit");',
      'user_pref("mail.identity.id1.useremail", "test@example.org");',
      'user_pref("mail.account.account2.server", "server2");',
      'user_pref("mail.server.server2.type", "none");',
      'user_pref("mail.server.server2.name", "Lokale Ordner");',
      'user_pref("browser.cache.disk.capacity", 1024);',
    ].join("\n"));
    expect(prefs.get("browser.cache.disk.capacity")).toBe(1024);
    expect(accountsFromPrefs(prefs)).toEqual([
      { id: "account1", name: "Arbeit", type: "imap", host: "imap.example.org", emails: ["test@example.org"] },
      { id: "account2", name: "Lokale Ordner", type: "Lokale Ordner", host: undefined, emails: [] },
    ]);
  });

  it("baut sichere mailto-Links und lehnt Einschleusung ab", () => {
    expect(mailtoUrl({ to: ["a@b.de"], subject: "Grüße & mehr", body: "Zeile 1\nZeile 2" }))
      .toBe("mailto:a%40b.de?subject=Gr%C3%BC%C3%9Fe%20%26%20mehr&body=Zeile%201%0AZeile%202");
    expect(() => mailtoUrl({ to: ["a@b.de?bcc=evil@x.de"] })).toThrow(/Ungültige Adresse/);
    expect(() => mailtoUrl({ to: ["a@b.de,c@d.de"] })).toThrow(/Ungültige Adresse/);
  });
});
