import { and, desc, eq, ne } from 'drizzle-orm';
import {
  THRESHOLDS,
  toNum,
  type BehaviorLabel,
  type DeployerSummary,
  type Launch,
  type LaunchOutcome,
  type SharedFunder,
} from '@cliff/core';
import { db, schema } from '../db';
import { cached, peek, put, TTL } from '../cache';
import * as cg from '../providers/coingecko';
import { historyFull } from '../providers/helius';
import type { JobCtx } from '../jobs';
import { feePayerOf, mintInitializations, sigOf, tokenDeltas } from './solanaTx';
import { describeErr, median } from './util';
import { firstFunding, hubCheck } from './funding';
import { configured } from '../env';

const T = THRESHOLDS;

// ── Creator identification ────────────────────────────────────
export interface CreatorInfo {
  creator: string | null;
  source: 'coingecko' | 'creation_tx' | null;
  creationSignature: string | null;
  creationSlot: number | null;
  creationTime: number | null;
  notes: string[];
}

/** Oldest tx of the mint (immutable → permanent cache). */
export async function creationTx(mint: string) {
  const r = await cached(`engine:creation_tx:v2:${mint}`, 'helius', TTL.PERMANENT, async () => {
    const page = await historyFull(mint, { sortOrder: 'asc', limit: 1 });
    const tx = page.data[0];
    if (!tx) return null;
    // Platform is set only when this tx really initializes the mint (rule launch.detect).
    const init = mintInitializations(tx).find((m) => m.mint === mint);
    return { signature: sigOf(tx), feePayer: feePayerOf(tx), slot: tx.slot, blockTime: tx.blockTime ?? null, platform: init?.platform ?? null };
  });
  return r.value;
}

export async function identifyCreator(mint: string): Promise<CreatorInfo> {
  const notes: string[] = [];
  let dev: string | null = null;
  try {
    dev = (await cg.tokenInfo(mint)).value.developer_address ?? null;
  } catch (e) {
    notes.push(`CoinGecko developer_address: ${describeErr(e)}`);
  }
  let ctx: Awaited<ReturnType<typeof creationTx>> = null;
  if (configured.helius) {
    try {
      ctx = await creationTx(mint);
    } catch (e) {
      notes.push(`Creation transaction: ${describeErr(e)}`);
    }
  } else notes.push('Helius not configured — creation transaction unavailable');
  const creator = dev ?? ctx?.feePayer ?? null;
  return {
    creator,
    source: dev ? 'coingecko' : ctx ? 'creation_tx' : null,
    creationSignature: ctx?.signature ?? null,
    creationSlot: ctx?.slot ?? null,
    creationTime: ctx?.blockTime ?? null,
    notes,
  };
}

// ── Outcome classification (pure) ─────────────────────────────
export interface CreatorFlow {
  /** Tokens that entered the creator's wallet (launch allocation, own buys). */
  received: number;
  /** Tokens that left it (sells, transfers to other wallets). */
  sent: number;
  firstSentAt: number | null;
}

export interface OutcomeInput {
  createdAt: number | null; // unix s
  /** Creator's own movements in this token; null when its history was not read that far. */
  creatorFlow?: CreatorFlow | null;
  hasPriceData: boolean;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  lastTradeAt: number | null; // unix s
  graduated: boolean | null;
}

