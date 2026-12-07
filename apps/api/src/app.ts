import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  EXPAND_ACTIONS,
  METHODOLOGY,
  THRESHOLDS,
  WELL_KNOWN_MINTS,
  type ExpandAction,
  type GraphPatch,
  type HealthResponse,
  type JobState,
  type SavedInvestigation,
} from '@cliff/core';
import { configured, env, NotConfiguredError } from './env';
import { cacheStats, cached, memSize, peek } from './cache';
import { db, schema } from './db';
import { getJob, startJob, subscribe } from './jobs';
import { ProviderError, type Queue } from './providers/http';
import type { TokenVerdict, TradersResponse } from '@cliff/core';
import * as cg from './providers/coingecko';
import { alchemyQueue, rpc } from './providers/rpc';
import { heliusQueue } from './providers/helius';
import { jupQueue, quote } from './providers/jupiter';
import { resolve } from './engines/resolver';
import { buildDossier } from './engines/dossier';
import { getHolders, runHolderClustering } from './engines/holders';
import { board, getTraders } from './engines/smartMoney';
import { deployerForToken, identifyCreator, launchesFor, runDeployerScan, summarize } from './engines/deployer';
import { cachedBundles, runBundleDetection } from './engines/bundles';
import { computeRisk } from './engines/risk';
import { getInsiders } from './engines/insiders';
import { computeVerdict } from './engines/verdict';
import { detectWash } from './engines/wash';
import { recentSmartBuys, smartFlow, smartFlowFor } from './engines/smartFlow';
import { discoveryStats } from './engines/discovery';
import { storedLaunches, traction } from './engines/launches';
import { cachedExecution, executionLadder } from './engines/execution';
import { walletProfile } from './engines/wallet';
import { findSiblings, traceFunding } from './engines/funding';
import { txView } from './engines/tx';
import { expandFast, patchFromBundles, patchFromDeployer, patchFromFunding, patchFromHolders, patchFromSiblings, seedNode } from './engines/graph';
import { launchFeed } from './engines/feed';
import { listTokenizedAssets } from './engines/tokenized';
import { describeErr } from './engines/util';
import { log } from './log';
import { allowedOrigin, rateLimit } from './guard';

export const app = new Hono();
app.use('*', secureHeaders({ crossOriginEmbedderPolicy: false, contentSecurityPolicy: undefined }));
// Same-origin in production: other sites cannot spend this deployment's provider credits.
app.use('/api/*', cors({ origin: (o) => allowedOrigin(o) }));
app.use('/api/*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'Request body too large (2 MB max)' }, 413) }));
app.use('/api/*', rateLimit);

app.onError((err, c) => {
  const msg = describeErr(err);
  if (err instanceof NotConfiguredError) return c.json({ error: msg, degraded: true }, 503);
  if (err instanceof ProviderError) {
    const status = err.isRateLimit ? 503 : err.isNotFound ? 404 : err.status === 401 || err.status === 403 ? 502 : 502;
    return c.json({ error: msg, degraded: true, provider: err.provider }, status);
  }
  if (err instanceof z.ZodError) return c.json({ error: 'Invalid request', issues: err.issues }, 400);
  log.error('request.failed', { path: c.req.path, error: (err as Error).message });
  return c.json({ error: msg }, 500);
});

const addr = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Not a Solana address');
const sig = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/, 'Not a transaction signature');

