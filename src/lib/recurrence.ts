/**
 * Serientermine (RRULE, RFC 5545) in einem Zeitraum aufklappen. Unterstützt FREQ DAILY/WEEKLY/MONTHLY/YEARLY,
 * INTERVAL, COUNT, UNTIL, BYDAY (auch mit Ordnungszahl wie 1MO, -1FR), BYMONTHDAY, BYMONTH.
 * Gerechnet wird in lokaler Zeit (Sommerzeit bleibt korrekt). Andere Regelteile → supported=false.
 */

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: Date;
  byDay?: { day: number; nth?: number }[];
  byMonthDay?: number[];
  byMonth?: number[];
}

/** iCal-Datum: 20261224, 20261224T100000, 20261224T100000Z. */
export function parseIcalDate(v: string): Date | null {
  const m = v.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  return z
    ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s))
    : new Date(+y, +mo - 1, +d, +h, +mi, +s);
}

export function parseRule(line: string): { rule: Rule | null; supported: boolean } {
  const body = line.replace(/^RRULE:/i, "");
  const parts = new Map(body.split(";").map((p) => {
    const i = p.indexOf("=");
    return [p.slice(0, i).toUpperCase(), p.slice(i + 1)] as [string, string];
  }));
  const freq = parts.get("FREQ") as Rule["freq"];
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return { rule: null, supported: false };
  const known = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"]);
  const supported = [...parts.keys()].every((k) => known.has(k));
  const rule: Rule = { freq, interval: Math.max(1, Number(parts.get("INTERVAL") ?? 1) || 1) };
  if (parts.has("COUNT")) rule.count = Number(parts.get("COUNT"));
  if (parts.has("UNTIL")) {
    const raw = parts.get("UNTIL")!;
    const u = parseIcalDate(raw);
    // Reines Datum: der ganze Tag zählt noch dazu
    if (u) rule.until = /^\d{8}$/.test(raw) ? new Date(u.getFullYear(), u.getMonth(), u.getDate() + 1, 0, 0, 0, -1) : u;
  }
  if (parts.has("BYDAY")) {
    rule.byDay = parts.get("BYDAY")!.split(",").map((d) => {
      const m = d.match(/^([+-]?\d+)?([A-Z]{2})$/);
      return m ? { day: DAYS.indexOf(m[2]), nth: m[1] ? Number(m[1]) : undefined } : { day: -1 };
    }).filter((d) => d.day >= 0);
  }
  if (parts.has("BYMONTHDAY")) rule.byMonthDay = parts.get("BYMONTHDAY")!.split(",").map(Number);
  if (parts.has("BYMONTH")) rule.byMonth = parts.get("BYMONTH")!.split(",").map(Number);
  return { rule, supported };
}

function withTime(day: Date, start: Date): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), start.getHours(), start.getMinutes(), start.getSeconds());
}

function daysInMonth(y: number, m: number): number {
  return new Date(y, m + 1, 0).getDate();
}

/** Kandidaten-Tage einer Periode (Woche/Monat/Jahr), die zur Regel passen. */
function periodDays(rule: Rule, start: Date, periodStart: Date): Date[] {
  const y = periodStart.getFullYear();
  if (rule.freq === "DAILY") {
    const d = periodStart;
    if (rule.byMonth && !rule.byMonth.includes(d.getMonth() + 1)) return [];
    if (rule.byDay && !rule.byDay.some((b) => b.day === d.getDay())) return [];
    if (rule.byMonthDay && !rule.byMonthDay.includes(d.getDate())) return [];
    return [d];
  }
  if (rule.freq === "WEEKLY") {
    const days = rule.byDay?.map((b) => b.day) ?? [start.getDay()];
    const out: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(periodStart.getFullYear(), periodStart.getMonth(), periodStart.getDate() + i);
      if (days.includes(d.getDay())) out.push(d);
    }
    return out;
  }
  const monthDays = (m: number): Date[] => {
    const n = daysInMonth(y, m);
    if (rule.byMonthDay) {
      return rule.byMonthDay.map((md) => (md > 0 ? md : n + md + 1)).filter((md) => md >= 1 && md <= n).map((md) => new Date(y, m, md));
    }
    if (rule.byDay) {
      const out: Date[] = [];
      for (const b of rule.byDay) {
        const all: Date[] = [];
        for (let d = 1; d <= n; d++) if (new Date(y, m, d).getDay() === b.day) all.push(new Date(y, m, d));
        if (b.nth === undefined) out.push(...all);
        else { const pick = b.nth > 0 ? all[b.nth - 1] : all[all.length + b.nth]; if (pick) out.push(pick); }
      }
      return out.sort((a, b) => a.getTime() - b.getTime());
    }
    const d = start.getDate();
    return d <= n ? [new Date(y, m, d)] : [];
  };
  if (rule.freq === "MONTHLY") return monthDays(periodStart.getMonth());
  const months = rule.byMonth?.map((m) => m - 1) ?? [start.getMonth()];
  return months.sort((a, b) => a - b).flatMap(monthDays);
}

/**
 * Beginnzeiten aller Vorkommen, die [from, to] berühren (Dauer berücksichtigt).
 * exdates: ausgenommene Beginnzeiten. Höchstens maxOccurrences Ergebnisse, Schutz vor Endlosregeln.
 */
export function expand(rule: Rule, start: Date, durationMs: number, from: Date, to: Date, exdates: Date[] = [], maxOccurrences = 1000): Date[] {
  const out: Date[] = [];
  const ex = new Set(exdates.map((d) => d.getTime()));
  let n = 0;
  let period = 0;
  const firstPeriod = rule.freq === "WEEKLY"
    ? new Date(start.getFullYear(), start.getMonth(), start.getDate() - ((start.getDay() + 6) % 7)) // Wochenbeginn Montag
    : rule.freq === "DAILY" ? new Date(start.getFullYear(), start.getMonth(), start.getDate())
      : rule.freq === "MONTHLY" ? new Date(start.getFullYear(), start.getMonth(), 1)
        : new Date(start.getFullYear(), 0, 1);
  for (let guard = 0; guard < 100_000; guard++) {
    const step = period * rule.interval;
    const p = rule.freq === "WEEKLY" ? new Date(firstPeriod.getFullYear(), firstPeriod.getMonth(), firstPeriod.getDate() + 7 * step)
      : rule.freq === "DAILY" ? new Date(firstPeriod.getFullYear(), firstPeriod.getMonth(), firstPeriod.getDate() + step)
        : rule.freq === "MONTHLY" ? new Date(firstPeriod.getFullYear(), firstPeriod.getMonth() + step, 1)
          : new Date(firstPeriod.getFullYear() + step, 0, 1);
    period++;
    if (p.getTime() > to.getTime() && (rule.count === undefined || n >= rule.count)) break;
    if (p.getTime() > to.getTime() + 366 * 864e5) break;
    for (const day of periodDays(rule, start, p)) {
      const occ = withTime(day, start);
      if (occ < start) continue;
      if (rule.until && occ > rule.until) return out;
      if (rule.count !== undefined && n >= rule.count) return out;
      n++;
      if (occ > to) return out;
      if (ex.has(occ.getTime())) continue;
      if (occ.getTime() + durationMs >= from.getTime()) {
        out.push(occ);
        if (out.length >= maxOccurrences) return out;
      }
    }
  }
  return out;
}