export function classifyOutcome(i: OutcomeInput, nowS = Date.now() / 1000): { outcome: LaunchOutcome; reason: string } {
  const L = T.launchOutcome;
  if (!i.hasPriceData) return { outcome: 'unknown', reason: 'No CoinGecko market data for this token' };
  // Reserve left in an un-graduated bonding curve is stranded, not tradeable liquidity, so with no
  // volume such a token is dead even when its curve still shows a few thousand dollars of reserve.
  // Missing figures are unknown, never $0: CoinGecko omits volume/reserve for very new tokens.
  if (i.volume24hUsd === null) return { outcome: 'unknown', reason: 'CoinGecko has no 24h volume figure for this token yet' };
  const noVolume = i.volume24hUsd < L.deadVolume24hUsd;
  const dead = noVolume && ((i.liquidityUsd ?? 0) < L.deadLiquidityUsd || i.graduated !== true);
  if (dead) {
    if (i.createdAt && nowS - i.createdAt < L.minAgeHours * 3600)
      return { outcome: 'unknown', reason: `Too new to judge: launched ${Math.max(1, Math.round((nowS - i.createdAt) / 60))}m ago (needs ${L.minAgeHours}h)` };
    const f = i.creatorFlow;
    if (f && f.received > 0) {
      const soldPct = Math.min(100, (f.sent / f.received) * 100);
      const after = i.createdAt && f.firstSentAt ? ` starting ${fmtSpan(f.firstSentAt - i.createdAt)} after launch` : '';
      if (soldPct >= L.creatorSoldPct) return { outcome: 'rugged', reason: `Creator sold or moved out ${Math.round(soldPct)}% of the tokens it held${after}, and the token is now dead` };
      return { outcome: 'dead', reason: `Dead, but the creator moved out only ${Math.round(soldPct)}% of the tokens it held` };
    }
    // The creator held none of its own token, so it could not dump it from this wallet:
    // fall back to fast death, which is an approximation and says so.
    const windowS = L.ruggedWithinHours * 3600;
    if (i.createdAt && nowS - i.createdAt < windowS)
      return { outcome: 'rugged', reason: `Dead within ${L.ruggedWithinHours}h of launch (vol $${Math.round(i.volume24hUsd ?? 0)}, liq $${Math.round(i.liquidityUsd ?? 0)}). Approximate: the creator wallet held none of the token` };
    if (i.createdAt && i.lastTradeAt && i.lastTradeAt - i.createdAt < windowS)
      return { outcome: 'rugged', reason: `Last trade ${Math.round((i.lastTradeAt - i.createdAt) / 3600)}h after launch, now dead. Approximate: the creator wallet held none of the token` };
    return {
      outcome: 'dead',
      reason:
        (i.liquidityUsd ?? 0) < L.deadLiquidityUsd
          ? `24h volume < $${L.deadVolume24hUsd} and liquidity < $${L.deadLiquidityUsd}`
          : `24h volume < $${L.deadVolume24hUsd}; its $${Math.round(i.liquidityUsd ?? 0)} reserve sits in a bonding curve that never graduated`,
    };
  }
  if (i.graduated) return { outcome: 'graduated', reason: 'Migrated off its bonding curve (CoinGecko launchpad_details.completed)' };
  return { outcome: 'alive', reason: 'Trading with volume or liquidity above dead thresholds' };
}

const fmtSpan = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);

// ── History scan ──────────────────────────────────────────────
// v2 also records the creator's own token movements. Old history pages are cached
// permanently, so re-running v2 over a deployer scanned by v1 costs no provider calls.
const SCAN_KIND = 'launches:v2';
export async function scanLaunches(creator: string, ctx?: JobCtx): Promise<{ txs: number; pages: number; complete: boolean; truncated: boolean }> {
  const state = (await db.select().from(schema.scanState).where(and(eq(schema.scanState.address, creator), eq(schema.scanState.kind, SCAN_KIND))).limit(1))[0];
  let token: string | null = state?.paginationToken ?? null;
  let pages = state?.pages ?? 0;
  let txs = state?.txs ?? 0;
  const launched = new Set((await db.select({ m: schema.launches.mint }).from(schema.launches).where(eq(schema.launches.creator, creator))).map((r) => r.m));
  let found = launched.size;
  let complete = false;
  let runPages = 0;
  for (;;) {
    ctx?.progress(`Scanning deployer history · page ${pages + 1} · ${txs} txs · ${found} launches found`, Math.min(80, (runPages / T.deployer.maxScanPages) * 80));
    const usedToken = token;
    const page = await historyFull(creator, { sortOrder: 'asc', limit: T.deployer.pageSize, paginationToken: token });
    runPages++;
    pages++;
    txs += page.data.length;
    for (const tx of page.data) {
      if (feePayerOf(tx) === creator) {
        for (const m of mintInitializations(tx)) {
          await db
            .insert(schema.launches)
            .values({ creator, mint: m.mint, createdSig: sigOf(tx), createdSlot: tx.slot, createdAt: tx.blockTime ?? null, platform: m.platform })
            .onConflictDoNothing();
          if (!launched.has(m.mint)) found++;
          launched.add(m.mint);
        }
      }
      // Creator's balance changes in its own launches: receipts at creation, buys, sells, transfers out.
      for (const d of tokenDeltas(tx)) {
        if (d.owner !== creator || !launched.has(d.mint)) continue;
        await db.insert(schema.creatorMoves).values({ creator, mint: d.mint, sig: sigOf(tx), delta: d.delta, ts: tx.blockTime ?? null }).onConflictDoNothing();
      }
    }
    if (!page.paginationToken) {
      complete = true;
      // Remember the token that produced the final (partial) page so a refresh re-reads it for new txs.
      token = usedToken;
      if (!state) pages = pages; // no-op for clarity
      break;
    }
    token = page.paginationToken;
    if (runPages >= T.deployer.maxScanPages) break;
  }
  const now = Date.now();
  const values = { address: creator, kind: SCAN_KIND, paginationToken: token, pages: complete ? pages - 1 : pages, txs, complete: complete ? 1 : 0, updatedAt: now };
  await db.insert(schema.scanState).values(values).onConflictDoUpdate({ target: [schema.scanState.address, schema.scanState.kind], set: values });
  return { txs, pages, complete, truncated: !complete };
}

