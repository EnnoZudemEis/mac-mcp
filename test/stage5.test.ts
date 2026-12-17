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
const json = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content)[0].text);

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
