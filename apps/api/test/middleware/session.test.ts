import { Hono } from 'hono';
import {
  sessionMiddleware,
  type SessionVariables,
  SESSION_COOKIE,
} from '../../src/middleware/session.js';
import { FakeDb, FakeSessionStore } from '../support/test-deps.js';
import type { Session } from '../../src/adapters/session-store.js';

const fakeUser = {
  id: 'user-1',
  email: 'a@example.com',
  emailVerifiedAt: null,
  passwordHash: null,
  defaultCurrency: 'GBP',
  theme: 'system',
  accent: 'signal-green',
  timeZone: 'UTC',
  temperatureUnit: 'C',
  stocksPeriod: '1M',
  newsTopics: ['money'],
  newsPerTopic: 3,
  motionPreset: 'particles',
  motionColour: '#7fd1a8',
  panelsTranslucent: true,
  motionPaused: false,
  panelOpacity: 100,
  accentCustom: null,
  groundTint: null,
  navColour: null,
  font: 'system',
  design: 'glassy',
  corners: 'own',
  spacing: 'comfortable',
  onboardingCompletedAt: null,
  createdAt: new Date(),
  // Recent, so the middleware skips the last_active_at write (FakeDb has no update()).
  lastActiveAt: new Date(),
};

const fakeSession: Session = {
  id: 'sess-1',
  userId: 'user-1',
  tokenHash: 'irrelevant-in-fake',
  createdAt: new Date(),
  lastSeenAt: new Date(),
  expiresAt: new Date(Date.now() + 1000 * 60),
  userAgent: null,
  ip: null,
  revokedAt: null,
};

function buildApp(db: FakeDb, sessions: FakeSessionStore) {
  const app = new Hono<{ Variables: SessionVariables }>();
  app.use('*', sessionMiddleware(db as never, sessions));
  app.get('/x', (c) => c.json({ user: c.get('user'), session: c.get('session') }));
  return app;
}

describe('sessionMiddleware', () => {
  it('leaves user/session null when no cookie is present', async () => {
    const app = buildApp(new FakeDb([fakeUser]), new FakeSessionStore(fakeSession));
    const res = await app.request('/x');
    const body = (await res.json()) as {
      user: { id: string } | null;
      session: { id: string } | null;
    };
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();
  });

  it('leaves user/session null when the session store finds no session for the cookie', async () => {
    const app = buildApp(new FakeDb([fakeUser]), new FakeSessionStore(null));
    const res = await app.request('/x', { headers: { cookie: `${SESSION_COOKIE}=sometoken` } });
    const body = (await res.json()) as {
      user: { id: string } | null;
      session: { id: string } | null;
    };
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();
  });

  it('loads user and session when the cookie maps to a valid session', async () => {
    const app = buildApp(new FakeDb([fakeUser]), new FakeSessionStore(fakeSession));
    const res = await app.request('/x', { headers: { cookie: `${SESSION_COOKIE}=sometoken` } });
    const body = (await res.json()) as {
      user: { id: string } | null;
      session: { id: string } | null;
    };
    expect(body.user!.id).toBe('user-1');
    expect(body.session!.id).toBe('sess-1');
  });

  it('does not reject an unauthenticated request itself', async () => {
    const app = buildApp(new FakeDb([]), new FakeSessionStore(null));
    const res = await app.request('/x');
    expect(res.status).toBe(200);
  });

  describe('user hint for repeat requests', () => {
    const headers = { cookie: `${SESSION_COOKIE}=sometoken` };
    type Body = { user: { id: string } | null; session: { id: string } | null };

    /** Counts user SELECTs and lets a test see whether one started before touch resolved. */
    function observed(initial: Session | null) {
      const state = { session: initial, selects: 0, selectsSeenByTouch: [] as number[] };
      const db = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => {
                state.selects++;
                return [fakeUser];
              },
            }),
          }),
        }),
      };
      const sessions = new FakeSessionStore();
      sessions.touch = async () => {
        // Give a concurrently started users query the chance to run first.
        await new Promise((r) => setTimeout(r, 20));
        state.selectsSeenByTouch.push(state.selects);
        return state.session;
      };
      return { state, app: buildApp(db as never, sessions) };
    }

    it('starts the user load before touch resolves once the token is known', async () => {
      const { app, state } = observed(fakeSession);
      await app.request('/x', { headers });
      expect(state.selectsSeenByTouch[0]).toBe(0); // first request: touch, then load
      await app.request('/x', { headers });
      expect(state.selectsSeenByTouch[1]).toBe(2); // repeat: the load ran alongside touch
    });

    it('sets the right user on the first and the repeat request', async () => {
      const { app } = observed(fakeSession);
      for (let i = 0; i < 2; i++) {
        const body = (await (await app.request('/x', { headers })).json()) as Body;
        expect(body.user!.id).toBe('user-1');
        expect(body.session!.id).toBe('sess-1');
      }
    });

    it('gives no user once the session is revoked, even though the hint was learned', async () => {
      const { app, state } = observed(fakeSession);
      await app.request('/x', { headers });
      state.session = null;
      for (let i = 0; i < 2; i++) {
        const body = (await (await app.request('/x', { headers })).json()) as Body;
        expect(body.user).toBeNull();
        expect(body.session).toBeNull();
      }
    });
  });
});
