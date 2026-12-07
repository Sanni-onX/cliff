import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { THRESHOLDS, toNum, type LaunchFeedRow, type TractionRow } from '@cliff/core';
import { db, schema } from '../db';
import * as cg from '../providers/coingecko';
import { configured, env } from '../env';
import { log } from '../log';
import { inBackground } from '../providers/http';

/**
 * Launch watcher. CoinGecko's new-pools list holds only the latest 20 pools
 * per page, which on Solana can be under a minute of launches, so reading it
 * when a visitor opens the page misses most of them. The watcher reads it
 * every few seconds, stores every pool it sees, and re-reads stats for the
 * young pools so early traction shows up as it happens.
 */
const T = THRESHOLDS.traction;

type Stats = Pick<typeof schema.launchPools.$inferInsert, 'reserveUsd' | 'fdvUsd' | 'volM5' | 'volH1' | 'buysH1' | 'sellsH1' | 'buyersH1' | 'sellersH1' | 'priceChangeH1'>;

function statsOf(p: cg.PoolResource): Stats {
  const a = p.attributes;
  const tx = (a.transactions ?? {})['h1'];
  return {
    reserveUsd: toNum(a.reserve_in_usd),
    fdvUsd: toNum(a.fdv_usd),
    volM5: toNum(a.volume_usd?.['m5']),
    volH1: toNum(a.volume_usd?.['h1']),
    buysH1: tx?.buys ?? null,
    sellsH1: tx?.sells ?? null,
    buyersH1: tx?.buyers ?? null,
    sellersH1: tx?.sellers ?? null,
    priceChangeH1: toNum(a.price_change_percentage?.['h1']),
  };
}

async function ingestNew(page: number) {
  const r = (await cg.newPoolsPage(page, Math.max(5, env.LAUNCH_WATCH_SECONDS - 2))).value;
  const inc = new Map((r.included ?? []).map((i) => [i.id, i.attributes]));
  const now = Date.now();
  let fresh = 0;
  for (const p of r.data) {
    const baseId = p.relationships?.base_token?.data?.id;
    const mint = cg.gtAddr(baseId);
    if (!mint || !baseId) continue;
    const t = inc.get(baseId);
    const created = p.attributes.pool_created_at ? Date.parse(p.attributes.pool_created_at) : null;
    const stats = statsOf(p);
    const res = await db
      .insert(schema.launchPools)
      .values({
        pool: p.attributes.address,
        mint,
        symbol: t?.symbol ?? null,
        name: t?.name ?? p.attributes.name ?? null,
        imageUrl: t?.image_url && t.image_url !== 'missing.png' ? t.image_url : null,
        dex: p.relationships?.dex?.data?.id ?? null,
        createdAt: Number.isFinite(created) ? created : null,
        firstSeen: now,
        ...stats,
        updatedAt: now,
      })
      .onConflictDoUpdate({ target: schema.launchPools.pool, set: { ...stats, updatedAt: now } });
    if (res.rowsAffected) fresh++;
  }
  return fresh;
}

/** Re-read stats for young pools: the ones already moving, plus the ones checked longest ago. */
async function refreshYoung() {
  const since = Date.now() - T.windowHours * 3600_000;
  const moving = await db
    .select({ pool: schema.launchPools.pool })
    .from(schema.launchPools)
    .where(gte(schema.launchPools.createdAt, since))
    .orderBy(desc(sql`coalesce(${schema.launchPools.buyersH1}, 0)`))
    .limit(T.refreshPools / 2);
  const stale = await db
    .select({ pool: schema.launchPools.pool })
    .from(schema.launchPools)
    .where(and(gte(schema.launchPools.createdAt, Date.now() - 2 * 3600_000)))
    .orderBy(schema.launchPools.updatedAt)
    .limit(T.refreshPools);
  const pools = [...new Set([...moving, ...stale].map((r) => r.pool))].slice(0, T.refreshPools);
  const now = Date.now();
  for (let i = 0; i < pools.length; i += 30) {
    const r = (await cg.poolsMulti(pools.slice(i, i + 30), 20)).value;
    for (const p of r.data) await db.update(schema.launchPools).set({ ...statsOf(p), updatedAt: now }).where(eq(schema.launchPools.pool, p.attributes.address));
  }
  return pools.length;
}

const tractionWhere = () =>
  and(
    gte(schema.launchPools.createdAt, Date.now() - T.windowHours * 3600_000),
    gte(schema.launchPools.buyersH1, T.minBuyersH1),
    gte(schema.launchPools.volH1, T.minVolH1Usd),
    gte(schema.launchPools.reserveUsd, T.minReserveUsd),
  );

/** Authority and concentration chips for pools on the traction list (token info is cached for hours). */
async function checkTraction() {
  const due = await db
    .select()
    .from(schema.launchPools)
    .where(and(tractionWhere(), or(isNull(schema.launchPools.checkedAt), lt(schema.launchPools.checkedAt, Date.now() - 30 * 60_000))))
    .orderBy(desc(schema.launchPools.buyersH1))
    .limit(8);
  for (const r of due) {
    try {
      const info = (await cg.tokenInfo(r.mint)).value;
      await db
        .update(schema.launchPools)
        .set({
          mintAuthority: info.mint_authority ?? null,
          freezeAuthority: info.freeze_authority ?? null,
          top10Pct: toNum(info.holders?.distribution_percentage?.['top_10']),
          deployer: info.developer_address ?? null,
          checkedAt: Date.now(),
        })
        .where(eq(schema.launchPools.pool, r.pool));
    } catch {
      await db.update(schema.launchPools).set({ checkedAt: Date.now() }).where(eq(schema.launchPools.pool, r.pool));
    }
  }
}

