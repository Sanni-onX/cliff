import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EXPAND_CAP, type GraphPatch } from '@cliff/core';
import { A } from './fixtures';

/**
 * End-to-end through the HTTP layer: request validation, the expand router,
 * the patch builder and the evidence it attaches. CoinGecko is replaced with a
 * fixture so the test is offline and deterministic.
 */
const POOLS = Array.from({ length: EXPAND_CAP + 5 }, (_, i) => {
  const address = `Poo${String(i).padStart(2, '0')}`.padEnd(43, '1');
  return {
    id: `solana_${address}`,
    type: 'pool',
    attributes: {
      address,
      name: `TEST / SOL #${i}`,
      reserve_in_usd: String(10_000 * (i + 1)),
      volume_usd: { h24: '5000' },
      base_token_price_usd: '0.01',
      pool_created_at: '2026-11-01T00:00:00Z',
      price_change_percentage: { h24: '1.5' },
      transactions: { h24: { buys: 10, sells: 4 } },
    },
    relationships: { dex: { data: { id: 'raydium' } }, base_token: { data: { id: `solana_${A.mint1}` } }, quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } } },
  };
});

const tokenPools = vi.fn(async () => ({ value: { data: POOLS }, asOf: Date.now(), cached: false }));

vi.mock('../src/providers/coingecko', async (orig) => ({ ...(await orig<typeof import('../src/providers/coingecko')>()), tokenPools }));

let app: typeof import('../src/app').app;
beforeAll(async () => {
  const db = await import('../src/db');
  await db.migrate();
  app = (await import('../src/app')).app;
});

const expand = (body: unknown) => app.request('/api/graph/expand', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('POST /api/graph/expand', () => {
  it('returns a capped page of pool nodes with POOL_OF edges and evidence', async () => {
    const r = await expand({ nodeId: `token:${A.mint1}`, action: 'token.pools' });
    expect(r.status).toBe(200);
    const p = (await r.json()) as GraphPatch;
    expect(p.nodes).toHaveLength(EXPAND_CAP);
    expect(p.nodes.every((n) => n.kind === 'pool')).toBe(true);
    expect(p.edges).toHaveLength(EXPAND_CAP);
    const e = p.edges[0]!;
    expect(e.kind).toBe('POOL_OF');
    expect(e.to).toBe(`token:${A.mint1}`);
    expect(e.evidence[0]!.source).toBe('coingecko');
    expect(e.evidence[0]!.dataRef).toContain('/onchain/networks/solana/pools/');
    expect(e.evidence[0]!.amount).toEqual({ value: 10_000, unit: 'USD' });
    expect(p.nextCursor).toBe(String(EXPAND_CAP));
  });

  it('pages with the cursor without repeating nodes', async () => {
    const first = (await (await expand({ nodeId: `token:${A.mint1}`, action: 'token.pools' })).json()) as GraphPatch;
    const r = await expand({ nodeId: `token:${A.mint1}`, action: 'token.pools', params: { cursor: first.nextCursor } });
    const second = (await r.json()) as GraphPatch;
    expect(second.nodes).toHaveLength(5);
    expect(second.nextCursor ?? null).toBeNull();
    const ids = new Set(first.nodes.map((n) => n.id));
    expect(second.nodes.some((n) => ids.has(n.id))).toBe(false);
  });

  it('rejects unknown actions and malformed bodies with 400', async () => {
    expect((await expand({ nodeId: `token:${A.mint1}`, action: 'token.everything' })).status).toBe(400);
    expect((await expand({ action: 'token.pools' })).status).toBe(400);
    expect((await expand({ nodeId: `token:${A.mint1}`, action: 'wallet.funding', params: { hops: 99 } })).status).toBe(400);
  });

  it('starts a background job for slow actions instead of blocking', async () => {
    const r = await expand({ nodeId: `token:${A.mint1}`, action: 'token.bundles' });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { jobId?: string };
    expect(typeof body.jobId).toBe('string');
  });
});
