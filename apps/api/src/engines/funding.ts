import { eq } from 'drizzle-orm';
import { seedLabelFor, THRESHOLDS, type Evidence, type FundingHop } from '@cliff/core';
import { db, schema } from '../db';
import { cached, TTL } from '../cache';
import { historyFull, historySignatures, type FullTx } from '../providers/helius';
import type { JobCtx } from '../jobs';
import { sigOf, solTransfers } from './solanaTx';

const F = THRESHOLDS.funding;
const MIN_LAMPORTS = F.minFundingSol * 1e9;

/** Pure: earliest qualifying inbound SOL transfer in an oldest-first tx list. */
export function findFirstFunding(wallet: string, txs: FullTx[], minLamports = MIN_LAMPORTS) {
  for (const tx of txs) {
    for (const t of solTransfers(tx)) {
      if (t.destination === wallet && t.source !== wallet && t.lamports >= minLamports) {
        return { funder: t.source, signature: sigOf(tx), lamports: t.lamports, slot: tx.slot, timestamp: tx.blockTime ?? null };
      }
    }
  }
  return null;
}

export interface FirstFunding {
  funder: string;
  signature: string;
  lamports: number;
  slot: number;
  timestamp: number | null;
}

/** First funding of a wallet — immutable once found, so cached permanently. */
export async function firstFunding(wallet: string): Promise<FirstFunding | null> {
  const existing = await db.select().from(schema.fundingEdges).where(eq(schema.fundingEdges.to, wallet)).limit(1);
  const e = existing[0];
  if (e) return { funder: e.from, signature: e.sig, lamports: e.amountLamports ?? 0, slot: e.slot ?? 0, timestamp: e.ts };
  let token: string | null = null;
  for (let page = 0; page < 3; page++) {
    const p = await historyFull(wallet, { sortOrder: 'asc', limit: 100, paginationToken: token });
    const hit = findFirstFunding(wallet, p.data);
    if (hit) {
      await db
        .insert(schema.fundingEdges)
        .values({ from: hit.funder, to: wallet, sig: hit.signature, amountLamports: hit.lamports, ts: hit.timestamp, slot: hit.slot })
        .onConflictDoNothing();
      return hit;
    }
    if (!p.paginationToken) break;
    token = p.paginationToken;
  }
  return null;
}

/** Hub = seeded CEX/hub, or ≥ threshold signatures in one recent page. */
export async function hubCheck(address: string): Promise<{ hub: boolean; reason: 'cex' | 'hub' | 'program' | null; label: string | null }> {
  const seed = seedLabelFor(address);
  if (seed) return { hub: true, reason: seed.kind === 'cex' ? 'cex' : seed.kind === 'hub' ? 'hub' : 'program', label: seed.name };
  const r = await cached(`engine:hub:${address}`, 'helius', TTL.TOKEN_INFO, async () => {
    const p = await historySignatures(address, { sortOrder: 'desc', limit: 1000 });
    return p.data.length >= F.hubSignatureThreshold;
  });
  return { hub: r.value, reason: r.value ? 'hub' : null, label: r.value ? 'High-activity hub' : null };
}

export async function traceFunding(wallet: string, hops: number, ctx?: JobCtx): Promise<FundingHop[]> {
  const max = Math.max(1, Math.min(F.maxHops, hops));
  const out: FundingHop[] = [];
  let cur = wallet;
  const seen = new Set<string>([wallet]);
  for (let i = 0; i < max; i++) {
    ctx?.progress(`Tracing funding · hop ${i + 1} of ${max} · ${cur.slice(0, 4)}…`, (i / max) * 95);
    const f = await firstFunding(cur);
    if (!f) {
      out.push({ wallet: cur, funder: null, signature: null, amountSol: null, timestamp: null, stopReason: 'no_funding_found' });
      break;
    }
    const hc = await hubCheck(f.funder);
    const hop: FundingHop = { wallet: cur, funder: f.funder, signature: f.signature, amountSol: f.lamports / 1e9, timestamp: f.timestamp, funderLabel: hc.label };
    if (hc.hub) {
      hop.stopReason = hc.reason ?? 'hub';
      out.push(hop);
      break;
    }
    if (seen.has(f.funder)) {
      out.push(hop);
      break;
    }
    if (i === max - 1) hop.stopReason = 'hop_limit';
    out.push(hop);
    seen.add(f.funder);
    cur = f.funder;
  }
  return out;
}

export interface Sibling {
  wallet: string;
  funder: string;
  signature: string;
  amountSol: number;
  timestamp: number | null;
  confidence: number;
  evidence: Evidence;
}

/** Pure confidence: 0.4 base + 0.3 timing + 0.3 amount similarity, capped at 0.95. */
export function siblingConfidence(dtS: number, windowS: number, a: number, b: number): number {
  const timing = Math.max(0, 1 - Math.abs(dtS) / windowS);
  const amount = a > 0 && b > 0 ? Math.min(a, b) / Math.max(a, b) : 0;
  return Math.min(0.95, 0.4 + 0.3 * timing + 0.3 * amount);
}

export async function findSiblings(wallet: string, ctx?: JobCtx): Promise<{ funding: FirstFunding | null; siblings: Sibling[]; funderIsHub: boolean }> {
  ctx?.progress('Finding first funder', 10);
  const f = await firstFunding(wallet);
  if (!f) return { funding: null, siblings: [], funderIsHub: false };
  const hc = await hubCheck(f.funder);
  if (hc.hub) return { funding: f, siblings: [], funderIsHub: true };
  const windowS = F.siblingWindowHours * 3600;
  const ts = f.timestamp ?? 0;
  ctx?.progress('Reading funder transfers in the funding window', 40);
  const p = await historyFull(f.funder, { sortOrder: 'asc', limit: 100, blockTime: { gte: ts - windowS, lte: ts + windowS } });
  const seen = new Map<string, Sibling>();
  for (const tx of p.data) {
    for (const t of solTransfers(tx)) {
      if (t.source !== f.funder || t.destination === wallet || t.destination === f.funder || t.lamports < MIN_LAMPORTS) continue;
      if (seen.has(t.destination)) continue;
      const dt = (tx.blockTime ?? ts) - ts;
      const conf = siblingConfidence(dt, windowS, t.lamports, f.lamports);
      seen.set(t.destination, {
        wallet: t.destination,
        funder: f.funder,
        signature: sigOf(tx),
        amountSol: t.lamports / 1e9,
        timestamp: tx.blockTime ?? null,
        confidence: conf,
        evidence: {
          signatures: [sigOf(tx), f.signature],
          timestamp: tx.blockTime ?? undefined,
          amount: { value: t.lamports / 1e9, unit: 'SOL' },
          source: 'derived',
          confidence: conf,
          explanation: `Funded by the same wallet ${Math.round(Math.abs(dt) / 60)} min ${dt >= 0 ? 'after' : 'before'} the subject (${(t.lamports / 1e9).toFixed(3)} vs ${(f.lamports / 1e9).toFixed(3)} SOL)`,
        },
      });
    }
  }
  const siblings = [...seen.values()].sort((a, b) => b.confidence - a.confidence).slice(0, F.siblingMaxCandidates);
  return { funding: f, siblings, funderIsHub: false };
}
