import { z } from "zod";
import { cloudFetch } from "../lib/oauth.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

/** Slack mit Nutzer-Token (Anmeldung in der App): Kanäle, Verläufe, Suche, Nachricht senden. */

const SLACK = "https://slack.com/api";

const SLACK_ERRORS: Record<string, string> = {
  not_in_channel: "Du bist nicht Mitglied dieses Kanals.",
  channel_not_found: "Kanal nicht gefunden. slack_list_channels zeigt die verfügbaren.",
  missing_scope: "Der Slack-Anmeldung fehlt eine Berechtigung; in Mac MCP › Cloud-Dienste Slack neu verbinden.",
  invalid_auth: "Slack-Anmeldung ungültig; in Mac MCP › Cloud-Dienste neu verbinden.",
  token_expired: "Slack-Anmeldung abgelaufen; in Mac MCP › Cloud-Dienste neu verbinden.",
  ratelimited: "Slack: zu viele Anfragen, bitte kurz warten.",
};

/** Slack-Web-API (meldet Fehler mit HTTP 200 und ok:false). Exportiert für Tests. */
export async function slack<T>(method: string, params: Record<string, string | number | boolean | undefined> = {}, post = false): Promise<T> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  const r = post
    ? await cloudFetch<T & { ok: boolean; error?: string }>("slack", `${SLACK}/${method}`, { method: "POST", body: JSON.stringify(clean), headers: { "Content-Type": "application/json; charset=utf-8" } })
    : await cloudFetch<T & { ok: boolean; error?: string }>("slack", `${SLACK}/${method}?${new URLSearchParams(clean)}`);
  if (!r.ok) throw new Error(SLACK_ERRORS[r.error ?? ""] ?? `Slack-Fehler: ${r.error}`);
  return r;
}

const tsDate = (ts?: string) => (ts ? new Date(Number(ts.split(".")[0]) * 1000).toISOString() : undefined);

interface Channel { id: string; name?: string; is_im?: boolean; is_mpim?: boolean; is_private?: boolean; user?: string; num_members?: number; topic?: { value?: string } }

export function registerSlack(ctx: ToolContext): void {
  const users = new Map<string, string>();
  const userName = async (id?: string) => {
    if (!id) return "";
    if (!users.has(id)) {
      try {
        const r = await slack<{ user: { real_name?: string; name?: string } }>("users.info", { user: id });
        users.set(id, r.user.real_name || r.user.name || id);
      } catch { users.set(id, id); }
    }
    return users.get(id)!;
  };
  const channels = async () => (await slack<{ channels: Channel[] }>("conversations.list", {
    types: "public_channel,private_channel,mpim,im", exclude_archived: true, limit: 500,
  })).channels;
  const resolveChannel = async (c: string) => {
    if (/^[CGD][A-Z0-9]{6,}$/.test(c)) return c;
    const name = c.replace(/^#/, "").toLowerCase();
    const hit = (await channels()).find((x) => x.name?.toLowerCase() === name);
    if (!hit) throw new Error(`Kanal nicht gefunden: ${c}. slack_list_channels zeigt die verfügbaren.`);
    return hit.id;
  };

  defineTool(ctx, {
    name: "slack_list_channels",
    description: "Listet Slack-Kanäle, private Kanäle und Direktnachrichten, in denen du Mitglied bist.",
    kind: "read",
    handler: async () => Promise.all((await channels()).map(async (c) => ({
      id: c.id,
      name: c.is_im ? `@${await userName(c.user)}` : `#${c.name}`,
      type: c.is_im ? "Direktnachricht" : c.is_mpim ? "Gruppennachricht" : c.is_private ? "privat" : "öffentlich",
      topic: c.topic?.value || undefined,
    }))),
  });

  defineTool(ctx, {
    name: "slack_read_channel",
    description: "Liest die neuesten Nachrichten eines Slack-Kanals oder einer Direktnachricht (Kanal-ID oder #name), älteste zuerst.",
    kind: "read",
    untrusted: true,
    input: { channel: z.string().min(2), limit: z.number().int().min(1).max(200).optional().describe("Standard 30") },
    handler: async (a) => {
      const id = await resolveChannel(a.channel);
      const r = await slack<{ messages: { user?: string; text?: string; ts: string; reply_count?: number }[] }>("conversations.history", { channel: id, limit: a.limit ?? 30 });
      return Promise.all(r.messages.reverse().map(async (m) => ({ date: tsDate(m.ts), from: await userName(m.user), text: m.text ?? "", replies: m.reply_count || undefined })));
    },
  });

  defineTool(ctx, {
    name: "slack_search",
    description: "Durchsucht Slack-Nachrichten (Slack-Suchsyntax, z. B. „Budget in:#finanzen from:@anna“).",
    kind: "read",
    untrusted: true,
    input: { query: z.string().min(2), limit: z.number().int().min(1).max(100).optional().describe("Standard 20") },
    handler: async (a) => {
      const r = await slack<{ messages: { matches: { channel?: { name?: string }; username?: string; text?: string; ts: string; permalink?: string }[] } }>(
        "search.messages", { query: a.query, count: a.limit ?? 20, sort: "timestamp" });
      return r.messages.matches.map((m) => ({ date: tsDate(m.ts), channel: m.channel?.name ? `#${m.channel.name}` : undefined, from: m.username, text: m.text, link: m.permalink }));
    },
  });

  defineTool(ctx, {
    name: "slack_send_message",
    description: "Sendet eine Nachricht in einen Slack-Kanal oder als Direktnachricht. Nur nach ausdrücklicher Bestätigung des Nutzers.",
    kind: "destructive",
    input: { channel: z.string().min(2).describe("Kanal-ID oder #name"), text: z.string().min(1) },
    handler: async (a) => {
      const id = await resolveChannel(a.channel);
      const r = await slack<{ ts: string; channel: string }>("chat.postMessage", { channel: id, text: a.text }, true);
      return { sent: true, channel: a.channel, ts: r.ts };
    },
  });
}
