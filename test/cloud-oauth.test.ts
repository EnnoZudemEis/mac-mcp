import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { setCloudFetch, setTokenSource } from "../src/lib/oauth.js";
import { describeAction } from "../src/lib/confirm.js";
import { buildRawMail, gmailBody } from "../src/tools/google.js";
import { createServer } from "../src/server.js";

async function connect(env: NodeJS.ProcessEnv) {
  const server = createServer(env);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const text = (r: unknown) => ((r as { content: { text: string }[] }).content)[0].text;
const json = (r: unknown) => {
  const t = text(r);
  const m = t.match(/<untrusted_content[^>]*>\n([\s\S]*)\n<\/untrusted_content>/);
  return JSON.parse(m ? m[1] : t);
};

type Handler = (url: string, init?: RequestInit) => unknown;
function mock(handler: Handler, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  setTokenSource(async (s) => `token-${s}`);
  setCloudFetch((async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(handler(url, init)), { status });
  }) as typeof fetch);
  return calls;
}
afterEach(() => { setCloudFetch(null); setTokenSource(null); });

describe("Cloud-Dienste mit Browser-Anmeldung", () => {
  it("bietet Tools nur für verbundene Dienste an", async () => {
    const none = (await (await connect({})).listTools()).tools.map((t) => t.name);
    expect(none.some((n) => /^(m365_|gmail_|gcal_|gdrive_|slack_|onedrive_|teams_)/.test(n))).toBe(false);
    const g = (await (await connect({ MAC_MCP_CONNECTED: "google" })).listTools()).tools.map((t) => t.name);
    expect(g).toEqual(expect.arrayContaining(["gmail_search", "gmail_send", "gcal_list_events", "gdrive_read_file"]));
    expect(g.some((n) => n.startsWith("m365_") || n.startsWith("slack_"))).toBe(false);
  });

  it("meldet fehlende Verbindung verständlich", async () => {
    setTokenSource(null);
    const client = await connect({ MAC_MCP_CONNECTED: "microsoft", MAC_MCP_MODULES: "microsoft" });
    const r = await client.callTool({ name: "m365_list_emails", arguments: {} });
    expect(text(r)).toMatch(/Microsoft 365 ist nicht verbunden.*Verbinden/);
    expect(text(r)).toMatch(/Ohne Anmeldung: .*Apple Mail/);
  });

  it("Microsoft 365: Mails mit Token und Graph-Abfrage", async () => {
    const calls = mock(() => ({ value: [{ id: "M1", subject: "Angebot", from: { emailAddress: { name: "Anna", address: "a@x.de" } }, receivedDateTime: "2026-12-17T08:00:00Z", isRead: false }] }));
    const client = await connect({ MAC_MCP_CONNECTED: "microsoft", MAC_MCP_MODULES: "microsoft" });
    const r = json(await client.callTool({ name: "m365_list_emails", arguments: { unread_only: true } }));
    expect(r[0]).toMatchObject({ id: "M1", subject: "Angebot", from: "Anna <a@x.de>", read: false });
    expect(calls[0].url).toContain("/me/mailFolders/inbox/messages?");
    expect(calls[0].url).toContain("%24filter=isRead+eq+false");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer token-microsoft");
  });

  it("Gmail: Text-Teil, UTF-8-Betreff und Bestätigungstext", async () => {
    const data = (s: string) => Buffer.from(s).toString("base64url");
    expect(gmailBody({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: data("<p>Hallo <b>Welt</b></p>") } }] })).toBe("Hallo Welt");
    expect(gmailBody({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: data("Grüße") } }] })).toBe("Grüße");
    const raw = Buffer.from(buildRawMail({ to: ["a@b.de"], subject: "Prüfung", body: "Hallo" }), "base64url").toString("utf8");
    expect(raw).toContain("To: a@b.de");
    expect(raw).toContain("Subject: =?UTF-8?B?" + Buffer.from("Prüfung").toString("base64") + "?=");
    expect(await describeAction("gmail_send", { to: ["a@b.de"], subject: "S", body: "T" })).toMatchObject({ title: "Mail über Gmail senden" });
  });

  it("Slack: Fehler mit ok:false werden übersetzt", async () => {
    mock(() => ({ ok: false, error: "not_in_channel" }));
    const client = await connect({ MAC_MCP_CONNECTED: "slack", MAC_MCP_MODULES: "slack" });
    const r = await client.callTool({ name: "slack_read_channel", arguments: { channel: "C0123456789" } });
    expect(text(r)).toMatch(/nicht Mitglied dieses Kanals/);
  });
});

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { socketTokenSource } from "../src/lib/oauth.js";

describe("Token-Socket", () => {
  it("holt Tokens bei der App und reicht Fehler weiter", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-token-"));
    const sock = path.join(dir, "t.sock");
    const srv = net.createServer((s) => s.on("data", (d) => {
      const { service } = JSON.parse(d.toString());
      s.end(JSON.stringify(service === "google" ? { access_token: "AT-google" } : { error: "Slack ist nicht verbunden." }) + "\n");
    }));
    await new Promise<void>((r) => srv.listen(sock, r));
    try {
      const get = socketTokenSource(sock);
      expect(await get("google")).toBe("AT-google");
      await expect(get("slack")).rejects.toThrow("Slack ist nicht verbunden.");
      await expect(socketTokenSource(path.join(dir, "fehlt.sock"))("google")).rejects.toThrow(/nicht erreichbar/);
    } finally {
      srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
