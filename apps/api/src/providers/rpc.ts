// Plain Solana JSON-RPC via Alchemy (standard methods only).
import { z } from 'zod';
import { cached, TTL } from '../cache';
import { configured, env, NotConfiguredError } from '../env';
import { makeQueue, ProviderError, requestJson } from './http';

export const alchemyQueue = makeQueue('alchemy', env.ALCHEMY_RPS);

const RpcEnvelope = <T extends z.ZodTypeAny>(result: T) =>
  z.object({
    result: result.optional(),
    error: z.object({ code: z.number(), message: z.string() }).optional(),
  });

export async function rpc<T extends z.ZodTypeAny>(method: string, params: unknown[], result: T): Promise<z.infer<T>> {
  if (!configured.alchemy) throw new NotConfiguredError('Alchemy RPC');
  const r = await requestJson(alchemyQueue, env.ALCHEMY_SOLANA_RPC_URL, RpcEnvelope(result), {
    method: 'POST',
    endpoint: `rpc:${method}`,
    body: { jsonrpc: '2.0', id: 1, method, params },
  });
  if (r.error) throw new ProviderError('alchemy', r.error.code === 429 ? 429 : 400, r.error.message);
  return r.result as z.infer<T>;
}

export const ParsedAccount = z
  .object({
    owner: z.string(),
    lamports: z.number(),
    executable: z.boolean(),
    data: z.union([
      z.object({ program: z.string(), parsed: z.any(), space: z.number().optional() }).passthrough(),
      z.array(z.string()),
      z.string(),
    ]),
  })
  .passthrough();
export type ParsedAccount = z.infer<typeof ParsedAccount>;

export const getAccountInfo = (address: string) =>
  cached(`rpc:acct:${address}`, 'alchemy', TTL.ACCOUNT, () =>
    rpc('getAccountInfo', [address, { encoding: 'jsonParsed', commitment: 'confirmed' }], z.object({ value: ParsedAccount.nullable() })).then(
      (r) => r.value,
    ),
  );

export const getBalance = (address: string) =>
  cached(`rpc:bal:${address}`, 'alchemy', TTL.ACCOUNT, () =>
    rpc('getBalance', [address], z.object({ value: z.number() })).then((r) => r.value / 1e9),
    { persist: false },
  );

const TokenAccountRow = z.object({
  pubkey: z.string(),
  account: z.object({
    data: z.object({
      parsed: z.object({
        info: z.object({
          mint: z.string(),
          owner: z.string(),
          tokenAmount: z.object({ amount: z.string(), decimals: z.number(), uiAmount: z.number().nullable() }),
        }).passthrough(),
      }),
    }).passthrough(),
  }).passthrough(),
});

export const getTokenAccountsByOwner = (owner: string, filter: { mint?: string; programId?: string }) =>
  cached(`rpc:tao:${owner}:${filter.mint ?? filter.programId}`, 'alchemy', TTL.ACCOUNT, () =>
    rpc('getTokenAccountsByOwner', [owner, filter, { encoding: 'jsonParsed' }], z.object({ value: z.array(TokenAccountRow) })).then((r) =>
      r.value.map((v) => ({
        account: v.pubkey,
        mint: v.account.data.parsed.info.mint,
        amount: v.account.data.parsed.info.tokenAmount.uiAmount ?? 0,
        raw: v.account.data.parsed.info.tokenAmount.amount,
        decimals: v.account.data.parsed.info.tokenAmount.decimals,
      })),
    ),
  { persist: false });

export const getTokenSupply = (mint: string) =>
  cached(`rpc:supply:${mint}`, 'alchemy', TTL.TOKEN_INFO, () =>
    rpc('getTokenSupply', [mint], z.object({ value: z.object({ amount: z.string(), decimals: z.number(), uiAmount: z.number().nullable() }) })).then(
      (r) => r.value,
    ),
  );

export const getTransaction = (sig: string) =>
  cached(`rpc:tx:${sig}`, 'alchemy', TTL.PERMANENT, () =>
    rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], z.any()),
  );

export const getSignaturesForAddress = (address: string, limit = 1000) =>
  cached(`rpc:sigs:${address}:${limit}`, 'alchemy', 60, () =>
    rpc(
      'getSignaturesForAddress',
      [address, { limit }],
      z.array(z.object({ signature: z.string(), slot: z.number(), blockTime: z.number().nullable().optional(), err: z.any() }).passthrough()),
    ),
  { persist: false });
