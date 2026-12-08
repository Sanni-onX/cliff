import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { FullTx } from '../providers/helius';
import { getSignaturesForAddress, getTransaction } from '../providers/rpc';
import { db, schema } from '../db';
import { log } from '../log';
import { tokenDeltas } from './solanaTx';

/**
 * Relayers pay the fee for other people's trades (gasless swaps, trading bots).
 * CoinGecko attributes trades to the fee payer, so a relayer can look like one
 * trader with millions in profit across dozens of tokens. A wallet is a relayer
 * when, in most of its recent transactions, it pays the fee while another
 * signer's token balances move and its own do not.
 */
const SAMPLE = 6;
const MIN_SAMPLED = 4;
const RELAYED_SHARE = 0.6;
const RECHECK_DAYS = 7;

/** Pure: is this transaction one where `address` only paid the fee for someone else's trade? */
export function isRelayed(tx: FullTx, address: string): boolean {
  const keys = tx.transaction.message.accountKeys;
  if (keys[0]?.pubkey !== address) return false;
  const deltas = tokenDeltas(tx);
  if (deltas.some((d) => d.owner === address)) return false;
  const otherSigners = new Set(keys.filter((k) => k.signer && k.pubkey !== address).map((k) => k.pubkey));
  return deltas.some((d) => otherSigners.has(d.owner));
}

export async function checkRelayer(address: string): Promise<{ relayer: boolean; sampled: number; relayed: string[] }> {
  const sigs = (await getSignaturesForAddress(address, 20)).value.filter((s) => !s.err).slice(0, SAMPLE);
  const relayed: string[] = [];
  let sampled = 0;
  for (const s of sigs) {
    const tx = (await getTransaction(s.signature)).value as FullTx | null;
    if (!tx) continue;
    sampled++;
    if (isRelayed(tx, address)) relayed.push(s.signature);
  }
  const relayer = sampled >= MIN_SAMPLED && relayed.length / sampled >= RELAYED_SHARE;
  const now = Date.now();
  await db
    .insert(schema.relayerChecks)
    .values({ address, checkedAt: now, sampled, relayed: relayed.length })
    .onConflictDoUpdate({ target: schema.relayerChecks.address, set: { checkedAt: now, sampled, relayed: relayed.length } });
  if (relayer) {
    const text = `Relayer: paid the fee for someone else's trade in ${relayed.length} of ${sampled} recent transactions`;
    const evidence = JSON.stringify([{ signatures: relayed.slice(0, 5), source: 'rpc', confidence: 0.9 }]);
    await db
      .insert(schema.labels)
      .values({ address, label: 'relayer', ruleId: 'label.relayer', text, evidenceJson: evidence, confidence: 0.9, updatedAt: now })
      .onConflictDoUpdate({ target: [schema.labels.address, schema.labels.label], set: { text, evidenceJson: evidence, updatedAt: now } });
    await db.update(schema.walletPerformance).set({ isSmartMoney: 0 }).where(eq(schema.walletPerformance.address, address));
  }
  return { relayer, sampled, relayed };
}

/** Addresses known to be relayers; they never qualify as smart money. */
export async function relayersAmong(addresses: string[]): Promise<Set<string>> {
  if (!addresses.length) return new Set();
  const rows = await db
    .select({ a: schema.labels.address })
    .from(schema.labels)
    .where(and(eq(schema.labels.label, 'relayer'), inArray(schema.labels.address, addresses)));
  return new Set(rows.map((r) => r.a));
}

/** Check smart-money wallets that have not been checked recently. */
export async function checkSmartWallets(limit: number): Promise<number> {
  const stale = Date.now() - RECHECK_DAYS * 86400_000;
  const due = await db
    .select({ address: schema.walletPerformance.address })
    .from(schema.walletPerformance)
    .leftJoin(schema.relayerChecks, eq(schema.relayerChecks.address, schema.walletPerformance.address))
    .where(and(eq(schema.walletPerformance.isSmartMoney, 1), or(isNull(schema.relayerChecks.checkedAt), lt(schema.relayerChecks.checkedAt, stale))))
    .limit(limit);
  let found = 0;
  for (const d of due) {
    try {
      if ((await checkRelayer(d.address)).relayer) found++;
    } catch (e) {
      log.warn('relayer.check_failed', { address: d.address, error: (e as Error).message });
    }
  }
  return found;
}

