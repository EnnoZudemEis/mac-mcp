/**
 * Meeting-Links in Terminen erkennen (Zoom, Teams, Meet, Webex, FaceTime, GoTo, Whereby, Jitsi).
 * Einladungen stammen von Dritten: Geöffnet werden nur Links, deren Host zu einem bekannten Dienst gehört.
 */

export interface MeetingLink {
  provider: string;
  url: string;
}

const PROVIDERS: { provider: string; hosts: RegExp; schemes?: string[] }[] = [
  { provider: "Zoom", hosts: /(^|\.)zoom\.(us|com)$|(^|\.)zoomgov\.com$/, schemes: ["zoommtg:", "zoomus:"] },
  { provider: "Microsoft Teams", hosts: /^teams\.(microsoft|live)\.com$|^teams\.cloud\.microsoft$/, schemes: ["msteams:"] },
  { provider: "Google Meet", hosts: /^meet\.google\.com$/ },
  { provider: "Webex", hosts: /(^|\.)webex\.com$/ },
  { provider: "FaceTime", hosts: /^facetime\.apple\.com$/ },
  { provider: "GoTo Meeting", hosts: /(^|\.)gotomeeting\.com$|^meet\.goto\.com$/ },
  { provider: "Whereby", hosts: /^whereby\.com$/ },
  { provider: "Jitsi", hosts: /^meet\.jit\.si$/ },
];

/** Gehört dieser Link zu einem bekannten Meeting-Dienst? Nur https bzw. die App-Schemata der Dienste. */
export function classifyMeetingLink(raw: string): MeetingLink | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  for (const p of PROVIDERS) {
    if (p.schemes?.includes(u.protocol)) return { provider: p.provider, url: u.toString() };
    if (u.protocol === "https:" && p.hosts.test(u.hostname.toLowerCase())) return { provider: p.provider, url: u.toString() };
  }
  return null;
}

/** Erster Meeting-Link aus einer Liste von Links. */
export function findMeetingLink(links: unknown): MeetingLink | null {
  if (!Array.isArray(links)) return null;
  for (const l of links) {
    if (typeof l !== "string") continue;
    const m = classifyMeetingLink(l);
    if (m) return m;
  }
  return null;
}

interface WithLinks {
  links?: string[];
  meeting?: MeetingLink;
}

/** Ergänzt `meeting` und entfernt die rohen Links (außer keepLinks). */
export function addMeeting<T extends WithLinks>(e: T, keepLinks = false): T {
  const m = findMeetingLink(e.links);
  if (m) e.meeting = m;
  if (!keepLinks) delete e.links;
  return e;
}
