import { randomUUID } from "node:crypto";
import net from "node:net";

/**
 * Ereignisstrom für das Aktivitätsprotokoll und die Live-Ansicht der App.
 * Pro Tool-Aufruf eine JSON-Zeile an den Socket der App (MAC_MCP_EVENTS_SOCKET).
 * Enthält ausschließlich Metadaten: welches Tool, welcher Client, wie lange, wie viel. Nie Argumente oder Inhalte.
 * Fehler beim Senden werden verschluckt: Das Protokoll darf keinen Aufruf verzögern oder verhindern.
 */

export type EventStatus = "ok" | "error" | "denied" | "timeout" | "preview" | "paused";
export type ErrorKind = "permission" | "ratelimit" | "unavailable" | "private" | "other";

export interface ToolEvent {
  v: 1;
  time: string;
  /** Kennung dieses Serverprozesses (eine Sitzung pro stdio-Verbindung). */
  session: string;
  client: string;
  tool: string;
  module: string;
  kind: "read" | "write" | "destructive";
  status: EventStatus;
  ms: number;
  /** Länge der Antwort in Zeichen. */
  bytes: number;
  /** Anzahl gelieferter Einträge, wenn erkennbar (Mails, Termine, Dateien …). */
  items?: number;
  /** Ergebnis enthielt Inhalte Dritter (Mails, Notizen, Dateien) und wurde als nicht vertrauenswürdig gekennzeichnet. */
  untrusted?: true;
  /** Dienst außerhalb des Macs, an den die Anfrage ging. */
  ext?: string;
  /** Grobe Fehlerart, ohne Fehlertext (der kann Inhalte enthalten). */
  error?: ErrorKind;
}

/** Bereiche, deren Anfragen den Mac verlassen. */
const EXTERNAL: Record<string, string> = {
  maps: "Apple Karten",
  weather: "Open-Meteo",
  microsoft: "Microsoft Graph",
  google: "Google",
  slack: "Slack",
  todoist: "Todoist",
  notion: "Notion",
};

export function externalFor(module: string): string | undefined {
  return EXTERNAL[module];
}

export const SESSION_ID = randomUUID().slice(0, 8);

/** Felder, unter denen Tools ihre Ergebnisliste liefern (andere Listen, z. B. Teilnehmer eines Termins, zählen nicht). */
const LIST_KEYS = new Set([
  "items", "results", "events", "emails", "messages", "mails", "notes", "reminders", "entries", "chats", "calls", "contacts",
  "files", "photos", "tabs", "tasks", "todos", "vaults", "tags", "summaries", "folders", "calendars", "lists", "playlists",
  "tracks", "windows", "memos", "bookmarks", "history", "groups", "rules", "accounts", "shortcuts", "slots", "free",
]);

/** Zählt die Einträge eines Ergebnisses: Liste direkt oder die erste bekannte Ergebnisliste in einem Objekt. */
export function countItems(result: unknown): number | undefined {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === "object") {
    for (const [k, v] of Object.entries(result)) if (Array.isArray(v) && LIST_KEYS.has(k)) return v.length;
    // Unbekannter Name, aber eindeutig ein Listenergebnis (mit total/count daneben).
    if ("total" in result || "count" in result) {
      for (const v of Object.values(result)) if (Array.isArray(v)) return v.length;
    }
  }
  return undefined;
}

/** Ordnet eine Fehlermeldung grob ein, damit die App passende Hilfe anbieten kann. */
export function classifyError(msg: string): ErrorKind {
  if (/Freigabe|Festplattenvollzugriff|Bedienungshilfen|Bildschirmaufnahme|Systemeinstellungen|not authori[sz]ed|not allowed|-1743|denied access/i.test(msg)) {
    return "permission";
  }
  if (/zu viele|Rate-Limit|Limit erreicht/i.test(msg)) return "ratelimit";
  if (/nicht geöffnet|nicht erreichbar|antwortet nicht|nicht installiert/i.test(msg)) return "unavailable";
  return "other";
}

export interface EventSink {
  send(ev: ToolEvent): void;
}

/** Hält eine Verbindung zum Socket der App offen und verbindet sich bei Bedarf neu. Puffert nicht. */
export function socketSink(path: string): EventSink {
  let sock: net.Socket | null = null;
  let connecting = false;
  let retryAt = 0;
  const queue: string[] = [];

  const connect = () => {
    if (connecting || Date.now() < retryAt) return;
    connecting = true;
    const s = net.createConnection(path);
    s.unref();
    s.on("connect", () => {
      connecting = false;
      sock = s;
      for (const line of queue.splice(0)) s.write(line);
    });
    s.on("error", () => {
      /* App läuft nicht oder Protokoll ist aus */
    });
    s.on("close", () => {
      connecting = false;
      if (sock === s) sock = null;
      retryAt = Date.now() + 5_000;
      queue.length = 0;
    });
  };

  return {
    send(ev) {
      const line = JSON.stringify(ev) + "\n";
      if (sock && !sock.destroyed) {
        sock.write(line);
        return;
      }
      if (queue.length < 50) queue.push(line);
      connect();
    },
  };
}

let sink: EventSink | null | undefined;

/** Ziel der Ereignisse; null = keins (Entwicklungsmodus oder Protokoll ausgeschaltet). */
export function eventSink(env: NodeJS.ProcessEnv = process.env): EventSink | null {
  if (sink === undefined) sink = env.MAC_MCP_EVENTS_SOCKET ? socketSink(env.MAC_MCP_EVENTS_SOCKET) : null;
  return sink;
}

/** Für Tests: eigenes Ziel setzen. */
export function setEventSink(s: EventSink | null): void {
  sink = s;
}

export function emitEvent(ev: Omit<ToolEvent, "v" | "time" | "session">): void {
  try {
    eventSink()?.send({ v: 1, time: new Date().toISOString(), session: SESSION_ID, ...ev });
  } catch {
    /* nie den Aufruf stören */
  }
}
