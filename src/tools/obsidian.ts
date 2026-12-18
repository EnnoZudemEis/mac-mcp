import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { resolveAllowed } from "../lib/paths.js";
import { isPrivatePath } from "../lib/policy.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Obsidian (und andere Markdown-Vaults): reine Dateien, kein Plugin, keine laufende App nötig.
 * Vaults kommen aus ~/Library/Application Support/obsidian/obsidian.json, zusätzlich aus MAC_MCP_OBSIDIAN_VAULTS
 * (durch „:“ getrennt). Jeder Zugriff läuft durch die Pfad-Sandbox (resolveAllowed) und den Privatmodus.
 */

export interface Vault {
  name: string;
  path: string;
  open?: boolean;
  last_opened?: string;
}

const OBSIDIAN_JSON = path.join(os.homedir(), "Library/Application Support/obsidian/obsidian.json");
const MAX_FILES = 20_000;

/** Bekannte Vaults (zuerst der zuletzt geöffnete). Exportiert für Tests. */
export async function listVaults(env: NodeJS.ProcessEnv = process.env, configFile = OBSIDIAN_JSON): Promise<Vault[]> {
  const out: Vault[] = [];
  try {
    const j = JSON.parse(await fs.readFile(configFile, "utf8")) as { vaults?: Record<string, { path?: string; ts?: number; open?: boolean }> };
    for (const v of Object.values(j.vaults ?? {})) {
      if (!v.path) continue;
      out.push({ name: path.basename(v.path), path: v.path, open: !!v.open, ...(v.ts ? { last_opened: new Date(v.ts).toISOString() } : {}) });
    }
  } catch {
    // Obsidian nicht installiert oder noch kein Vault
  }
  for (const p of (env.MAC_MCP_OBSIDIAN_VAULTS ?? "").split(":").map((x) => x.trim()).filter(Boolean)) {
    const abs = p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
    if (!out.some((v) => v.path === abs)) out.push({ name: path.basename(abs), path: abs });
  }
  return out.sort((a, b) => Number(!!b.open) - Number(!!a.open) || (b.last_opened ?? "").localeCompare(a.last_opened ?? ""));
}

async function pickVault(name?: string): Promise<Vault & { root: string }> {
  const vaults = await listVaults();
  if (!vaults.length) {
    throw new Error("Kein Obsidian-Vault gefunden. Obsidian einmal öffnen oder MAC_MCP_OBSIDIAN_VAULTS mit dem Pfad des Vaults setzen.");
  }
  const v = name ? vaults.find((x) => x.name.toLowerCase() === name.toLowerCase() || x.path === name) : vaults[0];
  if (!v) throw new Error(`Vault „${name}“ nicht gefunden. Vorhanden: ${vaults.map((x) => x.name).join(", ")}.`);
  return { ...v, root: resolveAllowed(v.path) };
}

/** Pfad innerhalb des Vaults auflösen; verlässt er den Vault oder die Sandbox, wird abgelehnt. Exportiert für Tests. */
export function inVault(root: string, rel: string): string {
  const abs = path.resolve(root, rel.replace(/^\/+/, ""));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error(`Pfad liegt außerhalb des Vaults: ${rel}`);
  return resolveAllowed(abs);
}

/** Alle Markdown-Dateien eines Vaults (ohne .obsidian, .trash, versteckte Ordner und private Ordner). */
async function walk(root: string, folder?: string): Promise<string[]> {
  const out: string[] = [];
  const start = folder ? inVault(root, folder) : root;
  const stack = [start];
  while (stack.length && out.length < MAX_FILES) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const full = path.join(dir, e.name);
      if (isPrivatePath(full)) continue;
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) out.push(full);
    }
  }
  return out;
}

const rel = (root: string, abs: string) => path.relative(root, abs);
const titleOf = (abs: string) => path.basename(abs).replace(/\.md$/i, "");

