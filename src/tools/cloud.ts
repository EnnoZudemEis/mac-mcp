import { z } from "zod";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Cloud-Dienste mit persönlichem Token: Todoist und Notion. Die Tools erscheinen nur, wenn die App ein Token
 * aus dem Schlüsselbund übergibt (MAC_MCP_TODOIST_TOKEN, MAC_MCP_NOTION_TOKEN). Anfragen gehen direkt an den Dienst.
 */

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Für Tests: fetch ersetzen. */
export function setFetch(f: Fetch): void {
  fetchImpl = f;
}

async function api<T>(service: string, url: string, token: string, init: RequestInit = {}, extraHeaders: Record<string, string> = {}): Promise<T> {
  const res = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...extraHeaders },
  });
  if (res.status === 401 || res.status === 403) throw new Error(`${service}: Token ungültig oder ohne Berechtigung. Bitte in Mac MCP › Einstellungen › Cloud-Dienste neu eintragen.`);
  if (res.status === 204) return {} as T;
  const text = await res.text();
  if (!res.ok) throw new Error(`${service} antwortet mit ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

// ---------- Todoist ----------

const TODOIST = "https://api.todoist.com/api/v1";

interface TodoistTask {
  id: string; content: string; description?: string; project_id?: string; priority?: number; labels?: string[];
  due?: { date?: string; string?: string; is_recurring?: boolean } | null;
}

/** Todoist-Priorität 4 = dringend (rot); für Menschen als 1 = höchste anzeigen. */
const shapeTask = (t: TodoistTask, projects: Map<string, string>) => ({
  id: t.id, content: t.content, description: t.description || undefined, project: t.project_id ? projects.get(t.project_id) ?? t.project_id : undefined,
  priority: t.priority ? 5 - t.priority : undefined, due: t.due?.date, due_text: t.due?.string, recurring: t.due?.is_recurring || undefined,
  labels: t.labels?.length ? t.labels : undefined,
});

async function projectMap(token: string): Promise<Map<string, string>> {
  const r = await api<{ results: { id: string; name: string }[] }>("Todoist", `${TODOIST}/projects?limit=200`, token);
  return new Map(r.results.map((p) => [p.id, p.name]));
}

export function registerTodoist(ctx: ToolContext, token: string): void {
  defineTool(ctx, {
    name: "todoist_list_tasks",
    description:
      "Listet Todoist-Aufgaben mit einem Todoist-Filter (Standard „today | overdue“, z. B. „#Arbeit“, „7 days“, „p1“, „@label“). Priorität 1 = höchste.",
    kind: "read",
    untrusted: true,
    input: {
      filter: z.string().optional().describe("Todoist-Filter, Standard „today | overdue“"),
      limit: z.number().int().min(1).max(200).optional().describe("Standard 50"),
    },
    handler: async (a) => {
      const q = new URLSearchParams({ query: a.filter ?? "today | overdue", lang: "de", limit: String(a.limit ?? 50) });
      const [r, projects] = await Promise.all([
        api<{ results: TodoistTask[] }>("Todoist", `${TODOIST}/tasks/filter?${q}`, token),
        projectMap(token),
      ]);
      return { filter: a.filter ?? "today | overdue", count: r.results.length, tasks: r.results.map((t) => shapeTask(t, projects)) };
    },
  });

  defineTool(ctx, {
    name: "todoist_list_projects",
    description: "Listet die Todoist-Projekte (Name und ID).",
    kind: "read",
    handler: async () => [...(await projectMap(token)).entries()].map(([id, name]) => ({ id, name })),
  });

  defineTool(ctx, {
    name: "todoist_create_task",
    description: "Legt eine Todoist-Aufgabe an. Fälligkeit in natürlicher Sprache (z. B. „morgen 9 Uhr“, „jeden Montag“).",
    kind: "write",
    input: {
      content: z.string().min(1),
      description: z.string().optional(),
      due: z.string().optional().describe("Fälligkeit in Worten, z. B. morgen 15 Uhr"),
      priority: z.number().int().min(1).max(4).optional().describe("1 = höchste, 4 = normal"),
      project: z.string().optional().describe("Projektname oder -ID; Standard Eingang"),
    },
    handler: async (a) => {
      let projectId: string | undefined;
      if (a.project) {
        const projects = await projectMap(token);
        projectId = projects.has(a.project) ? a.project : [...projects].find(([, n]) => n.toLowerCase() === a.project!.toLowerCase())?.[0];
        if (!projectId) throw new Error(`Projekt nicht gefunden: ${a.project}. Vorhanden: ${[...projects.values()].join(", ")}`);
      }
      const t = await api<TodoistTask>("Todoist", `${TODOIST}/tasks`, token, {
        method: "POST",
        body: JSON.stringify({
          content: a.content, description: a.description, project_id: projectId,
          priority: a.priority ? 5 - a.priority : undefined, due_string: a.due, due_lang: a.due ? "de" : undefined,
        }),
      });
      return shapeTask(t, new Map());
    },
  });

  defineTool(ctx, {
    name: "todoist_complete_task",
    description: "Hakt eine Todoist-Aufgabe ab (ID aus todoist_list_tasks).",
    kind: "write",
    input: { id: z.string().min(1) },
    handler: async (a) => {
      await api("Todoist", `${TODOIST}/tasks/${encodeURIComponent(a.id)}/close`, token, { method: "POST" });
      return { completed: true, id: a.id };
    },
  });
}

// ---------- Notion ----------

const NOTION = "https://api.notion.com/v1";
const NOTION_HEADERS = { "Notion-Version": "2022-06-28" };

interface RichText { plain_text?: string }
const plain = (rt?: RichText[]) => (rt ?? []).map((r) => r.plain_text ?? "").join("");

/** Titel einer Seite oder Datenbank aus den Eigenschaften. Exportiert für Tests. */
export function notionTitle(o: { properties?: Record<string, { type?: string; title?: RichText[] }>; title?: RichText[] }): string {
  if (o.title) return plain(o.title);
  const t = Object.values(o.properties ?? {}).find((p) => p.type === "title");
  return t ? plain(t.title) : "";
}

/** Blöcke als lesbarer Text. Exportiert für Tests. */
export function notionBlocksToText(blocks: { type: string; has_children?: boolean; [k: string]: unknown }[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    const data = b[b.type] as { rich_text?: RichText[]; checked?: boolean; title?: string } | undefined;
    const text = plain(data?.rich_text);
    switch (b.type) {
      case "heading_1": lines.push(`# ${text}`); break;
      case "heading_2": lines.push(`## ${text}`); break;
      case "heading_3": lines.push(`### ${text}`); break;
      case "bulleted_list_item": lines.push(`- ${text}`); break;
      case "numbered_list_item": lines.push(`1. ${text}`); break;
      case "to_do": lines.push(`[${data?.checked ? "x" : " "}] ${text}`); break;
      case "quote": lines.push(`> ${text}`); break;
      case "code": lines.push("```\n" + text + "\n```"); break;
      case "child_page": lines.push(`[Unterseite: ${data?.title ?? ""}]`); break;
      case "divider": lines.push("---"); break;
      default: if (text) lines.push(text);
    }
  }
  return lines.join("\n");
}

