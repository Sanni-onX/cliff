import { desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { THRESHOLDS, toNum, type TraderRow, type TradersResponse, type WalletPerformance } from '@cliff/core';
import { db, schema } from '../db';
import { relayersAmong } from './relayer';
import * as cg from '../providers/coingecko';

const S = THRESHOLDS.smartMoney;

/** Pure: performance from per-token observations. */
export function computePerformance(address: string, obs: { realizedPnlUsd: number | null; observedAt: number }[]): WalletPerformance {
  const tokensTraded = obs.length;
  const realized = obs.reduce((s, o) => s + (o.realizedPnlUsd ?? 0), 0);
  const wins = obs.filter((o) => (o.realizedPnlUsd ?? 0) > 0).length;
  const winRate = tokensTraded ? wins / tokensTraded : 0;
  return {
    address,
    tokensTraded,
    realizedPnlUsd: realized,
    winRate,
    wins,
    sampleSize: tokensTraded,
    lastActive: Math.max(0, ...obs.map((o) => o.observedAt)),
    isSmartMoney: tokensTraded >= S.minTokensTraded && winRate >= S.minWinRate && realized >= S.minRealizedPnlUsd,
  };
}

async function recompute(addresses: string[]) {
  if (addresses.length === 0) return;
  const obs = await db.select().from(schema.traderObservations).where(inArray(schema.traderObservations.address, addresses));
  const by = new Map<string, typeof obs>();
  for (const o of obs) by.set(o.address, [...(by.get(o.address) ?? []), o]);
  const now = Date.now();
  const relayers = await relayersAmong([...by.keys()]);
  for (const [address, list] of by) {
    const p = computePerformance(address, list);
    // A relayer's trades belong to many different people.
    if (relayers.has(address)) p.isSmartMoney = false;
    const v = {
      address,
      tokensTraded: p.tokensTraded,
      realizedPnlUsd: p.realizedPnlUsd,
      winRate: p.winRate,
      wins: p.wins,
      avgHoldS: null,
      sampleSize: p.sampleSize,
      lastActive: p.lastActive,
      isSmartMoney: p.isSmartMoney ? 1 : 0,
      updatedAt: now,
    };
    await db.insert(schema.walletPerformance).values(v).onConflictDoUpdate({ target: schema.walletPerformance.address, set: v });
  }
}

export async function ingestTraders(mint: string, symbol: string | null, traders: cg.TraderRowCg[]) {
  const now = Date.now();
  for (const t of traders) {
    const v = {
      address: t.address,
      mint,
      realizedPnlUsd: toNum(t.realized_pnl_usd),
      unrealizedPnlUsd: toNum(t.unrealized_pnl_usd),
      totalBuyUsd: toNum(t.total_buy_usd),
      totalSellUsd: toNum(t.total_sell_usd),
      tokenBalance: toNum(t.token_balance),
      symbol,
      observedAt: now,
    };
    await db.insert(schema.traderObservations).values(v).onConflictDoUpdate({ target: [schema.traderObservations.address, schema.traderObservations.mint], set: v });
  }
  await recompute(traders.map((t) => t.address));
}

export async function getTraders(mint: string, symbol: string | null): Promise<TradersResponse> {
  const raw = (await cg.topTraders(mint)).value;
  await ingestTraders(mint, symbol, raw);
  const perf = await db.select().from(schema.walletPerformance).where(inArray(schema.walletPerformance.address, raw.map((t) => t.address)));
  const smart = new Set(perf.filter((p) => p.isSmartMoney).map((p) => p.address));
  const traders: TraderRow[] = raw.map((t) => ({
    address: t.address,
    name: t.name ?? null,
    label: t.label ?? null,
    realizedPnlUsd: toNum(t.realized_pnl_usd),
    unrealizedPnlUsd: toNum(t.unrealized_pnl_usd),
    tokenBalance: toNum(t.token_balance),
    totalBuyUsd: toNum(t.total_buy_usd),
    totalSellUsd: toNum(t.total_sell_usd),
    buyCount: toNum(t.total_buy_count),
    sellCount: toNum(t.total_sell_count),
    avgBuyPriceUsd: toNum(t.average_buy_price_usd),
    avgSellPriceUsd: toNum(t.average_sell_price_usd),
    isSmartMoney: smart.has(t.address),
  }));
  const sm = traders.filter((t) => t.isSmartMoney);
  return {
    mint,
    traders,
    smartMoneyNetFlowUsd: sm.length ? sm.reduce((s, t) => s + (t.totalBuyUsd ?? 0) - (t.totalSellUsd ?? 0), 0) : null,
    asOf: Date.now(),
  };
}

export async function performanceOf(address: string): Promise<WalletPerformance | null> {
  const r = (await db.select().from(schema.walletPerformance).where(eq(schema.walletPerformance.address, address)).limit(1))[0];
  if (!r) return null;
  return {
    address,
    tokensTraded: r.tokensTraded ?? 0,
    realizedPnlUsd: r.realizedPnlUsd ?? 0,
    winRate: r.winRate ?? 0,
    wins: r.wins ?? 0,
    sampleSize: r.sampleSize ?? 0,
    lastActive: r.lastActive ?? 0,
    isSmartMoney: !!r.isSmartMoney,
  };
}

export async function board(opts: { minTokens?: number; smartOnly?: boolean; limit?: number }) {
  const rows = await db
    .select()
    .from(schema.walletPerformance)
    .where(gte(schema.walletPerformance.tokensTraded, opts.minTokens ?? 2))
    .orderBy(desc(schema.walletPerformance.realizedPnlUsd))
    .limit(Math.min(500, opts.limit ?? 200));
  const wallets = rows.filter((r) => !opts.smartOnly || r.isSmartMoney);
  const smartAddrs = rows.filter((r) => r.isSmartMoney).map((r) => r.address);
  let buying: { mint: string; symbol: string | null; wallets: number; balanceUsdProxy: number }[] = [];
  if (smartAddrs.length) {
    const recent = await db
      .select({
        mint: schema.traderObservations.mint,
        symbol: schema.traderObservations.symbol,
        wallets: sql<number>`count(*)`,
        netBuy: sql<number>`sum(coalesce(${schema.traderObservations.totalBuyUsd},0) - coalesce(${schema.traderObservations.totalSellUsd},0))`,
      })
      .from(schema.traderObservations)
      .where(inArray(schema.traderObservations.address, smartAddrs))
      .groupBy(schema.traderObservations.mint)
      .orderBy(desc(sql`count(*)`))
      .limit(15);
    buying = recent.filter((r) => (r.netBuy ?? 0) > 0).map((r) => ({ mint: r.mint, symbol: r.symbol, wallets: Number(r.wallets), balanceUsdProxy: Number(r.netBuy) }));
  }
  const totals = await db.select({ n: sql<number>`count(*)` }).from(schema.walletPerformance);
  const tokens = await db.select({ n: sql<number>`count(distinct ${schema.traderObservations.mint})` }).from(schema.traderObservations);
  return {
    wallets: wallets.map((r) => ({
      address: r.address,
      tokensTraded: r.tokensTraded ?? 0,
      realizedPnlUsd: r.realizedPnlUsd ?? 0,
      winRate: r.winRate ?? 0,
      sampleSize: r.sampleSize ?? 0,
      lastActive: r.lastActive ?? 0,
      isSmartMoney: !!r.isSmartMoney,
    })),
    buying,
    trackedWallets: Number(totals[0]?.n ?? 0),
    tokensObserved: Number(tokens[0]?.n ?? 0),
    asOf: Date.now(),
  };
}