/** Recompute outcomes for a creator's launches with batched CoinGecko calls. */
export async function refreshOutcomes(creator: string, ctx?: JobCtx): Promise<string[]> {
  const notes: string[] = [];
  const rows = await db.select().from(schema.launches).where(eq(schema.launches.creator, creator));
  if (rows.length === 0) return notes;
  ctx?.progress(`Pricing ${rows.length} launches on CoinGecko`, 85);
  let prices: cg.SimplePriceAttrs | null = null;
  try {
    prices = await cg.simpleTokenPrices(rows.map((r) => r.mint));
  } catch (e) {
    notes.push(`Launch prices: ${describeErr(e)}`);
  }
  // Graduation needs token info; fetch for the most recent launches that still have data (bounded).
  const hasMarketData = (m: string) =>
    prices?.token_prices?.[m] != null || prices?.h24_volume_usd?.[m] != null || prices?.total_reserve_in_usd?.[m] != null;
  const withData = rows.filter((r) => hasMarketData(r.mint)).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 15);
  const graduated = new Map<string, boolean | null>();
  for (const r of withData) {
    try {
      graduated.set(r.mint, (await cg.tokenInfo(r.mint)).value.launchpad_details?.completed ?? null);
    } catch {
      graduated.set(r.mint, null);
    }
  }
  const moves = await db.select().from(schema.creatorMoves).where(eq(schema.creatorMoves.creator, creator));
  const flows = new Map<string, CreatorFlow>();
  for (const m of moves) {
    const f = flows.get(m.mint) ?? { received: 0, sent: 0, firstSentAt: null };
    if (m.delta > 0) f.received += m.delta;
    else {
      f.sent += -m.delta;
      if (m.ts && (f.firstSentAt === null || m.ts < f.firstSentAt)) f.firstSentAt = m.ts;
    }
    flows.set(m.mint, f);
  }
  const now = Date.now();
  for (const r of rows) {
    if (!prices) break;
    const lt = prices.last_trade_timestamp?.[r.mint];
    const lastTradeAt = typeof lt === 'number' ? lt : typeof lt === 'string' ? Date.parse(lt) / 1000 || Number(lt) || null : null;
    const { outcome, reason } = classifyOutcome({
      createdAt: r.createdAt,
      hasPriceData: hasMarketData(r.mint),
      volume24hUsd: toNum(prices.h24_volume_usd?.[r.mint]),
      liquidityUsd: toNum(prices.total_reserve_in_usd?.[r.mint]),
      lastTradeAt,
      graduated: graduated.get(r.mint) ?? null,
      creatorFlow: flows.get(r.mint) ?? null,
    });
    await db
      .update(schema.launches)
      .set({ outcome, outcomeReason: reason, outcomeComputedAt: now })
      .where(and(eq(schema.launches.creator, creator), eq(schema.launches.mint, r.mint)));
  }
  if (prices) await put(`engine:launch_prices:${creator}`, 'coingecko', TTL.OUTCOME, prices);
  return notes;
}

