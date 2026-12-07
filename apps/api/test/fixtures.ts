// Hand-built transactions in the exact jsonParsed shape returned by Helius getTransactionsForAddress
// (transactionDetails: "full", encoding: "jsonParsed"). Addresses are syntactically valid placeholders.
// Replace with recorded real responses once API keys are configured (see README → Testing).
import type { FullTx } from '../src/providers/helius';

export const A = {
  deployer: 'DepLoyer1111111111111111111111111111111111',
  funder: 'Funder111111111111111111111111111111111111',
  wallet: 'WaLLet1111111111111111111111111111111111111',
  sib1: 'Sib1111111111111111111111111111111111111111',
  sib2: 'Sib2222222222222222222222222222222222222222',
  mint1: 'Mint111111111111111111111111111111111111111',
  mint2: 'Mint222222222222222222222222222222222222222',
  curve: 'Curve11111111111111111111111111111111111111',
  buyer1: 'Buyer1111111111111111111111111111111111111',
  buyer2: 'Buyer2222222222222222222222222222222222222',
};

const SYSTEM = '11111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';

export function tx(p: Partial<FullTx> & { sig: string; payer: string; signers?: string[]; ixs?: FullTx['transaction']['message']['instructions']; inner?: FullTx['transaction']['message']['instructions']; slot?: number; time?: number; pre?: FullTx['meta'] extends infer M ? M extends { preTokenBalances?: infer T } ? T : never : never; post?: FullTx['meta'] extends infer M ? M extends { postTokenBalances?: infer T } ? T : never : never }): FullTx {
  const signers = new Set([p.payer, ...(p.signers ?? [])]);
  const keys = [...signers].map((k) => ({ pubkey: k, signer: true, writable: true }));
  return {
    slot: p.slot ?? 100,
    blockTime: p.time ?? 1_700_000_000,
    transaction: { signatures: [p.sig], message: { accountKeys: keys, instructions: p.ixs ?? [] } },
    meta: {
      err: null,
      fee: 5000,
      preBalances: keys.map(() => 0),
      postBalances: keys.map(() => 0),
      preTokenBalances: p.pre ?? [],
      postTokenBalances: p.post ?? [],
      innerInstructions: p.inner ? [{ index: 0, instructions: p.inner }] : [],
    },
  };
}

export const solTransfer = (source: string, destination: string, lamports: number) => ({
  programId: SYSTEM,
  program: 'system',
  parsed: { type: 'transfer', info: { source, destination, lamports } },
});

export const initMint = (mint: string, mintAuthority: string) => ({
  programId: TOKEN,
  program: 'spl-token',
  parsed: { type: 'initializeMint2', info: { mint, mintAuthority, decimals: 6 } },
});

export const pumpCreate = { programId: PUMP, accounts: [], data: 'x' };

export const tb = (owner: string, mint: string, ui: number, idx = 0) => ({ accountIndex: idx, mint, owner, uiTokenAmount: { amount: String(ui * 1e6), decimals: 6, uiAmount: ui } });
