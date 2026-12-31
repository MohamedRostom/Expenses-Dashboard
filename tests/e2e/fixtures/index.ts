import { execSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const MAILPIT_URL = process.env['MAILPIT_URL'] ?? 'http://localhost:8025';
const MOCKS_URL = process.env['MOCKS_URL'] ?? 'http://localhost:4000';

// T036: infra/mocks/src/google.ts and graph.ts each serve their provider's calendar API, OAuth
// endpoints and these control routes under one mount — 'microsoft' maps to '/graph' because
// that mock is Microsoft Graph, while the app's own provider id (used in /connections/:provider)
// is 'microsoft'.
const MOCK_MOUNTS = { google: 'google', microsoft: 'graph' } as const;

type MailpitMessage = { ID: string; To: { Address: string }[] };
type MailpitMessagesResponse = { messages: MailpitMessage[] };

/**
 * Fills and submits the register form for `email`, then polls Mailpit's REST API for the
 * verification email and visits its link (the SPA's /verify?token=... route).
 */
export async function signUpAndVerify(
  page: Page,
  email: string,
  // Not a real quote/phrase — HibpBreachChecker (apps/api/src/adapters/breach-checker.ts) makes
  // a live call to api.pwnedpasswords.com in e2e-ci, and 'correct horse battery staple' (the
  // XKCD example) is a genuinely breached password, so every signup using it was rejected 400.
  password = 'xk-e2e-Tr0ub4-fixture-2026',
  // A freshly verified user has no onboardingCompletedAt yet, so the router guard
  // (apps/web/src/router.ts) bounces every route back to /onboarding until it's set — most
  // callers expect to land on an authenticated '/', so skip it here by default. onboarding.spec.ts
  // passes false since it deliberately asserts /onboarding and drives that UI itself.
  skipOnboarding = true,
): Promise<void> {
  await page.goto('/register');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: /sign up|register|create account/i }).click();
  // The mail can arrive before the response, and the response carries the cookie that lets the link
  // confirm in this browser without the password.
  await expect(page.getByText(/check your email/i)).toBeVisible();

  const verifyUrl = await pollForVerifyLink(email);
  await page.goto(verifyUrl);

  if (skipOnboarding) {
    // /verify redirects client-side after page.goto() resolved, and under load that takes longer
    // than any fixed wait on the Skip button (a 5 s wait let the user stay on /onboarding). Wait
    // for the real condition, leaving /verify, then skip only if the guard sent us to onboarding.
    await page.waitForURL((u) => !u.pathname.startsWith('/verify'), { timeout: 30_000 });
    if (new URL(page.url()).pathname.startsWith('/onboarding')) {
      await page.getByRole('button', { name: /^skip$/i }).click();
      // Skip saves onboardingCompletedAt over the API and only then routes to '/'; callers assert
      // '/' next with the default 5 s, which a slow save under load misses. Wait for the save.
      await page.waitForURL((u) => !u.pathname.startsWith('/onboarding'), { timeout: 30_000 });
    }
  }
}

