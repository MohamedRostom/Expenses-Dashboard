// Spec 003 contracts/sources.md: WeatherSource (Open-Meteo). Real client and fake come later.

export interface PlaceCandidate {
  name: string;
  admin1?: string;
  country: string;
  lat: number; // rounded to 2 dp by the client
  lon: number;
  timeZone: string;
}

export interface Forecast {
  /** IANA zone Open-Meteo resolved (its top-level `timezone`). */
  timeZone: string;
  current: { temperatureC: number; weatherCode: number; observedAt: string };
  /** 4 entries, place-local dates. */
  daily: {
    date: string;
    maxC: number;
    minC: number;
    weatherCode: number;
    sunrise: string | null;
    sunset: string | null;
    daylightSeconds: number;
    rainChancePct: number | null;
    uvIndex: number | null;
  }[];
}

/** The current European air quality at a place. A null is "not available", never zero. */
export interface AirQuality {
  timeZone: string;
  observedAt: string;
  index: number | null;
  /** µg/m³, as the other three. */
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  ozone: number | null;
}

export interface WeatherSource {
  /** Up to 5 candidates; [] when none. */
  search(query: string): Promise<PlaceCandidate[]>;
  forecast(lat: number, lon: number, timeZone: string): Promise<Forecast>;
  airQuality(lat: number, lon: number): Promise<AirQuality>;
}

/** HTTP 429 or quota body. */
export class SourcePaused extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`source paused for ${retryAfterMs}ms`);
    this.name = 'SourcePaused';
  }
}

/** Network failure or 5xx. */
export class SourceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SourceError';
  }
}
