import { seedLabelFor, THRESHOLDS, toNum, type BehaviorLabel, type Cluster, type HolderRow, type HoldersResponse } from '@cliff/core';
import type { z } from 'zod';
import * as cg from '../providers/coingecko';
import { getAccountInfo } from '../providers/rpc';
import { peek, put, TTL } from '../cache';
import type { JobCtx } from '../jobs';
import { firstFunding, hubCheck } from './funding';
import { accountKind } from './resolver';
import { describeErr, UnionFind } from './util';
import { configured } from '../env';

const POOLISH = /pool|raydium|orca|meteora|pump|vault|authority|amm|lp|curve|whirlpool|phoenix|openbook/i;

function baseRows(mint: string, holders: z.infer<typeof cg.HolderRowCg>[]): HolderRow[] {
  return holders.map((h, i) => {
    const seed = seedLabelFor(h.address);
    const pct = toNum(h.percentage);
    const excluded: HolderRow['excluded'] = seed
      ? seed.kind === 'burn' ? 'burn' : seed.kind === 'cex' ? 'cex' : 'program'
      : h.label && POOLISH.test(h.label) ? 'pool' : null;
    const labels: BehaviorLabel[] = [];
    if (!excluded && pct !== null && pct >= THRESHOLDS.distribution.whaleMinPct) {
      labels.push({
        id: 'whale',
        text: `Whale (${pct.toFixed(1)}% of supply)`,
        ruleId: 'label.whale',
        confidence: 1,
        evidence: [{ signatures: [], source: 'coingecko', confidence: 1, explanation: `Rank ${h.rank ?? i + 1} in CoinGecko top holders with ${pct.toFixed(2)}%`, dataRef: `coingecko:top_holders:${mint}#${h.address}` }],
      });
    }
    return {
      rank: h.rank ?? i + 1,
      address: h.address,
      label: seed?.name ?? h.label ?? null,
      amount: toNum(h.amount),
      pct,
      valueUsd: toNum(h.value),
      excluded,
      clusterId: null,
      labels,
      funder: null,
      fundingSig: null,
    };
  });
}

const top10 = (pcts: number[]) => [...pcts].sort((a, b) => b - a).slice(0, 10).reduce((s, x) => s + x, 0);

/** Pure: union-find clustering over holders given funding edges. */
export function clusterHolders(rows: HolderRow[]): { clusters: Cluster[]; effectiveTop10Pct: number; rawTop10Pct: number } {
  const eligible = rows.filter((r) => !r.excluded);
  const uf = new UnionFind();
  const addrs = new Set(eligible.map((r) => r.address));
  const byFunder = new Map<string, HolderRow[]>();
  for (const r of eligible) {
    if (!r.funder) continue;
    const arr = byFunder.get(r.funder) ?? [];
    arr.push(r);
    byFunder.set(r.funder, arr);
    if (addrs.has(r.funder)) uf.union(r.address, r.funder); // one holder funded another
  }
  for (const [, arr] of byFunder) for (let i = 1; i < arr.length; i++) uf.union(arr[0]!.address, arr[i]!.address);
  const groups = uf.groups(eligible.map((r) => r.address));
  const pctOf = new Map(eligible.map((r) => [r.address, r.pct ?? 0]));
  const clusters: Cluster[] = [];
  const entityPcts: number[] = [];
  let n = 0;
  for (const [, members] of groups) {
    const pct = members.reduce((s, m) => s + (pctOf.get(m) ?? 0), 0);
    entityPcts.push(pct);
    if (members.length < THRESHOLDS.distribution.clusterMinMembers) continue;
    const id = `c${++n}`;
    const memberRows = eligible.filter((r) => members.includes(r.address));
    const funders = [...new Set(memberRows.map((r) => r.funder).filter(Boolean))];
    clusters.push({
      id,
      members,
      pct,
      reason: funders.length === 1 ? `Shared first funder ${funders[0]!.slice(0, 4)}…${funders[0]!.slice(-4)}` : 'Linked by funding transfers between holders',
      evidence: memberRows
        .filter((r) => r.fundingSig)
        .map((r) => ({ signatures: [r.fundingSig!], source: 'helius' as const, confidence: 0.9, explanation: `${r.address.slice(0, 4)}… first funded by ${r.funder!.slice(0, 4)}…` })),
    });
    for (const r of memberRows) r.clusterId = id;
  }
  return { clusters: clusters.sort((a, b) => b.pct - a.pct), effectiveTop10Pct: top10(entityPcts), rawTop10Pct: top10(eligible.map((r) => r.pct ?? 0)) };
}

