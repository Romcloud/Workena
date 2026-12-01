import { CalendarDays, CloudSun, MapPin, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseCurrentWeather, weatherDescription } from "./lib/weather";

type WeatherLocation = { latitude: number; longitude: number; device: boolean };
const fallbackLocation: WeatherLocation = { latitude: 48.9446, longitude: 20.5615, device: false };
const refreshInterval = 15 * 60 * 1000;
const dateFormat = new Intl.DateTimeFormat("sk-SK", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("sk-SK", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function CurrentConditions() {
  const barRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [location, setLocation] = useState<WeatherLocation>(fallbackLocation);
  const [weather, setWeather] = useState<{ temperature: number; code: number } | null>(null);
  const [weatherError, setWeatherError] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [reload, setReload] = useState(0);

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setLocation(fallbackLocation);
      setLocationError("Poloha zariadenia nie je dostupná.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocation({ latitude: Number(coords.latitude.toFixed(2)), longitude: Number(coords.longitude.toFixed(2)), device: true });
        setLocationError("");
        setLocating(false);
      },
      () => {
        setLocation(fallbackLocation);
        setLocationError("Poloha zariadenia nie je povolená alebo dostupná.");
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }, []);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const updateHeight = () => document.documentElement.style.setProperty("--current-conditions-height", `${bar.offsetHeight}px`);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--current-conditions-height");
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    const updateTime = () => setNow(new Date());
    document.addEventListener("visibilitychange", updateTime);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateTime);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (navigator.permissions?.query) {
      void navigator.permissions.query({ name: "geolocation" }).then((permission) => {
        if (active && permission.state === "granted") locate();
      }).catch((error: unknown) => {
        console.warn("Povolenie polohy sa nepodarilo overiť; použite tlačidlo polohy.", error);
      });
    }
    return () => { active = false; };
  }, [locate]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      current: "temperature_2m,weather_code",
    });
    setWeather(null);
    setWeatherError(false);
    const timeout = window.setTimeout(() => {
      setWeatherError(true);
      controller.abort();
    }, 15000);
    void fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
      signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
    }).then((response) => {
      if (!response.ok) throw new Error(`Počasie: HTTP ${response.status}`);
      return response.json() as Promise<unknown>;
    }).then((data) => {
      if (!controller.signal.aborted) setWeather(parseCurrentWeather(data));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.error("Počasie sa nepodarilo načítať.", error);
        setWeatherError(true);
      }
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [location, reload]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (location.device) locate();
      else setReload((value) => value + 1);
    }, refreshInterval);
    return () => window.clearInterval(timer);
  }, [location.device, locate]);

  return <div className="current-conditions" ref={barRef} aria-label="Aktuálny dátum, čas a počasie">
    <div className="current-conditions-date"><CalendarDays size={16} aria-hidden="true" /><span>{dateFormat.format(now)}</span><time dateTime={now.toISOString()}>{timeFormat.format(now)}</time></div>
    <div className="current-conditions-weather">
      <CloudSun size={17} aria-hidden="true" />
      <span>{weatherError ? "Počasie nie je dostupné" : weather ? `${weatherDescription(weather.code)} · ${Math.round(weather.temperature)} °C` : "Načítavam počasie…"}</span>
      <span className="current-conditions-location"><MapPin size={13} aria-hidden="true" />{location.device ? "Moja poloha" : "Spišská Nová Ves (náhradná)"}</span>
      {weatherError && <button type="button" onClick={() => setReload((value) => value + 1)} aria-label="Skúsiť znova načítať počasie"><RefreshCw size={14} /></button>}
      <button type="button" onClick={locate} disabled={locating} aria-label="Použiť polohu zariadenia pre počasie od Open-Meteo" title="Súradnice sa po povolení odošlú službe Open-Meteo.">{locating ? "Zisťujem polohu…" : location.device ? "Obnoviť polohu" : "Použiť moju polohu"}</button>
      <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>
    </div>
    {locationError && <span className="current-conditions-error" role="status">{locationError}</span>}
  </div>;
}
