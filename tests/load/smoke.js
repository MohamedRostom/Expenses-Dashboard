// T110: k6 smoke — 50 virtual users loading the month view, p95 server time under 500ms.
// Each iteration makes the API calls MonthView makes on load (as of spec 007), in one batch like the
// browser does, then pauses for 1 s. /notion/connection is left out: it answers 503 wherever Notion
// isn't configured (previews, the compose stack), which would fail the run for a config reason.
// Run: k6 run tests/load/smoke.js
// Env: BASE_URL (default http://localhost:3000), SESSION_COOKIE (the __Host-desk_session value of a
// signed-in user, e.g. packages/db/src/seed.ts's e2e user), MONTH (default the current UTC month, YYYY-MM).
/* global __ENV -- k6's own runtime global (env vars passed via `k6 run -e`), not Node/browser. */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const SESSION_COOKIE = __ENV.SESSION_COOKIE || '';
const MONTH = __ENV.MONTH || new Date().toISOString().slice(0, 7);

const MONTH_VIEW = [
  ['flags_public', '/flags/public'],
  ['healthz', '/healthz'],
  ['flags', '/flags'],
  ['me', '/me'],
  ['expenses', `/expenses?month=${MONTH}`],
  ['summary_year', `/summary/year?year=${MONTH.slice(0, 4)}`],
  ['categories', '/categories'],
  ['widgets', '/widgets'],
  ['widget_types', '/widgets/types'],
  ['summary_forecast', `/summary/forecast?month=${MONTH}`],
];

export const options = {
  vus: 50,
  duration: '30s',
  thresholds: {
    // Server-side p95 under 500ms — a threshold failure fails the k6 run (exit code 99).
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    // Per-call p95s, so a failing run names the slow endpoint.
    ...Object.fromEntries(
      MONTH_VIEW.map(([name]) => [`http_req_duration{name:${name}}`, ['p(95)<500']]),
    ),
  },
};

const headers = SESSION_COOKIE ? { Cookie: `__Host-desk_session=${SESSION_COOKIE}` } : {};

export default function () {
  const responses = http.batch(
    MONTH_VIEW.map(([name, path]) => [
      'GET',
      `${BASE_URL}${path}`,
      null,
      { headers, tags: { name } },
    ]),
  );
  check(responses, {
    'every month-view call is 200': (rs) => rs.every((r) => r.status === 200),
  });
  sleep(1);
}
