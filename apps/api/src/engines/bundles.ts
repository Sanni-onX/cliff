import { THRESHOLDS, type BundleBuyer, type BundleGroup, type BundlesResponse } from '@cliff/core';
import { historyFull, type FullTx } from '../providers/helius';
import { getTokenAccountsByOwner, getTokenSupply } from '../providers/rpc';
import { peek, put, TTL } from '../cache';
import type { JobCtx } from '../jobs';
import { firstFunding } from './funding';
import { sigOf, tokenDeltas } from './solanaTx';
import { describeErr } from './util';

const B = THRESHOLDS.bundles;

export interface EarlyBuy {
  wallet: string;
  slot: number;
  timestamp: number | null;
  signature: string;
  amount: number;
}

/**
 * Pure: launch-window acquisitions. A buyer must be a signer of the tx in which its balance of
 * the mint increased — this excludes bonding-curve / pool PDAs receiving the initial mint.
 */
export function earlyBuys(mint: string, txs: FullTx[], windowSlots = B.launchWindowSlots): { buys: EarlyBuy[]; firstSlot: number | null } {
  const all: EarlyBuy[] = [];
  for (const tx of txs) {
    const signers = new Set(tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey));
    for (const d of tokenDeltas(tx)) {
      if (d.mint !== mint || d.delta <= 0 || !signers.has(d.owner)) continue;
      all.push({ wallet: d.owner, slot: tx.slot, timestamp: tx.blockTime ?? null, signature: sigOf(tx), amount: d.delta });
    }
  }
  if (all.length === 0) return { buys: [], firstSlot: null };
  const firstSlot = Math.min(...all.map((b) => b.slot));
  return { buys: all.filter((b) => b.slot <= firstSlot + windowSlots), firstSlot };
}

// v2 adds block times to buys (for the timeline).
const key = (mint: string) => `engine:bundles:v2:${mint}`;
export const cachedBundles = (mint: string) => peek<BundlesResponse>(key(mint));

export async function runBundleDetection(mint: string, ctx: JobCtx): Promise<BundlesResponse> {
  const notes: string[] = [];
  const txs: FullTx[] = [];
  let token: string | null = null;
  for (let p = 0; p * 100 < B.earlyTxScanLimit; p++) {
    ctx.progress(`Reading the mint's earliest transactions · page ${p + 1}`, 5 + p * 15);
    const page = await historyFull(mint, { sortOrder: 'asc', limit: 100, paginationToken: token });
    txs.push(...page.data);
    if (!page.paginationToken) break;
    token = page.paginationToken;
  }
  const creation = txs[0];
  const { buys, firstSlot } = earlyBuys(mint, txs);
  let supply: number | null = null;
  try {
    supply = (await getTokenSupply(mint)).value.uiAmount;
  } catch (e) {
    notes.push(`Supply: ${describeErr(e)}`);
  }
  // aggregate per wallet
  const perWallet = new Map<string, EarlyBuy>();
  for (const b of buys) {
    const e = perWallet.get(b.wallet);
    if (e) e.amount += b.amount;
    else perWallet.set(b.wallet, { ...b });
  }
  const buyers: BundleBuyer[] = [];
  let i = 0;
  const list = [...perWallet.values()].sort((a, b) => b.amount - a.amount).slice(0, 25);
  for (const b of list) {
    i++;
    ctx.progress(`Checking launch buyer ${i}/${list.length} (funding, current balance)`, 50 + (i / list.length) * 45);
    let held: number | null = null;
    try {
      held = (await getTokenAccountsByOwner(b.wallet, { mint })).value.reduce((s, a) => s + a.amount, 0);
    } catch (e) {
      if (i === 1) notes.push(`Current balances: ${describeErr(e)}`);
    }
    let funder: string | null = null;
    try {
      funder = (await firstFunding(b.wallet))?.funder ?? null;
    } catch (e) {
      if (i === 1) notes.push(`Buyer funding: ${describeErr(e)}`);
    }
    buyers.push({
      wallet: b.wallet,
      slot: b.slot,
      timestamp: b.timestamp ?? null,
      signature: b.signature,
      amount: b.amount,
      pctSupply: supply ? (b.amount / supply) * 100 : null,
      stillHeldPct: held !== null && b.amount > 0 ? Math.min(100, (held / b.amount) * 100) : null,
      funder,
    });
  }
  const bySlot = new Map<number, BundleBuyer[]>();
  for (const b of buyers) bySlot.set(b.slot, [...(bySlot.get(b.slot) ?? []), b]);
  const groups: BundleGroup[] = [...bySlot.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([slot, bs], idx) => {
      const funders = bs.map((b) => b.funder).filter(Boolean);
      const shared = funders.length >= 2 && new Set(funders).size < funders.length ? funders.find((f, j) => funders.indexOf(f) !== j) ?? null : null;
      const pct = supply ? bs.reduce((s, b) => s + (b.pctSupply ?? 0), 0) : null;
      const heldAmt = bs.reduce((s, b) => s + (b.stillHeldPct !== null ? (b.stillHeldPct / 100) * b.amount : 0), 0);
      const amt = bs.reduce((s, b) => s + b.amount, 0);
      return { id: `b${idx + 1}`, slot, buyers: bs, pctSupply: pct, stillHeldPct: amt > 0 ? (heldAmt / amt) * 100 : null, sharedFunder: shared };
    });
  const totalPct = supply ? buyers.reduce((s, b) => s + (b.pctSupply ?? 0), 0) : null;
  const totalAmt = buyers.reduce((s, b) => s + b.amount, 0);
  const heldAmt = buyers.reduce((s, b) => s + (b.stillHeldPct !== null ? (b.stillHeldPct / 100) * b.amount : 0), 0);
  const res: BundlesResponse = {
    mint,
    creationSlot: creation?.slot ?? null,
    creationSignature: creation ? sigOf(creation) : null,
    firstBuySlot: firstSlot,
    groups,
    launchWindowSupplyPct: totalPct,
    launchWindowStillHeldPct: totalAmt > 0 ? (heldAmt / totalAmt) * 100 : null,
    txsScanned: txs.length,
    degraded: notes.length > 0,
    notes,
    asOf: Date.now(),
  };
  await put(key(mint), 'derived', TTL.ENGINE, res);
  return res;
}