export async function launchesFor(creator: string): Promise<Launch[]> {
  const rows = await db.select().from(schema.launches).where(eq(schema.launches.creator, creator)).orderBy(desc(schema.launches.createdAt));
  const prices = await peek<cg.SimplePriceAttrs>(`engine:launch_prices:${creator}`);
  const meta = new Map((await db.select().from(schema.tokens)).map((t) => [t.mint, t]));
  return rows.map((r) => ({
    mint: r.mint,
    signature: r.createdSig,
    slot: r.createdSlot ?? 0,
    timestamp: r.createdAt,
    platform: r.platform ?? 'SPL',
    outcome: (r.outcome as LaunchOutcome) ?? 'unknown',
    outcomeReason: r.outcomeReason ?? 'Outcome not computed yet',
    priceUsd: toNum(prices?.token_prices?.[r.mint]),
    liquidityUsd: toNum(prices?.total_reserve_in_usd?.[r.mint]),
    volume24hUsd: toNum(prices?.h24_volume_usd?.[r.mint]),
    name: meta.get(r.mint)?.name ?? null,
    symbol: meta.get(r.mint)?.symbol ?? null,
  }));
}

export function deployerLabels(creator: string, launches: Launch[]): BehaviorLabel[] {
  const labels: BehaviorLabel[] = [];
  const ev = (ls: Launch[], text: string) => ({
    signatures: ls.slice(0, 20).map((l) => l.signature),
    source: 'helius' as const,
    confidence: 1,
    explanation: text,
  });
  if (launches.length >= T.deployer.serialDeployerMinLaunches) {
    labels.push({
      id: 'serial_deployer',
      text: `Serial deployer (${launches.length} launches)`,
      ruleId: 'label.serial_deployer',
      evidence: [ev(launches, `${launches.length} token-creation transactions paid by ${creator}`)],
      confidence: 1,
    });
  }
  const rugged = launches.filter((l) => l.outcome === 'rugged');
  if (rugged.length >= T.deployer.ruggerMinRugged) {
    labels.push({
      id: 'rugger',
      text: `Rugger (${rugged.length} rugged launches)`,
      ruleId: 'label.rugger',
      evidence: [ev(rugged, `${rugged.length} launches classified Rugged`)],
      confidence: 0.85,
    });
  }
  return labels;
}

export async function summarize(creatorInfo: CreatorInfo, notes: string[] = []): Promise<DeployerSummary> {
  const creator = creatorInfo.creator;
  const empty = { rugged: 0, dead: 0, alive: 0, graduated: 0, unknown: 0 } as Record<LaunchOutcome, number>;
  if (!creator) {
    return {
      creator: null, creatorSource: null, creationSignature: creatorInfo.creationSignature, scanned: false, scanState: null,
      launches: [], outcomes: empty, medianLifespanHours: null, launchesLast30d: 0, firstLaunchAt: null, lastLaunchAt: null,
      labels: [], funder: null, degraded: true, notes: [...creatorInfo.notes, ...notes, 'Creator could not be identified'], asOf: Date.now(),
    };
  }
  const st = (await db.select().from(schema.scanState).where(and(eq(schema.scanState.address, creator), eq(schema.scanState.kind, SCAN_KIND))).limit(1))[0];
  const launches = await launchesFor(creator);
  const outcomes = { ...empty };
  for (const l of launches) outcomes[l.outcome]++;
  const now = Date.now() / 1000;
  const prices = await peek<cg.SimplePriceAttrs>(`engine:launch_prices:${creator}`);
  const lifespans = launches
    .filter((l) => l.timestamp && (l.outcome === 'dead' || l.outcome === 'rugged'))
    .map((l) => {
      const lt = prices?.last_trade_timestamp?.[l.mint];
      const last = typeof lt === 'number' ? lt : typeof lt === 'string' ? Date.parse(lt) / 1000 || Number(lt) : null;
      return last ? (last - l.timestamp!) / 3600 : null;
    })
    .filter((x): x is number => x !== null && x >= 0);
  const ts = launches.map((l) => l.timestamp).filter((x): x is number => !!x);
  const funding = await db.select().from(schema.fundingEdges).where(eq(schema.fundingEdges.to, creator)).limit(1);
  const sharedFunder = funding[0] ? await sharedFunderOf(creator, funding[0].from, funding[0].sig) : null;
  return {
    creator,
    creatorSource: creatorInfo.source,
    creationSignature: creatorInfo.creationSignature,
    scanned: !!st,
    scanState: st ? { txsScanned: st.txs ?? 0, pages: st.pages ?? 0, complete: !!st.complete, truncated: !st.complete } : null,
    launches,
    outcomes,
    medianLifespanHours: median(lifespans),
    launchesLast30d: ts.filter((t) => now - t < 30 * 86400).length,
    firstLaunchAt: ts.length ? Math.min(...ts) : null,
    lastLaunchAt: ts.length ? Math.max(...ts) : null,
    labels: deployerLabels(creator, launches),
    funder: funding[0]?.from ?? null,
    sharedFunder,
    degraded: creatorInfo.notes.length + notes.length > 0,
    notes: [...creatorInfo.notes, ...notes],
    asOf: Date.now(),
  };
}

