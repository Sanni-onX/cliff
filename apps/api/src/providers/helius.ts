// Helius: getTransactionsForAddress (Helius-exclusive JSON-RPC). Verified against
// helius.dev/docs/rpc/gettransactionsforaddress (2026-12-04). Oldest-first ("asc") ordering
// lets us read creation txs and first fundings directly. Pages of history are immutable and
// cached permanently.
import { z } from 'zod';
import { cached, TTL } from '../cache';
import { configured, env, NotConfiguredError } from '../env';
import { makeQueue, ProviderError, requestJson } from './http';

export const heliusQueue = makeQueue('helius', env.HELIUS_RPS);
const url = () => `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`;

export interface FullTx {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: { pubkey: string; signer: boolean; writable: boolean }[];
      instructions: ParsedIx[];
    };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBal[];
    postTokenBalances?: TokenBal[];
    innerInstructions?: { index: number; instructions: ParsedIx[] }[];
    logMessages?: string[];
  } | null;
}
export interface ParsedIx {
  programId: string;
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string;
  accounts?: string[];
  data?: string;
}
export interface TokenBal {
  accountIndex: number;
  mint: string;
  owner?: string;
  programId?: string;
  uiTokenAmount: { amount: string; decimals: number; uiAmount: number | null };
}

const FullTxSchema = z
  .object({
    slot: z.number(),
    blockTime: z.number().nullable().optional(),
    transaction: z.any(),
    meta: z.any(),
  })
  .passthrough();

const SigRow = z
  .object({ signature: z.string(), slot: z.number(), blockTime: z.number().nullable().optional(), err: z.any() })
  .passthrough();

const Envelope = <T extends z.ZodTypeAny>(row: T) =>
  z.object({
    result: z.object({ data: z.array(row), paginationToken: z.string().nullable().optional() }).optional(),
    error: z.object({ code: z.number(), message: z.string() }).optional(),
  });

export interface HistoryPage<T> {
  data: T[];
  paginationToken: string | null;
}

export interface HistoryOpts {
  sortOrder: 'asc' | 'desc';
  limit?: number;
  paginationToken?: string | null;
  blockTime?: { gte?: number; lte?: number };
  tokenAccounts?: 'none' | 'balanceChanged' | 'all';
}

async function call<T extends z.ZodTypeAny>(address: string, details: 'full' | 'signatures', o: HistoryOpts, row: T) {
  if (!configured.helius) throw new NotConfiguredError('Helius');
  const filters: Record<string, unknown> = { status: 'succeeded' };
  if (o.blockTime) filters.blockTime = o.blockTime;
  if (o.tokenAccounts) filters.tokenAccounts = o.tokenAccounts;
  const r = await requestJson(heliusQueue, url(), Envelope(row), {
    method: 'POST',
    endpoint: `helius:getTransactionsForAddress:${details}`,
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransactionsForAddress',
      params: [
        address,
        {
          transactionDetails: details,
          sortOrder: o.sortOrder,
          limit: o.limit ?? (details === 'full' ? 100 : 1000),
          ...(o.paginationToken ? { paginationToken: o.paginationToken } : {}),
          ...(details === 'full' ? { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 } : {}),
          filters,
        },
      ],
    },
    timeoutMs: 45_000,
  });
  if (r.error) throw new ProviderError('helius', r.error.code === 429 ? 429 : 400, r.error.message);
  return { data: (r.result?.data ?? []) as z.infer<T>[], paginationToken: r.result?.paginationToken ?? null };
}

/**
 * Full parsed history page. Oldest-first pages that are full (have a next token) are immutable
 * and cached forever; the last partial page is cached briefly so new activity is picked up.
 */
export async function historyFull(address: string, o: HistoryOpts): Promise<HistoryPage<FullTx>> {
  const key = `helius:full:${address}:${o.sortOrder}:${o.limit ?? 100}:${o.paginationToken ?? '0'}:${JSON.stringify(o.blockTime ?? {})}:${o.tokenAccounts ?? ''}`;
  const res = await cached(key, 'helius', 120, () => call(address, 'full', o, FullTxSchema));
  const page = res.value as HistoryPage<FullTx>;
  if (!res.hit && o.sortOrder === 'asc' && page.paginationToken && !o.blockTime) {
    // promote to permanent
    const { put } = await import('../cache');
    await put(key, 'helius', TTL.PERMANENT, page);
  }
  return page;
}

export async function historySignatures(address: string, o: HistoryOpts): Promise<HistoryPage<z.infer<typeof SigRow>>> {
  const key = `helius:sigs:${address}:${o.sortOrder}:${o.limit ?? 1000}:${o.paginationToken ?? '0'}`;
  const res = await cached(key, 'helius', 300, () => call(address, 'signatures', o, SigRow));
  return res.value;
}
