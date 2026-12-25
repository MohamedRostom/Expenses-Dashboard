import { ALL_FLAGS } from '@desk/db';
import { parseEnv, parseWorkersBindings } from '../src/env.js';

const required = {
  DATABASE_URL: 'postgres://x',
  SESSION_SECRET: 'session-secret',
  SECRET_BOX_KEY: 'secret-box-key',
  APP_ORIGIN: 'http://localhost:5173',
};

describe('parseEnv', () => {
  it('refuses to start when DATABASE_URL is missing and names the variable', () => {
    expect(() => parseEnv({ ...required, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it('refuses to start when SESSION_SECRET, SECRET_BOX_KEY or APP_ORIGIN is missing', () => {
    expect(() => parseEnv({ ...required, SESSION_SECRET: undefined })).toThrow(/SESSION_SECRET/);
    expect(() => parseEnv({ ...required, SECRET_BOX_KEY: undefined })).toThrow(/SECRET_BOX_KEY/);
    expect(() => parseEnv({ ...required, APP_ORIGIN: undefined })).toThrow(/APP_ORIGIN/);
  });

  it('applies defaults for optional variables', () => {
    expect(parseEnv(required)).toEqual({
      ...required,
      PORT: 3000,
      GIT_SHA: 'unknown',
      GOOGLE_API_BASE: 'https://www.googleapis.com',
      GRAPH_API_BASE: 'https://graph.microsoft.com',
      STANDARDS_ALLOW_PRIVATE_HOSTS: false,
      STOCKS_API_BASE: 'https://eodhd.com/api',
      STOCKS_DAILY_CALLS: 20,
      STOCKS_MAX_LISTINGS: 15,
    });
  });

  it('STOCKS_*: key optional, base and daily budget default, bad values refused', () => {
    const env = parseEnv(required);
    expect(env.STOCKS_API_KEY).toBeUndefined();
    expect(env.STOCKS_API_BASE).toBe('https://eodhd.com/api');
    expect(env.STOCKS_DAILY_CALLS).toBe(20);
    expect(() => parseEnv({ ...required, STOCKS_API_BASE: 'not a url' })).toThrow(
      /STOCKS_API_BASE/,
    );
    expect(() => parseEnv({ ...required, STOCKS_DAILY_CALLS: 'abc' })).toThrow(
      /STOCKS_DAILY_CALLS/,
    );
    expect(parseEnv({ ...required, STOCKS_DAILY_CALLS: '20', STOCKS_API_KEY: 'k' })).toMatchObject({
      STOCKS_DAILY_CALLS: 20,
      STOCKS_API_KEY: 'k',
    });
  });

  it('STOCKS_API_BASE: empty means the default on Node and unset on Workers', () => {
    expect(parseEnv({ ...required, STOCKS_API_BASE: '' }).STOCKS_API_BASE).toBe(
      'https://eodhd.com/api',
    );
    const bindings = {
      HYPERDRIVE: { connectionString: 'postgres://x' },
      SESSIONS_KV: {},
      APP_ORIGIN: 'https://app.test',
      GIT_SHA: 'abc',
    };
    expect(
      parseWorkersBindings({ ...bindings, STOCKS_API_BASE: '' }).STOCKS_API_BASE,
    ).toBeUndefined();
  });

  it('STOCKS_MAX_LISTINGS: unset or empty gives 15, a positive integer is kept, anything else is refused', () => {
    expect(parseEnv(required).STOCKS_MAX_LISTINGS).toBe(15);
    expect(parseEnv({ ...required, STOCKS_MAX_LISTINGS: '' }).STOCKS_MAX_LISTINGS).toBe(15);
    expect(parseEnv({ ...required, STOCKS_MAX_LISTINGS: '7' }).STOCKS_MAX_LISTINGS).toBe(7);
    for (const bad of ['0', '-1', 'abc', '1.5']) {
      expect(() => parseEnv({ ...required, STOCKS_MAX_LISTINGS: bad })).toThrow(
        /STOCKS_MAX_LISTINGS/,
      );
    }
  });

  it('parseWorkersBindings treats STOCKS_MAX_LISTINGS the same way', () => {
    const bindings = {
      HYPERDRIVE: { connectionString: 'postgres://x' },
      SESSIONS_KV: {},
      APP_ORIGIN: 'https://app.test',
      GIT_SHA: 'abc',
    };
    expect(parseWorkersBindings(bindings).STOCKS_MAX_LISTINGS).toBe(15);
    expect(parseWorkersBindings({ ...bindings, STOCKS_MAX_LISTINGS: '' }).STOCKS_MAX_LISTINGS).toBe(
      15,
    );
    expect(
      parseWorkersBindings({ ...bindings, STOCKS_MAX_LISTINGS: '7' }).STOCKS_MAX_LISTINGS,
    ).toBe(7);
    for (const bad of ['0', '-1', 'abc', '1.5']) {
      expect(() => parseWorkersBindings({ ...bindings, STOCKS_MAX_LISTINGS: bad })).toThrow(
        /STOCKS_MAX_LISTINGS/,
      );
    }
  });

  it('STOCKS_DAILY_CALLS: empty is 20 on Node; Workers parses it and refuses a bad value or base', () => {
    expect(parseEnv({ ...required, STOCKS_DAILY_CALLS: '' }).STOCKS_DAILY_CALLS).toBe(20);
    const bindings = {
      HYPERDRIVE: { connectionString: 'postgres://x' },
      SESSIONS_KV: {},
      APP_ORIGIN: 'https://app.test',
      GIT_SHA: 'abc',
    };
    expect(parseWorkersBindings(bindings).STOCKS_DAILY_CALLS).toBe(20);
    expect(parseWorkersBindings({ ...bindings, STOCKS_DAILY_CALLS: '' }).STOCKS_DAILY_CALLS).toBe(
      20,
    );
    expect(parseWorkersBindings({ ...bindings, STOCKS_DAILY_CALLS: '25' }).STOCKS_DAILY_CALLS).toBe(
      25,
    );
    for (const bad of ['abc', '0', '-5', '2.5']) {
      expect(() => parseWorkersBindings({ ...bindings, STOCKS_DAILY_CALLS: bad })).toThrow(
        /STOCKS_DAILY_CALLS/,
      );
    }
    expect(() => parseWorkersBindings({ ...bindings, STOCKS_API_BASE: 'not a url' })).toThrow(
      /STOCKS_API_BASE/,
    );
    expect(
      parseWorkersBindings({ ...bindings, STOCKS_API_BASE: 'https://x.test/api' }).STOCKS_API_BASE,
    ).toBe('https://x.test/api');
  });

  it('GUARDIAN_*: both optional, an empty base means unset, a bad base is refused, on Node and Workers', () => {
    const bindings = {
      HYPERDRIVE: { connectionString: 'postgres://x' },
      SESSIONS_KV: {},
      APP_ORIGIN: 'https://app.test',
      GIT_SHA: 'abc',
    };
    for (const read of [
      (extra: object) => parseEnv({ ...required, ...extra }),
      (extra: object) => parseWorkersBindings({ ...bindings, ...extra }),
    ]) {
      expect(read({}).GUARDIAN_API_KEY).toBeUndefined();
      expect(read({ GUARDIAN_API_BASE: '' }).GUARDIAN_API_BASE).toBeUndefined();
      expect(read({ GUARDIAN_API_KEY: 'k', GUARDIAN_API_BASE: 'https://x.test' })).toMatchObject({
        GUARDIAN_API_KEY: 'k',
        GUARDIAN_API_BASE: 'https://x.test',
      });
      expect(() => read({ GUARDIAN_API_BASE: 'not a url' })).toThrow(/GUARDIAN_API_BASE/);
    }
  });

  it('refuses an empty DATABASE_URL and a non-numeric PORT, naming each', () => {
    expect(() => parseEnv({ ...required, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ ...required, PORT: 'eighty' })).toThrow(/PORT/);
  });

  it('treats an empty GIT_SHA as unknown and coerces PORT', () => {
    const env = parseEnv({ ...required, PORT: '8080', GIT_SHA: '' });
    expect(env.PORT).toBe(8080);
    expect(env.GIT_SHA).toBe('unknown');
  });

  it('accepts provider keys omitted entirely', () => {
    expect(() => parseEnv(required)).not.toThrow();
  });

  it('accepts a provider pair given together', () => {
    const env = parseEnv({
      ...required,
      GOOGLE_CLIENT_ID: 'g-id',
      GOOGLE_CLIENT_SECRET: 'g-secret',
      NOTION_CLIENT_ID: 'n-id',
      NOTION_CLIENT_SECRET: 'n-secret',
    });
    expect(env.GOOGLE_CLIENT_ID).toBe('g-id');
    expect(env.NOTION_CLIENT_ID).toBe('n-id');
  });

  it('refuses a provider key given without its pair', () => {
    expect(() => parseEnv({ ...required, GOOGLE_CLIENT_ID: 'g-id' })).toThrow(/GOOGLE_CLIENT_ID/);
    expect(() => parseEnv({ ...required, GOOGLE_CLIENT_SECRET: 'g-secret' })).toThrow(
      /GOOGLE_CLIENT_ID/,
    );
    expect(() => parseEnv({ ...required, NOTION_CLIENT_ID: 'n-id' })).toThrow(/NOTION_CLIENT_ID/);
    expect(() => parseEnv({ ...required, NOTION_CLIENT_SECRET: 'n-secret' })).toThrow(
      /NOTION_CLIENT_ID/,
    );
  });

  it('refuses GOOGLE_PANELS keys given without its pair', () => {
    expect(() => parseEnv({ ...required, GOOGLE_PANELS_CLIENT_ID: 'gp-id' })).toThrow(
      /GOOGLE_PANELS_CLIENT_ID/,
    );
    expect(() => parseEnv({ ...required, GOOGLE_PANELS_CLIENT_SECRET: 'gp-secret' })).toThrow(
      /GOOGLE_PANELS_CLIENT_ID/,
    );
  });

  it('accepts GOOGLE_PANELS pair given together', () => {
    const env = parseEnv({
      ...required,
      GOOGLE_PANELS_CLIENT_ID: 'gp-id',
      GOOGLE_PANELS_CLIENT_SECRET: 'gp-secret',
    });
    expect(env.GOOGLE_PANELS_CLIENT_ID).toBe('gp-id');
    expect(env.GOOGLE_PANELS_CLIENT_SECRET).toBe('gp-secret');
  });

  it('refuses MICROSOFT keys given without its pair', () => {
    expect(() => parseEnv({ ...required, MICROSOFT_CLIENT_ID: 'm-id' })).toThrow(
      /MICROSOFT_CLIENT_ID/,
    );
    expect(() => parseEnv({ ...required, MICROSOFT_CLIENT_SECRET: 'm-secret' })).toThrow(
      /MICROSOFT_CLIENT_ID/,
    );
  });

  it('accepts MICROSOFT pair given together', () => {
    const env = parseEnv({
      ...required,
      MICROSOFT_CLIENT_ID: 'm-id',
      MICROSOFT_CLIENT_SECRET: 'm-secret',
    });
    expect(env.MICROSOFT_CLIENT_ID).toBe('m-id');
    expect(env.MICROSOFT_CLIENT_SECRET).toBe('m-secret');
  });

  it('defaults GOOGLE_API_BASE and GRAPH_API_BASE when unset', () => {
    const env = parseEnv(required);
    expect(env.GOOGLE_API_BASE).toBe('https://www.googleapis.com');
    expect(env.GRAPH_API_BASE).toBe('https://graph.microsoft.com');
  });

  it('allows GOOGLE_API_BASE and GRAPH_API_BASE to be overridden', () => {
    const env = parseEnv({
      ...required,
      GOOGLE_API_BASE: 'https://custom.google.com',
      GRAPH_API_BASE: 'https://custom.graph.com',
    });
    expect(env.GOOGLE_API_BASE).toBe('https://custom.google.com');
    expect(env.GRAPH_API_BASE).toBe('https://custom.graph.com');
  });

  it('GOOGLE_OAUTH_BASE parses as optional URL', () => {
    const env = parseEnv({ ...required, GOOGLE_OAUTH_BASE: 'http://mocks:4000/google' });
    expect(env.GOOGLE_OAUTH_BASE).toBe('http://mocks:4000/google');
  });

  it('GOOGLE_OAUTH_BASE omitted defaults to undefined', () => {
    const env = parseEnv(required);
    expect(env.GOOGLE_OAUTH_BASE).toBeUndefined();
  });

  it('MICROSOFT_LOGIN_BASE parses as optional URL', () => {
    const env = parseEnv({ ...required, MICROSOFT_LOGIN_BASE: 'http://mocks:4000/microsoft' });
    expect(env.MICROSOFT_LOGIN_BASE).toBe('http://mocks:4000/microsoft');
  });

  it('MICROSOFT_LOGIN_BASE omitted defaults to undefined', () => {
    const env = parseEnv(required);
    expect(env.MICROSOFT_LOGIN_BASE).toBeUndefined();
  });

  it('OPEN_METEO_API_BASE is an optional URL, absent from the result when unset', () => {
    expect(
      parseEnv({ ...required, OPEN_METEO_API_BASE: 'http://mocks:4000/open-meteo' }),
    ).toMatchObject({
      OPEN_METEO_API_BASE: 'http://mocks:4000/open-meteo',
    });
    expect(parseEnv(required)).not.toHaveProperty('OPEN_METEO_API_BASE');
    expect(() => parseEnv({ ...required, OPEN_METEO_API_BASE: 'not a url' })).toThrow(
      /OPEN_METEO_API_BASE/,
    );
  });

  it('STANDARDS_ALLOW_PRIVATE_HOSTS defaults off, is only true for the exact string "true", and is refused on a Fly deployment (T070/FR-017)', () => {
    expect(parseEnv(required).STANDARDS_ALLOW_PRIVATE_HOSTS).toBe(false);
    expect(
      parseEnv({ ...required, STANDARDS_ALLOW_PRIVATE_HOSTS: 'false' })
        .STANDARDS_ALLOW_PRIVATE_HOSTS,
    ).toBe(false);
    expect(
      parseEnv({ ...required, STANDARDS_ALLOW_PRIVATE_HOSTS: 'true' })
        .STANDARDS_ALLOW_PRIVATE_HOSTS,
    ).toBe(true);
    expect(() =>
      parseEnv({
        ...required,
        STANDARDS_ALLOW_PRIVATE_HOSTS: 'true',
        FLY_APP_NAME: 'ros-desk-staging',
      }),
    ).toThrow(/STANDARDS_ALLOW_PRIVATE_HOSTS/);
    // Compose (no FLY_APP_NAME there, NODE_ENV=production from the image) is unaffected.
    expect(() =>
      parseEnv({ ...required, STANDARDS_ALLOW_PRIVATE_HOSTS: 'true', NODE_ENV: 'production' }),
    ).not.toThrow();
  });

  it('FLAGS_ON splits a comma list of flag keys, is unset by default, and is refused on production', () => {
    expect(parseEnv(required).FLAGS_ON).toBeUndefined();
    expect(
      parseEnv({ ...required, FLAGS_ON: ' widgets.currency, ,widgets.weather ' }).FLAGS_ON,
    ).toEqual(['widgets.currency', 'widgets.weather']);
    expect(() =>
      parseEnv({ ...required, FLAGS_ON: 'widgets.currency', FLY_APP_NAME: 'ros-desk-production' }),
    ).toThrow(/FLAGS_ON/);
    expect(() =>
      parseEnv({ ...required, FLAGS_ON: 'widgets.currency', FLY_APP_NAME: 'ros-desk-pr-26' }),
    ).not.toThrow();
  });

  it('FLAGS_ON=all expands to every flag key and is still refused on production', () => {
    expect(parseEnv({ ...required, FLAGS_ON: 'all' }).FLAGS_ON).toEqual([...ALL_FLAGS]);
    expect(ALL_FLAGS).toEqual(expect.arrayContaining(['appearance.motion', 'panels.standards']));
    expect(() =>
      parseEnv({ ...required, FLAGS_ON: 'all', FLY_APP_NAME: 'ros-desk-production' }),
    ).toThrow(/FLAGS_ON/);
  });
});