// ── Health ───────────────────────────────────────────────────
app.get('/api/health', async (c) => {
  const probe = async (name: keyof HealthResponse['providers'], q: Queue, isConf: boolean, fn: () => Promise<unknown>) => {
    const counts = q.limiter.counts();
    const base = { configured: isConf, queued: counts.QUEUED ?? 0, running: (counts.RUNNING ?? 0) + (counts.EXECUTING ?? 0) };
    if (!isConf) return [name, { ...base, reachable: null, latencyMs: null, error: 'Not configured' }] as const;
    const t = Date.now();
    try {
      await cached(`health:${name}`, name, 30, async () => (await fn(), true), { persist: false });
      return [name, { ...base, reachable: true, latencyMs: q.lastLatencyMs ?? Date.now() - t }] as const;
    } catch (e) {
      return [name, { ...base, reachable: false, latencyMs: null, error: describeErr(e) }] as const;
    }
  };
  const entries = await Promise.all([
    probe('coingecko', cg.cgQueue, configured.coingecko, () => cg.categoriesList()),
    probe('helius', heliusQueue, configured.helius, async () => {
      const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new ProviderError('helius', r.status, 'getHealth failed');
    }),
    probe('alchemy', alchemyQueue, configured.alchemy, () => rpc('getHealth', [], z.any())),
    probe('jupiter', jupQueue, configured.jupiter, () => quote(WELL_KNOWN_MINTS.WSOL, WELL_KNOWN_MINTS.USDC, '10000000')),
  ]);
  const providers = Object.fromEntries(entries) as HealthResponse['providers'];
  const body: HealthResponse = {
    ok: Object.values(providers).every((p) => p.reachable !== false),
    providers,
    cache: { hits: cacheStats.hits, misses: cacheStats.misses, memoryEntries: memSize() },
  };
  return c.json(body);
});

// ── Resolve ──────────────────────────────────────────────────
app.get('/api/resolve', async (c) => c.json(await resolve(z.string().min(1).parse(c.req.query('q')))));

