// Jupiter Swap API v2 — GET https://api.jup.ag/swap/v2/order without `taker` returns a quote only.
// Verified at developers.jup.ag/docs/api-reference/swap/order (2026-12-04). `priceImpact` is in
// percentage points (e.g. -0.1 = -0.1%); `priceImpactPct` is deprecated.
import { z } from 'zod';
import { cached, TTL } from '../cache';
import { env } from '../env';
import { makeQueue, requestJson } from './http';

export const jupQueue = makeQueue('jupiter', env.JUPITER_API_KEY ? env.JUPITER_RPS : Math.min(env.JUPITER_RPS, 0.5));

const OrderSchema = z
  .object({
    inputMint: z.string().optional(),
    outputMint: z.string().optional(),
    inAmount: z.string().optional(),
    outAmount: z.string().optional(),
    inUsdValue: z.number().nullable().optional(),
    outUsdValue: z.number().nullable().optional(),
    priceImpact: z.number().nullable().optional(),
    priceImpactPct: z.string().nullable().optional(),
    router: z.string().nullable().optional(),
    routePlan: z
      .array(
        z
          .object({
            swapInfo: z.object({ ammKey: z.string().optional(), label: z.string().optional() }).passthrough().optional(),
            percent: z.number().nullable().optional(),
          })
          .passthrough(),
      )
      .nullable()
      .optional(),
    errorCode: z.union([z.number(), z.string()]).nullable().optional(),
    errorMessage: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
  })
  .passthrough();
export type JupOrder = z.infer<typeof OrderSchema>;

export const quote = (inputMint: string, outputMint: string, amountRaw: string) =>
  cached(
    `jup:order:${inputMint}:${outputMint}:${amountRaw}`,
    'jupiter',
    TTL.QUOTE,
    () =>
      requestJson(
        jupQueue,
        `https://api.jup.ag/swap/v2/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}`,
        OrderSchema,
        {
          endpoint: 'jupiter:/swap/v2/order',
          headers: env.JUPITER_API_KEY ? { 'x-api-key': env.JUPITER_API_KEY } : {},
          retries: 2,
        },
      ),
    { persist: false },
  ).then((r) => r.value);
