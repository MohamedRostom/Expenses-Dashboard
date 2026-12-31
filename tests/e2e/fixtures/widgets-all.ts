import type { Page } from '@playwright/test';
import { WIDGETS_URL, widgetsBody } from './index.js';

/**
 * One ready widget of every kind, mocked in the browser, so each drawing has figures whatever the
 * sources hold (the ci stack's FakeRates has no rate for today). Stocks has no companies: its row
 * scrolls sideways by design.
 */
export async function mockEveryWidget(
  page: Page,
  names: { cities: string[]; dates: string[] },
): Promise<string[]> {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const asOf = new Date().toISOString();
  const attribution = 'Weather data by Open-Meteo.com';
  const zones = [
    'Asia/Tokyo',
    'Asia/Kolkata',
    'America/Argentina/Buenos_Aires',
    'Pacific/Auckland',
    'America/Los_Angeles',
    'Europe/London',
  ];
  const cities = names.cities.map((name, i) => ({ name, timeZone: zones[i % zones.length]! }));
  const dates = names.dates.map((name, i) => ({ name, date: `2150-0${i + 1}-28` }));
  const rate = {
    rateDate: day(-1),
    prevChange: { pct: 0.4, direction: 'up' },
    monthChange: { pct: 12.8, direction: 'down', since: day(-31) },
  };
  const widgets = (
    [
      [
        'currency',
        {
          rows: [
            { code: 'EUR', rate: 1.1842, ...rate },
            { code: 'HUF', rate: 0.002187, ...rate },
          ],
        },
      ],
      [
        'weather',
        {
          place: 'Leeds',
          temperatureC: -12,
          condition: 'Thunderstorm',
          icon: 'thunder',
          todayMaxC: 17,
          todayMinC: -14,
          outlook: [
            ['sun', 'Sunny'],
            ['rain', 'Rain'],
            ['partly-cloudy', 'Partly cloudy'],
          ].map(([icon, condition], i) => ({
            date: day(i + 1),
            maxC: 17 + i,
            minC: i - 11,
            icon,
            condition,
          })),
          observedAt: asOf,
          attribution,
        },
      ],
      [
        'sunrise',
        {
          place: 'Leeds',
          sunrise: `${day(0)}T08:23`,
          sunset: `${day(0)}T15:52`,
          daylightSeconds: 26_940,
          placeTimeZone: 'America/Argentina/Buenos_Aires',
          showZone: true,
          attribution,
        },
      ],
      [
        'spend_pace',
        {
          spentMinor: 16_250_000,
          budgetMinor: 15_000_000,
          pct: 108,
          daysLeft: 12,
          daysInMonth: 30,
          dailyToBudgetMinor: null,
          overBudget: true,
        },
      ],
      [
        'fixed_costs',
        {
          remaining: [
            { categoryId: 'a', name: 'Rent', usualMinor: 95_000_000, usualBasis: 'budget' },
            { categoryId: 'b', name: 'Internet', usualMinor: 3_200, usualBasis: 'previous' },
          ],
          totalExpectedMinor: 95_003_200,
          allRecorded: false,
        },
      ],
      ['stocks', { attribution: 'EODHD', listings: [] }],
      [
        'rain_uv',
        {
          place: 'Leeds',
          days: [70, 100, null, 0].map((rainChancePct, i) => ({
            date: day(i),
            rainChancePct,
            uvIndex: 10.6,
          })),
          observedAt: asOf,
          attribution,
        },
      ],
      ['countdown', { dates, timeZone: 'Europe/London' }],
      ['world_clock', { cities, timeZone: 'Europe/London' }],
      [
        'air_quality',
        {
          place: 'Leeds',
          index: 105,
          pm25: 133.3,
          pm10: 166.2,
          no2: 213.8,
          o3: null,
          observedAt: asOf,
          attribution: 'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
        },
      ],
      ['headlines', {}],
      [
        'prayer_times',
        {
          place: 'Leeds',
          lat: 53.8,
          lon: -1.55,
          placeTimeZone: 'America/Argentina/Buenos_Aires',
          showZone: true,
          method: 'muslim_world_league',
          asr: 'standard',
          shortNights: 'twilight_angle',
          offsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
        },
      ],
    ] as [string, object][]
  ).map(([kind, figures], position) => ({
    id: `all-${kind}`,
    kind,
    position,
    // Month holds eight.
    starred: !['stocks', 'countdown', 'headlines', 'prayer_times'].includes(kind),
    settings: kind === 'countdown' ? { dates } : kind === 'world_clock' ? { cities } : {},
    state: 'ready',
    asOf,
    figures,
  }));
  await page.route(WIDGETS_URL, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: widgetsBody(route.request().url(), widgets) })
      : route.fallback(),
  );
  await page.route('**/widgets/refresh', (route) => route.fulfill({ json: { queued: 0 } }));
  await page.route('**/news/stories', (route) =>
    route.fulfill({
      json: {
        topics: [
          {
            id: 'money',
            stories: ['Savers move cash as rates slip', 'Ferry operator adds a night route'].map(
              (headline, i) => ({
                headline,
                byline: 'Alex Example',
                summary: 'Invented summary text.',
                url: `https://www.theguardian.com/invented-${i}`,
                publishedAt: asOf,
              }),
            ),
          },
        ],
        refreshing: false,
        cause: null,
      },
    }),
  );
  return widgets.map((w) => w.id);
}
