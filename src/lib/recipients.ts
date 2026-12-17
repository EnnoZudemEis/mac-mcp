import { runHelper } from "./helper.js";

/**
 * Empfänger über die Kontakte auflösen („schreib Anna“). Eindeutige Treffer werden zur Adresse bzw. Nummer;
 * mehrdeutige oder fehlende Treffer brechen mit einer Liste der Möglichkeiten ab, damit der Agent nachfragt
 * statt zu raten. Läuft vor Bestätigungsdialog und Testlauf, damit beide die echte Adresse zeigen.
 */

export interface ContactHit {
  name: string;
  emails: { label: string; value: string }[];
  phones: { label: string; value: string }[];
}

export type ContactLookup = (query: string) => Promise<ContactHit[]>;

export const lookupContacts: ContactLookup = async (query) =>
  (await runHelper<{ contacts: ContactHit[] }>("contacts.search", { query, limit: 25 })).contacts;

export const isEmail = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s.trim()) || /<[^\s@<>]+@[^\s@<>]+>/.test(s);
/** Telefonnummer: mindestens 5 Ziffern, sonst nur Ziffern, +, Leerzeichen, Klammern, Bindestriche, Punkte, Schrägstriche. */
export const isPhone = (s: string) => /^[+\d][\d\s()./-]*$/.test(s.trim()) && s.replace(/\D/g, "").length >= 5;

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Bei exaktem Namenstreffer nur diesen, sonst alle Treffer. */
function best(hits: ContactHit[], query: string): ContactHit[] {
  const exact = hits.filter((h) => norm(h.name) === norm(query));
  return exact.length ? exact : hits;
}

function ambiguous(query: string, options: string[], what: string): Error {
  return new Error(
    `„${query}“ ist nicht eindeutig. Mögliche ${what}: ${options.slice(0, 10).join("; ")}${options.length > 10 ? " …" : ""}. ` +
      "Bitte den Nutzer fragen, welche gemeint ist, und dann die Adresse direkt angeben.",
  );
}

export async function resolveEmail(entry: string, lookup: ContactLookup = lookupContacts): Promise<string> {
  if (isEmail(entry)) return entry.trim();
  const hits = best((await lookup(entry.trim())).filter((h) => h.emails.length), entry);
  if (!hits.length) throw new Error(`Kein Kontakt mit E-Mail-Adresse für „${entry}“ gefunden. Bitte die Adresse angeben.`);
  const options = hits.flatMap((h) => h.emails.map((e) => ({ h, e })));
  if (options.length === 1) return options[0].e.value;
  throw ambiguous(entry, options.map(({ h, e }) => `${h.name} <${e.value}>${e.label ? ` (${e.label})` : ""}`), "Adressen");
}

const MOBILE = /mobil|mobile|iphone|handy|cell/i;

export async function resolvePhoneOrEmail(entry: string, lookup: ContactLookup = lookupContacts): Promise<string> {
  if (isEmail(entry) || isPhone(entry)) return entry.trim();
  const hits = best((await lookup(entry.trim())).filter((h) => h.phones.length || h.emails.length), entry);
  if (!hits.length) throw new Error(`Kein Kontakt mit Telefonnummer oder E-Mail für „${entry}“ gefunden.`);
  if (hits.length > 1) throw ambiguous(entry, hits.map((h) => h.name), "Kontakte");
  const h = hits[0];
  const mobiles = h.phones.filter((p) => MOBILE.test(p.label));
  if (mobiles.length === 1) return mobiles[0].value;
  if (h.phones.length === 1) return h.phones[0].value;
  if (!h.phones.length && h.emails.length === 1) return h.emails[0].value;
  const options = [...h.phones, ...h.emails].map((x) => `${x.value}${x.label ? ` (${x.label})` : ""}`);
  throw ambiguous(`${entry} (${h.name})`, options, "Nummern/Adressen");
}

export async function resolveEmails(list: string[] | undefined, lookup: ContactLookup = lookupContacts): Promise<string[] | undefined> {
  if (!list) return list;
  const out: string[] = [];
  for (const e of list) out.push(await resolveEmail(e, lookup));
  return out;
}