export function registerNotion(ctx: ToolContext, token: string): void {
  const notion = <T>(path: string, init: RequestInit = {}) => api<T>("Notion", `${NOTION}${path}`, token, init, NOTION_HEADERS);

  defineTool(ctx, {
    name: "notion_search",
    description: "Sucht Notion-Seiten und -Datenbanken, auf die die Integration Zugriff hat (Titel, ID, URL, zuletzt bearbeitet).",
    kind: "read",
    untrusted: true,
    input: {
      query: z.string().optional().describe("Suchtext im Titel; leer = zuletzt bearbeitete"),
      limit: z.number().int().min(1).max(100).optional().describe("Standard 20"),
    },
    handler: async (a) => {
      const r = await notion<{ results: { object: string; id: string; url?: string; last_edited_time?: string }[] }>("/search", {
        method: "POST",
        body: JSON.stringify({ query: a.query ?? "", page_size: a.limit ?? 20, sort: { direction: "descending", timestamp: "last_edited_time" } }),
      });
      return r.results.map((o) => ({ type: o.object, id: o.id, title: notionTitle(o as never), url: o.url, edited: o.last_edited_time }));
    },
  });

  defineTool(ctx, {
    name: "notion_read_page",
    description: "Liest eine Notion-Seite als Text (Überschriften, Listen, Aufgaben, Absätze; erste Ebene, bis 500 Blöcke).",
    kind: "read",
    untrusted: true,
    input: { id: z.string().min(1).describe("Seiten-ID oder URL") },
    handler: async (a) => {
      const id = (a.id.match(/[0-9a-f]{32}|[0-9a-f-]{36}/i) ?? [a.id])[0];
      const page = await notion<{ id: string; url?: string; properties?: Record<string, never> }>(`/pages/${id}`);
      const blocks: { type: string }[] = [];
      let cursor: string | undefined;
      do {
        const r = await notion<{ results: { type: string }[]; next_cursor: string | null; has_more: boolean }>(
          `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
        blocks.push(...r.results);
        cursor = r.has_more && r.next_cursor ? r.next_cursor : undefined;
      } while (cursor && blocks.length < 500);
      return { id: page.id, title: notionTitle(page), url: page.url, text: notionBlocksToText(blocks as never) };
    },
  });

  defineTool(ctx, {
    name: "notion_create_page",
    description: "Legt eine Notion-Unterseite unter einer vorhandenen Seite an (Titel und Text; # Überschrift, - Aufzählung, [ ] Aufgabe).",
    kind: "write",
    input: {
      parent_id: z.string().min(1).describe("ID der übergeordneten Seite (aus notion_search)"),
      title: z.string().min(1),
      content: z.string().optional(),
    },
    handler: async (a) => {
      const rt = (t: string) => [{ type: "text", text: { content: t.slice(0, 2000) } }];
      const children = (a.content ?? "").split("\n").filter((l) => l.trim()).slice(0, 100).map((l) => {
        const h = l.match(/^(#{1,3})\s+(.*)$/);
        if (h) { const type = `heading_${h[1].length}`; return { object: "block", type, [type]: { rich_text: rt(h[2]) } }; }
        const todo = l.match(/^\[( |x)\]\s+(.*)$/i);
        if (todo) return { object: "block", type: "to_do", to_do: { rich_text: rt(todo[2]), checked: todo[1].toLowerCase() === "x" } };
        const b = l.match(/^\s*[-*•]\s+(.*)$/);
        if (b) return { object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: rt(b[1]) } };
        return { object: "block", type: "paragraph", paragraph: { rich_text: rt(l) } };
      });
      const r = await notion<{ id: string; url: string }>("/pages", {
        method: "POST",
        body: JSON.stringify({ parent: { page_id: a.parent_id }, properties: { title: { title: rt(a.title) } }, children }),
      });
      return { created: r.id, url: r.url };
    },
  });
}