const clusterKey = (mint: string) => `engine:holders_clustered:${mint}`;

/** CoinGecko lists no holders yet (common for tokens minutes old): report missing data, never 0%. */
function noHolderData(mint: string): HoldersResponse {
  return {
    mint,
    holders: [],
    rawTop10Pct: null,
    effectiveTop10Pct: null,
    clusters: [],
    clustered: false,
    degraded: true,
    notes: ['CoinGecko has no top-holder data for this token yet — it may be too new to be indexed.'],
    asOf: Date.now(),
  };
}

export async function getHolders(mint: string): Promise<HoldersResponse> {
  const clustered = await peek<HoldersResponse>(clusterKey(mint));
  if (clustered && Date.now() - clustered.asOf < TTL.HOLDERS * 1000 * 6) return clustered;
  const r = await cg.topHolders(mint);
  const rows = baseRows(mint, r.value.holders);
  if (rows.length === 0) return noHolderData(mint);
  const eligible = rows.filter((x) => !x.excluded);
  return {
    mint,
    holders: rows,
    rawTop10Pct: top10(eligible.map((x) => x.pct ?? 0)),
    effectiveTop10Pct: null,
    clusters: [],
    clustered: false,
    asOf: Date.now(),
  };
}

/** Job: resolve first funders for each eligible holder, then cluster. */
export async function runHolderClustering(mint: string, ctx: JobCtx): Promise<HoldersResponse> {
  if (!configured.helius) throw new Error('Helius is not configured — clustering needs funding history');
  const notes: string[] = [];
  ctx.progress('Loading top holders', 3);
  const r = await cg.topHolders(mint);
  const rows = baseRows(mint, r.value.holders);
  if (rows.length === 0) {
    const empty = noHolderData(mint);
    await put(clusterKey(mint), 'derived', TTL.ENGINE, empty); // replace any earlier clustered result
    return empty;
  }
  // Program-owned holder accounts (PDAs, pools) are excluded.
  let i = 0;
  for (const row of rows) {
    i++;
    if (row.excluded) continue;
    ctx.progress(`Checking holder ${i}/${rows.length} · ${row.address.slice(0, 4)}…`, 5 + (i / rows.length) * 25);
    try {
      const k = accountKind((await getAccountInfo(row.address)).value);
      if (k === 'program' || k === 'other') row.excluded = 'program';
    } catch (e) {
      notes.push(`Account type for ${row.address.slice(0, 4)}…: ${describeErr(e)}`);
    }
  }
  const eligible = rows.filter((x) => !x.excluded);
  i = 0;
  let hubFunded = 0;
  let noFunding = 0;
  for (const row of eligible) {
    i++;
    ctx.progress(`Resolving funders · ${i}/${eligible.length}`, 30 + (i / eligible.length) * 65, { resolved: i });
    try {
      const f = await firstFunding(row.address);
      if (f) {
        const hc = await hubCheck(f.funder);
        // A CEX/hub funder is not evidence of common control.
        if (!hc.hub) {
          row.funder = f.funder;
          row.fundingSig = f.signature;
        } else hubFunded++;
      } else noFunding++;
    } catch (e) {
      notes.push(`Funding for ${row.address.slice(0, 4)}…: ${describeErr(e)}`);
    }
  }
  const { clusters, effectiveTop10Pct, rawTop10Pct } = clusterHolders(rows);
  const errors = notes.length;
  const linked = eligible.filter((x) => x.funder).length;
  // Coverage summary first, so a result with no clusters is never mistaken for "checked and clean".
  notes.unshift(
    `Funders traced for ${linked} of ${eligible.length} holders. ${hubFunded} were first funded from an exchange or high-activity hub (not treated as common control)` +
      (noFunding ? `; ${noFunding} had no inbound SOL ≥ ${THRESHOLDS.funding.minFundingSol} SOL in their first 300 transactions.` : '.'),
  );
  const res: HoldersResponse = { mint, holders: rows, rawTop10Pct, effectiveTop10Pct, clusters, clustered: true, degraded: errors > 0, notes: notes.slice(0, 10), asOf: Date.now() };
  await put(clusterKey(mint), 'derived', TTL.ENGINE, res);
  return res;
}
