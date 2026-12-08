import { and, desc, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { THRESHOLDS, WELL_KNOWN_MINTS, toNum } from '@cliff/core';
import { db, schema } from '../db';
import * as cg from '../providers/coingecko';
import { getTokenAccountsByOwner } from '../providers/rpc';
import { configured, env } from '../env';
import { log } from '../log';
import { inBackground } from '../providers/http';
import { ingestTraders } from './smartMoney';
import { checkSmartWallets } from './relayer';

/**
 * Smart-money discovery without waiting for users.
 *
 * A wallet qualifies only after it has been seen profitable across several
 * tokens, so the crawl has to read the top traders of many different tokens,
 * not the same trending list each time. Three things feed the queue:
 *   1. Trending pools over four windows plus the top pools by volume.
 *   2. Promising wallets (profitable on the few tokens seen so far): the
 *      tokens they hold now are queued first, which is where their other
 *      trades show up.
 *   3. Tokens are re-read after `recrawlHours`, so realized PnL stays current.
 */
const D = THRESHOLDS.discovery;
const STABLE = new Set<string>(Object.values(WELL_KNOWN_MINTS));

const PRIORITY = { candidate: 9, trending5m: 7, trending1h: 6, trending6h: 5, trending24h: 4, topVolume: 3 } as const;

async function enqueue(items: { mint: string; symbol: string | null }[], source: string, priority: number) {
  const now = Date.now();
  for (const it of items) {
    if (STABLE.has(it.mint)) continue;
    await db
      .insert(schema.crawlTokens)
      .values({ mint: it.mint, symbol: it.symbol, source, priority, queuedAt: now, crawledAt: null })
      .onConflictDoUpdate({
        target: schema.crawlTokens.mint,
        // Keep the strongest reason a token is queued; refresh its queue time.
        set: {
          priority: sql`max(${schema.crawlTokens.priority}, ${priority})`,
          source: sql`case when ${priority} > ${schema.crawlTokens.priority} then ${source} else ${schema.crawlTokens.source} end`,
          queuedAt: now,
          symbol: sql`coalesce(${schema.crawlTokens.symbol}, ${it.symbol})`,
        },
      });
  }
}

function poolMints(list: cg.PoolResource[], included: { id: string; attributes: { symbol?: string | null } }[] | undefined) {
  const inc = new Map((included ?? []).map((i) => [i.id, i.attributes]));
  const out: { mint: string; symbol: string | null }[] = [];
  for (const p of list) {
    const id = p.relationships?.base_token?.data?.id;
    const mint = cg.gtAddr(id);
    if (mint) out.push({ mint, symbol: inc.get(id!)?.symbol ?? null });
  }
  return out;
}

async function refreshSources(): Promise<number> {
  let n = 0;
  const sources: [string, number, () => Promise<{ value: { data: cg.PoolResource[]; included?: { id: string; attributes: { symbol?: string | null } }[] } }>][] = [
    ['trending:5m', PRIORITY.trending5m, () => cg.trendingPools('5m')],
    ['trending:1h', PRIORITY.trending1h, () => cg.trendingPools('1h')],
    ['trending:6h', PRIORITY.trending6h, () => cg.trendingPools('6h')],
    ['trending:24h', PRIORITY.trending24h, () => cg.trendingPools('24h')],
    ['top_volume', PRIORITY.topVolume, () => cg.topPools(1)],
    ['top_volume', PRIORITY.topVolume, () => cg.topPools(2)],
  ];
  for (const [source, priority, fetch] of sources) {
    try {
      const r = (await fetch()).value;
      const items = poolMints(r.data, r.included);
      await enqueue(items, source, priority);
      n += items.length;
    } catch (e) {
      log.warn('discovery.source_failed', { source, error: (e as Error).message });
    }
  }
  return n;
}

/** Wallets profitable on the few tokens seen so far, not yet followed recently. */
async function candidates(limit: number) {
  const since = Date.now() - D.reexpandHours * 3600_000;
  return db
    .select({ address: schema.walletPerformance.address })
    .from(schema.walletPerformance)
    .leftJoin(schema.walletExpansions, eq(schema.walletExpansions.address, schema.walletPerformance.address))
    .where(
      and(
        eq(schema.walletPerformance.isSmartMoney, 0),
        lt(schema.walletPerformance.tokensTraded, THRESHOLDS.smartMoney.minTokensTraded),
        gte(schema.walletPerformance.realizedPnlUsd, D.candidateMinPnlUsd),
        gte(schema.walletPerformance.winRate, D.candidateMinWinRate),
        or(isNull(schema.walletExpansions.expandedAt), lt(schema.walletExpansions.expandedAt, since)),
      ),
    )
    .orderBy(desc(schema.walletPerformance.realizedPnlUsd))
    .limit(limit);
}

const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];

