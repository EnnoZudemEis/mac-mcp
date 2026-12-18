import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configurePolicy } from "../src/lib/policy.js";
import { formatDaily, inVault, listVaults, parseNote, safeFileName } from "../src/tools/obsidian.js";
import { createServer } from "../src/server.js";

let root: string;
let vault: string;
let client: Client;

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;
const json = (r: unknown) => JSON.parse(text(r).replace(/^[\s\S]*?<untrusted_content[^>]*>\n/, "").replace(/\n<\/untrusted_content>$/, ""));

beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-obsidian-")));
  vault = path.join(root, "Test-Vault");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  fs.mkdirSync(path.join(vault, "Projekte"));
  fs.mkdirSync(path.join(vault, "Privat"));
  fs.writeFileSync(path.join(vault, ".obsidian/daily-notes.json"), JSON.stringify({ folder: "Journal", format: "YYYY-MM-DD" }));
  fs.writeFileSync(path.join(vault, "Projekte/Umzug.md"), "---\ntags: [umzug, privat/haus]\n---\n# Umzug\nKartons bestellen. Siehe [[Checkliste]] und [[Projekte/Budget|Budget]].\n");
  fs.writeFileSync(path.join(vault, "Checkliste.md"), "- Strom ummelden #todo\n- Zurück zu [[Umzug]]\n");
  fs.writeFileSync(path.join(vault, "Privat/Tagebuch.md"), "Geheimer Umzug-Gedanke\n");
  fs.writeFileSync(path.join(vault, ".obsidian/workspace.md"), "Umzug intern\n");
  process.env.MAC_MCP_OBSIDIAN_VAULTS = vault;
  const policy = path.join(root, "policy.json");
  fs.writeFileSync(policy, JSON.stringify({ exclude: { paths: [path.join(vault, "Privat")] } }));
  const server = createServer({ MAC_MCP_MODULES: "obsidian", MAC_MCP_ROOTS: root, MAC_MCP_POLICY_FILE: policy });
  client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterAll(() => {
  delete process.env.MAC_MCP_OBSIDIAN_VAULTS;
  configurePolicy({});
  fs.rmSync(root, { recursive: true, force: true });
});

describe("Obsidian: Hilfsfunktionen", () => {
  it("liest Frontmatter, Tags und Links", () => {
    const n = parseNote("---\ntags:\n  - a\n  - b/c\ntitle: \"X\"\n---\nText #inline und `#kein` [[Ziel#Abschnitt|Alias]] ![[Bild.png]] #123\n");
    expect(n.frontmatter).toEqual({ tags: ["a", "b/c"], title: "X" });
    expect(n.tags.sort()).toEqual(["a", "b/c", "inline"]);
    expect(n.links).toEqual(["Ziel", "Bild.png"]);
  });

  it("formatiert Daily-Note-Namen", () => {
    const d = new Date(2026, 11, 8);
    expect(formatDaily(undefined, d)).toBe("2026-12-08");
    expect(formatDaily("DD.MM.YYYY", d)).toBe("08.12.2026");
    expect(formatDaily("[Tag] YYYY-M-D", d)).toBe("Tag 2026-12-8");
    expect(formatDaily("dddd, YYYY", d)).toBe("2026-12-08"); // nicht unterstützt → Standard
  });

  it("macht Titel zu sicheren Dateinamen und bleibt im Vault", () => {
    expect(safeFileName("Plan: Q1/Q2 #wichtig?")).toBe("Plan- Q1-Q2 -wichtig-");
    expect(() => inVault(vault, "../../etc/passwd")).toThrow(/außerhalb des Vaults/);
  });

  it("findet Vaults aus der Umgebung", async () => {
    const v = await listVaults({ MAC_MCP_OBSIDIAN_VAULTS: vault }, path.join(root, "fehlt.json"));
    expect(v).toEqual([{ name: "Test-Vault", path: vault }]);
  });
});

describe("Obsidian-Tools", () => {
  it("sucht ohne .obsidian und ohne private Ordner", async () => {
    const r = json(await client.callTool({ name: "obsidian_search", arguments: { query: "umzug" } }));
    const paths = r.results.map((x: { path: string }) => x.path);
    expect(paths).toContain("Projekte/Umzug.md");
    expect(paths).not.toContain("Privat/Tagebuch.md");
    expect(paths.some((p: string) => p.startsWith(".obsidian"))).toBe(false);
    expect(r.results[0].path).toBe("Projekte/Umzug.md"); // Treffer im Titel zuerst
    const byTag = json(await client.callTool({ name: "obsidian_search", arguments: { tag: "privat" } }));
    expect(byTag.results.map((x: { path: string }) => x.path)).toEqual(["Projekte/Umzug.md"]);
  });

  it("liest Notizen mit Rückverweisen, auch über den Namen", async () => {
    const r = json(await client.callTool({ name: "obsidian_read", arguments: { note: "Umzug", backlinks: true } }));
    expect(r).toMatchObject({ path: "Projekte/Umzug.md", links: ["Checkliste", "Projekte/Budget"], backlinks: ["Checkliste.md"] });
    expect(r.tags).toContain("umzug");
    const priv = await client.callTool({ name: "obsidian_read", arguments: { note: "Privat/Tagebuch.md" } });
    expect(priv.isError).toBe(true);
    expect(text(priv)).toMatch(/Privat ausgeschlossen/);
  });

  it("legt Notizen an, ohne zu überschreiben, und ergänzt die Daily Note", async () => {
    const c = json(await client.callTool({ name: "obsidian_create_note", arguments: { title: "Idee", content: "Text", folder: "Neu", tags: ["x"] } }));
    expect(c.created).toBe("Neu/Idee.md");
    expect(fs.readFileSync(path.join(vault, "Neu/Idee.md"), "utf8")).toBe("---\ntags:\n  - x\n---\nText\n");
    const again = await client.callTool({ name: "obsidian_create_note", arguments: { title: "Idee", content: "neu", folder: "Neu" } });
    expect(again.isError).toBe(true);

    const d1 = json(await client.callTool({ name: "obsidian_append", arguments: { daily: true, text: "- erster Punkt" } }));
    expect(d1.created_daily_note).toBe(true);
    await client.callTool({ name: "obsidian_append", arguments: { daily: true, text: "- zweiter Punkt" } });
    const daily = fs.readFileSync(path.join(vault, d1.appended), "utf8");
    expect(d1.appended).toMatch(/^Journal\/\d{4}-\d{2}-\d{2}\.md$/);
    expect(daily).toBe("- erster Punkt\n\n- zweiter Punkt\n");

    const escape = await client.callTool({ name: "obsidian_create_note", arguments: { title: "x", content: "y", folder: "../../" } });
    expect(escape.isError).toBe(true);
  });
});