// ── Token ────────────────────────────────────────────────────
app.get('/api/token/:mint/dossier', async (c) => c.json(await buildDossier(addr.parse(c.req.param('mint')))));
app.get('/api/token/:mint/holders', async (c) => c.json(await getHolders(addr.parse(c.req.param('mint')))));
app.post('/api/token/:mint/holders/cluster', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  return c.json({ jobId: startJob('holders.cluster', { mint }, (ctx) => runHolderClustering(mint, ctx)) });
});
app.get('/api/token/:mint/traders', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const t = (await db.select().from(schema.tokens).where(eq(schema.tokens.mint, mint)).limit(1))[0];
  try {
    return c.json(await getTraders(mint, t?.symbol ?? null));
  } catch (e) {
    // CoinGecko returns 404 when it has no top-trader data for a token: that is "no data", not a failure.
    if (e instanceof ProviderError && e.isNotFound) {
      const empty: TradersResponse = { mint, traders: [], smartMoneyNetFlowUsd: null, asOf: Date.now(), notes: ['CoinGecko has no top-trader data for this token.'] };
      return c.json(empty);
    }
    throw e;
  }
});
app.get('/api/token/:mint/holders_chart', async (c) => {
  const days = z.enum(['7', '30', 'max']).default('30').parse(c.req.query('days') ?? '30');
  return c.json({ points: (await cg.holdersChart(addr.parse(c.req.param('mint')), days)).value, asOf: Date.now() });
});
app.get('/api/token/:mint/pools', async (c) => {
  const d = await buildDossier(addr.parse(c.req.param('mint')));
  return c.json({ pools: d.pools, asOf: d.asOf });
});
app.get('/api/token/:mint/ohlcv', async (c) => {
  const pool = addr.parse(c.req.query('pool'));
  const tf = z.enum(['1m', '5m', '15m', '1h', '4h', '1d']).default('1h').parse(c.req.query('tf') ?? '1h');
  const map = { '1m': ['minute', 1], '5m': ['minute', 5], '15m': ['minute', 15], '1h': ['hour', 1], '4h': ['hour', 4], '1d': ['day', 1] } as const;
  const [t, agg] = map[tf];
  const rows = (await cg.poolOhlcv(pool, t, agg, 500)).value;
  return c.json({ candles: rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] })).sort((a, b) => (a.t ?? 0) - (b.t ?? 0)), asOf: Date.now() });
});
app.get('/api/token/:mint/trades', async (c) => {
  const pool = addr.parse(c.req.query('pool'));
  const mint = addr.parse(c.req.param('mint'));
  const trades = (await cg.poolTrades(pool)).value.map((t) => ({
    signature: t.attributes.tx_hash,
    wallet: t.attributes.tx_from_address ?? null,
    kind: t.attributes.kind ?? null,
    volumeUsd: Number(t.attributes.volume_in_usd ?? 0),
    tokenAmount: Number((t.attributes.kind === 'buy' ? t.attributes.to_token_amount : t.attributes.from_token_amount) ?? 0),
    timestamp: Date.parse(t.attributes.block_timestamp) / 1000,
  }));
  return c.json({ mint, pool, trades, asOf: Date.now() });
});
app.get('/api/token/:mint/deployer', async (c) => c.json(await deployerForToken(addr.parse(c.req.param('mint')))));
app.post('/api/token/:mint/deployer/scan', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  return c.json({ jobId: startJob('deployer.scan', { mint }, (ctx) => runDeployerScan({ mint }, ctx)) });
});
app.get('/api/token/:mint/bundles', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const b = await cachedBundles(mint);
  return c.json(b ?? { pending: true });
});
app.post('/api/token/:mint/bundles/scan', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  return c.json({ jobId: startJob('bundles.scan', { mint }, (ctx) => runBundleDetection(mint, ctx)) });
});
/** Everything the risk grade and the verdict read, gathered once. Expensive scans are only read from cache. */
async function gatherRisk(mint: string) {
  const dossier = await buildDossier(mint);
  const [holders, deployer, bundles, execution, traders] = await Promise.all([
    getHolders(mint).catch(() => null),
    dossier.assetClass === 'crypto' ? deployerForToken(mint).catch(() => null) : Promise.resolve(null),
    cachedBundles(mint),
    cachedExecution(mint),
    peek<cg.TraderRowCg[]>(`cg:top_traders:${mint}`).then((t) => (t ? getTraders(mint, dossier.symbol).catch(() => null) : null)),
  ]);
  const p0 = dossier.pools[0];
  const wash = p0 && dossier.assetClass === 'crypto' ? await cg.poolTrades(p0.address).then((r) => detectWash(p0.address, mint, r.value)).catch(() => null) : null;
  const insiders = dossier.assetClass === 'crypto' ? await getInsiders(mint, deployer, bundles ?? null, holders).catch((e) => (log.warn('insiders.failed', { mint, error: (e as Error).message }), null)) : null;
  let aggregated: number | null = null;
  if (dossier.assetClass === 'tokenized_asset' && dossier.coingeckoCoinId) {
    try {
      aggregated = (await cg.coinSimplePrice([dossier.coingeckoCoinId])).value[dossier.coingeckoCoinId]?.usd ?? null;
    } catch {
      aggregated = null;
    }
  }
  const inputs = { dossier, holders, deployer, bundles: bundles ?? null, execution: execution ?? null, traders, aggregatedPriceUsd: aggregated, insiders, wash };
  return { inputs, risk: computeRisk(inputs) };
}
app.get('/api/token/:mint/risk', async (c) => c.json((await gatherRisk(addr.parse(c.req.param('mint')))).risk));
app.get('/api/token/:mint/wash', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const p0 = (await buildDossier(mint)).pools[0];
  if (!p0) return c.json({ error: 'No pool found for this token' }, 404);
  return c.json(detectWash(p0.address, mint, (await cg.poolTrades(p0.address)).value));
});
app.get('/api/token/:mint/insiders', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const [holders, deployer, bundles] = await Promise.all([getHolders(mint).catch(() => null), deployerForToken(mint).catch(() => null), cachedBundles(mint)]);
  return c.json(await getInsiders(mint, deployer, bundles ?? null, holders));
});
app.get('/api/token/:mint/verdict', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const [{ inputs, risk }, smart, chart] = await Promise.all([
    gatherRisk(mint),
    smartFlowFor(mint),
    cg.holdersChart(mint, '7').then((r) => r.value).catch(() => null),
  ]);
  const holderTrend = chart && chart.length >= 2 ? { from: chart[0]![1], to: chart[chart.length - 1]![1] } : null;
  const v: TokenVerdict = computeVerdict({ dossier: inputs.dossier, risk, insiders: inputs.insiders, deployer: inputs.deployer, bundles: inputs.bundles, holders: inputs.holders, smart, holderTrend });
  return c.json(v);
});
app.get('/api/token/:mint/execution', async (c) => {
  const mint = addr.parse(c.req.param('mint'));
  const sizes = (c.req.query('sizes') ?? THRESHOLDS.execution.defaultSizesUsd.join(','))
    .split(',')
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 5_000_000)
    .slice(0, 6);
  const d = await buildDossier(mint);
  return c.json(await executionLadder(d, sizes.length ? sizes : [...THRESHOLDS.execution.defaultSizesUsd]));
});

