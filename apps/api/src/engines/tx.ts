import { LAUNCH_PLATFORM_BY_PROGRAM, PROGRAM_IDS, seedLabelFor, shortAddr, WELL_KNOWN_MINTS, type TxView } from '@cliff/core';
import { getTransaction } from '../providers/rpc';
import { db, schema } from '../db';
import { inArray } from 'drizzle-orm';
import type { FullTx } from '../providers/helius';
import { allInstructions, feePayerOf, mintInitializations, programsOf, solDeltas, tokenDeltas } from './solanaTx';

const PROGRAM_NAMES: Record<string, string> = {
  [PROGRAM_IDS.system]: 'System',
  [PROGRAM_IDS.splToken]: 'SPL Token',
  [PROGRAM_IDS.token2022]: 'Token-2022',
  [PROGRAM_IDS.associatedToken]: 'Associated Token',
  [PROGRAM_IDS.raydiumAmmV4]: 'Raydium AMM',
  [PROGRAM_IDS.raydiumCpmm]: 'Raydium CPMM',
  [PROGRAM_IDS.raydiumClmm]: 'Raydium CLMM',
  [PROGRAM_IDS.orcaWhirlpool]: 'Orca Whirlpool',
  [PROGRAM_IDS.meteoraDlmm]: 'Meteora DLMM',
  [PROGRAM_IDS.pumpAmm]: 'PumpSwap',
  [PROGRAM_IDS.jupiterV6]: 'Jupiter',
  ...LAUNCH_PLATFORM_BY_PROGRAM,
};
export const programName = (p: string) => PROGRAM_NAMES[p] ?? seedLabelFor(p)?.name ?? shortAddr(p);

/** Pure: human summary of a parsed transaction. */
export function summarizeTx(tx: FullTx, symbols: Map<string, string>): string {
  const feePayer = feePayerOf(tx);
  const inits = mintInitializations(tx);
  if (inits.length) return `${shortAddr(feePayer)} created token ${symbols.get(inits[0]!.mint) ?? shortAddr(inits[0]!.mint)} via ${inits[0]!.platform}`;
  // Relayed (gasless) trades: a relayer pays the fee while the trader co-signs and its balances move.
  // Describe the first signer whose token balances changed, and name the fee payer when it differs.
  const allTd = tokenDeltas(tx);
  const signers = tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
  const payer = signers.find((s) => allTd.some((d) => d.owner === s)) ?? feePayer;
  const paidBy = payer !== feePayer ? ` (fee paid by ${shortAddr(feePayer)})` : '';
  const td = allTd.filter((d) => d.owner === payer && d.mint !== WELL_KNOWN_MINTS.WSOL);
  const sol = solDeltas(tx).find((d) => d.account === payer)?.delta ?? 0;
  const wsol = allTd.find((d) => d.owner === payer && d.mint === WELL_KNOWN_MINTS.WSOL)?.delta ?? 0;
  const solNet = sol + wsol;
  const venue = programsOf(tx).map((p) => PROGRAM_NAMES[p]).find((n) => n && !['System', 'SPL Token', 'Token-2022', 'Associated Token'].includes(n));
  const sym = (m: string) => symbols.get(m) ?? shortAddr(m);
  const gained = td.filter((d) => d.delta > 0);
  const lost = td.filter((d) => d.delta < 0);
  if (gained.length === 1 && lost.length === 0 && solNet < 0)
    return `${shortAddr(payer)} bought ${gained[0]!.delta.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${sym(gained[0]!.mint)} for ${Math.abs(solNet).toFixed(4)} SOL${venue ? ` via ${venue}` : ''}${paidBy}`;
  if (lost.length === 1 && gained.length === 0 && solNet > 0)
    return `${shortAddr(payer)} sold ${Math.abs(lost[0]!.delta).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${sym(lost[0]!.mint)} for ${solNet.toFixed(4)} SOL${venue ? ` via ${venue}` : ''}${paidBy}`;
  if (gained.length === 1 && lost.length === 1)
    return `${shortAddr(payer)} swapped ${Math.abs(lost[0]!.delta).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${sym(lost[0]!.mint)} → ${gained[0]!.delta.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${sym(gained[0]!.mint)}${venue ? ` via ${venue}` : ''}${paidBy}`;
  const transfers = allInstructions(tx).filter(({ ix }) => ix.programId === PROGRAM_IDS.system && typeof ix.parsed === 'object' && ix.parsed?.type === 'transfer');
  if (transfers.length === 1 && td.length === 0) {
    const info = (transfers[0]!.ix.parsed as { info: { source: string; destination: string; lamports: number } }).info;
    return `${shortAddr(info.source)} sent ${(info.lamports / 1e9).toFixed(4)} SOL to ${shortAddr(info.destination)}`;
  }
  return `${shortAddr(payer)} called ${programsOf(tx).map(programName).join(', ')}`;
}

export async function txView(sig: string): Promise<TxView> {
  const raw = (await getTransaction(sig)).value as FullTx | null;
  if (!raw) throw new Error('Transaction not found');
  const mints = [...new Set(tokenDeltas(raw).map((d) => d.mint))];
  const toks = mints.length ? await db.select().from(schema.tokens).where(inArray(schema.tokens.mint, mints)) : [];
  const symbols = new Map(toks.filter((t) => t.symbol).map((t) => [t.mint, t.symbol!]));
  symbols.set(WELL_KNOWN_MINTS.WSOL, 'wSOL');
  symbols.set(WELL_KNOWN_MINTS.USDC, 'USDC');
  const balanceChanges = [
    ...solDeltas(raw).map((d) => ({ account: d.account, mint: null, delta: d.delta, unit: 'SOL' })),
    ...tokenDeltas(raw).map((d) => ({ account: d.owner, mint: d.mint, delta: d.delta, unit: symbols.get(d.mint) ?? shortAddr(d.mint) })),
  ];
  const signers = raw.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
  const participants = [...new Set([...signers, ...tokenDeltas(raw).map((d) => d.owner), ...balanceChanges.filter((b) => !b.mint && Math.abs(b.delta) > 0.001).map((b) => b.account)])];
  return {
    signature: sig,
    slot: raw.slot,
    timestamp: raw.blockTime ?? null,
    feePayer: feePayerOf(raw),
    success: raw.meta ? raw.meta.err === null : null,
    summary: summarizeTx(raw, symbols),
    programs: programsOf(raw).map(programName),
    instructions: allInstructions(raw).map(({ ix, inner }) => ({
      program: (inner ? '↳ ' : '') + programName(ix.programId),
      type: typeof ix.parsed === 'object' && ix.parsed?.type ? ix.parsed.type : typeof ix.parsed === 'string' ? ix.parsed : 'unparsed',
      info: typeof ix.parsed === 'object' ? (ix.parsed?.info as Record<string, unknown> | undefined) : undefined,
    })),
    balanceChanges,
    participants,
    asOf: Date.now(),
  };
}
