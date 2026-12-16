import { describe, expect, it } from "vitest";
import { findFreeSlots, parseLocal, type BusyEvent } from "../src/tools/calendar.js";

const past = new Date(2000, 0, 1);
const ev = (start: string, end: string, extra: Partial<BusyEvent> = {}): BusyEvent => ({
  start: new Date(start).toISOString(), end: new Date(end).toISOString(), all_day: false, calendar: "Arbeit", ...extra,
});
const hm = (iso: string) => iso.slice(11, 16);

describe("Freie Zeitfenster", () => {
  it("liest Datum und Uhrzeit als lokale Zeit", () => {
    expect(parseLocal("2026-12-16").hasTime).toBe(false);
    const t = parseLocal("2026-12-16T14:30").date;
    expect([t.getHours(), t.getMinutes(), t.getDate()]).toEqual([14, 30, 16]);
    expect(() => parseLocal("nächste Woche")).toThrow(/Ungültiges Datum/);
  });

  it("findet Lücken zwischen Terminen innerhalb der Arbeitszeit", () => {
    // Mittwoch, 16.12.2026
    const r = findFreeSlots(
      [ev("2026-12-16T08:00", "2026-12-16T10:00"), ev("2026-12-16T12:00", "2026-12-16T13:00"), ev("2026-12-16T12:30", "2026-12-16T14:00")],
      { start: "2026-12-16", end: "2026-12-16" },
      past,
    );
    expect(r.slots.map((s) => [hm(s.start), hm(s.end), s.minutes])).toEqual([
      ["10:00", "12:00", 120],
      ["14:00", "18:00", 240],
    ]);
  });

  it("beachtet Mindestdauer, Wochentage und freie/ganztägige/ignorierte Termine", () => {
    const events = [
      ev("2026-12-16T09:00", "2026-12-16T09:45"),
      ev("2026-12-16T10:00", "2026-12-16T17:00"),
      ev("2026-12-17T09:00", "2026-12-17T18:00", { busy: false }),
      ev("2026-12-18T00:00", "2026-12-19T00:00", { all_day: true }),
      ev("2026-12-21T09:00", "2026-12-21T18:00", { calendar: "Feiertage" }),
    ];
    const r = findFreeSlots(events, { start: "2026-12-16", end: "2026-12-21", duration_minutes: 60, ignore_calendars: ["feiertage"] }, past);
    // 16.: nur 17–18 (09:45–10:00 zu kurz); 17., 18., 21. ganz frei; Wochenende übersprungen
    expect(r.slots.map((s) => s.start.slice(0, 16))).toEqual([
      "2026-12-16T17:00", "2026-12-17T09:00", "2026-12-18T09:00", "2026-12-21T09:00",
    ]);
    const withAllDay = findFreeSlots(events, { start: "2026-12-18", end: "2026-12-18", include_all_day: true }, past);
    expect(withAllDay.total).toBe(0);
  });

  it("schlägt keine vergangenen Zeiten vor und begrenzt die Anzahl", () => {
    const now = new Date(2026, 11, 16, 15, 20);
    const r = findFreeSlots([], { start: "2026-12-16", end: "2026-12-31", limit: 3 }, now);
    expect(hm(r.slots[0].start)).toBe("15:30");
    expect(r.slots).toHaveLength(3);
    expect(r.total).toBe(12);  // 16.12. Rest + 11 Werktage bis 31.12.
  });

  it("meldet ungültige Eingaben verständlich", () => {
    expect(() => findFreeSlots([], { start: "2026-12-17", end: "2026-12-16T08:00" })).toThrow(/Ende liegt vor/);
    expect(() => findFreeSlots([], { start: "2026-12-16", end: "2026-12-16", day_start: "18:00", day_end: "09:00" })).toThrow(/day_end/);
    expect(() => findFreeSlots([], { start: "2026-12-16", end: "2026-12-16", day_start: "9 Uhr" })).toThrow(/Uhrzeit/);
  });
});

describe("Mail-Verlauf", () => {
  it("entfernt Antwort- und Weiterleitungspräfixe", async () => {
    const { normalizeSubject } = await import("../src/tools/mail.js");
    expect(normalizeSubject("AW: Re: WG:  Angebot  März")).toBe("angebot märz");
    expect(normalizeSubject("Re[2]: Fwd: Angebot")).toBe("angebot");
    expect(normalizeSubject("Reisekosten")).toBe("reisekosten");  // „Re“ ohne Doppelpunkt bleibt
  });

  it("filtert, entfernt Doppel und sortiert chronologisch", async () => {
    const { composeThread } = await import("../src/tools/mail.js");
    const c = (ref: string, subject: string, date: string, message_id = ref) => ({ ref, subject, date, message_id });
    const t = composeThread("AW: Angebot", [
      c("a", "Angebot", "2026-12-10T09:00:00+01:00"),
      c("b", "AW: Angebot", "2026-12-12T09:00:00+01:00"),
      c("b2", "AW: Angebot", "2026-12-12T09:00:00+01:00", "b"),  // gleiche Message-ID in zwei Ordnern
      c("c", "Re: Angebot", "2026-12-11T09:00:00+01:00"),
      c("x", "Angebot 2027", "2026-12-11T10:00:00+01:00"),        // anderer Betreff
    ]);
    expect(t.messages.map((m) => m.ref)).toEqual(["a", "c", "b"]);
    const short = composeThread("Angebot", [c("a", "Angebot", "2026-12-10"), c("b", "Re: Angebot", "2026-12-11")], 1);
    expect(short.messages.map((m) => m.ref)).toEqual(["b"]);
    expect(short.note).toMatch(/letzten 1 von 2/);
  });
});

describe("Systemstatus", () => {
  it("liest Akku aus pmset", async () => {
    const { parseBattery } = await import("../src/tools/system.js");
    expect(parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true")).toEqual({
      present: true, percent: 100, state: "charged", time_remaining: null, power_source: "AC Power",
    });
    expect(parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t57%; discharging; 4:12 remaining present: true")).toMatchObject({
      percent: 57, state: "discharging", time_remaining: "4:12",
    });
    expect(parseBattery("Now drawing from 'AC Power'\n")).toEqual({ present: false, power_source: "AC Power" });
  });

  it("liest Lautstärke", async () => {
    const { parseVolume } = await import("../src/tools/system.js");
    expect(parseVolume("output volume:6, input volume:73, alert volume:100, output muted:false")).toEqual({ output: 6, input: 73, muted: false });
    expect(parseVolume("output volume:missing value, input volume:missing value, alert volume:100, output muted:true")).toEqual({ output: null, input: null, muted: true });
  });
});
