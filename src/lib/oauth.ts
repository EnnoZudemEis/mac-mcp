import net from "node:net";

/**
 * Zugriffstokens für Cloud-Dienste mit Browser-Anmeldung (Microsoft 365, Google, Slack).
 * Die App führt die Anmeldung durch, hält die Tokens im Schlüsselbund und erneuert sie. Der Server fragt
 * pro Aufruf über den Token-Socket (MAC_MCP_TOKEN_SOCKET) ein gültiges Zugriffstoken an: eine JSON-Zeile hin, eine zurück.
 */

export type OAuthService = "microsoft" | "google" | "slack";

export const SERVICE_LABEL: Record<OAuthService, string> = { microsoft: "Microsoft 365", google: "Google", slack: "Slack" };

/** Weg ohne Cloud-Anmeldung, für Fehlermeldungen und die Diagnose. */
export const ALTERNATIVE: Record<OAuthService, string> = {
  microsoft: "Ohne Anmeldung: Outlook/Exchange-Konto in Apple Mail und Kalender hinzufügen (Systemeinstellungen › Internetaccounts), dann list_emails, search_emails und list_calendar_events nutzen; OneDrive-Dateien über die OneDrive-App mit file_search/file_read.",
  google: "Ohne Anmeldung: Google-Konto in Apple Mail und Kalender hinzufügen (Systemeinstellungen › Internetaccounts) oder in Thunderbird, dann list_emails/search_emails bzw. thunderbird_search_emails und list_calendar_events nutzen; Drive-Dateien über „Google Drive für den Desktop“ mit file_search/file_read.",
  slack: "Für Slack gibt es keinen Weg ohne Anmeldung.",
};

type TokenSource = (service: OAuthService) => Promise<string>;

let source: TokenSource | null = null;

/** Für Tests: Token-Quelle ersetzen. */
export function setTokenSource(s: TokenSource | null): void {
  source = s;
}

export function socketTokenSource(socketPath: string): TokenSource {
  return (service) =>
    new Promise((resolve, reject) => {
      let buf = "";
      const sock = net.createConnection(socketPath);
      const timer = setTimeout(() => { sock.destroy(); reject(new Error("Mac MCP antwortet nicht (Token).")); }, 30_000);
      sock.setEncoding("utf8");
      sock.on("connect", () => sock.write(`${JSON.stringify({ service })}\n`));
      sock.on("data", (c: string) => {
        buf += c;
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        clearTimeout(timer);
        sock.destroy();
        try {
          const r = JSON.parse(buf.slice(0, nl));
          if (r.access_token) resolve(r.access_token);
          else reject(new Error(r.error ?? "Kein Token erhalten."));
        } catch {
          reject(new Error("Ungültige Antwort von Mac MCP (Token)."));
        }
      });
      sock.on("error", () => { clearTimeout(timer); reject(new Error("Mac MCP ist nicht erreichbar; Cloud-Dienste brauchen die App.")); });
    });
}

export async function accessToken(service: OAuthService): Promise<string> {
  if (!source) throw new Error(`${SERVICE_LABEL[service]} ist nicht verbunden. In Mac MCP › Einstellungen › Cloud-Dienste auf „Verbinden“ klicken. ${ALTERNATIVE[service]}`);
  try {
    return await source(service);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(/nicht verbunden|abgelaufen/.test(msg) ? `${msg} ${ALTERNATIVE[service]}` : msg);
  }
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (...a) => fetch(...a);
/** Für Tests: fetch ersetzen. */
export function setCloudFetch(f: Fetch | null): void {
  fetchImpl = f ?? ((...a) => fetch(...a));
}

/** JSON-Aufruf mit Bearer-Token des Dienstes und verständlichen Fehlermeldungen. */
export async function cloudFetch<T>(service: OAuthService, url: string, init: RequestInit & { raw?: boolean } = {}): Promise<T> {
  const token = await accessToken(service);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) };
  const res = await fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(60_000) });
  const label = SERVICE_LABEL[service];
  if (res.status === 401) throw new Error(`${label}: Anmeldung abgelaufen. In Mac MCP › Cloud-Dienste neu verbinden.`);
  if (res.status === 403) throw new Error(`${label}: keine Berechtigung (${(await res.text()).slice(0, 200)}).`);
  if (res.status === 429) throw new Error(`${label}: zu viele Anfragen, bitte kurz warten.`);
  if (init.raw) {
    if (!res.ok) throw new Error(`${label} antwortet mit ${res.status}.`);
    return res as unknown as T;
  }
  if (res.status === 204 || res.status === 202) return {} as T;
  const text = await res.text();
  if (!res.ok) throw new Error(`${label} antwortet mit ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}
