import { z } from "zod";
import { runJxa } from "../lib/jxa.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const labeled = z.array(z.object({ value: z.string(), label: z.string().optional().describe("z. B. work, home, mobile") }));

export function registerContacts(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "search_contacts",
    description: "Sucht Kontakte nach Name, Firma, E-Mail oder Telefonnummer.",
    kind: "read",
    input: { query: z.string().min(1), limit: z.number().int().min(1).max(200).optional() },
    handler: (a) => runJxa("contacts", "search", a),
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
