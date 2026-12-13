import { and, desc, eq, gt, gte, inArray, sql } from 'drizzle-orm';
import { THRESHOLDS, toNum, type SmartBuy, type SmartFlowResponse, type SmartFlowRow, type SmartFlowWallet, type SmartTrade } from '@cliff/core';
import { db, schema } from '../db';
import * as cg from '../providers/coingecko';
import { configured } from '../env';
import { log } from '../log';
import { inBackground } from '../providers/http';

const F = THRESHOLDS.smartFlow;

let lastPollAt: number | null = null;
let poolsWatched = 0;
let lastNotes: string[] = [];
let lastHotAt: number | null = null;
const poolOfMint = new Map<string, { pool: string; at: number }>();

async function smartWallets(): Promise<Set<string>> {
  const rows = await db.select({ a: schema.walletPerformance.address }).from(schema.walletPerformance).where(eq(schema.walletPerformance.isSmartMoney, 1));
  return new Set(rows.map((r) => r.a));
}

export interface WatchedPool {
  pool: string;
  mint: string;
  symbol: string | null;
}

/** Pure: keep trades signed by smart-money wallets and work out which side of the pool they took. */
export function smartTradesFrom(p: WatchedPool, trades: cg.TradeCg[], smart: Set<string>): SmartTrade[] {
  const out: SmartTrade[] = [];
  for (const t of trades) {
    const a = t.attributes;
    const w = a.tx_from_address;
    if (!w || !smart.has(w)) continue;
    // A buy sends the base token to the trader; a sell takes it from them.
    const kind = a.to_token_address === p.mint ? 'buy' : a.from_token_address === p.mint ? 'sell' : a.kind === 'buy' || a.kind === 'sell' ? a.kind : null;
    if (!kind) continue;
    const ts = Date.parse(a.block_timestamp);
    if (!Number.isFinite(ts)) continue;
    out.push({ wallet: w, mint: p.mint, symbol: p.symbol, pool: p.pool, signature: a.tx_hash, kind, volumeUsd: toNum(a.volume_in_usd), timestamp: Math.floor(ts / 1000) });
  }
  return out;
}

/** Pure: per-token aggregation of smart-money trades, most smart buyers first. */
function byWallet(ts: SmartTrade[]): SmartFlowWallet[] {
  const m = new Map<string, SmartFlowWallet>();
  for (const t of ts) {
    const w = m.get(t.wallet) ?? { wallet: t.wallet, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, lastAt: 0, lastSignature: t.signature, realizedPnlUsd: null, winRate: null, tokensTraded: null };
    if (t.kind === 'buy') (w.buys++, (w.buyUsd += t.volumeUsd ?? 0));
    else (w.sells++, (w.sellUsd += t.volumeUsd ?? 0));
    if (t.timestamp >= w.lastAt) (w.lastAt = t.timestamp), (w.lastSignature = t.signature);
    m.set(t.wallet, w);
  }
  return [...m.values()].sort((a, b) => b.lastAt - a.lastAt);
}

/** Adds each wallet's overall record, so a row can say why the wallet counts as smart money. */
async function withRecords(rows: SmartFlowRow[]): Promise<SmartFlowRow[]> {
  const addrs = [...new Set(rows.flatMap((r) => r.wallets.map((w) => w.wallet)))];
  if (!addrs.length) return rows;
  const perf = new Map<string, { realizedPnlUsd: number | null; winRate: number | null; tokensTraded: number | null }>();
  for (let i = 0; i < addrs.length; i += 500) {
    const got = await db
      .select({ a: schema.walletPerformance.address, p: schema.walletPerformance.realizedPnlUsd, w: schema.walletPerformance.winRate, n: schema.walletPerformance.tokensTraded })
      .from(schema.walletPerformance)
      .where(inArray(schema.walletPerformance.address, addrs.slice(i, i + 500)));
    for (const g of got) perf.set(g.a, { realizedPnlUsd: g.p, winRate: g.w, tokensTraded: g.n });
  }
  return rows.map((r) => ({ ...r, wallets: r.wallets.map((w) => ({ ...w, ...(perf.get(w.wallet) ?? {}) })) }));
}

