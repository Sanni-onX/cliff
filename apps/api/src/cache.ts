import { LRUCache } from 'lru-cache';
import { eq } from 'drizzle-orm';
import { db, schema } from './db';
import { log } from './log';

/** TTLs in seconds. PERMANENT = immutable chain history. */
export const TTL = {
  PERMANENT: -1,
  TOKEN_INFO: 6 * 3600,
  HOLDERS: 600,
  TRADERS: 600,
  POOLS: 60,
  PRICE: 60,
  TRADES: 30,
  QUOTE: 30,
  OUTCOME: 3600,
  CATEGORIES: 6 * 3600,
  ACCOUNT: 60,
  FEED: 30,
  ENGINE: 600,
} as const;

interface Entry {
  payload: unknown;
  fetchedAt: number;
  ttlS: number;
}

const mem = new LRUCache<string, Entry>({ max: 5000 });
const inflight = new Map<string, Promise<unknown>>();
export const cacheStats = { hits: 0, misses: 0 };

const fresh = (e: Entry, now: number) => e.ttlS < 0 || now - e.fetchedAt < e.ttlS * 1000;

export interface CachedResult<T> {
  value: T;
  hit: boolean;
  fetchedAt: number;
}

/**
 * Read-through cache: memory LRU → DB → in-flight dedupe → producer.
 * Producers must throw on failure; failures are never cached.
 */
export async function cached<T>(
  key: string,
  provider: string,
  ttlS: number,
  producer: () => Promise<T>,
  opts: { persist?: boolean; allowStaleOnError?: boolean } = {},
): Promise<CachedResult<T>> {
  const persist = opts.persist ?? true;
  const now = Date.now();
  const m = mem.get(key);
  if (m && fresh(m, now)) {
    cacheStats.hits++;
    log.debug('cache.hit', { key, layer: 'mem' });
    return { value: m.payload as T, hit: true, fetchedAt: m.fetchedAt };
  }
  let stale: Entry | undefined = m;
  if (persist) {
    const rows = await db.select().from(schema.cacheEntries).where(eq(schema.cacheEntries.key, key)).limit(1);
    const row = rows[0];
    if (row) {
      const e: Entry = { payload: JSON.parse(row.payloadJson), fetchedAt: row.fetchedAt, ttlS: row.ttlS };
      if (fresh(e, now)) {
        mem.set(key, e);
        cacheStats.hits++;
        log.debug('cache.hit', { key, layer: 'db' });
        return { value: e.payload as T, hit: true, fetchedAt: e.fetchedAt };
      }
      stale = e;
    }
  }
  cacheStats.misses++;
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return { value: await existing, hit: false, fetchedAt: Date.now() };
  const p = (async () => {
    const value = await producer();
    const e: Entry = { payload: value, fetchedAt: Date.now(), ttlS };
    mem.set(key, e);
    if (persist) {
      const payloadJson = JSON.stringify(value);
      await db
        .insert(schema.cacheEntries)
        .values({ key, provider, payloadJson, fetchedAt: e.fetchedAt, ttlS })
        .onConflictDoUpdate({
          target: schema.cacheEntries.key,
          set: { payloadJson, fetchedAt: e.fetchedAt, ttlS, provider },
        });
    }
    return value;
  })();
  inflight.set(key, p);
  try {
    const value = await p;
    log.debug('cache.miss', { key, provider });
    return { value, hit: false, fetchedAt: Date.now() };
  } catch (err) {
    if (opts.allowStaleOnError && stale) {
      log.warn('cache.stale_served', { key, error: String(err) });
      return { value: stale.payload as T, hit: true, fetchedAt: stale.fetchedAt };
    }
    throw err;
  } finally {
    inflight.delete(key);
  }
}

/** Peek a cached value without producing it. */
export async function peek<T>(key: string): Promise<T | undefined> {
  const m = mem.get(key);
  if (m) return m.payload as T;
  const rows = await db.select().from(schema.cacheEntries).where(eq(schema.cacheEntries.key, key)).limit(1);
  const row = rows[0];
  if (!row) return undefined;
  return JSON.parse(row.payloadJson) as T;
}

export async function put<T>(key: string, provider: string, ttlS: number, value: T) {
  const e: Entry = { payload: value, fetchedAt: Date.now(), ttlS };
  mem.set(key, e);
  const payloadJson = JSON.stringify(value);
  await db
    .insert(schema.cacheEntries)
    .values({ key, provider, payloadJson, fetchedAt: e.fetchedAt, ttlS })
    .onConflictDoUpdate({ target: schema.cacheEntries.key, set: { payloadJson, fetchedAt: e.fetchedAt, ttlS } });
}

export const memSize = () => mem.size;
