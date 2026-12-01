export function weatherDescription(code: number): string {
  if (code === 0) return "Jasno";
  if (code === 1) return "Prevažne jasno";
  if (code === 2) return "Polooblačno";
  if (code === 3) return "Zamračené";
  if (code === 45 || code === 48) return "Hmla";
  if ([51, 53, 55, 56, 57].includes(code)) return "Mrholenie";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Dážď";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Sneženie";
  if ([95, 96, 99].includes(code)) return "Búrka";
  return "Neznámy stav";
}

export function parseCurrentWeather(data: unknown): { temperature: number; code: number } {
  if (typeof data !== "object" || data === null || !("current" in data)) throw new Error("Chýbajú údaje o počasí.");
  const current = data.current;
  if (typeof current !== "object" || current === null ||
    !("temperature_2m" in current) || typeof current.temperature_2m !== "number" || !Number.isFinite(current.temperature_2m) ||
    !("weather_code" in current) || typeof current.weather_code !== "number" || !Number.isInteger(current.weather_code)) {
    throw new Error("Neplatné údaje o počasí.");
  }
  return { temperature: current.temperature_2m, code: current.weather_code };
}
