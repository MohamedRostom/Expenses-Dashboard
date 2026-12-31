import {
  SourceError,
  SourcePaused,
  type AirQuality,
  type Forecast,
  type PlaceCandidate,
  type WeatherSource,
} from './index.js';

const SEARCH_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

/** Half away from zero to 2 dp; toPrecision(12) absorbs float traps like 1.005 * 100. */
function round2(x: number): number {
  const r = (Math.sign(x) * Math.round(Math.abs(Number((x * 100).toPrecision(12))))) / 100;
  return r === 0 ? 0 : r;
}

const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';

type Rec = Record<string, unknown>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function mapSearch(body: unknown): PlaceCandidate[] {
  const results = ((body as Rec | null)?.results as Rec[] | undefined) ?? [];
  return results.map((r) => ({
    name: r.name as string,
    ...(typeof r.admin1 === 'string' ? { admin1: r.admin1 } : {}),
    country: r.country as string,
    lat: round2(r.latitude as number),
    lon: round2(r.longitude as number),
    timeZone: r.timezone as string,
  }));
}

export function mapForecast(body: unknown): Forecast {
  const b = body as { timezone: string; current: Rec; daily: Record<string, unknown[]> };
  const d = b.daily;
  const time = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  return {
    timeZone: b.timezone,
    current: {
      temperatureC: b.current.temperature_2m as number,
      weatherCode: b.current.weather_code as number,
      observedAt: b.current.time as string,
    },
    daily: (d.time as string[]).map((date, i) => ({
      date,
      maxC: d.temperature_2m_max![i] as number,
      minC: d.temperature_2m_min![i] as number,
      weatherCode: d.weather_code![i] as number,
      sunrise: time(d.sunrise?.[i]),
      sunset: time(d.sunset?.[i]),
      daylightSeconds: d.daylight_duration![i] as number,
      // Never undefined: a stored reading without these keys counts as due for a refresh.
      rainChancePct: num(d.precipitation_probability_max?.[i]),
      uvIndex: num(d.uv_index_max?.[i]),
    })),
  };
}

export function mapAirQuality(body: unknown): AirQuality {
  const b = body as { timezone: string; current: Rec };
  const c = b.current;
  return {
    timeZone: b.timezone,
    observedAt: c.time as string,
    index: num(c.european_aqi),
    pm25: num(c.pm2_5),
    pm10: num(c.pm10),
    no2: num(c.nitrogen_dioxide),
    ozone: num(c.ozone),
  };
}

/** Open-Meteo over fetch. No user data in any request; headers are Accept only (ADR-0005). */
export class OpenMeteoClient implements WeatherSource {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string | undefined;
  private readonly now: () => Date;

  constructor(opts: { fetchImpl?: typeof fetch; baseUrl?: string; now?: () => Date } = {}) {
    // Unbound: workerd rejects the global fetch called as a method ("Illegal invocation").
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    let base = opts.baseUrl;
    while (base?.endsWith('/')) base = base.slice(0, -1);
    this.baseUrl = base;
    this.now = opts.now ?? (() => new Date());
  }

  search(query: string): Promise<PlaceCandidate[]> {
    const base = this.baseUrl ? `${this.baseUrl}/v1/search` : SEARCH_URL;
    const url = `${base}?name=${encodeURIComponent(query)}&count=5&language=en`;
    return this.get(url).then(mapSearch);
  }

  forecast(lat: number, lon: number, timeZone: string): Promise<Forecast> {
    const base = this.baseUrl ? `${this.baseUrl}/v1/forecast` : FORECAST_URL;
    const url =
      `${base}?latitude=${round2(lat)}&longitude=${round2(lon)}` +
      '&current=temperature_2m,weather_code' +
      // Ten variables with the two above: Open-Meteo bills more than ten as more than one call.
      '&daily=temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset,daylight_duration' +
      ',precipitation_probability_max,uv_index_max' +
      `&timezone=${encodeURIComponent(timeZone)}&forecast_days=4`;
    return this.get(url).then(mapForecast);
  }

  airQuality(lat: number, lon: number): Promise<AirQuality> {
    const base = this.baseUrl ? `${this.baseUrl}/v1/air-quality` : AIR_URL;
    const url =
      `${base}?latitude=${round2(lat)}&longitude=${round2(lon)}` +
      '&current=european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone&timezone=auto';
    return this.get(url).then(mapAirQuality);
  }

  private async get(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch (cause) {
      throw new SourceError('open-meteo request failed', { cause });
    }
    if (res.status === 429) {
      const secs = Number(res.headers.get('retry-after'));
      if (res.headers.get('retry-after') && Number.isFinite(secs)) {
        throw new SourcePaused(secs * 1000);
      }
      const n = this.now();
      const next = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1);
      throw new SourcePaused(next - n.getTime());
    }
    if (!res.ok) throw new SourceError(`open-meteo responded ${res.status}`);
    try {
      return await res.json();
    } catch (cause) {
      throw new SourceError('open-meteo returned invalid JSON', { cause });
    }
  }
}