/** Queue the most valuable tokens a candidate holds right now. */
async function expandCandidate(address: string): Promise<number> {
  const accounts = (await Promise.all(TOKEN_PROGRAMS.map((programId) => getTokenAccountsByOwner(address, { programId }).then((r) => r.value).catch(() => [])))).flat();
  const held = new Map<string, number>();
  for (const a of accounts) if (a.amount > 0 && !STABLE.has(a.mint)) held.set(a.mint, (held.get(a.mint) ?? 0) + a.amount);
  let mints = [...held.keys()];
  if (mints.length > D.maxMintsPerCandidate) {
    // Bots and airdrop farmers hold hundreds of dust tokens: rank by dollar value.
    const prices = (await cg.simpleTokenPrices(mints.slice(0, 200))).token_prices ?? {};
    mints = mints
      .map((m) => ({ m, usd: (toNum(prices[m]) ?? 0) * (held.get(m) ?? 0) }))
      .filter((x) => x.usd > 0)
      .sort((a, b) => b.usd - a.usd)
      .map((x) => x.m);
  }
  mints = mints.slice(0, D.maxMintsPerCandidate);
  await enqueue(mints.map((mint) => ({ mint, symbol: null })), `wallet:${address}`, PRIORITY.candidate);
  await db
    .insert(schema.walletExpansions)
    .values({ address, expandedAt: Date.now(), mintsQueued: mints.length })
    .onConflictDoUpdate({ target: schema.walletExpansions.address, set: { expandedAt: Date.now(), mintsQueued: mints.length } });
  return mints.length;
}

async function crawlBatch(n: number): Promise<number> {
  const stale = Date.now() - D.recrawlHours * 3600_000;
  const due = await db
    .select()
    .from(schema.crawlTokens)
    .where(or(isNull(schema.crawlTokens.crawledAt), lt(schema.crawlTokens.crawledAt, stale)))
    .orderBy(desc(schema.crawlTokens.priority), desc(schema.crawlTokens.queuedAt))
    .limit(n);
  let done = 0;
  for (const t of due) {
    try {
      await ingestTraders(t.mint, t.symbol, (await cg.topTraders(t.mint)).value);
      done++;
    } catch (e) {
      log.warn('discovery.crawl_failed', { mint: t.mint, error: (e as Error).message });
    }
    // Mark as read even on failure so one broken token cannot block the queue.
    await db.update(schema.crawlTokens).set({ crawledAt: Date.now() }).where(eq(schema.crawlTokens.mint, t.mint));
  }
  return done;
}

let running = false;
let lastRun: { at: number; queued: number; expanded: number; crawled: number; relayers: number } | null = null;

export async function discoveryRun() {
  if (running) return lastRun;
  running = true;
  try {
    const queued = await refreshSources();
    let expanded = 0;
    if (configured.alchemy) {
      for (const c of await candidates(D.candidatesPerRun)) {
        try {
          await expandCandidate(c.address);
          expanded++;
        } catch (e) {
          log.warn('discovery.expand_failed', { address: c.address, error: (e as Error).message });
        }
      }
    }
    const crawled = await crawlBatch(env.SMART_MONEY_CRAWL_TOKENS);
    const relayers = configured.alchemy ? await checkSmartWallets(15) : 0;
    lastRun = { at: Date.now(), queued, expanded, crawled, relayers };
    log.info('discovery.run', lastRun);
    return lastRun;
  } finally {
    running = false;
  }
}

export async function discoveryStats() {
  const day = Date.now() - 24 * 3600_000;
  const [crawled, due, expanded, smart] = await Promise.all([
    db.select({ n: sql<number>`count(*)` }).from(schema.crawlTokens).where(gte(schema.crawlTokens.crawledAt, day)),
    db.select({ n: sql<number>`count(*)` }).from(schema.crawlTokens).where(or(isNull(schema.crawlTokens.crawledAt), lt(schema.crawlTokens.crawledAt, Date.now() - D.recrawlHours * 3600_000))),
    db.select({ n: sql<number>`count(*)` }).from(schema.walletExpansions).where(gte(schema.walletExpansions.expandedAt, day)),
    db.select({ n: sql<number>`count(*)` }).from(schema.walletPerformance).where(eq(schema.walletPerformance.isSmartMoney, 1)),
  ]);
  return {
    tokensCrawled24h: Number(crawled[0]?.n ?? 0),
    tokensWaiting: Number(due[0]?.n ?? 0),
    walletsFollowed24h: Number(expanded[0]?.n ?? 0),
    smartWallets: Number(smart[0]?.n ?? 0),
    lastRunAt: lastRun?.at ?? null,
    everyMinutes: env.SMART_MONEY_CRAWL_MINUTES,
  };
}

export function startDiscovery() {
  const enabled = env.SMART_MONEY_CRAWL ?? true;
  if (!enabled || !configured.coingecko) return;
  const run = () => void inBackground(discoveryRun).catch((e) => log.warn('discovery.failed', { error: (e as Error).message }));
  setTimeout(run, 15_000).unref();
  setInterval(run, env.SMART_MONEY_CRAWL_MINUTES * 60_000).unref();
}
