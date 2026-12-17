/**
 * Rate-Limits pro Server-Sitzung: bremst Agenten-Schleifen (z. B. Massenversand nach Prompt-Injection).
 * Format der Umgebungsvariablen: "<Anzahl>/<Minuten>", z. B. "30/10"; "0" schaltet das Limit ab.
 */

export interface Limit {
  max: number;
  windowMs: number;
}

export const DEFAULT_LIMITS = { write: "200/10", destructive: "30/10" } as const;

export function parseLimit(raw: string | undefined, fallback: string): Limit | null {
  const v = (raw ?? fallback).trim();
  if (v === "0" || v.toLowerCase() === "off") return null;
  const m = v.match(/^(\d+)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!m) return parseLimit(fallback, fallback);
  return { max: Number(m[1]), windowMs: Number(m[2]) * 60_000 };
}

export class RateLimiter {
  private hits: number[] = [];
  constructor(private readonly limit: Limit | null, private readonly label: string) {}

  /** Wirft, wenn das Limit erreicht ist (vor dem Bestätigungsdialog, damit Schleifen keine Dialogflut erzeugen). */
  check(now = Date.now()): void {
    if (!this.limit) return;
    this.hits = this.hits.filter((t) => now - t < this.limit!.windowMs);
    if (this.hits.length >= this.limit.max) {
      const waitS = Math.ceil((this.limit.windowMs - (now - this.hits[0])) / 1000);
      throw new Error(
        `Zu viele ${this.label} in kurzer Zeit (höchstens ${this.limit.max} in ${this.limit.windowMs / 60_000} Minuten). ` +
          `Nicht automatisch wiederholen; den Nutzer fragen, ob das so gewollt ist. Wieder möglich in etwa ${waitS} s.`,
      );
    }
  }

  /** Zählt eine ausgeführte Aktion. */
  record(now = Date.now()): void {
    if (this.limit) this.hits.push(now);
  }
}