let lastTickAt: number | null = null;
let firstTickAt: number | null = null;

export function startLaunchWatcher() {
  if (!configured.coingecko || env.LAUNCH_WATCH_SECONDS <= 0) return;
  let tick = 0;
  const run = async () => {
    try {
      await ingestNew(1);
      if (tick % 3 === 0) await ingestNew(2);
      if (tick % 3 === 1) await refreshYoung();
      if (tick % 3 === 2) await checkTraction();
      lastTickAt = Date.now();
      firstTickAt ??= lastTickAt;
    } catch (e) {
      log.warn('launches.tick_failed', { error: (e as Error).message });
    }
    tick++;
  };
  setTimeout(() => void inBackground(run), 5_000).unref();
  setInterval(() => void inBackground(run), env.LAUNCH_WATCH_SECONDS * 1000).unref();
  // Keep a week of pools; older rows only cost space.
  setInterval(() => void db.delete(schema.launchPools).where(lt(schema.launchPools.firstSeen, Date.now() - 7 * 86400_000)), 3600_000).unref();
}

function toFeedRow(r: typeof schema.launchPools.$inferSelect, launches: Map<string, number>): LaunchFeedRow {
  return {
    pool: r.pool,
    mint: r.mint,
    name: r.name ?? r.mint,
    symbol: r.symbol ?? '?',
    imageUrl: r.imageUrl,
    dex: r.dex,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    reserveUsd: r.reserveUsd,
    volume24hUsd: null,
    fdvUsd: r.fdvUsd,
    chips: { mintAuthority: r.mintAuthority, freezeAuthority: r.freezeAuthority, top10Pct: r.top10Pct, launches: r.deployer ? launches.get(r.deployer) ?? null : null },
  };
}

async function launchCounts(deployers: string[]) {
  const ds = [...new Set(deployers.filter(Boolean))];
  if (!ds.length) return new Map<string, number>();
  const rows = await db.select({ c: schema.launches.creator, n: sql<number>`count(*)` }).from(schema.launches).where(inArray(schema.launches.creator, ds)).groupBy(schema.launches.creator);
  return new Map(rows.map((r) => [r.c, Number(r.n)]));
}

export async function storedLaunches(limit = 30): Promise<{ rows: LaunchFeedRow[]; seenLastHour: number; countMinutes: number; watching: boolean } | null> {
  if (!lastTickAt) return null;
  const rows = await db.select().from(schema.launchPools).orderBy(desc(schema.launchPools.createdAt)).limit(limit);
  const hour = await db.select({ n: sql<number>`count(*)` }).from(schema.launchPools).where(gte(schema.launchPools.createdAt, Date.now() - 3600_000));
  const counts = await launchCounts(rows.map((r) => r.deployer ?? ''));
  const countMinutes = Math.max(1, Math.min(60, Math.round((Date.now() - (firstTickAt ?? Date.now())) / 60_000)));
  return { rows: rows.map((r) => toFeedRow(r, counts)), seenLastHour: Number(hour[0]?.n ?? 0), countMinutes, watching: true };
}

export async function traction(limit = 12): Promise<{ rows: TractionRow[]; windowHours: number; lastTickAt: number | null }> {
  // One row per token: a token with several pools is listed under its busiest one.
  const all = await db.select().from(schema.launchPools).where(tractionWhere()).orderBy(desc(schema.launchPools.buyersH1)).limit(limit * 3);
  const seenMint = new Set<string>();
  const rows = all.filter((r) => !seenMint.has(r.mint) && seenMint.add(r.mint)).slice(0, limit);
  const mints = rows.map((r) => r.mint);
  const smart = mints.length
    ? await db
        .select({ mint: schema.smartTrades.mint, n: sql<number>`count(distinct ${schema.smartTrades.wallet})` })
        .from(schema.smartTrades)
        .where(and(inArray(schema.smartTrades.mint, mints), eq(schema.smartTrades.kind, 'buy'), gte(schema.smartTrades.ts, Math.floor(Date.now() / 1000) - T.windowHours * 3600)))
        .groupBy(schema.smartTrades.mint)
    : [];
  const smartBy = new Map(smart.map((s) => [s.mint, Number(s.n)]));
  const counts = await launchCounts(rows.map((r) => r.deployer ?? ''));
  return {
    rows: rows.map((r) => ({
      ...toFeedRow(r, counts),
      volH1Usd: r.volH1,
      volM5Usd: r.volM5,
      buysH1: r.buysH1,
      sellsH1: r.sellsH1,
      buyersH1: r.buyersH1,
      sellersH1: r.sellersH1,
      priceChangeH1Pct: r.priceChangeH1,
      smartBuyers: smartBy.get(r.mint) ?? 0,
      statsAt: r.updatedAt ?? null,
    })),
    windowHours: T.windowHours,
    lastTickAt,
  };
}
