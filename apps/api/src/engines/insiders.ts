import { desc, eq, inArray } from 'drizzle-orm';
import { THRESHOLDS, type BundlesResponse, type DeployerSummary, type HoldersResponse, type InsiderGroup, type InsiderGroupTotals, type InsiderWallet, type InsidersResponse } from '@cliff/core';
import { db, schema } from '../db';
import { peek, put } from '../cache';
import { getTokenAccountsByOwner, getTokenSupply } from '../providers/rpc';
import { hubCheck } from './funding';
import { describeErr } from './util';

const I = THRESHOLDS.insiders;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export interface InsiderInputs {
  creator: string | null;
  creationSignature: string | null;
  /** First funding of every wallet Cliff has resolved, keyed by the funded wallet. */
  fundersOf: Map<string, { funder: string; sig: string }>;
  /** Wallets Cliff has seen first funded by the deployer (from stored funding records). */
  deployerFunded: { to: string; sig: string }[];
  bundles: BundlesResponse | null;
  holders: HoldersResponse | null;
  /** Funders that are exchanges or high-activity hubs: sharing one is not evidence of common control. */
  hubs: Set<string>;
}

export interface InsiderCandidate {
  address: string;
  group: InsiderGroup;
  reasons: string[];
  signatures: string[];
  funder: string | null;
  acquiredPct: number | null;
  /** Best known holding before a live check: CoinGecko top-holder % or the launch scan's estimate. */
  knownPct: number | null;
}

/** Pure: sort every wallet Cliff already knows about for this token into insider / coordinated / sniper. */
export function classifyInsiders(i: InsiderInputs): InsiderCandidate[] {
  const buyers = new Map((i.bundles?.groups ?? []).flatMap((g) => g.buyers).map((b) => [b.wallet, b]));
  const holderRows = new Map((i.holders?.holders ?? []).filter((h) => !h.excluded).map((h) => [h.address, h]));
  const funderOf = (a: string): { funder: string; sig: string } | null => {
    const f = i.fundersOf.get(a);
    if (f) return f;
    const b = buyers.get(a);
    if (b?.funder) return { funder: b.funder, sig: '' };
    const h = holderRows.get(a);
    if (h?.funder) return { funder: h.funder, sig: h.fundingSig ?? '' };
    return null;
  };
  const linkable = (f: string | null | undefined): f is string => !!f && !i.hubs.has(f);

  const candidates = new Set<string>([...buyers.keys(), ...holderRows.keys(), ...i.deployerFunded.map((d) => d.to)]);
  if (i.creator) candidates.add(i.creator);
  const creatorFunding = i.creator ? funderOf(i.creator) : null;
  const creatorFunder = linkable(creatorFunding?.funder) ? creatorFunding!.funder : null;
  if (creatorFunder) candidates.add(creatorFunder);

  // How many candidates share each (non-hub) funder, to find coordinated groups.
  const byFunder = new Map<string, string[]>();
  for (const a of candidates) {
    const f = funderOf(a)?.funder;
    if (linkable(f)) byFunder.set(f, [...(byFunder.get(f) ?? []), a]);
  }

  const out: InsiderCandidate[] = [];
  for (const a of candidates) {
    const f = funderOf(a);
    const reasons: string[] = [];
    const sigs: string[] = [];
    const sig = (s: string | null | undefined) => s && sigs.push(s);
    let group: InsiderGroup | null = null;

    if (a === i.creator) {
      group = 'insider';
      reasons.push('Deployed the token');
      sig(i.creationSignature);
    }
    if (i.creator && f?.funder === i.creator) {
      group = 'insider';
      reasons.push('First funded by the deployer');
      sig(f.sig);
    }
    if (creatorFunder && a === creatorFunder) {
      group = 'insider';
      reasons.push('Funded the deployer');
      sig(creatorFunding!.sig);
    }
    if (creatorFunder && a !== creatorFunder && a !== i.creator && f?.funder === creatorFunder) {
      group = 'insider';
      reasons.push(`Shares the deployer's first funder ${short(creatorFunder)}`);
      sig(f.sig);
      sig(creatorFunding!.sig);
    }
    if (!group && linkable(f?.funder)) {
      const peers = (byFunder.get(f!.funder) ?? []).filter((x) => x !== a);
      if (peers.length) {
        group = 'coordinated';
        reasons.push(`Shares first funder ${short(f!.funder)} with ${peers.length} other wallet${peers.length === 1 ? '' : 's'} here`);
        sig(f!.sig);
      } else if (candidates.has(f!.funder)) {
        group = 'coordinated';
        reasons.push(`First funded by ${short(f!.funder)}, another wallet here`);
        sig(f!.sig);
      }
    }
    if (!group && holderRows.get(a)?.clusterId) {
      group = 'coordinated';
      reasons.push(`Member of holder cluster ${holderRows.get(a)!.clusterId!.toUpperCase()}`);
    }
    const b = buyers.get(a);
    if (b) {
      const pct = b.pctSupply !== null ? `${Math.min(100, b.pctSupply).toFixed(2)}% of supply` : null;
      if (i.bundles?.creationSignature && b.signature === i.bundles.creationSignature) {
        // Tokens received in the transaction that created the mint are an allocation, not a market buy.
        group = 'insider';
        reasons.push(`Received ${pct ?? 'tokens'} in the token's creation transaction`);
      } else {
        reasons.push(`Bought ${pct ?? 'in the launch window'} in slot ${b.slot}`);
        if (!group) group = 'sniper';
      }
      sig(b.signature);
    }
    if (!group) continue;
    const h = holderRows.get(a);
    const estimate = b && b.pctSupply !== null && b.stillHeldPct !== null ? (b.pctSupply * b.stillHeldPct) / 100 : null;
    out.push({
      address: a,
      group,
      reasons,
      signatures: [...new Set(sigs)],
      funder: f?.funder ?? null,
      acquiredPct: b?.pctSupply != null ? Math.min(100, b.pctSupply) : null,
      knownPct: h?.pct ?? estimate,
    });
  }
  const rank: Record<InsiderGroup, number> = { insider: 0, coordinated: 1, sniper: 2 };
  return out.sort((x, y) => rank[x.group] - rank[y.group] || (y.acquiredPct ?? y.knownPct ?? 0) - (x.acquiredPct ?? x.knownPct ?? 0));
}

