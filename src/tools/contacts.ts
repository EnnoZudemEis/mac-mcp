import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const labeled = z.array(z.object({ value: z.string(), label: z.string().optional().describe("z. B. work, home, mobile") }));

export function registerContacts(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "search_contacts",
    description: "Sucht Kontakte nach Name, Firma, E-Mail oder Telefonnummer (Teilstring; Telefonnummern formatunabhängig).",
    kind: "read",
    input: { query: z.string().min(1), limit: z.number().int().min(1).max(200).optional().describe("Standard 20") },
    handler: (a) => runHelper("contacts.search", a),
  });

  defineTool(ctx, {
    name: "list_contact_groups",
    description: "Listet die Kontaktgruppen mit Mitgliederzahl, oder mit group die Mitglieder einer Gruppe.",
    kind: "read",
    input: { group: z.string().optional().describe("Name oder ID einer Gruppe → deren Mitglieder") },
    handler: (a) => (a.group ? runHelper("contacts.group_members", a) : runHelper("contacts.groups")),
  });

  defineTool(ctx, {
    name: "create_contact_group",
    description: "Legt eine neue Kontaktgruppe an.",
    kind: "write",
    input: { name: z.string().min(1) },
    handler: (a) => runHelper("contacts.create_group", a),
  });

  defineTool(ctx, {
    name: "add_contact_to_group",
    description: "Fügt einen Kontakt (ID aus search_contacts) einer Gruppe hinzu.",
    kind: "write",
    input: { contact_id: z.string(), group: z.string().describe("Name oder ID der Gruppe") },
    handler: (a) => runHelper("contacts.add_to_group", a),
  });

  defineTool(ctx, {
    name: "get_contact",
    description: "Zeigt alle Details eines Kontakts.",
    kind: "read",
    input: { id: z.string() },
    handler: (a) => runJxa("contacts", "get", a),
  });

  defineTool(ctx, {
    name: "create_contact",
    description: "Legt einen Kontakt an.",
    kind: "write",
    input: {
      first_name: z.string().optional(),
      last_name: z.string().optional(),
      organization: z.string().optional(),
      job_title: z.string().optional(),
      emails: labeled.optional(),
      phones: labeled.optional(),
      note: z.string().optional(),
    },
    handler: async (a) => {
      if (!a.first_name && !a.last_name && !a.organization) throw new Error("Name oder Firma ist nötig.");
      return runJxa("contacts", "create", a);
    },
  });

  defineTool(ctx, {
    name: "update_contact",
    description: "Ändert Felder eines Kontakts und fügt optional E-Mails/Telefonnummern hinzu.",
    kind: "write",
    input: {
      id: z.string(),
      first_name: z.string().optional(),
      last_name: z.string().optional(),
      organization: z.string().optional(),
      job_title: z.string().optional(),
      note: z.string().optional(),
      add_emails: labeled.optional(),
      add_phones: labeled.optional(),
    },
    handler: (a) => runJxa("contacts", "update", a),
  });
}
