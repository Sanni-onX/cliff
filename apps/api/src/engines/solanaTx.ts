// Pure helpers over jsonParsed Solana transactions (Helius full mode / getTransaction).
import { LAUNCH_PLATFORM_BY_PROGRAM, PROGRAM_IDS } from '@cliff/core';
import type { FullTx, ParsedIx } from '../providers/helius';

export const sigOf = (tx: FullTx) => tx.transaction.signatures[0] ?? '';
export const feePayerOf = (tx: FullTx) => tx.transaction.message.accountKeys[0]?.pubkey ?? '';

export function allInstructions(tx: FullTx): { ix: ParsedIx; topLevelProgram: string; inner: boolean }[] {
  const out: { ix: ParsedIx; topLevelProgram: string; inner: boolean }[] = [];
  const top = tx.transaction.message.instructions;
  top.forEach((ix) => out.push({ ix, topLevelProgram: ix.programId, inner: false }));
  for (const inner of tx.meta?.innerInstructions ?? []) {
    const parent = top[inner.index]?.programId ?? '';
    for (const ix of inner.instructions) out.push({ ix, topLevelProgram: parent, inner: true });
  }
  return out;
}

const parsedOf = (ix: ParsedIx) => (typeof ix.parsed === 'object' && ix.parsed ? ix.parsed : null);

const TOKEN_PROGRAMS = new Set<string>([PROGRAM_IDS.splToken, PROGRAM_IDS.token2022]);

export interface MintInit {
  mint: string;
  mintAuthority: string | null;
  platform: string;
  topLevelProgram: string;
}

/** initializeMint / initializeMint2 instructions (top-level or CPI). */
export function mintInitializations(tx: FullTx): MintInit[] {
  const out: MintInit[] = [];
  for (const { ix, topLevelProgram } of allInstructions(tx)) {
    if (!TOKEN_PROGRAMS.has(ix.programId)) continue;
    const p = parsedOf(ix);
    if (!p || (p.type !== 'initializeMint' && p.type !== 'initializeMint2')) continue;
    const info = p.info ?? {};
    const mint = typeof info.mint === 'string' ? info.mint : null;
    if (!mint) continue;
    // Platform = first top-level program in the tx that is a known launchpad, else the CPI parent.
    const topPrograms = tx.transaction.message.instructions.map((i) => i.programId);
    const known = topPrograms.find((p) => LAUNCH_PLATFORM_BY_PROGRAM[p]);
    out.push({
      mint,
      mintAuthority: typeof info.mintAuthority === 'string' ? info.mintAuthority : null,
      platform: known ? LAUNCH_PLATFORM_BY_PROGRAM[known]! : TOKEN_PROGRAMS.has(topLevelProgram) ? 'SPL' : 'SPL (via program)',
      topLevelProgram,
    });
  }
  return out;
}

export interface SolTransfer {
  source: string;
  destination: string;
  lamports: number;
}

/** System-program SOL transfers (top-level + inner). */
export function solTransfers(tx: FullTx): SolTransfer[] {
  const out: SolTransfer[] = [];
  for (const { ix } of allInstructions(tx)) {
    if (ix.programId !== PROGRAM_IDS.system) continue;
    const p = parsedOf(ix);
    if (!p || (p.type !== 'transfer' && p.type !== 'transferWithSeed')) continue;
    const i = p.info ?? {};
    if (typeof i.source === 'string' && typeof i.destination === 'string' && typeof i.lamports === 'number') {
      out.push({ source: i.source, destination: i.destination, lamports: i.lamports });
    }
  }
  return out;
}

export interface TokenDelta {
  owner: string;
  mint: string;
  delta: number;
  decimals: number;
}

/** Per (owner, mint) change in token balance. */
export function tokenDeltas(tx: FullTx): TokenDelta[] {
  const pre = tx.meta?.preTokenBalances ?? [];
  const post = tx.meta?.postTokenBalances ?? [];
  const m = new Map<string, TokenDelta>();
  const add = (owner: string | undefined, mint: string, ui: number | null, dec: number, sign: 1 | -1) => {
    if (!owner) return;
    const k = `${owner}|${mint}`;
    const e = m.get(k) ?? { owner, mint, delta: 0, decimals: dec };
    e.delta += sign * (ui ?? 0);
    m.set(k, e);
  };
  for (const b of pre) add(b.owner, b.mint, b.uiTokenAmount.uiAmount, b.uiTokenAmount.decimals, -1);
  for (const b of post) add(b.owner, b.mint, b.uiTokenAmount.uiAmount, b.uiTokenAmount.decimals, 1);
  return [...m.values()].filter((d) => Math.abs(d.delta) > 0);
}

/** Native SOL balance change per account key. */
export function solDeltas(tx: FullTx): { account: string; delta: number }[] {
  const keys = tx.transaction.message.accountKeys;
  const pre = tx.meta?.preBalances ?? [];
  const post = tx.meta?.postBalances ?? [];
  return keys
    .map((k, i) => ({ account: k.pubkey, delta: ((post[i] ?? 0) - (pre[i] ?? 0)) / 1e9 }))
    .filter((d) => Math.abs(d.delta) > 0);
}

export function programsOf(tx: FullTx): string[] {
  return [...new Set(tx.transaction.message.instructions.map((i) => i.programId))];
}