/** Frontmatter, Tags und Wiki-Links aus einer Notiz. Exportiert für Tests. */
export function parseNote(text: string): { frontmatter?: Record<string, string | string[]>; tags: string[]; links: string[]; body: string } {
  let body = text;
  let frontmatter: Record<string, string | string[]> | undefined;
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (fm) {
    body = text.slice(fm[0].length);
    frontmatter = {};
    let listKey: string | undefined;
    for (const line of fm[1].split(/\r?\n/)) {
      const item = line.match(/^\s*-\s+(.*)$/);
      if (item && listKey) {
        (frontmatter[listKey] as string[]).push(item[1].trim().replace(/^["']|["']$/g, ""));
        continue;
      }
      const kv = line.match(/^([A-Za-z0-9_\-]+):\s*(.*)$/);
      if (!kv) continue;
      const [, k, v] = kv;
      if (v === "") {
        frontmatter[k] = [];
        listKey = k;
      } else if (/^\[.*\]$/.test(v)) {
        frontmatter[k] = v.slice(1, -1).split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
        listKey = undefined;
      } else {
        frontmatter[k] = v.replace(/^["']|["']$/g, "");
        listKey = undefined;
      }
    }
  }
  const tags = new Set<string>();
  const fmTags = frontmatter?.tags ?? frontmatter?.tag;
  for (const t of Array.isArray(fmTags) ? fmTags : fmTags ? String(fmTags).split(/[,\s]+/) : []) if (t) tags.add(t.replace(/^#/, ""));
  const withoutCode = body.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  for (const m of withoutCode.matchAll(/(^|\s)#([\p{L}\p{N}_\-/]+)/gu)) if (!/^\d+$/.test(m[2])) tags.add(m[2]);
  const links = new Set<string>();
  for (const m of withoutCode.matchAll(/!?\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g)) links.add(m[1].trim());
  return { ...(frontmatter ? { frontmatter } : {}), tags: [...tags], links: [...links], body };
}

/** Datumsformat der Daily Notes (Moment-Tokens YYYY, YY, MM, M, DD, D, Text in [eckigen Klammern]). Exportiert für Tests. */
export function formatDaily(format: string | undefined, d: Date): string {
  const f = format?.trim() || "YYYY-MM-DD";
  const pad = (n: number) => String(n).padStart(2, "0");
  const supported = /^(\[[^\]]*\]|YYYY|YY|MM|M|DD|D|[^A-Za-z])*$/;
  const fmt = supported.test(f) ? f : "YYYY-MM-DD";
  return fmt.replace(/\[([^\]]*)\]|YYYY|YY|MM|M|DD|D/g, (t, lit) => {
    if (lit !== undefined) return lit;
    switch (t) {
      case "YYYY": return String(d.getFullYear());
      case "YY": return String(d.getFullYear()).slice(2);
      case "MM": return pad(d.getMonth() + 1);
      case "M": return String(d.getMonth() + 1);
      case "DD": return pad(d.getDate());
      default: return String(d.getDate());
    }
  });
}

/** Dateiname aus einem Titel: Zeichen, die Obsidian oder macOS nicht mögen, werden ersetzt. Exportiert für Tests. */
export function safeFileName(title: string): string {
  const t = title.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (!t) throw new Error("Titel ist leer.");
  return t.slice(0, 180);
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false);
}

/** Notiz über relativen Pfad (mit oder ohne .md) oder über ihren Namen finden. */
async function findNote(root: string, note: string): Promise<string> {
  const withExt = note.toLowerCase().endsWith(".md") ? note : `${note}.md`;
  const direct = inVault(root, withExt);
  if (await exists(direct)) return direct;
  const wanted = titleOf(withExt).toLowerCase();
  const hits = (await walk(root)).filter((f) => titleOf(f).toLowerCase() === wanted);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new Error(`Mehrere Notizen heißen „${note}“: ${hits.slice(0, 5).map((h) => rel(root, h)).join(", ")}. Bitte den Pfad angeben.`);
  throw new Error(`Notiz nicht gefunden: ${note}`);
}

async function dailyPath(root: string, date: Date): Promise<{ file: string; template?: string }> {
  let cfg: { folder?: string; format?: string; template?: string } = {};
  try {
    cfg = JSON.parse(await fs.readFile(path.join(root, ".obsidian/daily-notes.json"), "utf8"));
  } catch {
    // Standard: Vault-Wurzel, YYYY-MM-DD
  }
  const name = `${formatDaily(cfg.format, date)}.md`;
  return { file: inVault(root, path.join(cfg.folder ?? "", name)), template: cfg.template };
}

export function registerObsidian(ctx: ToolContext): void {
  const vaultArg = z.string().optional().describe("Name des Vaults (Standard: der zuletzt geöffnete)");

  defineTool(ctx, {
    name: "obsidian_list_vaults",
    description: "Listet die Obsidian-Vaults (Name, Pfad, zuletzt geöffnet).",
    kind: "read",
    handler: async () => {
      const vaults = await listVaults();
      return { vaults: vaults.map((v) => ({ ...v, private: isPrivatePath(v.path) || undefined })) };
    },
  });

  defineTool(ctx, {
    name: "obsidian_search",
    description:
      "Durchsucht die Notizen eines Obsidian-Vaults nach Text (Titel und Inhalt, alle Wörter müssen vorkommen), " +
      "optional gefiltert nach Tag oder Ordner. Liefert Pfad, Titel, Tags und eine Textstelle.",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Suchwörter; leer = alle Notizen (z. B. mit tag)"),
      tag: z.string().optional().describe("Nur Notizen mit diesem Tag (ohne #)"),
      folder: z.string().optional().describe("Nur in diesem Ordner (relativ zum Vault)"),
      vault: vaultArg,
      limit: z.number().int().min(1).max(200).optional().describe("Standard 20"),
    },
    handler: async (a) => {
      const v = await pickVault(a.vault);
      const words = (a.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const tag = a.tag?.replace(/^#/, "").toLowerCase();
      const hits: { path: string; title: string; tags: string[]; snippet: string; modified: string; score: number }[] = [];
      for (const f of await walk(v.root, a.folder)) {
        const title = titleOf(f);
        const text = await fs.readFile(f, "utf8").catch(() => "");
        const lower = `${title}\n${text}`.toLowerCase();
        if (!words.every((w) => lower.includes(w))) continue;
        const parsed = parseNote(text);
        if (tag && !parsed.tags.some((t) => t.toLowerCase() === tag || t.toLowerCase().startsWith(`${tag}/`))) continue;
        const first = words.length ? text.toLowerCase().indexOf(words[0]) : -1;
        const snippet = (first >= 0 ? text.slice(Math.max(0, first - 80), first + 160) : parsed.body.slice(0, 200)).replace(/\s+/g, " ").trim();
        const score = words.filter((w) => title.toLowerCase().includes(w)).length * 10 + words.length;
        const st = await fs.stat(f);
        hits.push({ path: rel(v.root, f), title, tags: parsed.tags, snippet, modified: st.mtime.toISOString(), score });
      }
      hits.sort((x, y) => y.score - x.score || y.modified.localeCompare(x.modified));
      const limit = a.limit ?? 20;
      return { vault: v.name, total: hits.length, results: hits.slice(0, limit).map(({ score: _s, ...h }) => h) };
    },
  });

  defineTool(ctx, {
    name: "obsidian_read",
    description:
      "Liest eine Obsidian-Notiz (Pfad relativ zum Vault oder Name) mit Frontmatter, Tags und ausgehenden Links; " +
      "mit backlinks=true auch, welche Notizen auf sie verweisen. daily=true liest die heutige Daily Note.",
    kind: "read",
    untrusted: true,
    input: {
      note: z.string().optional().describe("Pfad (z. B. Projekte/Umzug.md) oder Name der Notiz"),
      daily: z.boolean().optional().describe("Daily Note lesen (statt note)"),
      date: z.string().optional().describe("Datum der Daily Note (YYYY-MM-DD), Standard heute"),
      backlinks: z.boolean().optional().describe("Rückverweise suchen (durchsucht den ganzen Vault)"),
      max_chars: z.number().int().min(100).max(200_000).optional().describe("Standard 50000"),
      vault: vaultArg,
    },
    handler: async (a) => {
      const v = await pickVault(a.vault);
      let file: string;
      if (a.daily) {
        file = (await dailyPath(v.root, a.date ? new Date(`${a.date}T12:00:00`) : new Date())).file;
        if (!(await exists(file))) throw new Error(`Daily Note existiert noch nicht: ${rel(v.root, file)}`);
      } else if (a.note) {
        file = await findNote(v.root, a.note);
      } else {
        throw new Error("note oder daily angeben.");
      }
      const text = await fs.readFile(file, "utf8");
      const parsed = parseNote(text);
      const max = a.max_chars ?? 50_000;
      const result: Record<string, unknown> = {
        vault: v.name,
        path: rel(v.root, file),
        title: titleOf(file),
        modified: (await fs.stat(file)).mtime.toISOString(),
        ...(parsed.frontmatter ? { frontmatter: parsed.frontmatter } : {}),
        tags: parsed.tags,
        links: parsed.links,
        content: parsed.body.length > max ? `${parsed.body.slice(0, max)}\n[… gekürzt]` : parsed.body,
      };
      if (a.backlinks) {
        const me = titleOf(file).toLowerCase();
        const mePath = rel(v.root, file).replace(/\.md$/i, "").toLowerCase();
        const back: string[] = [];
        for (const f of await walk(v.root)) {
          if (f === file) continue;
          const links = parseNote(await fs.readFile(f, "utf8").catch(() => "")).links.map((l) => l.toLowerCase());
          if (links.some((l) => l === me || l === mePath || l.endsWith(`/${me}`))) back.push(rel(v.root, f));
          if (back.length >= 100) break;
        }
        result.backlinks = back;
      }
      return result;
    },
  });

  defineTool(ctx, {
    name: "obsidian_create_note",
    description: "Legt eine neue Notiz im Obsidian-Vault an (bricht ab, wenn es sie schon gibt). Optional Ordner und Tags (als Frontmatter).",
    kind: "write",
    input: {
      title: z.string().describe("Titel = Dateiname"),
      content: z.string().describe("Markdown-Inhalt"),
      folder: z.string().optional().describe("Ordner relativ zum Vault (wird angelegt)"),
      tags: z.array(z.string()).optional(),
      vault: vaultArg,
    },
    handler: async (a) => {
      const v = await pickVault(a.vault);
      const file = inVault(v.root, path.join(a.folder ?? "", `${safeFileName(a.title)}.md`));
      if (await exists(file)) throw new Error(`Notiz existiert bereits: ${rel(v.root, file)} (obsidian_append zum Ergänzen).`);
      const fm = a.tags?.length ? `---\ntags:\n${a.tags.map((t) => `  - ${t.replace(/^#/, "")}`).join("\n")}\n---\n` : "";
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, fm + a.content + (a.content.endsWith("\n") ? "" : "\n"), { encoding: "utf8", flag: "wx" });
      return { created: rel(v.root, file), vault: v.name, file };
    },
  });

  defineTool(ctx, {
    name: "obsidian_append",
    description:
      "Hängt Text an eine Obsidian-Notiz an. daily=true: an die heutige Daily Note (Ordner, Datumsformat und Vorlage " +
      "aus den Obsidian-Einstellungen; fehlt sie, wird sie angelegt).",
    kind: "write",
    input: {
      text: z.string(),
      note: z.string().optional().describe("Pfad oder Name der Notiz"),
      daily: z.boolean().optional(),
      vault: vaultArg,
    },
    handler: async (a) => {
      const v = await pickVault(a.vault);
      let file: string;
      let created = false;
      if (a.daily) {
        const d = await dailyPath(v.root, new Date());
        file = d.file;
        if (!(await exists(file))) {
          let initial = "";
          if (d.template) {
            const tpl = inVault(v.root, d.template.toLowerCase().endsWith(".md") ? d.template : `${d.template}.md`);
            initial = await fs.readFile(tpl, "utf8").catch(() => "");
            const title = titleOf(file);
            initial = initial.replace(/\{\{\s*(date|title)(:[^}]*)?\s*\}\}/g, title);
          }
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, initial, { encoding: "utf8", flag: "wx" });
          created = true;
        }
      } else if (a.note) {
        file = await findNote(v.root, a.note);
      } else {
        throw new Error("note oder daily angeben.");
      }
      const current = await fs.readFile(file, "utf8");
      const sep = current === "" || current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
      await fs.appendFile(file, sep + a.text + (a.text.endsWith("\n") ? "" : "\n"), "utf8");
      return { appended: rel(v.root, file), vault: v.name, ...(created ? { created_daily_note: true } : {}) };
    },
  });
}
