import { THRESHOLDS, toNum, type WashReport, type WashWallet } from '@cliff/core';
import type { TradeCg } from '../providers/coingecko';

const W = THRESHOLDS.wash;

/**
 * Pure: look for volume that does not change who owns the token.
 *
 * A wallet that buys and sells roughly the same dollar amount inside the
 * sample adds volume in both directions but ends where it started. Real
 * traders usually end up net long or net short. The share of sample
 * volume coming from these flat round-trippers is the wash estimate.
 */
export function detectWash(pool: string, mint: string, trades: TradeCg[]): WashReport {
  const by = new Map<string, WashWallet>();
  let total = 0;
  let first = Infinity;
  let last = 0;
  for (const t of trades) {
    const a = t.attributes;
    const w = a.tx_from_address;
    const usd = toNum(a.volume_in_usd) ?? 0;
    const ts = Date.parse(a.block_timestamp);
    if (!w || !(usd > 0) || !Number.isFinite(ts)) continue;
    const kind = a.to_token_address === mint ? 'buy' : a.from_token_address === mint ? 'sell' : a.kind === 'buy' || a.kind === 'sell' ? a.kind : null;
    if (!kind) continue;
    total += usd;
    first = Math.min(first, ts);
    last = Math.max(last, ts);
    const r = by.get(w) ?? { address: w, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, signatures: [] };
    if (kind === 'buy') (r.buys++, (r.buyUsd += usd));
    else (r.sells++, (r.sellUsd += usd));
    if (r.signatures.length < 6) r.signatures.push(a.tx_hash);
    by.set(w, r);
  }
  const wallets = [...by.values()];
  const tradesCounted = wallets.reduce((s, w) => s + w.buys + w.sells, 0);
  const flat = wallets.filter((w) => {
    const gross = w.buyUsd + w.sellUsd;
    if (!w.buys || !w.sells || Math.min(w.buyUsd, w.sellUsd) < W.minLegUsd) return false;
    return Math.abs(w.buyUsd - w.sellUsd) / Math.max(w.buyUsd, w.sellUsd) <= W.flatTolerance && gross > 0;
  });
  const washUsd = flat.reduce((s, w) => s + w.buyUsd + w.sellUsd, 0);
  const sortedGross = wallets.map((w) => w.buyUsd + w.sellUsd).sort((a, b) => b - a);
  const top3Usd = sortedGross.slice(0, 3).reduce((s, x) => s + x, 0);
  return {
    mint,
    pool,
    tradesSampled: tradesCounted,
    uniqueWallets: wallets.length,
    sampleVolumeUsd: total,
    windowMinutes: Number.isFinite(first) ? Math.max(1, Math.round((last - first) / 60_000)) : 0,
    washVolumeUsd: washUsd,
    washSharePct: total > 0 ? (washUsd / total) * 100 : null,
    top3SharePct: total > 0 ? (top3Usd / total) * 100 : null,
    wallets: flat.sort((a, b) => b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd)).slice(0, 10),
    enoughData: tradesCounted >= W.minTrades && total >= W.minSampleUsd,
  };
}

export function washSeverity(sharePct: number | null): 'high' | 'medium' | 'low' | null {
  if (sharePct === null) return null;
  if (sharePct >= W.highPct) return 'high';
  if (sharePct >= W.mediumPct) return 'medium';
  if (sharePct >= W.lowPct) return 'low';
  return null;
}