/** Other scanned deployers whose first funding came from the same wallet. */
async function sharedFunderOf(creator: string, funder: string, fundingSignature: string): Promise<SharedFunder> {
  const rows = await db
    .select({ creator: schema.launches.creator, sig: schema.fundingEdges.sig, outcome: schema.launches.outcome })
    .from(schema.fundingEdges)
    .innerJoin(schema.launches, eq(schema.launches.creator, schema.fundingEdges.to))
    .where(and(eq(schema.fundingEdges.from, funder), ne(schema.fundingEdges.to, creator)));
  const by = new Map<string, SharedFunder['otherDeployers'][number]>();
  for (const r of rows) {
    const d = by.get(r.creator) ?? { creator: r.creator, fundingSignature: r.sig, launches: 0, rugged: 0, dead: 0 };
    d.launches++;
    if (r.outcome === 'rugged') d.rugged++;
    else if (r.outcome === 'dead') d.dead++;
    by.set(r.creator, d);
  }
  const hub = by.size ? await hubCheck(funder).catch(() => null) : null;
  return {
    funder,
    fundingSignature,
    funderIsHub: !!hub?.hub,
    funderLabel: hub?.label ?? null,
    otherDeployers: hub?.hub ? [] : [...by.values()].sort((a, b) => b.launches - a.launches).slice(0, 25),
  };
}

export async function deployerForToken(mint: string): Promise<DeployerSummary> {
  const info = await identifyCreator(mint);
  return summarize(info);
}

/** Full scan job body: history → launches → outcomes → summary. */
export async function runDeployerScan(creatorOrMint: { mint?: string; creator?: string }, ctx: JobCtx): Promise<DeployerSummary> {
  ctx.progress('Identifying creator', 2);
  const info: CreatorInfo = creatorOrMint.mint
    ? await identifyCreator(creatorOrMint.mint)
    : { creator: creatorOrMint.creator ?? null, source: null, creationSignature: null, creationSlot: null, creationTime: null, notes: [] };
  if (!info.creator) return summarize(info);
  await scanLaunches(info.creator, ctx);
  // Oldest-first scans of prolific deployers can stop long before the token being viewed, so record
  // that token's own launch directly from its creation tx when the creator paid for it.
  if (creatorOrMint.mint && configured.helius) {
    const ct = await creationTx(creatorOrMint.mint).catch(() => null);
    if (ct?.platform && ct.feePayer === info.creator)
      await db
        .insert(schema.launches)
        .values({ creator: info.creator, mint: creatorOrMint.mint, createdSig: ct.signature, createdSlot: ct.slot, createdAt: ct.blockTime, platform: ct.platform })
        .onConflictDoNothing();
  }
  const notes = await refreshOutcomes(info.creator, ctx);
  if (configured.helius) {
    ctx.progress('Finding who funded the creator', 92);
    // Stored permanently once found; lets this deployer be matched against others with the same funder.
    await firstFunding(info.creator).catch((e) => notes.push(`Funding source not read: ${describeErr(e)}`));
  }
  const summary = await summarize(info, notes);
  for (const l of summary.labels) {
    await db
      .insert(schema.labels)
      .values({ address: info.creator, label: l.id, ruleId: l.ruleId, text: l.text, evidenceJson: JSON.stringify(l.evidence), confidence: l.confidence, updatedAt: Date.now() })
      .onConflictDoUpdate({ target: [schema.labels.address, schema.labels.label], set: { text: l.text, evidenceJson: JSON.stringify(l.evidence), confidence: l.confidence, updatedAt: Date.now() } });
  }
  return summary;
}