export function aggregateFlow(trades: SmartTrade[]): SmartFlowRow[] {
  const by = new Map<string, SmartTrade[]>();
  for (const t of trades) by.set(t.mint, [...(by.get(t.mint) ?? []), t]);
  const rows: SmartFlowRow[] = [];
  for (const [mint, ts] of by) {
    const buys = ts.filter((t) => t.kind === 'buy');
    const sells = ts.filter((t) => t.kind === 'sell');
    const buyUsd = buys.reduce((s, t) => s + (t.volumeUsd ?? 0), 0);
    const sellUsd = sells.reduce((s, t) => s + (t.volumeUsd ?? 0), 0);
    rows.push({
      mint,
      symbol: ts.find((t) => t.symbol)?.symbol ?? null,
      buyers: new Set(buys.map((t) => t.wallet)).size,
      sellers: new Set(sells.map((t) => t.wallet)).size,
      buyUsd,
      sellUsd,
      netUsd: buyUsd - sellUsd,
      firstAt: Math.min(...ts.map((t) => t.timestamp)),
      lastAt: Math.max(...ts.map((t) => t.timestamp)),
      trades: [...ts].sort((a, b) => b.timestamp - a.timestamp).slice(0, 12),
      wallets: byWallet(ts),
    });
  }
  return rows.sort((a, b) => b.buyers - a.buyers || b.netUsd - a.netUsd);
}

async function watchedPools(smart: Set<string>): Promise<WatchedPool[]> {
  const pools: WatchedPool[] = [];
  const seen = new Set<string>();
  const push = (p: WatchedPool) => {
    if (seen.has(p.pool) || pools.length >= F.maxPoolsPerPoll) return;
    seen.add(p.pool);
    pools.push(p);
  };
  // Pools of tokens smart-money wallets currently hold: where their next move would show up.
  const held = await db
    .select({ mint: schema.traderObservations.mint, symbol: schema.traderObservations.symbol })
    .from(schema.traderObservations)
    .where(and(inArray(schema.traderObservations.address, [...smart]), gt(schema.traderObservations.tokenBalance, 0)))
    .orderBy(desc(schema.traderObservations.observedAt))
    .limit(60);
  const heldMints = [...new Map(held.map((h) => [h.mint, h.symbol])).entries()].slice(0, Math.floor(F.maxPoolsPerPoll / 2));
  for (const [mint, symbol] of heldMints) {
    let p = poolOfMint.get(mint);
    if (!p || Date.now() - p.at > 6 * 3600_000) {
      try {
        const top = (await cg.tokenPools(mint)).value.data[0];
        if (!top) continue;
        p = { pool: top.attributes.address, at: Date.now() };
        poolOfMint.set(mint, p);
      } catch {
        continue;
      }
    }
    push({ pool: p.pool, mint, symbol });
  }
  // Trending pools: where new positions are most likely to be opened.
  const t = (await cg.trendingPools()).value;
  const inc = new Map((t.included ?? []).map((i) => [i.id, i.attributes]));
  for (const p of t.data) {
    const baseId = p.relationships?.base_token?.data?.id;
    const mint = cg.gtAddr(baseId);
    if (mint) push({ pool: p.attributes.address, mint, symbol: inc.get(baseId!)?.symbol ?? null });
  }
  return pools;
}

/** Pools where smart money traded in the last two hours: polled every minute, since that is where the next buy is likeliest. */
async function hotPools(): Promise<WatchedPool[]> {
  const since = Math.floor(Date.now() / 1000) - 2 * 3600;
  const rows = await db
    .select({ pool: schema.smartTrades.pool, mint: schema.smartTrades.mint, symbol: schema.smartTrades.symbol, last: sql<number>`max(${schema.smartTrades.ts})` })
    .from(schema.smartTrades)
    .where(gte(schema.smartTrades.ts, since))
    .groupBy(schema.smartTrades.pool)
    .orderBy(desc(sql`max(${schema.smartTrades.ts})`))
    .limit(F.hotPools);
  return rows.map((r) => ({ pool: r.pool, mint: r.mint, symbol: r.symbol }));
}

async function storeFrom(pools: WatchedPool[], smart: Set<string>, ttl?: number) {
  let stored = 0;
  let failed = 0;
  for (const p of pools) {
    try {
      const trades = smartTradesFrom(p, (await cg.poolTrades(p.pool, ttl)).value, smart);
      for (const t of trades) {
        const r = await db
          .insert(schema.smartTrades)
          .values({ signature: t.signature, wallet: t.wallet, mint: t.mint, symbol: t.symbol, pool: t.pool, kind: t.kind, volumeUsd: t.volumeUsd, ts: t.timestamp })
          .onConflictDoNothing();
        stored += r.rowsAffected ?? 0;
      }
    } catch {
      failed++;
    }
  }
  return { stored, failed };
}

