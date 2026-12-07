import { describe, expect, it } from 'vitest';
import { classifyInput, gradeReport, THRESHOLDS, type HolderRow, type TokenDossier } from '@cliff/core';
import { A, initMint, pumpCreate, solTransfer, tb, tx } from './fixtures';
import { mintInitializations, solTransfers, tokenDeltas } from '../src/engines/solanaTx';
import { classifyOutcome } from '../src/engines/deployer';
import { findFirstFunding, siblingConfidence } from '../src/engines/funding';
import { clusterHolders } from '../src/engines/holders';
import { earlyBuys } from '../src/engines/bundles';
import { impactOf, realizedVol, summarizeLadder } from '../src/engines/execution';
import { computePerformance } from '../src/engines/smartMoney';
import { accountKind } from '../src/engines/resolver';
import { computeRisk } from '../src/engines/risk';
import { summarizeTx } from '../src/engines/tx';

describe('resolver', () => {
  it('classifies input shapes', () => {
    expect(classifyInput('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')).toBe('address');
    expect(classifyInput('bonk')).toBe('text');
    expect(classifyInput('z'.repeat(88))).toBe('text'); // decodes to 65 bytes, not a signature
    expect(classifyInput('5' + '1'.repeat(87))).toBe('signature'); // decodes to exactly 64 bytes
  });
  it('detects account kinds from jsonParsed accounts', () => {
    expect(accountKind(null)).toBe('empty');
    expect(accountKind({ owner: '11111111111111111111111111111111', lamports: 1, executable: false, data: ['', 'base64'] })).toBe('wallet');
    expect(accountKind({ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', lamports: 1, executable: false, data: { program: 'spl-token', parsed: { type: 'mint', info: {} } } })).toBe('token');
    expect(accountKind({ owner: 'BPFLoaderUpgradeab1e11111111111111111111111', lamports: 1, executable: true, data: ['', 'base64'] })).toBe('program');
  });
});

describe('launch detection', () => {
  it('finds initializeMint in CPI and labels pump.fun', () => {
    const t = tx({ sig: 's1', payer: A.deployer, ixs: [pumpCreate], inner: [initMint(A.mint1, A.curve)] });
    const m = mintInitializations(t);
    expect(m).toHaveLength(1);
    expect(m[0]!.mint).toBe(A.mint1);
    expect(m[0]!.platform).toBe('pump.fun');
  });
  it('labels a plain SPL mint', () => {
    const t = tx({ sig: 's2', payer: A.deployer, ixs: [initMint(A.mint2, A.deployer)] });
    expect(mintInitializations(t)[0]!.platform).toBe('SPL');
  });
});

describe('launch outcome classification', () => {
  const now = 1_800_000_000;
  it('unknown without price data', () => {
    expect(classifyOutcome({ createdAt: now - 1e6, hasPriceData: false, volume24hUsd: null, liquidityUsd: null, lastTradeAt: null, graduated: null }, now).outcome).toBe('unknown');
  });
  it('rugged when dead within the window', () => {
    expect(classifyOutcome({ createdAt: now - 10 * 3600, hasPriceData: true, volume24hUsd: 5, liquidityUsd: 20, lastTradeAt: null, graduated: null }, now).outcome).toBe('rugged');
    expect(classifyOutcome({ createdAt: now - 30 * 86400, hasPriceData: true, volume24hUsd: 5, liquidityUsd: 20, lastTradeAt: now - 30 * 86400 + 7200, graduated: null }, now).outcome).toBe('rugged');
  });
  it('dead when long-lived but inactive', () => {
    expect(classifyOutcome({ createdAt: now - 30 * 86400, hasPriceData: true, volume24hUsd: 5, liquidityUsd: 20, lastTradeAt: now - 10 * 86400, graduated: null }, now).outcome).toBe('dead');
  });
  it('unknown when volume is missing or the launch is too new', () => {
    // CoinGecko returns a price but null volume/reserve for very new tokens: never read that as $0.
    expect(classifyOutcome({ createdAt: now - 1200, hasPriceData: true, volume24hUsd: null, liquidityUsd: null, lastTradeAt: null, graduated: null }, now).outcome).toBe('unknown');
    const r = classifyOutcome({ createdAt: now - 1200, hasPriceData: true, volume24hUsd: 0, liquidityUsd: 0, lastTradeAt: null, graduated: null }, now);
    expect(r.outcome).toBe('unknown');
    expect(r.reason).toMatch(/Too new/);
  });
  it('dead when an un-graduated curve keeps reserve but has no volume', () => {
    const r = classifyOutcome({ createdAt: now - 60 * 86400, hasPriceData: true, volume24hUsd: 0, liquidityUsd: 5400, lastTradeAt: now - 50 * 86400, graduated: null }, now);
    expect(r.outcome).toBe('dead');
    expect(r.reason).toMatch(/never graduated/);
    // A graduated token with real liquidity but a quiet day is not dead.
    expect(classifyOutcome({ createdAt: now - 60 * 86400, hasPriceData: true, volume24hUsd: 0, liquidityUsd: 50_000, lastTradeAt: now - 86400, graduated: true }, now).outcome).toBe('graduated');
  });
  it('graduated and alive', () => {
    expect(classifyOutcome({ createdAt: now - 86400 * 5, hasPriceData: true, volume24hUsd: 50_000, liquidityUsd: 80_000, lastTradeAt: now, graduated: true }, now).outcome).toBe('graduated');
    expect(classifyOutcome({ createdAt: now - 86400 * 5, hasPriceData: true, volume24hUsd: 50_000, liquidityUsd: 80_000, lastTradeAt: now, graduated: false }, now).outcome).toBe('alive');
  });
});

describe('funding', () => {
  it('takes the earliest qualifying inbound SOL transfer', () => {
    const txs = [
      tx({ sig: 'dust', payer: A.funder, ixs: [solTransfer(A.funder, A.wallet, 1000)], time: 1 }),
      tx({ sig: 'out', payer: A.wallet, ixs: [solTransfer(A.wallet, A.funder, 5e9)], time: 2 }),
      tx({ sig: 'real', payer: A.funder, ixs: [solTransfer(A.funder, A.wallet, 2e9)], time: 3 }),
    ];
    const f = findFirstFunding(A.wallet, txs);
    expect(f?.signature).toBe('real');
    expect(f?.funder).toBe(A.funder);
    expect(solTransfers(txs[2]!)).toHaveLength(1);
  });
  it('sibling confidence rewards timing and amount similarity', () => {
    const w = THRESHOLDS.funding.siblingWindowHours * 3600;
    const close = siblingConfidence(60, w, 1e9, 1e9);
    const far = siblingConfidence(w * 0.9, w, 1e9, 5e9);
    expect(close).toBeGreaterThan(far);
    expect(close).toBeLessThanOrEqual(0.95);
    expect(far).toBeGreaterThanOrEqual(0.4);
  });
});

describe('holder clustering', () => {
  const row = (address: string, pct: number, funder: string | null, excluded: HolderRow['excluded'] = null): HolderRow => ({ rank: 0, address, label: null, amount: null, pct, valueUsd: null, excluded, clusterId: null, labels: [], funder, fundingSig: funder ? 'sig' : null });
  it('merges shared funders and raises effective concentration', () => {
    const rows = [row('a', 10, 'F'), row('b', 9, 'F'), row('c', 8, 'G'), row('pool', 40, null, 'pool'), ...Array.from({ length: 10 }, (_, i) => row(`x${i}`, 1, null))];
    const r = clusterHolders(rows);
    expect(r.clusters).toHaveLength(1);
    expect(r.clusters[0]!.members.sort()).toEqual(['a', 'b']);
    expect(r.rawTop10Pct).toBeCloseTo(10 + 9 + 8 + 7);
    expect(r.effectiveTop10Pct).toBeGreaterThan(r.rawTop10Pct);
  });
  it('links a holder funded by another holder', () => {
    const r = clusterHolders([row('a', 5, null), row('b', 5, 'a')]);
    expect(r.clusters).toHaveLength(1);
  });
});

describe('bundle detection', () => {
  it('counts only signer acquisitions in the launch window', () => {
    const create = tx({ sig: 'c', payer: A.deployer, slot: 10, ixs: [pumpCreate], post: [tb(A.curve, A.mint1, 1_000_000_000)] });
    const b1 = tx({ sig: 'b1', payer: A.buyer1, slot: 10, pre: [], post: [tb(A.buyer1, A.mint1, 1000)] });
    const b2 = tx({ sig: 'b2', payer: A.buyer2, slot: 11, pre: [], post: [tb(A.buyer2, A.mint1, 500)] });
    const late = tx({ sig: 'l', payer: A.wallet, slot: 50, pre: [], post: [tb(A.wallet, A.mint1, 10)] });
    const r = earlyBuys(A.mint1, [create, b1, b2, late]);
    expect(r.firstSlot).toBe(10);
    expect(r.buys.map((b) => b.wallet).sort()).toEqual([A.buyer1, A.buyer2].sort());
    expect(tokenDeltas(b1)[0]!.delta).toBe(1000);
  });
});

describe('execution', () => {
  it('reads v2 priceImpact and falls back to deprecated field', () => {
    expect(impactOf({ priceImpact: -0.42 })).toBeCloseTo(0.42);
    expect(impactOf({ priceImpactPct: '0.031' })).toBeCloseTo(3.1);
    expect(impactOf({})).toBeNull();
  });
  it('summarizes ladder and asymmetry', () => {
    const s = summarizeLadder([
      { sizeUsd: 1000, buyImpactPct: 0.5, sellImpactPct: 0.8, buyRoute: [], sellRoute: [], buyHops: 1, sellHops: 1 },
      { sizeUsd: 10000, buyImpactPct: 4.2, sellImpactPct: 9.8, buyRoute: [], sellRoute: [], buyHops: 1, sellHops: 1 },
    ]);
    expect(s.maxSizeUnder1Pct).toBe(1000);
    expect(s.maxSizeUnder5Pct).toBe(1000);
    expect(s.exitAsymmetry).toBeCloseTo(9.8 / 4.2);
    expect(s.summary).toContain('exit liquidity is thin');
  });
  it('computes realized volatility', () => {
    const flat = Array.from({ length: 48 }, () => 1);
    expect(realizedVol(flat)).toBe(0);
    expect(realizedVol([1, 2])).toBeNull();
  });
});

describe('smart money', () => {
  it('requires sample size, win rate and pnl', () => {
    const obs = (pnls: number[]) => pnls.map((p) => ({ realizedPnlUsd: p, observedAt: 1 }));
    expect(computePerformance('a', obs([5000, 5000, 3000, -100, 2000])).isSmartMoney).toBe(true);
    expect(computePerformance('a', obs([50000, 50000])).isSmartMoney).toBe(false);
    expect(computePerformance('a', obs([5000, -5000, -10, -10, 30000])).isSmartMoney).toBe(false);
  });
});

describe('risk models', () => {
  const base: TokenDossier = {
    mint: A.mint1, name: 'T', symbol: 'T', decimals: 6, imageUrl: null, assetClass: 'crypto', assetClassReason: '', coingeckoCoinId: null,
    priceUsd: 1, priceChange24hPct: 0, fdvUsd: 1e6, marketCapUsd: 1e6, volume24hUsd: 1e4, liquidityUsd: 500, totalSupply: 1e6, createdAt: null,
    gt: { score: 50, details: null, verified: false, categories: [] }, socials: { websites: [], twitter: null, telegram: null, discord: null }, description: null,
    security: { mintAuthority: A.deployer, freezeAuthority: null, mintAuthorityActive: true, freezeAuthorityActive: false, isHoneypot: false, tokenProgram: 'spl', extensions: [], source: 'test' },
    holders: { count: 100, distribution: { top_10: 62, '11_20': 10, '21_40': 8, rest: 20 }, lastUpdated: null },
    developerAddress: null, developerHoldingPct: null, launchpad: null, pools: [], primaryPool: null, asOf: 0,
  };
  it('flags active mint authority HIGH for crypto and every grade decomposes into findings', () => {
    const r = computeRisk({ dossier: base, holders: null, deployer: null, bundles: null, execution: null, traders: null, aggregatedPriceUsd: null });
    const contract = r.categories.find((c) => c.category === 'contract')!;
    expect(contract.level).toBe('high');
    expect(contract.findingIds.length).toBeGreaterThan(0);
    expect(r.categories.find((c) => c.category === 'liquidity')!.level).toBe('critical');
    for (const c of r.categories) if (c.analyzed && c.level !== 'low') expect(c.findingIds.length).toBeGreaterThan(0);
    expect(r.categories.find((c) => c.category === 'execution')!.level).toBe('unknown');
  });
  it('treats authorities as informational for tokenized assets', () => {
    const r = computeRisk({ dossier: { ...base, assetClass: 'tokenized_asset', gt: { ...base.gt, verified: true } }, holders: null, deployer: null, bundles: null, execution: null, traders: null, aggregatedPriceUsd: 1.05 });
    const issuer = r.categories.find((c) => c.category === 'issuer')!;
    expect(['low', 'unknown']).toContain(issuer.level);
    expect(r.categories.find((c) => c.category === 'price_integrity')!.level).not.toBe('unknown');
  });
  it('grades unknown with no analyzed categories', () => {
    expect(gradeReport('crypto', [], {}).overall).toBe('unknown');
  });
});

describe('tx summary', () => {
  it('describes a SOL transfer', () => {
    const t = tx({ sig: 'x', payer: A.funder, ixs: [solTransfer(A.funder, A.wallet, 1.5e9)] });
    expect(summarizeTx(t, new Map())).toContain('sent 1.5000 SOL');
  });
});
