import { describe, expect, it } from 'vitest';
import { gradeReport, type BundlesResponse, type HolderRow, type HoldersResponse, type InsiderWallet, type InsidersResponse, type TokenDossier } from '@cliff/core';
import { A } from './fixtures';
import { classifyInsiders, groupTotals } from '../src/engines/insiders';
import { computeVerdict } from '../src/engines/verdict';
import { aggregateFlow, smartTradesFrom } from '../src/engines/smartFlow';
import { detectWash, washSeverity } from '../src/engines/wash';
import { classifyOutcome } from '../src/engines/deployer';
import type { TradeCg } from '../src/providers/coingecko';

const HUB = 'Hub1111111111111111111111111111111111111111';
const H1 = 'HoLder111111111111111111111111111111111111';
const H2 = 'HoLder222222222222222222222222222222222222';

const buyer = (wallet: string, pct: number, held: number, funder: string | null) => ({ wallet, slot: 100, signature: `sig-${wallet.slice(0, 6)}`, amount: pct * 1e4, pctSupply: pct, stillHeldPct: held, funder });
const bundles: BundlesResponse = {
  mint: A.mint1,
  creationSlot: 99,
  creationSignature: 'create-sig',
  firstBuySlot: 100,
  groups: [{ id: 'b1', slot: 100, buyers: [buyer(A.buyer1, 8, 100, A.deployer), buyer(A.buyer2, 3, 50, A.sib1), buyer(A.sib2, 2, 0, null)], pctSupply: 13, stillHeldPct: 70, sharedFunder: null }],
  launchWindowSupplyPct: 13,
  launchWindowStillHeldPct: 70,
  txsScanned: 50,
  asOf: 1,
};
const row = (address: string, pct: number, funder: string | null): HolderRow => ({ rank: 1, address, label: null, amount: null, pct, valueUsd: null, excluded: null, clusterId: null, labels: [], funder, fundingSig: funder ? `fund-${address.slice(0, 6)}` : null });
const holders: HoldersResponse = {
  mint: A.mint1,
  holders: [row(A.wallet, 4, A.sib1), row(H1, 2, HUB), row(H2, 2, HUB)],
  rawTop10Pct: 40,
  effectiveTop10Pct: 44,
  clusters: [],
  clustered: true,
  asOf: 1,
};

describe('insider classification', () => {
  const cands = classifyInsiders({
    creator: A.deployer,
    creationSignature: 'create-sig',
    fundersOf: new Map([[A.deployer, { funder: A.funder, sig: 'dep-fund' }]]),
    deployerFunded: [],
    bundles,
    holders,
    hubs: new Set([HUB]),
  });
  const g = (a: string) => cands.find((c) => c.address === a)?.group;

  it('links the deployer, its funder and wallets it funded as insiders', () => {
    expect(g(A.deployer)).toBe('insider');
    expect(g(A.funder)).toBe('insider');
    expect(g(A.buyer1)).toBe('insider');
    expect(cands.find((c) => c.address === A.buyer1)!.signatures).toContain('sig-Buyer1');
  });
  it('groups wallets sharing a non-hub funder as coordinated', () => {
    expect(g(A.buyer2)).toBe('coordinated');
    expect(g(A.wallet)).toBe('coordinated');
  });
  it('never links wallets through an exchange or hub funder', () => {
    expect(g(H1)).toBeUndefined();
    expect(g(H2)).toBeUndefined();
  });
  it('keeps unlinked launch buyers as snipers with the launch estimate', () => {
    expect(g(A.sib2)).toBe('sniper');
    expect(cands.find((c) => c.address === A.sib2)!.knownPct).toBe(0);
  });
  it('sums group totals and keeps unknown as null', () => {
    const w = (address: string, group: InsiderWallet['group'], currentPct: number | null): InsiderWallet => ({ address, group, reasons: [], acquiredPct: null, currentPct, previousPct: null, funder: null, signatures: [] });
    const t = groupTotals([w('a', 'insider', 5), w('b', 'insider', null), w('c', 'coordinated', null)]);
    expect(t.insider.currentPct).toBe(5);
    expect(t.coordinated.currentPct).toBeNull();
    expect(t.sniper.wallets).toBe(0);
  });
});

