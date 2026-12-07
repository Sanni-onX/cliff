import { eq } from 'drizzle-orm';
import { THRESHOLDS, toNum, type BehaviorLabel, type WalletProfile } from '@cliff/core';
import { db, schema } from '../db';
import { getAccountInfo, getBalance, getTokenAccountsByOwner } from '../providers/rpc';
import { historyFull, historySignatures } from '../providers/helius';
import * as cg from '../providers/coingecko';
import { firstFunding, hubCheck } from './funding';
import { accountKind } from './resolver';
import { performanceOf } from './smartMoney';
import { storedLabels } from './graph';
import { sigOf } from './solanaTx';
import { settle } from './util';

export async function walletProfile(address: string): Promise<WalletProfile> {
  const notes: string[] = [];
  const acct = await settle(getAccountInfo(address), notes, 'Account');
  const kind = acct ? accountKind(acct.value) : 'empty';
  const accountType: WalletProfile['accountType'] = kind === 'program' ? 'program' : kind === 'token' ? 'token' : kind === 'wallet' || kind === 'empty' ? 'wallet' : 'unknown';
  const [bal, first, sigs, funding, perf, labelsMap] = await Promise.all([
    settle(getBalance(address), notes, 'Balance'),
    settle(historyFull(address, { sortOrder: 'asc', limit: 1 }), notes, 'First transaction'),
    settle(historySignatures(address, { sortOrder: 'desc', limit: 1000 }), notes, 'Activity'),
    settle(firstFunding(address), notes, 'Funding'),
    performanceOf(address),
    storedLabels([address]),
  ]);
  const labels: BehaviorLabel[] = [...(labelsMap.get(address) ?? [])];
  const firstTx = first?.data[0];
  const firstSeen = firstTx?.blockTime ?? null;
  const txCount = sigs ? sigs.data.length : null;
  const F = THRESHOLDS.freshWallet;
  if (firstSeen !== null && txCount !== null && (Date.now() / 1000 - firstSeen < F.maxAgeDays * 86400 || (txCount < F.maxTxCount && !sigs?.paginationToken))) {
    labels.push({
      id: 'fresh_wallet',
      text: `Fresh wallet (${Math.max(0, Math.round((Date.now() / 1000 - firstSeen) / 86400))}d old, ${txCount}${sigs?.paginationToken ? '+' : ''} txs)`,
      ruleId: 'label.fresh_wallet',
      confidence: 1,
      evidence: [{ signatures: firstTx ? [sigOf(firstTx)] : [], timestamp: firstSeen, source: 'helius', confidence: 1, explanation: 'Oldest transaction of this wallet' }],
    });
  }
  let funderLabel: string | null = null;
  if (funding) {
    const hc = await settle(hubCheck(funding.funder), notes, 'Funder check');
    funderLabel = hc?.label ?? null;
  }
  const launches = await db.select().from(schema.launches).where(eq(schema.launches.creator, address));
  let holdings: WalletProfile['holdings'] = [];
  if (accountType === 'wallet') {
    const [a, b] = await Promise.all([
      settle(getTokenAccountsByOwner(address, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }), notes, 'Holdings'),
      settle(getTokenAccountsByOwner(address, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }), notes, 'Token-2022 holdings'),
    ]);
    const all = [...(a?.value ?? []), ...(b?.value ?? [])].filter((h) => h.amount > 0);
    const prices = all.length ? await settle(cg.simpleTokenPrices(all.slice(0, 100).map((h) => h.mint)), notes, 'Holding prices') : null;
    holdings = all
      .map((h) => ({ mint: h.mint, amount: h.amount, valueUsd: toNum(prices?.token_prices?.[h.mint]) !== null ? toNum(prices!.token_prices![h.mint])! * h.amount : null }))
      .sort((x, y) => (y.valueUsd ?? -1) - (x.valueUsd ?? -1))
      .slice(0, 50);
  }
  return {
    address,
    accountType,
    solBalance: bal?.value ?? null,
    firstSeen,
    firstSeenSignature: firstTx ? sigOf(firstTx) : null,
    funder: funding ? { wallet: address, funder: funding.funder, signature: funding.signature, amountSol: funding.lamports / 1e9, timestamp: funding.timestamp, funderLabel } : null,
    labels,
    performance: perf,
    launchCount: launches.length || null,
    holdings,
    degraded: notes.length > 0,
    notes,
    asOf: Date.now(),
  };
}