// ── Wallet ───────────────────────────────────────────────────
app.get('/api/wallet/:addr/profile', async (c) => c.json(await walletProfile(addr.parse(c.req.param('addr')))));
app.post('/api/wallet/:addr/funding/trace', async (c) => {
  const a = addr.parse(c.req.param('addr'));
  const body = z.object({ hops: z.number().int().min(1).max(THRESHOLDS.funding.maxHops).default(THRESHOLDS.funding.defaultHops) }).parse(await c.req.json().catch(() => ({})));
  return c.json({ jobId: startJob('funding.trace', { a, hops: body.hops }, (ctx) => traceFunding(a, body.hops, ctx)) });
});
app.get('/api/wallet/:addr/launches', async (c) => {
  const a = addr.parse(c.req.param('addr'));
  return c.json(await summarize({ creator: a, source: null, creationSignature: null, creationSlot: null, creationTime: null, notes: [] }));
});
app.post('/api/wallet/:addr/launches/scan', async (c) => {
  const a = addr.parse(c.req.param('addr'));
  return c.json({ jobId: startJob('deployer.scan', { creator: a }, (ctx) => runDeployerScan({ creator: a }, ctx)) });
});

// ── Tx ───────────────────────────────────────────────────────
app.get('/api/tx/:sig', async (c) => c.json(await txView(sig.parse(c.req.param('sig')))));

// ── Graph ────────────────────────────────────────────────────
const ExpandBody = z.object({
  nodeId: z.string(),
  action: z.enum(Object.values(EXPAND_ACTIONS).flat().map((a) => a.action) as [ExpandAction, ...ExpandAction[]]),
  params: z.object({ cursor: z.string().optional(), hops: z.number().int().min(1).max(5).optional(), meta: z.record(z.unknown()).optional() }).default({}),
});

app.post('/api/graph/seed', async (c) => {
  const b = z.object({ kind: z.enum(['token', 'wallet', 'transaction']), id: z.string() }).parse(await c.req.json());
  return c.json(await seedNode(b.kind, b.id));
});

app.post('/api/graph/expand', async (c) => {
  const { nodeId: nid, action, params } = ExpandBody.parse(await c.req.json());
  const key = nid.slice(nid.indexOf(':') + 1);
  const address = key.split(':')[0]!;
  switch (action) {
    case 'token.bundles':
      return c.json({ jobId: startJob('expand.bundles', { address }, async (ctx) => patchFromBundles(address, await runBundleDetection(address, ctx))) });
    case 'wallet.funding': {
      const hops = params.hops ?? THRESHOLDS.funding.defaultHops;
      return c.json({ jobId: startJob('expand.funding', { address, hops }, async (ctx) => patchFromFunding(await traceFunding(address, hops, ctx))) });
    }
    case 'wallet.siblings':
      return c.json({
        jobId: startJob('expand.siblings', { address }, async (ctx) => {
          const r = await findSiblings(address, ctx);
          const p = patchFromSiblings(address, r.funding?.funder ?? null, r.siblings, r.funding);
          if (r.funderIsHub) p.notes = ['The funder is a high-activity hub or exchange — siblings through it are not meaningful.'];
          return p;
        }),
      });
    case 'wallet.launches':
      return c.json({ jobId: startJob('expand.launches', { address, cursor: params.cursor }, async (ctx) => patchFromDeployer('', await runDeployerScan({ creator: address }, ctx), params.cursor)) });
    case 'token.holders':
      if (params.meta?.clustered)
        return c.json({ jobId: startJob('expand.cluster_holders', { address }, async (ctx) => patchFromHolders(address, await runHolderClustering(address, ctx))) });
      return c.json(await expandFast(action, address, params.cursor));
    case 'cluster.expand':
      return c.json(await expandFast(action, key, params.cursor, params.meta));
    default:
      return c.json((await expandFast(action, address, params.cursor)) satisfies GraphPatch);
  }
});

