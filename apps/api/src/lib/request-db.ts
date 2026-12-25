// Workers tie a socket to the request that opened it, but the app is built once per isolate. So the
// app holds `requestDb` and `requestQueryDb`, which lead to connections opened for the request (or
// cron run) in progress. Work kept alive by waitUntil still belongs to its request.
import { AsyncLocalStorage } from 'node:async_hooks';
import postgres from 'postgres';
import { createDb, type Db } from '@desk/db';
import type { Db as QueryDb } from '../adapters/rate-limiter.js';

// Two clients, because drizzle switches off date handling on the one it is given and the raw
// queries need it. Workers allow few open connections per request, hence the small pools.
type Connections = { db: Db; raw: postgres.Sql };
const current = new AsyncLocalStorage<Connections>();

function connections(): Connections {
  const open = current.getStore();
  if (!open) throw new Error('database used outside a request');
  return open;
}

/** Runs `work` with its own connections. They open on the first query; Workers close them when the
 * request ends, so nothing here has to outlive the response to do it. */
export function withRequestDb<T>(connectionString: string, work: () => T): T {
  const { db } = createDb(connectionString, { max: 3 });
  return current.run({ db, raw: postgres(connectionString, { max: 2 }) }, work);
}

export const requestDb = new Proxy({} as Db, {
  get(_target, key) {
    const { db } = connections();
    const value: unknown = Reflect.get(db, key, db);
    return typeof value === 'function' ? value.bind(db) : value;
  },
});

export const requestQueryDb: QueryDb = {
  query: async (sql, params) => ({
    rows: await connections().raw.unsafe(sql, params as never[]),
  }),
};
