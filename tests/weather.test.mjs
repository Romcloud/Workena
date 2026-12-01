import assert from "node:assert/strict";
import test from "node:test";
import { parseCurrentWeather, weatherDescription } from "../src/lib/weather.ts";

test("reads current conditions and interprets weather codes", () => {
  const weather = parseCurrentWeather({ current: { temperature_2m: -2.8, weather_code: 71 } });
  assert.deepEqual(weather, { temperature: -2.8, code: 71 });
  assert.equal(weatherDescription(weather.code), "Sneženie");
  assert.equal(weatherDescription(99), "Búrka");
  assert.equal(weatherDescription(999), "Neznámy stav");
});

test("rejects missing and malformed weather responses", () => {
  for (const data of [null, {}, { current: null }, { current: { temperature_2m: "2", weather_code: 0 } }, { current: { temperature_2m: NaN, weather_code: 0 } }, { current: { temperature_2m: 2, weather_code: 1.5 } }]) {
    assert.throws(() => parseCurrentWeather(data));
  }
});
