import { describe, expect, it } from "vitest";
import { addMeeting, classifyMeetingLink, findMeetingLink } from "../src/lib/meeting.js";
import { chooseMeeting } from "../src/tools/calendar.js";

describe("Meeting-Links", () => {
  it("erkennt bekannte Dienste", () => {
    expect(classifyMeetingLink("https://us02web.zoom.us/j/123?pwd=x")?.provider).toBe("Zoom");
    expect(classifyMeetingLink("https://teams.microsoft.com/l/meetup-join/19%3a")?.provider).toBe("Microsoft Teams");
    expect(classifyMeetingLink("https://meet.google.com/abc-defg-hij")?.provider).toBe("Google Meet");
    expect(classifyMeetingLink("https://firma.webex.com/meet/x")?.provider).toBe("Webex");
    expect(classifyMeetingLink("zoommtg://zoom.us/join?confno=1")?.provider).toBe("Zoom");
  });

  it("lehnt fremde und getarnte Links ab", () => {
    expect(classifyMeetingLink("https://zoom.us.boese.example/j/1")).toBeNull();
    expect(classifyMeetingLink("https://notzoom.us/j/1")).toBeNull();
    expect(classifyMeetingLink("http://meet.google.com/abc")).toBeNull(); // nur https
    expect(classifyMeetingLink("file:///Applications/Calculator.app")).toBeNull();
    expect(classifyMeetingLink("javascript:alert(1)")).toBeNull();
    expect(classifyMeetingLink("kein link")).toBeNull();
    expect(findMeetingLink(["https://example.com/agenda", "https://meet.google.com/x"])?.provider).toBe("Google Meet");
  });

  it("ergänzt meeting und entfernt rohe Links", () => {
    const e = addMeeting({ title: "x", links: ["https://example.com", "https://zoom.us/j/9"] });
    expect(e).toEqual({ title: "x", meeting: { provider: "Zoom", url: "https://zoom.us/j/9" } });
    expect(addMeeting({ links: ["https://zoom.us/j/9"] }, true).links).toHaveLength(1);
  });

  it("wählt das laufende, sonst das nächste Meeting", () => {
    const now = new Date("2026-12-18T10:05:00");
    const m = (title: string, start: string, end: string, extra = {}) => ({
      id: title, title, start, end, meeting: { provider: "Zoom", url: "https://zoom.us/j/1" }, ...extra,
    });
    const events = [
      m("früh", "2026-12-18T09:00:00", "2026-12-18T11:00:00"),
      m("läuft", "2026-12-18T10:00:00", "2026-12-18T10:30:00"),
      m("abgelehnt", "2026-12-18T10:02:00", "2026-12-18T10:20:00", { my_status: "declined" }),
      m("später", "2026-12-18T10:15:00", "2026-12-18T11:00:00"),
      { id: "ohne", title: "ohne Link", start: "2026-12-18T10:01:00", end: "2026-12-18T11:00:00" },
    ];
    expect(chooseMeeting(events, now, 15)?.title).toBe("läuft");
    const later = events.filter((e) => e.title === "später" || e.title === "ohne Link");
    expect(chooseMeeting(later, now, 15)?.title).toBe("später");
    expect(chooseMeeting(later, now, 5)).toBeNull();
    expect(chooseMeeting([m("ganztags", "2026-12-18T00:00:00", "2026-12-19T00:00:00", { all_day: true })], now, 15)).toBeNull();
  });
});