/** Quick poll of the hot pools only. */
export async function pollHot(): Promise<{ pools: number; stored: number }> {
  const smart = await smartWallets();
  if (!smart.size) return { pools: 0, stored: 0 };
  const pools = await hotPools();
  const { stored } = await storeFrom(pools, smart, 45);
  lastHotAt = Date.now();
  return { pools: pools.length, stored };
}

/** One poll: read recent trades of watched pools and store those signed by smart-money wallets. */
export async function pollSmartTrades(): Promise<{ pools: number; stored: number }> {
  const smart = await smartWallets();
  const notes: string[] = [];
  if (!smart.size) {
    lastNotes = ['No wallet meets the smart-money rule yet; the background crawl adds candidates every run.'];
    lastPollAt = Date.now();
    poolsWatched = 0;
    return { pools: 0, stored: 0 };
  }
  const pools = await watchedPools(smart);
  const { stored, failed } = await storeFrom(pools, smart);
  if (failed) notes.push(`${failed} of ${pools.length} pools could not be read in the last poll.`);
  lastNotes = notes;
  lastPollAt = Date.now();
  poolsWatched = pools.length;
  return { pools: pools.length, stored };
}

async function tradesSince(sinceS: number, mint?: string): Promise<SmartTrade[]> {
  const rows = await db
    .select()
    .from(schema.smartTrades)
    .where(mint ? and(gte(schema.smartTrades.ts, sinceS), eq(schema.smartTrades.mint, mint)) : gte(schema.smartTrades.ts, sinceS))
    .orderBy(desc(schema.smartTrades.ts))
    .limit(2000);
  const smart = await smartWallets();
  return rows.filter((r) => smart.has(r.wallet)).map((r) => ({ wallet: r.wallet, mint: r.mint, symbol: r.symbol, pool: r.pool, signature: r.signature, kind: r.kind as 'buy' | 'sell', volumeUsd: r.volumeUsd, timestamp: r.ts }));
}

export async function smartFlow(hours: number = F.windowHours): Promise<SmartFlowResponse> {
  const rows = await withRecords(aggregateFlow(await tradesSince(Math.floor(Date.now() / 1000) - hours * 3600)));
  const notes = [...lastNotes];
  if (!lastPollAt) notes.push('The first poll has not run yet; it starts shortly after the server starts.');
  return { windowHours: hours, rows, smartWallets: (await smartWallets()).size, poolsWatched, lastPollAt: Math.max(lastPollAt ?? 0, lastHotAt ?? 0) || null, notes, asOf: Date.now() };
}

export async function smartFlowFor(mint: string, hours: number = F.windowHours): Promise<SmartFlowRow | null> {
  return aggregateFlow(await tradesSince(Math.floor(Date.now() / 1000) - hours * 3600, mint))[0] ?? null;
}

/** Individual smart-money buys, newest first, with the buyer's record. */
export async function recentSmartBuys(limit = 20, hours = 6, minUsd: number = F.minBuyUsd): Promise<SmartBuy[]> {
  const since = Math.floor(Date.now() / 1000) - hours * 3600;
  const rows = await db
    .select({ t: schema.smartTrades, p: schema.walletPerformance })
    .from(schema.smartTrades)
    .leftJoin(schema.walletPerformance, eq(schema.walletPerformance.address, schema.smartTrades.wallet))
    // Only wallets that still qualify: a wallet later found to be a relayer drops out.
    .where(and(eq(schema.smartTrades.kind, 'buy'), gte(schema.smartTrades.ts, since), gte(schema.smartTrades.volumeUsd, minUsd), eq(schema.walletPerformance.isSmartMoney, 1)))
    .orderBy(desc(schema.smartTrades.ts))
    .limit(Math.min(100, limit));
  return rows.map(({ t, p }) => ({
    signature: t.signature,
    wallet: t.wallet,
    mint: t.mint,
    symbol: t.symbol,
    volumeUsd: t.volumeUsd,
    timestamp: t.ts,
    walletRealizedPnlUsd: p?.realizedPnlUsd ?? null,
    walletWinRate: p?.winRate ?? null,
    walletTokens: p?.tokensTraded ?? null,
  }));
}

export function startSmartFlowPoller() {
  if (!configured.coingecko) return;
  const full = () =>
    inBackground(pollSmartTrades)
      .then((r) => log.info('smartflow.poll', r))
      .catch((e) => log.warn('smartflow.poll_failed', { error: (e as Error).message }));
  const hot = () => void inBackground(pollHot).catch((e) => log.warn('smartflow.hot_failed', { error: (e as Error).message }));
  setTimeout(full, 40_000).unref();
  setInterval(full, F.pollMinutes * 60_000).unref();
  setInterval(hot, F.hotSeconds * 1000).unref();
}
