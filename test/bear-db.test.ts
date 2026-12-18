import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Prüft den Bear-Leser des Helfers gegen eine nachgebaute Bear-2-Datenbank (ohne Bear).
const sqlite = (() => {
  try {
    execFileSync("sqlite3", ["-version"]);
    return true;
  } catch {
    return false;
  }
})();
const HELPER_PATH = process.env.MAC_MCP_HELPER ?? path.resolve("dist/bin/mac-mcp-helper");
const ready = sqlite && fs.existsSync(HELPER_PATH);

const SCHEMA = `
CREATE TABLE ZSFNOTE (Z_PK INTEGER PRIMARY KEY, ZTITLE VARCHAR, ZTEXT VARCHAR, ZUNIQUEIDENTIFIER VARCHAR, ZCREATIONDATE TIMESTAMP,
  ZMODIFICATIONDATE TIMESTAMP, ZTRASHED INTEGER, ZARCHIVED INTEGER, ZPINNED INTEGER, ZENCRYPTED INTEGER, ZPERMANENTLYDELETED INTEGER);
CREATE TABLE ZSFNOTETAG (Z_PK INTEGER PRIMARY KEY, ZTITLE VARCHAR);
CREATE TABLE Z_5TAGS (Z_5NOTES INTEGER, Z_13TAGS INTEGER);
INSERT INTO ZSFNOTE VALUES (1,'Umzug Planung','Kartons für die Küche bestellen.','AAA-1',788000000,788100000,0,0,1,0,0);
INSERT INTO ZSFNOTE VALUES (2,'Tresor','geheim','BBB-2',788000000,788200000,0,0,0,1,0);
INSERT INTO ZSFNOTE VALUES (3,'Alt','Umzug von 2020','CCC-3',700000000,700000000,1,0,0,0,0);
INSERT INTO ZSFNOTE VALUES (4,'Archiv Umzug','archiviert','DDD-4',700000000,700000001,0,1,0,0,0);
INSERT INTO ZSFNOTETAG VALUES (10,'privat'),(11,'privat/haus'),(12,'arbeit');
INSERT INTO Z_5TAGS VALUES (1,11),(1,12),(2,10);
`;

describe.skipIf(!ready)("Bear-Datenbank (Helfer)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-bear-"));
  const db = path.join(dir, "database.sqlite");
  if (ready) execFileSync("sqlite3", [db], { input: SCHEMA });
  const call = (action: string, args: object) => {
    try {
      return JSON.parse(execFileSync(HELPER_PATH, [action, JSON.stringify(args)], { env: { ...process.env, MAC_MCP_BEAR_DB: db }, stdio: ["ignore", "pipe", "pipe"] }).toString());
    } catch (e) {
      // Bei Fehlern endet der Helfer mit Exit-Code ≠ 0 und schreibt {"error": …} nach stderr.
      const err = e as { stdout?: Buffer; stderr?: Buffer };
      return JSON.parse(String(err.stderr ?? "").trim() || String(err.stdout ?? "").trim() || "{}");
    }
  };

  it("sucht mit Umlauten, Tags und ohne Papierkorb, Archiv nur auf Wunsch", () => {
    expect(call("bear.search", { query: "küche" }).notes.map((n: { id: string }) => n.id)).toEqual(["AAA-1"]);
    expect(call("bear.search", { query: "umzug" }).total).toBe(1);
    expect(call("bear.search", { query: "umzug", include_archived: true }).total).toBe(2);
    const byTag = call("bear.search", { tag: "privat" }).notes;
    expect(byTag.map((n: { id: string }) => n.id).sort()).toEqual(["AAA-1", "BBB-2"]);
    expect(call("bear.tags", {}).tags).toEqual([
      { tag: "arbeit", notes: 1 }, { tag: "privat", notes: 1 }, { tag: "privat/haus", notes: 1 },
    ]);
  });

  it("liefert verschlüsselte Notizen ohne Inhalt und keine aus dem Papierkorb", () => {
    const t = call("bear.read", { id: "BBB-2" });
    expect(t).toMatchObject({ encrypted: true, text: "", tags: ["privat"] });
    expect(call("bear.search", { query: "geheim" }).total).toBe(0);
    expect(call("bear.read", { id: "CCC-3" }).error).toMatch(/nicht gefunden/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