describe('verdict', () => {
  const dossier = { mint: A.mint1, assetClass: 'crypto', fdvUsd: 1e6, marketCapUsd: 1e6, liquidityUsd: 20_000 } as unknown as TokenDossier;
  const risk = { ...gradeReport('crypto', [], { distribution: { analyzed: true } }), computedAt: 0 };
  const iw = (address: string, group: InsiderWallet['group'], acquiredPct: number | null, currentPct: number, previousPct: number | null = null): InsiderWallet => ({ address, group, reasons: [], acquiredPct, currentPct, previousPct, funder: null, signatures: [`s-${address.slice(0, 5)}`] });
  const insiders = (wallets: InsiderWallet[], previousAt: number | null = null): InsidersResponse => ({ mint: A.mint1, creator: A.deployer, wallets, totals: groupTotals(wallets), history: [], previousAt, inputs: { deployerKnown: true, bundlesScanned: true, holdersClustered: true }, asOf: 0 });

  it('ranks deployer-linked holdings and self-buying first, with evidence', () => {
    const v = computeVerdict({ dossier, risk, insiders: insiders([iw(A.deployer, 'insider', null, 3), iw(A.buyer1, 'insider', 8, 19)]), deployer: null, bundles, holders, smart: null, holderTrend: null, now: 1e12 });
    expect(v.points[0]!.severity).toBe('critical');
    expect(v.points.some((p) => p.ruleId === 'label.insider' && p.signatures.includes('s-Buyer'))).toBe(true);
    // 22% of a $1M token is $220k against $20k liquidity.
    expect(v.points.some((p) => p.text.includes('× the'))).toBe(true);
    expect(v.headline).toMatch(/deployer-linked/);
  });
  it('reports linked buyers exiting and recent selling between checks', () => {
    const v = computeVerdict({ dossier, risk, insiders: insiders([iw(A.buyer1, 'insider', 10, 2, 6)], 1e12 - 3600_000), deployer: null, bundles, holders, smart: null, holderTrend: null, now: 1e12 });
    expect(v.points.some((p) => p.short.includes('sold 80%'))).toBe(true);
    expect(v.points.some((p) => p.text.includes('In the last 1 h') && p.text.includes('reduced'))).toBe(true);
  });
  it('lists what was not covered instead of calling it clean', () => {
    const v = computeVerdict({ dossier, risk, insiders: null, deployer: null, bundles: null, holders: null, smart: null, holderTrend: { from: 1000, to: 700 }, now: 1e12 });
    expect(v.gaps).toContain('Launch-window buyers not scanned');
    expect(v.points.find((p) => p.ruleId === 'holders.trend')!.severity).toBe('high');
  });
});

describe('wash trading', () => {
  const tr = (wallet: string, kind: 'buy' | 'sell', usd: number, i: number): TradeCg =>
    ({ attributes: { tx_hash: `w${i}`, tx_from_address: wallet, block_timestamp: new Date(1e12 + i * 60_000).toISOString(), kind, volume_in_usd: usd, to_token_address: kind === 'buy' ? A.mint1 : 'SOL', from_token_address: kind === 'buy' ? 'SOL' : A.mint1, from_token_amount: null, to_token_amount: null, price_from_in_usd: null, price_to_in_usd: null } }) as TradeCg;
  it('counts flat round-trippers and ignores one-sided traders', () => {
    const trades: TradeCg[] = [];
    let i = 0;
    // Two wash wallets: buy and sell $500 back and forth, 10 times each side.
    for (const w of [A.buyer1, A.buyer2]) for (let k = 0; k < 10; k++) trades.push(tr(w, 'buy', 500, i++), tr(w, 'sell', 490, i++));
    // Ten real buyers who keep their tokens.
    for (let k = 0; k < 10; k++) trades.push(tr(`Real${k}111111111111111111111111111111111111`, 'buy', 400, i++));
    const r = detectWash('P', A.mint1, trades);
    expect(r.enoughData).toBe(true);
    expect(r.wallets.map((w) => w.address).sort()).toEqual([A.buyer1, A.buyer2].sort());
    expect(r.washSharePct!).toBeGreaterThan(70);
    expect(washSeverity(r.washSharePct)).toBe('high');
  });
  it('does not judge a thin sample', () => {
    expect(detectWash('P', A.mint1, [tr(A.buyer1, 'buy', 100, 0), tr(A.buyer1, 'sell', 100, 1)]).enoughData).toBe(false);
  });
});

describe('rug rule from creator sells', () => {
  const now = 1_800_000_000;
  const dead = { createdAt: now - 30 * 86400, hasPriceData: true, volume24hUsd: 5, liquidityUsd: 20, lastTradeAt: now - 29 * 86400, graduated: false };
  it('calls a dead launch rugged when the creator dumped its tokens', () => {
    const r = classifyOutcome({ ...dead, creatorFlow: { received: 1000, sent: 900, firstSentAt: dead.createdAt + 1800 } }, now);
    expect(r.outcome).toBe('rugged');
    expect(r.reason).toMatch(/90%.*30 min after launch/);
  });
  it('keeps a dead launch dead when the creator held on', () => {
    expect(classifyOutcome({ ...dead, creatorFlow: { received: 1000, sent: 100, firstSentAt: null } }, now).outcome).toBe('dead');
  });
  it('marks the fast-death fallback as approximate', () => {
    expect(classifyOutcome({ ...dead, creatorFlow: null }, now).reason).toMatch(/Approximate/);
  });
});

describe('smart-money flow', () => {
  const t = (wallet: string, kind: 'buy' | 'sell', usd: number, hash: string): TradeCg =>
    ({ attributes: { tx_hash: hash, tx_from_address: wallet, block_timestamp: '2026-12-01T00:00:00Z', kind, volume_in_usd: usd, to_token_address: kind === 'buy' ? A.mint1 : 'SOL', from_token_address: kind === 'buy' ? 'SOL' : A.mint1, from_token_amount: null, to_token_amount: null, price_from_in_usd: null, price_to_in_usd: null } }) as TradeCg;
  it('keeps only smart wallets and reads the trade side from the base token', () => {
    const trades = smartTradesFrom({ pool: 'P', mint: A.mint1, symbol: 'T' }, [t(A.buyer1, 'buy', 100, 'h1'), t(A.buyer2, 'buy', 50, 'h2'), t(A.wallet, 'sell', 30, 'h3'), t('nobody', 'buy', 999, 'h4')], new Set([A.buyer1, A.buyer2, A.wallet]));
    expect(trades.map((x) => x.kind)).toEqual(['buy', 'buy', 'sell']);
    const [row] = aggregateFlow(trades);
    expect(row).toMatchObject({ buyers: 2, sellers: 1, buyUsd: 150, sellUsd: 30, netUsd: 120 });
  });
});