async function pollForVerifyLink(email: string, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/messages`);
    if (res.ok) {
      const { messages } = (await res.json()) as MailpitMessagesResponse;
      const match = messages.find((m) => m.To.some((to) => to.Address === email));
      if (match) {
        const detail = await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
        const { HTML, Text } = (await detail.json()) as { HTML: string; Text: string };
        // The mail links to the SPA's client-side /verify route (which itself calls
        // POST /auth/verify), not to /auth/verify directly — this regex never matched it.
        const found = (HTML || Text).match(/https?:\/\/[^\s"'<>]*\/verify\?[^\s"'<>]*/);
        if (found) return found[0];
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`signUpAndVerify: no verification email for ${email} within ${timeoutMs}ms`);
}

/**
 * Control-route helpers for the Google and Graph mock servers (infra/mocks/src/google.ts,
 * graph.ts), so a Playwright spec can add/delete provider events and simulate a revoked
 * connection without going through the real Google/Microsoft APIs.
 */
/**
 * Drives the mock's control routes for one connected account. `key` scopes every call to a single
 * account's fake (T087) — pass the key `nextMockAccount` returned before the OAuth connect that
 * created it; omit it only for a test that never called `nextMockAccount` and is content with the
 * mock's single shared 'default' account.
 *
 * T052: `mockProvider('imap')` drives the IMAP mock (infra/mocks/src/imap.ts) instead — a real TCP
 * IMAP server backed by an in-memory mailbox per username (IMAP has no OAuth account key, so
 * isolation is by `username` directly and every call takes it explicitly; `addEvent`/`deleteEvent`/
 * `revoke` don't apply to a mail-only, revoke-less provider, so IMAP's helper only offers
 * `addMessage`/`markRead`).
 */
export function mockProvider(
  provider: 'google' | 'microsoft',
  key?: string,
): {
  addEvent(calendarId: string, event: Record<string, unknown>): Promise<void>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  addMessage(message: Record<string, unknown>): Promise<void>;
  markRead(id: string): Promise<void>;
  revoke(): Promise<void>;
};
export function mockProvider(provider: 'imap'): {
  addMessage(
    username: string,
    message: { from: string; subject: string; body: string; date: string; seen?: boolean },
  ): Promise<void>;
  markRead(username: string, uid: number): Promise<void>;
  /** Rotates the mailbox's password, so the stored credential fails and a reconnect is needed. */
  setPassword(username: string, password: string): Promise<void>;
};
// T071: `mockProvider('caldav')` drives the CalDAV mock (infra/mocks/src/caldav.ts) — HTTP like
// Google/Graph, but with no OAuth account key (CalDAV has no OAuth), so isolation is by
// `username` directly, the same as `mockProvider('imap')` above. `addEvent`/`deleteEvent` take the
// object resource's `href` and full ICS text (CalDavFake.addEvent's shape) rather than a
// friendlier per-field object, so the mock never needs its own second ICS-building logic.
export function mockProvider(provider: 'caldav'): {
  addEvent(username: string, href: string, icsText: string): Promise<void>;
  deleteEvent(username: string, href: string): Promise<void>;
  setPassword(username: string, password: string): Promise<void>;
};
export function mockProvider(provider: 'google' | 'microsoft' | 'imap' | 'caldav', key?: string) {
  if (provider === 'imap') {
    return {
      async addMessage(
        username: string,
        message: { from: string; subject: string; body: string; date: string; seen?: boolean },
      ): Promise<void> {
        await postControl(`${MOCKS_URL}/__control/imap/messages`, {
          username,
          action: 'add',
          message,
        });
      },
      async markRead(username: string, uid: number): Promise<void> {
        await postControl(`${MOCKS_URL}/__control/imap/messages`, {
          username,
          action: 'markRead',
          uid,
        });
      },
      async setPassword(username: string, password: string): Promise<void> {
        await postControl(`${MOCKS_URL}/__control/imap/messages`, {
          username,
          action: 'setPassword',
          password,
        });
      },
    };
  }

  if (provider === 'caldav') {
    const base = `${MOCKS_URL}/caldav`;
    return {
      async addEvent(username: string, href: string, icsText: string): Promise<void> {
        await postControl(`${base}/__control/events`, { action: 'add', username, href, icsText });
      },
      async deleteEvent(username: string, href: string): Promise<void> {
        await postControl(`${base}/__control/events`, { action: 'delete', username, href });
      },
      async setPassword(username: string, password: string): Promise<void> {
        await postControl(`${base}/__control/password`, { username, password });
      },
    };
  }

  const base = `${MOCKS_URL}/${MOCK_MOUNTS[provider]}`;
  return {
    async addEvent(calendarId: string, event: Record<string, unknown>): Promise<void> {
      await postControl(`${base}/__control/events`, { action: 'add', calendarId, event, key });
    },
    async deleteEvent(calendarId: string, eventId: string): Promise<void> {
      await postControl(`${base}/__control/events`, { action: 'delete', calendarId, eventId, key });
    },
    // T052: message.id below is the provider's raw message id (Gmail message id / Graph message
    // id) — the same id passed to markRead.
    async addMessage(message: Record<string, unknown>): Promise<void> {
      await postControl(`${base}/__control/messages`, { action: 'add', message, key });
    },
    async markRead(id: string): Promise<void> {
      await postControl(`${base}/__control/messages`, { action: 'markRead', id, key });
    },
    async revoke(): Promise<void> {
      await postControl(`${base}/__control/revoke`, { key });
    },
  };
}

/**
 * Reserves a fresh, isolated mock account for `provider` (T087) — call this right before clicking
 * Connect. The mock creates a new GoogleFake/GraphFake for the returned key and routes the OAuth
 * code, then the access/refresh tokens, so the resulting connected account never sees another
 * test's events. Pass the returned key to `mockProvider()` afterwards. The reservation is a cookie in
 * this page's own browser context, so tests running in parallel can't take each other's.
 */
export async function nextMockAccount(
  page: Page,
  provider: 'google' | 'microsoft',
): Promise<string> {
  const key = crypto.randomUUID();
  await page.context().addCookies([
    {
      name: 'mock-account',
      value: key,
      domain: new URL(MOCKS_URL).hostname,
      path: `/${MOCK_MOUNTS[provider]}`,
    },
  ]);
  return key;
}

/**
 * A one-hour Google event tomorrow at 12:00 UTC. A `now + 24h` event crosses midnight when CI runs
 * late in the day, and the calendar panel then lists it under both days, so `getByText` matches
 * twice. Noon UTC stays inside one day for any time zone from UTC-11 to UTC+11.
 */
export function tomorrowNoonEvent(): { start: { dateTime: string }; end: { dateTime: string } } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(12, 0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } };
}

/**
 * Spec 003 T045: drives the Open-Meteo mock (infra/mocks/src/open-meteo.ts), mounted at /open-meteo.
 * Process-wide state, so call `pauseSource(0)`, `failAll(false)` and `usePolar(null)` to reset.
 */
export function mockOpenMeteo() {
  const base = `${MOCKS_URL}/open-meteo/__control/open-meteo`;
  return {
    setTemperature: (lat: number, lon: number, c: number) =>
      postControl(`${base}/temperature`, { lat, lon, c }),
    pauseSource: (ms: number) => postControl(`${base}/pause`, { ms }),
    failAll: (on: boolean) => postControl(`${base}/fail`, { on }),
    usePolar: (mode: 'day' | 'night' | null) => postControl(`${base}/polar`, { mode }),
    addPlace: (candidate: {
      name: string;
      admin1?: string;
      country: string;
      lat: number;
      lon: number;
      timeZone: string;
    }) => postControl(`${base}/place`, { candidate }),
    async calls(): Promise<{ search: number; forecast: number }> {
      const res = await fetch(`${base}/calls`);
      if (!res.ok) throw new Error(`mockOpenMeteo: GET calls failed: ${res.status}`);
      return (await res.json()) as { search: number; forecast: number };
    },
  };
}

/**
 * Spec 003: the widgets.* flags are not seeded on, and ci.yml turns only the panels.* ones on, so a
 * spec that drives the real widgets API switches them on first. One idempotent upsert, global
 * (there is no per-user row to create without the flag row existing).
 */
export function enableWidgetFlags(): void {
  const rows = [
    'currency',
    'weather',
    'sunrise',
    'spend_pace',
    'fixed_costs',
    'rain_uv',
    'countdown',
    'world_clock',
    'air_quality',
    'headlines',
    'prayer_times',
  ]
    .map((k) => `('widgets.${k}', 'widgets.${k}', true)`)
    .join(', ');
  psql(
    `insert into flags (key, description, default_on) values ${rows} on conflict (key) do update set default_on = true`,
  );
}

/** Runs one SQL statement in the compose Postgres, for arranging stale readings and the like. */
export function psql(sql: string): string {
  const container = process.env['E2E_POSTGRES_CONTAINER'] ?? 'infra-postgres-1';
  return execSync(`docker exec ${container} psql -U desk -d desk -At -c "${sql}"`, {
    encoding: 'utf8',
  });
}

/**
 * Connecting an account enqueues (and kicks) its first panels.refresh. If that job is still queued
 * or running when a test adds mock data and backdates last_refresh_at, it either ran before the
 * data existed or overwrites the backdating, so the POST /refresh that follows finds nothing due
 * and the data never arrives. Wait until the user's refresh jobs have all finished.
 */
export async function waitForRefreshJobsIdle(email: string): Promise<void> {
  await expect(async () => {
    const open = psql(
      `select count(*) from jobs where name = 'panels.refresh' and status in ('queued','running') and user_id = (select id from users where email = '${email}')`,
    ).trim();
    expect(open).toBe('0');
    // One missed 30 s job tick (JOB_TICK_MS in apps/api/src/node.ts) plus the run itself.
  }).toPass({ timeout: 75_000, intervals: [500, 1000, 2000] });
}

/** The CSRF header page.request needs on a mutating call (apiFetch adds it for browser fetches). */
export async function csrfHeaders(page: Page): Promise<Record<string, string>> {
  const cookie = (await page.context().cookies()).find((c) => c.name === '__Host-desk_csrf');
  return cookie ? { 'X-CSRF-Token': cookie.value } : {};
}

async function postControl(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`mockProvider: POST ${url} failed: ${res.status} ${await res.text()}`);
  }
}

/**
 * Runs axe against the current page (or only `include`, a CSS selector) and throws with violation
 * details if any serious/critical ones are found. `disableRules` is for documented known gaps only.
 */
export async function axeCheck(
  page: Page,
  opts: { include?: string; disableRules?: string[] } = {},
): Promise<void> {
  // axe samples colours at call time: a toast mid enter-transition is semi-transparent and fails
  // color-contrast. Wait for every finite transition/animation to end (the looping skeleton pulse
  // and background motion never do, so they are skipped).
  await page.waitForFunction(
    () =>
      !document.querySelector('[class*="-enter-active"], [class*="-leave-active"]') &&
      document
        .getAnimations()
        .every(
          (a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity,
        ),
  );
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']);
  if (opts.include) builder = builder.include(opts.include);
  if (opts.disableRules?.length) builder = builder.disableRules(opts.disableRules);
  const results = await builder.analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  if (blocking.length > 0) {
    // Include each violating node's selector, not just the rule id — "color-contrast (serious)"
    // alone doesn't say which element, making failures expensive to diagnose after the fact.
    const summary = blocking
      .map(
        (v) =>
          `${v.id} (${v.impact}): ${v.help}\n` +
          v.nodes.map((n) => `  - ${n.target.join(' ')}: ${n.html}`).join('\n'),
      )
      .join('\n');
    throw new Error(`axeCheck: ${blocking.length} serious/critical violation(s):\n${summary}`);
  }
}

/** GET /widgets as the app asks for it: `?page=month|today`, plus `&fresh=1` after a write. */
export const WIDGETS_URL = /\/widgets(\?page=\w+(&fresh=1)?)?$/;

/** A mocked GET /widgets answer: Month gets the starred widgets and the rest as `hidden`. */
export function widgetsBody(url: string, widgets: object[]) {
  if (new URL(url).searchParams.get('page') !== 'month')
    return { widgets, limit: 50, temperatureUnit: 'C' };
  const all = widgets as { id: string; kind: string; starred?: boolean }[];
  return {
    widgets: all.filter((w) => w.starred),
    limit: 8,
    temperatureUnit: 'C',
    hidden: all.filter((w) => !w.starred).map(({ id, kind }) => ({ id, kind })),
  };
}

/** Sets panels.today for one user with the flags CLI: without it there is no Today and no stars. */
export function setTodayFlag(email: string, state: 'on' | 'off'): void {
  execSync(`pnpm --filter @desk/db flags set panels.today --user "${email}" ${state}`, {
    env: {
      ...process.env,
      DATABASE_URL: process.env['DATABASE_URL'] ?? 'postgres://desk:desk@localhost:5432/desk',
    },
    stdio: 'pipe',
  });
}