app.get('/api/jobs/:id', async (c) => {
  const j = await getJob(c.req.param('id'));
  return j ? c.json(j) : c.json({ error: 'Unknown job' }, 404);
});

app.get('/api/jobs/:id/stream', async (c) => {
  const id = c.req.param('id');
  const initial = await getJob(id);
  if (!initial) return c.json({ error: 'Unknown job' }, 404);
  return streamSSE(c, async (stream) => {
    const send = (s: JobState) => stream.writeSSE({ event: s.status === 'done' || s.status === 'error' ? s.status : 'progress', data: JSON.stringify(s) });
    await send(initial);
    if (initial.status === 'done' || initial.status === 'error') return;
    await new Promise<void>((resolveP) => {
      const unsub = subscribe(id, (s) => {
        void send(s);
        if (s.status === 'done' || s.status === 'error') {
          unsub();
          resolveP();
        }
      });
      const ping = setInterval(() => void stream.writeSSE({ event: 'ping', data: '{}' }), 15_000);
      stream.onAbort(() => {
        clearInterval(ping);
        unsub();
        resolveP();
      });
    });
  });
});

// ── Boards / lists ───────────────────────────────────────────
app.get('/api/smart-money/flow', async (c) => c.json(await smartFlow(z.coerce.number().min(1).max(168).default(24).parse(c.req.query('hours') ?? '24'))));
app.get('/api/smart-money', async (c) =>
  c.json({ ...(await board({ minTokens: Number(c.req.query('minTokens') ?? 2), smartOnly: c.req.query('smartOnly') === 'true', limit: Number(c.req.query('limit') ?? 200) })), discovery: await discoveryStats() }),
);
app.get('/api/feed/launches', async (c) => c.json({ ...((await storedLaunches()) ?? { ...(await launchFeed()), seenLastHour: null, watching: false }), asOf: Date.now() }));
app.get('/api/smart-money/buys', async (c) => c.json({ buys: await recentSmartBuys(Number(c.req.query('limit') ?? 20)), asOf: Date.now() }));
app.get('/api/feed/traction', async (c) => c.json({ ...(await traction()), asOf: Date.now() }));
app.get('/api/tokenized-assets', async (c) => c.json({ ...(await listTokenizedAssets()), asOf: Date.now() }));
app.get('/api/methodology', (c) => c.json({ rules: METHODOLOGY, thresholds: THRESHOLDS }));
app.get('/api/config', (c) => c.json({ explorerBaseUrl: env.EXPLORER_BASE_URL, publicAppUrl: env.PUBLIC_APP_URL }));

// ── Investigations ───────────────────────────────────────────
const InvestigationBody = z.object({
  title: z.string().min(1).max(140),
  graph: z.object({ nodes: z.array(z.any()), edges: z.array(z.any()) }),
  layout: z.record(z.object({ x: z.number(), y: z.number() })).default({}),
  notes: z.array(z.object({ id: z.string(), nodeId: z.string().nullable(), text: z.string().max(5000), x: z.number().optional(), y: z.number().optional() })).default([]),
  findings: z.array(z.any()).default([]),
  isPublic: z.boolean().default(false),
  owner: z.string().max(64).optional(),
});

