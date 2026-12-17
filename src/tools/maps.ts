import { z } from "zod";
import { runHelper } from "../lib/helper.js";
import { defineTool, type ToolContext } from "../lib/tool.js";

const PLACE = "Adresse, Ortsname (z. B. „Hauptbahnhof Köln“), Koordinaten „lat,lon“ oder zuhause/arbeit (aus der eigenen Kontaktkarte)";

/** Karten über MapKit. Suchbegriffe, Start und Ziel gehen dabei wie bei der Karten-App an Apple. */
export function registerMaps(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "maps_search",
    description:
      "Sucht Orte, Geschäfte, Lokale oder Adressen über Apple Karten: Name, Adresse, Koordinaten, Telefon, Website, Kategorie. " +
      "Mit near wird in der Umgebung eines Orts gesucht (z. B. „Café“ near „zuhause“).",
    kind: "read",
    input: {
      query: z.string().min(1),
      near: z.string().optional().describe(PLACE),
      limit: z.number().int().min(1).max(25).optional().describe("Standard 10"),
    },
    handler: (a) => runHelper("maps.search", a, 45_000),
  });

  defineTool(ctx, {
    name: "maps_route",
    description:
      "Berechnet Fahrzeit und Entfernung zwischen zwei Orten über Apple Karten: Auto, zu Fuß, Fahrrad oder ÖPNV (mit Abfahrt und Ankunft). " +
      "Auto/zu Fuß/Fahrrad mit Alternativen und auf Wunsch Abbiegehinweisen. Hilfreich zusammen mit Terminen („Wann muss ich los?“).",
    kind: "read",
    input: {
      from: z.string().describe(PLACE),
      to: z.string().describe(PLACE),
      transport: z.enum(["car", "walk", "bike", "transit"]).optional().describe("Standard car"),
      depart_at: z.string().optional().describe("Abfahrt, z. B. 2026-12-18T08:00 (Verkehrslage/Fahrplan)"),
      arrive_at: z.string().optional().describe("Gewünschte Ankunft (vor allem bei transit)"),
      steps: z.boolean().optional().describe("Abbiegehinweise mitliefern (nicht bei transit)"),
    },
    handler: (a) => runHelper("maps.route", a, 45_000),
  });
}
