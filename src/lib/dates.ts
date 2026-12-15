/** Lokale ISO-Zeit mit Offset, z. B. 2026-12-15T08:08:01+01:00 (so liefert sie auch der EventKit-Helfer). */
export function toLocalIso(d: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
  );
}

const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Wandelt alle UTC-Zeitstempel (…Z) in einem JSON-Ergebnis rekursiv in lokale Zeit um. */
export function localizeDates<T>(value: T): T {
  if (typeof value === "string") {
    return (UTC_ISO.test(value) ? toLocalIso(new Date(value)) : value) as T;
  }
  if (Array.isArray(value)) return value.map(localizeDates) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = localizeDates(v);
    return out as T;
  }
  return value;
}