const toInv = (r: typeof schema.investigations.$inferSelect): SavedInvestigation => ({
  id: r.id,
  slug: r.slug ?? '',
  title: r.title ?? '',
  graph: JSON.parse(r.graphJson ?? '{"nodes":[],"edges":[]}'),
  layout: JSON.parse(r.layoutJson ?? '{}'),
  notes: JSON.parse(r.notesJson ?? '[]'),
  findings: JSON.parse(r.findingsJson ?? '[]'),
  createdAt: r.createdAt ?? 0,
  updatedAt: r.updatedAt ?? 0,
  isPublic: !!r.isPublic,
  asOf: r.asOf ?? r.updatedAt ?? 0,
});

app.get('/api/investigations', async (c) => {
  const owner = c.req.header('x-cliff-owner') ?? '';
  const rows = await db.select().from(schema.investigations).where(eq(schema.investigations.owner, owner)).orderBy(desc(schema.investigations.updatedAt)).limit(100);
  return c.json(rows.map(toInv).map(({ graph, ...rest }) => ({ ...rest, nodeCount: graph.nodes.length, edgeCount: graph.edges.length })));
});
app.post('/api/investigations', async (c) => {
  const b = InvestigationBody.parse(await c.req.json());
  const now = Date.now();
  const id = nanoid(12);
  const slug = nanoid(10);
  await db.insert(schema.investigations).values({ id, slug, title: b.title, graphJson: JSON.stringify(b.graph), layoutJson: JSON.stringify(b.layout), notesJson: JSON.stringify(b.notes), findingsJson: JSON.stringify(b.findings), owner: c.req.header('x-cliff-owner') ?? '', createdAt: now, updatedAt: now, isPublic: b.isPublic ? 1 : 0, asOf: now });
  return c.json({ id, slug });
});
app.get('/api/investigations/:id', async (c) => {
  const r = (await db.select().from(schema.investigations).where(eq(schema.investigations.id, c.req.param('id'))).limit(1))[0];
  if (!r || r.owner !== (c.req.header('x-cliff-owner') ?? '')) return c.json({ error: 'Not found' }, 404);
  return c.json(toInv(r));
});
app.put('/api/investigations/:id', async (c) => {
  const b = InvestigationBody.parse(await c.req.json());
  const id = c.req.param('id');
  const r = (await db.select().from(schema.investigations).where(eq(schema.investigations.id, id)).limit(1))[0];
  if (!r || r.owner !== (c.req.header('x-cliff-owner') ?? '')) return c.json({ error: 'Not found' }, 404);
  const now = Date.now();
  await db.update(schema.investigations).set({ title: b.title, graphJson: JSON.stringify(b.graph), layoutJson: JSON.stringify(b.layout), notesJson: JSON.stringify(b.notes), findingsJson: JSON.stringify(b.findings), isPublic: b.isPublic ? 1 : 0, updatedAt: now, asOf: now }).where(eq(schema.investigations.id, id));
  return c.json({ id, slug: r.slug });
});
app.delete('/api/investigations/:id', async (c) => {
  const id = c.req.param('id');
  const r = (await db.select().from(schema.investigations).where(eq(schema.investigations.id, id)).limit(1))[0];
  if (!r || r.owner !== (c.req.header('x-cliff-owner') ?? '')) return c.json({ error: 'Not found' }, 404);
  await db.delete(schema.investigations).where(eq(schema.investigations.id, id));
  return c.json({ ok: true });
});
app.get('/api/share/:slug', async (c) => {
  const r = (await db.select().from(schema.investigations).where(eq(schema.investigations.slug, c.req.param('slug'))).limit(1))[0];
  if (!r || !r.isPublic) return c.json({ error: 'This investigation is not shared' }, 404);
  const inv = toInv(r);
  return c.json({ ...inv, id: undefined });
});

void identifyCreator;
void launchesFor;