/** Pure: per-group sums. A group's current % is null only when no wallet in it has a known balance. */
export function groupTotals(wallets: InsiderWallet[]): Record<InsiderGroup, InsiderGroupTotals> {
  const sum = (xs: (number | null)[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null);
  const of = (g: InsiderGroup): InsiderGroupTotals => {
    const ws = wallets.filter((w) => w.group === g);
    return { wallets: ws.length, currentPct: sum(ws.map((w) => w.currentPct)), acquiredPct: sum(ws.map((w) => w.acquiredPct)), previousPct: sum(ws.map((w) => w.previousPct)) };
  };
  return { insider: of('insider'), coordinated: of('coordinated'), sniper: of('sniper') };
}

const cacheKey = (mint: string) => `engine:insiders:${mint}`;

export async function getInsiders(mint: string, deployer: DeployerSummary | null, bundles: BundlesResponse | null, holders: HoldersResponse | null): Promise<InsidersResponse> {
  const fp = `${deployer?.creator ?? ''}|${bundles?.asOf ?? 0}|${holders?.clustered ? holders.asOf : 0}`;
  const cached = await peek<{ fp: string; res: InsidersResponse }>(cacheKey(mint));
  if (cached && cached.fp === fp && Date.now() - cached.res.asOf < I.refreshSeconds * 1000) return cached.res;

  const notes: string[] = [];
  const creator = deployer?.creator ?? null;
  // Every wallet we might classify: launch buyers, top holders, the deployer and what it funded.
  const seed = new Set<string>([...(bundles?.groups ?? []).flatMap((g) => g.buyers.map((b) => b.wallet)), ...(holders?.holders ?? []).filter((h) => !h.excluded).map((h) => h.address)]);
  if (creator) seed.add(creator);
  const deployerFunded = creator ? (await db.select().from(schema.fundingEdges).where(eq(schema.fundingEdges.from, creator)).limit(200)).map((e) => ({ to: e.to, sig: e.sig })) : [];
  deployerFunded.forEach((d) => seed.add(d.to));
  const edges = seed.size ? await db.select().from(schema.fundingEdges).where(inArray(schema.fundingEdges.to, [...seed])) : [];
  const fundersOf = new Map<string, { funder: string; sig: string }>();
  for (const e of edges) if (!fundersOf.has(e.to)) fundersOf.set(e.to, { funder: e.from, sig: e.sig });
  if (creator && deployer?.funder && !fundersOf.has(creator)) fundersOf.set(creator, { funder: deployer.funder, sig: '' });

  // Only funders that would link two wallets need a hub check.
  const counts = new Map<string, number>();
  for (const { funder } of fundersOf.values()) counts.set(funder, (counts.get(funder) ?? 0) + 1);
  const creatorFunder = creator ? fundersOf.get(creator)?.funder : undefined;
  const toCheck = [...counts.entries()].filter(([f, n]) => n >= 2 || f === creatorFunder || seed.has(f)).map(([f]) => f);
  const hubs = new Set<string>();
  // Provider queues enforce rate limits, so these can be issued together.
  await Promise.all(
    toCheck.slice(0, 30).map(async (f) => {
      try {
        if ((await hubCheck(f)).hub) hubs.add(f);
      } catch (e) {
        notes.push(`Hub check for ${short(f)}: ${describeErr(e)}`);
      }
    }),
  );

  const cands = classifyInsiders({ creator, creationSignature: deployer?.creationSignature ?? null, fundersOf, deployerFunded, bundles, holders, hubs });

  // Live balances: insiders first, then coordinated, then the biggest snipers.
  let supply: number | null = null;
  try {
    supply = (await getTokenSupply(mint)).value.uiAmount;
  } catch (e) {
    notes.push(`Supply: ${describeErr(e)}`);
  }
  const live = new Map<string, number>();
  if (supply) {
    let failed = 0;
    await Promise.all(
      cands.slice(0, I.maxBalanceChecks).map(async (c) => {
        try {
          const held = (await getTokenAccountsByOwner(c.address, { mint })).value.reduce((s, a) => s + a.amount, 0);
          live.set(c.address, (held / supply!) * 100);
        } catch (e) {
          if (failed++ === 0) notes.push(`Balance checks: ${describeErr(e)}`);
        }
      }),
    );
    if (cands.length > I.maxBalanceChecks) notes.push(`Live balances checked for the first ${I.maxBalanceChecks} of ${cands.length} wallets; the rest use the last known figure.`);
  }

  const prev = (await db.select().from(schema.insiderSnapshots).where(eq(schema.insiderSnapshots.mint, mint)).orderBy(desc(schema.insiderSnapshots.ts)).limit(1))[0];
  const prevBalances: Record<string, number> = prev ? JSON.parse(prev.balancesJson) : {};
  const wallets: InsiderWallet[] = cands
    .map((c) => ({
      address: c.address,
      group: c.group,
      reasons: c.reasons,
      acquiredPct: c.acquiredPct,
      currentPct: live.get(c.address) ?? c.knownPct,
      previousPct: prevBalances[c.address] ?? null,
      funder: c.funder,
      signatures: c.signatures,
    }))
    // A deployer-funded wallet that never bought and holds nothing is just a wallet it once paid.
    .filter((w) => !(w.currentPct === 0 && w.acquiredPct === null && !w.reasons.includes('Deployed the token') && (w.previousPct ?? 0) === 0));
  const totals = groupTotals(wallets);

  const now = Date.now();
  if (live.size) {
    await db.insert(schema.insiderSnapshots).values({
      mint,
      ts: now,
      balancesJson: JSON.stringify(Object.fromEntries(live)),
      insiderPct: totals.insider.currentPct,
      coordinatedPct: totals.coordinated.currentPct,
    });
  }
  const hist = await db.select().from(schema.insiderSnapshots).where(eq(schema.insiderSnapshots.mint, mint)).orderBy(desc(schema.insiderSnapshots.ts)).limit(60);
  const res: InsidersResponse = {
    mint,
    creator,
    wallets,
    totals,
    history: hist.reverse().map((h) => ({ t: h.ts, insiderPct: h.insiderPct ?? 0, coordinatedPct: h.coordinatedPct ?? 0 })),
    previousAt: prev?.ts ?? null,
    inputs: { deployerKnown: !!creator, bundlesScanned: !!bundles, holdersClustered: !!holders?.clustered },
    degraded: notes.length > 0,
    notes,
    asOf: now,
  };
  await put(cacheKey(mint), 'derived', I.refreshSeconds, { fp, res });
  return res;
}
