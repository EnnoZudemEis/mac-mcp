import { z } from "zod";
import { defineTool, type ToolContext } from "../lib/tool.js";

/**
 * Wetter über Open-Meteo (kostenlos, ohne Konto). Einziger Bereich, der einen Dienst außerhalb von Apple anfragt;
 * deshalb standardmäßig aus (in der App unter Bereiche einschalten). Gesendet werden nur Ortsname bzw. Koordinaten.
 */

const WMO: Record<number, string> = {
  0: "klar", 1: "überwiegend klar", 2: "teils bewölkt", 3: "bedeckt", 45: "Nebel", 48: "Nebel mit Reif",
  51: "leichter Nieselregen", 53: "Nieselregen", 55: "starker Nieselregen", 56: "gefrierender Nieselregen", 57: "starker gefrierender Nieselregen",
  61: "leichter Regen", 63: "Regen", 65: "starker Regen", 66: "gefrierender Regen", 67: "starker gefrierender Regen",
  71: "leichter Schneefall", 73: "Schneefall", 75: "starker Schneefall", 77: "Schneegriesel",
  80: "leichte Regenschauer", 81: "Regenschauer", 82: "heftige Regenschauer", 85: "Schneeschauer", 86: "starke Schneeschauer",
  95: "Gewitter", 96: "Gewitter mit Hagel", 99: "schweres Gewitter mit Hagel",
};
export const weatherText = (code: number) => WMO[code] ?? `Code ${code}`;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "mac-mcp" } });
  if (!res.ok) throw new Error(`Wetterdienst antwortet mit ${res.status}.`);
  return (await res.json()) as T;
}

async function locate(place: string): Promise<{ name: string; lat: number; lon: number; country?: string }> {
  const coords = place.split(",").map((x) => Number(x.trim()));
  if (coords.length === 2 && coords.every((n) => Number.isFinite(n))) return { name: place, lat: coords[0], lon: coords[1] };
  const r = await getJson<{ results?: { name: string; latitude: number; longitude: number; country?: string; admin1?: string }[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?count=1&language=de&name=${encodeURIComponent(place)}`,
  );
  const hit = r.results?.[0];
  if (!hit) throw new Error(`Ort nicht gefunden: ${place}. Bitte Stadtname oder Koordinaten „lat,lon“ angeben.`);
  return { name: [hit.name, hit.admin1].filter(Boolean).join(", "), lat: hit.latitude, lon: hit.longitude, country: hit.country };
}

export function registerWeather(ctx: ToolContext): void {
  defineTool(ctx, {
    name: "get_weather",
    description:
      "Aktuelles Wetter und Vorhersage für einen Ort (Open-Meteo): Temperatur, Wetterlage, Niederschlag und -wahrscheinlichkeit, Wind; bis 16 Tage.",
    kind: "read",
    input: {
      place: z.string().min(2).describe("Stadt (z. B. Hamburg) oder Koordinaten „lat,lon“"),
      days: z.number().int().min(1).max(16).optional().describe("Tage Vorhersage, Standard 3"),
    },
    handler: async (a) => {
      const loc = await locate(a.place);
      const days = a.days ?? 3;
      const f = await getJson<{
        timezone: string;
        current: { time: string; temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number; precipitation: number };
        daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[]; precipitation_probability_max: number[]; wind_speed_10m_max: number[] };
      }>(
        `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&timezone=auto&forecast_days=${days}` +
          "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation" +
          "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
      );
      return {
        place: loc.name,
        country: loc.country,
        source: "Open-Meteo",
        now: {
          time: f.current.time,
          temperature_c: f.current.temperature_2m,
          feels_like_c: f.current.apparent_temperature,
          conditions: weatherText(f.current.weather_code),
          precipitation_mm: f.current.precipitation,
          wind_kmh: f.current.wind_speed_10m,
        },
        days: f.daily.time.map((d, i) => ({
          date: d,
          conditions: weatherText(f.daily.weather_code[i]),
          min_c: f.daily.temperature_2m_min[i],
          max_c: f.daily.temperature_2m_max[i],
          precipitation_mm: f.daily.precipitation_sum[i],
          precipitation_chance: f.daily.precipitation_probability_max[i],
          wind_max_kmh: f.daily.wind_speed_10m_max[i],
        })),
      };
    },
  });
}
