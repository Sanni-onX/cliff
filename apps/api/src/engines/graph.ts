import {
  edgeId,
  EXPAND_CAP,
  nodeId,
  seedLabelFor,
  shortAddr,
  toNum,
  type BaseNode,
  type BehaviorLabel,
  type DeployerSummary,
  type Evidence,
  type ExpandAction,
  type GraphEdge,
  type GraphPatch,
  type HoldersResponse,
  type BundlesResponse,
  type FundingHop,
} from '@cliff/core';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../db';
import * as cg from '../providers/coingecko';
import { getTokenAccountsByOwner } from '../providers/rpc';
import { historyFull } from '../providers/helius';
import { buildDossier, poolToSummary } from './dossier';
import { getHolders } from './holders';
import { getTraders } from './smartMoney';
import { identifyCreator } from './deployer';
import { solTransfers, sigOf, tokenDeltas } from './solanaTx';
import type { Sibling } from './funding';
import { describeErr } from './util';
import { txView } from './tx';

export async function storedLabels(addresses: string[]): Promise<Map<string, BehaviorLabel[]>> {
  const m = new Map<string, BehaviorLabel[]>();
  if (addresses.length === 0) return m;
  const rows = await db.select().from(schema.labels).where(inArray(schema.labels.address, addresses));
  for (const r of rows)
    m.set(r.address, [
      ...(m.get(r.address) ?? []),
      { id: r.label as BehaviorLabel['id'], text: r.text ?? r.label, ruleId: r.ruleId, evidence: r.evidenceJson ? JSON.parse(r.evidenceJson) : [], confidence: r.confidence ?? 1 },
    ]);
  const perf = await db.select().from(schema.walletPerformance).where(inArray(schema.walletPerformance.address, addresses));
  for (const p of perf)
    if (p.isSmartMoney)
      m.set(p.address, [
        ...(m.get(p.address) ?? []),
        {
          id: 'smart_money',
          text: `Smart money (${Math.round((p.winRate ?? 0) * 100)}% win, ${p.tokensTraded} tokens)`,
          ruleId: 'label.smart_money',
          confidence: 0.8,
          evidence: [{ signatures: [], source: 'coingecko', confidence: 0.8, explanation: `Realized PnL $${Math.round(p.realizedPnlUsd ?? 0).toLocaleString()} across ${p.tokensTraded} tokens (CoinGecko top_traders)` }],
        },
      ]);
  return m;
}

export function walletNode(address: string, extra: Partial<BaseNode> = {}): BaseNode {
  const seed = seedLabelFor(address);
  const kind = seed ? (seed.kind === 'cex' || seed.kind === 'hub' ? 'entity' : seed.kind === 'program' || seed.kind === 'launchpad' ? 'program' : 'wallet') : 'wallet';
  return {
    id: nodeId(kind === 'wallet' ? 'wallet' : kind, address),
    kind,
    address,
    label: seed?.name ?? extra.label,
    labels: extra.labels ?? [],
    meta: extra.meta ?? {},
    ...extra,
    ...(seed ? { label: seed.name } : {}),
  } as BaseNode;
}

export function tokenNode(mint: string, meta: Record<string, unknown> = {}, extra: Partial<BaseNode> = {}): BaseNode {
  return { id: nodeId('token', mint), kind: 'token', address: mint, label: (meta.symbol as string) ?? shortAddr(mint), labels: [], meta, ...extra };
}

const ev = (e: Omit<Evidence, 'confidence'> & { confidence?: number }): Evidence => ({ confidence: 1, ...e });
const edge = (kind: GraphEdge['kind'], from: string, to: string, evidence: Evidence[]): GraphEdge => ({ id: edgeId(kind, from, to), kind, from, to, evidence });

function cap<T>(items: T[], cursor: string | undefined): { page: T[]; truncated: boolean; nextCursor: string | null; remaining: number } {
  const start = cursor ? Number(cursor) || 0 : 0;
  const page = items.slice(start, start + EXPAND_CAP);
  const next = start + EXPAND_CAP;
  return { page, truncated: next < items.length, nextCursor: next < items.length ? String(next) : null, remaining: Math.max(0, items.length - next) };
}

async function withLabels(nodes: BaseNode[]): Promise<BaseNode[]> {
  const addrs = nodes.filter((n) => n.kind === 'wallet' && n.address).map((n) => n.address!);
  const m = await storedLabels(addrs);
  return nodes.map((n) => (n.address && m.has(n.address) ? { ...n, labels: [...n.labels, ...m.get(n.address)!.filter((l) => !n.labels.some((x) => x.id === l.id))] } : n));
}

export async function seedNode(kind: 'token' | 'wallet' | 'transaction', id: string): Promise<GraphPatch> {
  if (kind === 'token') {
    const d = await buildDossier(id);
    return {
      nodes: [tokenNode(id, { symbol: d.symbol, name: d.name, imageUrl: d.imageUrl, priceUsd: d.priceUsd, liquidityUsd: d.liquidityUsd, gtScore: d.gt.score }, { assetClass: d.assetClass })],
      edges: [],
      truncated: false,
    };
  }
  if (kind === 'transaction') return { nodes: [{ id: nodeId('transaction', id), kind: 'transaction', label: shortAddr(id, 6, 6), labels: [], meta: { signature: id } }], edges: [], truncated: false };
  return { nodes: await withLabels([walletNode(id)]), edges: [], truncated: false };
}

// ── Builders from engine results (used by job-based expansions) ──
export async function patchFromDeployer(mint: string, d: DeployerSummary, cursor?: string): Promise<GraphPatch> {
  if (!d.creator) return { nodes: [], edges: [], truncated: false, notes: d.notes };
  const dn = walletNode(d.creator, { labels: d.labels, meta: { launches: d.launches.length, outcomes: d.outcomes } });
  const nodes: BaseNode[] = [dn];
  const edges: GraphEdge[] = [];
  if (mint)
    edges.push(edge('DEPLOYED', dn.id, nodeId('token', mint), [ev({ signatures: d.creationSignature ? [d.creationSignature] : [], source: d.creatorSource === 'coingecko' ? 'coingecko' : 'helius', explanation: d.creatorSource === 'coingecko' ? 'CoinGecko developer_address for this token' : 'Fee payer of the mint\'s first transaction' })]));
  const c = cap(d.launches.filter((l) => l.mint !== mint), cursor);
  for (const l of c.page) {
    const tn = tokenNode(l.mint, { symbol: l.symbol, name: l.name, outcome: l.outcome, outcomeReason: l.outcomeReason, platform: l.platform, liquidityUsd: l.liquidityUsd }, { riskLevel: l.outcome === 'rugged' ? 'critical' : l.outcome === 'dead' ? 'high' : 'unknown', firstSeen: l.timestamp ?? undefined });
    nodes.push(tn);
    edges.push(edge('DEPLOYED', dn.id, tn.id, [ev({ signatures: [l.signature], slot: l.slot, timestamp: l.timestamp ?? undefined, source: 'helius', explanation: `Created via ${l.platform}; outcome ${l.outcome} — ${l.outcomeReason}` })]));
  }
  return { nodes: await withLabels(nodes), edges, truncated: c.truncated, nextCursor: c.nextCursor, remaining: c.remaining, notes: d.notes };
}

export function patchFromFunding(hops: FundingHop[]): GraphPatch {
  const nodes: BaseNode[] = [];
  const edges: GraphEdge[] = [];
  for (const h of hops) {
    if (!h.funder) continue;
    // "High-activity hub" is an observation, shown as a chip below. Used as the title it would rename a deployer already on the canvas.
    const fn = walletNode(h.funder, { meta: { stopReason: h.stopReason }, label: h.stopReason === 'hub' ? undefined : (h.funderLabel ?? undefined) });
    if (h.stopReason === 'hub' && fn.kind === 'wallet') {
      fn.labels.push({ id: 'hub', text: 'High-activity hub', ruleId: 'funding.first', confidence: 0.8, evidence: [ev({ signatures: [], source: 'helius', confidence: 0.8, explanation: '≥1000 signatures in its most recent history page; tracing stops here' })] });
    }
    nodes.push(fn);
    edges.push(edge('FUNDED', fn.id, nodeId('wallet', h.wallet), [ev({ signatures: h.signature ? [h.signature] : [], timestamp: h.timestamp ?? undefined, amount: h.amountSol !== null ? { value: h.amountSol, unit: 'SOL' } : undefined, source: 'helius', explanation: `First SOL funding of ${shortAddr(h.wallet)}: ${h.amountSol?.toFixed(3)} SOL` })]));
  }
  return { nodes, edges, truncated: false };
}

export function patchFromSiblings(wallet: string, funder: string | null, sibs: Sibling[], funding: { signature: string; lamports: number; timestamp: number | null } | null): GraphPatch {
  if (!funder) return { nodes: [], edges: [], truncated: false, notes: ['No qualifying first funding found for this wallet'] };
  const fn = walletNode(funder);
  const nodes: BaseNode[] = [fn];
  const edges: GraphEdge[] = [];
  if (funding) edges.push(edge('FUNDED', fn.id, nodeId('wallet', wallet), [ev({ signatures: [funding.signature], timestamp: funding.timestamp ?? undefined, amount: { value: funding.lamports / 1e9, unit: 'SOL' }, source: 'helius', explanation: 'First SOL funding' })]));
  for (const s of sibs) {
    const sn = walletNode(s.wallet);
    nodes.push(sn);
    edges.push(edge('FUNDED', fn.id, sn.id, [ev({ signatures: [s.signature], timestamp: s.timestamp ?? undefined, amount: { value: s.amountSol, unit: 'SOL' }, source: 'helius', explanation: 'SOL transfer from the shared funder' })]));
    edges.push(edge('SIBLING', nodeId('wallet', wallet), sn.id, [s.evidence]));
  }
  return { nodes, edges, truncated: false };
}

export function patchFromHolders(mint: string, h: HoldersResponse, cursor?: string): GraphPatch {
  const tn = nodeId('token', mint);
  const c = cap(h.holders, cursor);
  const nodes: BaseNode[] = [];
  const edges: GraphEdge[] = [];
  for (const r of c.page) {
    const wn = walletNode(r.address, { label: r.label ?? undefined, labels: r.labels, meta: { pct: r.pct, valueUsd: r.valueUsd, excluded: r.excluded, rank: r.rank } });
    nodes.push(wn);
    edges.push(edge('HOLDS', wn.id, tn, [ev({ signatures: [], amount: r.pct !== null ? { value: r.pct, unit: 'PCT', mint } : undefined, source: 'coingecko', explanation: `Rank ${r.rank} holder with ${r.pct?.toFixed(2)}% of supply${r.valueUsd ? ` ($${Math.round(r.valueUsd).toLocaleString()})` : ''}`, dataRef: `coingecko:/onchain/networks/solana/tokens/${mint}/top_holders` })]));
    if (r.funder && r.fundingSig) {
      const fnode = walletNode(r.funder);
      nodes.push(fnode);
      edges.push(edge('FUNDED', fnode.id, wn.id, [ev({ signatures: [r.fundingSig], source: 'helius', explanation: 'First SOL funding of this holder' })]));
    }
  }
  for (const cl of h.clusters) {
    const cid = nodeId('cluster', `${mint}:${cl.id}`);
    nodes.push({ id: cid, kind: 'cluster', label: `Cluster ${cl.id.slice(1)} · ${cl.members.length} wallets`, labels: [], meta: { pct: cl.pct, members: cl.members, reason: cl.reason, mint } });
    for (const m of cl.members) edges.push(edge('MEMBER_OF', nodeId('wallet', m), cid, cl.evidence.length ? cl.evidence.map((e) => ({ ...e, confidence: 0.85 })) : [ev({ signatures: [], source: 'derived', confidence: 0.85, explanation: cl.reason })]));
  }
  return { nodes, edges, truncated: c.truncated, nextCursor: c.nextCursor, remaining: c.remaining };
}

export function patchFromBundles(mint: string, b: BundlesResponse): GraphPatch {
  const tn = nodeId('token', mint);
  const nodes: BaseNode[] = [];
  const edges: GraphEdge[] = [];
  for (const g of b.groups) {
    for (const x of g.buyers) {
      const wn = walletNode(x.wallet, {
        labels: [{ id: g.buyers.length > 1 ? 'bundler' : 'sniper', text: g.buyers.length > 1 ? `Bundled buy (slot ${g.slot})` : `Launch sniper (slot ${g.slot})`, ruleId: 'bundle.launch', confidence: 0.9, evidence: [ev({ signatures: [x.signature], slot: x.slot, source: 'helius', confidence: 0.9, explanation: `Acquired ${x.amount.toLocaleString()} tokens within the launch window` })] }],
        meta: { pctSupply: x.pctSupply, stillHeldPct: x.stillHeldPct },
      });
      nodes.push(wn);
      edges.push(edge('TRADED', wn.id, tn, [ev({ signatures: [x.signature], slot: x.slot, timestamp: x.timestamp ?? undefined, amount: { value: x.amount, unit: 'TOKEN', mint }, source: 'helius', explanation: `Launch-window buy: ${x.pctSupply?.toFixed(2) ?? '?'}% of supply; ${x.stillHeldPct?.toFixed(0) ?? '?'}% still held` })]));
      if (x.funder) {
        nodes.push(walletNode(x.funder));
        edges.push(edge('FUNDED', nodeId('wallet', x.funder), wn.id, [ev({ signatures: [], source: 'helius', explanation: 'First SOL funding (see funding trace for signature)' })]));
      }
    }
    for (let i = 1; i < g.buyers.length; i++) {
      const a = g.buyers[0]!;
      const c = g.buyers[i]!;
      edges.push(edge('SAME_SLOT_BUY', nodeId('wallet', a.wallet), nodeId('wallet', c.wallet), [ev({ signatures: [a.signature, c.signature], slot: g.slot, timestamp: a.timestamp ?? undefined, source: 'derived', confidence: g.sharedFunder ? 0.9 : 0.6, explanation: `Both bought in slot ${g.slot}${g.sharedFunder ? ' and share a funder' : ''}` })]));
    }
  }
  return { nodes, edges, truncated: false };
}

// ── Fast (synchronous) expansions ──
export async function expandFast(action: ExpandAction, address: string, cursor?: string, nodeMeta?: Record<string, unknown>): Promise<GraphPatch> {
  switch (action) {
    case 'token.pools': {
      const pools = (await cg.tokenPools(address)).value.data.map(poolToSummary);
      const c = cap(pools, cursor);
      const tn = nodeId('token', address);
      return {
        nodes: c.page.map((p) => ({ id: nodeId('pool', p.address), kind: 'pool' as const, address: p.address, label: p.name, labels: [], meta: { dex: p.dex, reserveUsd: p.reserveUsd, volume24hUsd: p.volume24hUsd, createdAt: p.createdAt } })),
        edges: c.page.map((p) => edge('POOL_OF', nodeId('pool', p.address), tn, [ev({ signatures: [], amount: p.reserveUsd !== null ? { value: p.reserveUsd, unit: 'USD' } : undefined, source: 'coingecko', explanation: `${p.dex ?? 'DEX'} pool with ${p.reserveUsd ? '$' + Math.round(p.reserveUsd).toLocaleString() : 'unknown'} reserve`, dataRef: `coingecko:/onchain/networks/solana/pools/${p.address}` })])),
        truncated: c.truncated,
        nextCursor: c.nextCursor,
        remaining: c.remaining,
      };
    }
    case 'token.holders': {
      const h = await getHolders(address);
      const p = patchFromHolders(address, h, cursor);
      return { ...p, nodes: await withLabels(p.nodes) };
    }
    case 'token.traders': {
      const sym = (await db.select().from(schema.tokens).where(eq(schema.tokens.mint, address)).limit(1))[0]?.symbol ?? null;
      const t = await getTraders(address, sym);
      const c = cap(t.traders, cursor);
      const tn = nodeId('token', address);
      const nodes = c.page.map((r) => walletNode(r.address, { label: r.label ?? r.name ?? undefined, meta: { realizedPnlUsd: r.realizedPnlUsd, unrealizedPnlUsd: r.unrealizedPnlUsd } }));
      return {
        nodes: await withLabels(nodes),
        edges: c.page.map((r) => edge('TRADED', nodeId('wallet', r.address), tn, [ev({ signatures: [], amount: r.totalBuyUsd !== null ? { value: r.totalBuyUsd, unit: 'USD' } : undefined, source: 'coingecko', explanation: `Bought $${Math.round(r.totalBuyUsd ?? 0).toLocaleString()}, sold $${Math.round(r.totalSellUsd ?? 0).toLocaleString()}; realized PnL $${Math.round(r.realizedPnlUsd ?? 0).toLocaleString()}`, dataRef: `coingecko:/onchain/networks/solana/tokens/${address}/top_traders` })])),
        truncated: c.truncated,
        nextCursor: c.nextCursor,
        remaining: c.remaining,
      };
    }
    case 'token.deployer': {
      const info = await identifyCreator(address);
      if (!info.creator) return { nodes: [], edges: [], truncated: false, notes: info.notes.length ? info.notes : ['Creator could not be identified'] };
      const launches = await db.select().from(schema.launches).where(eq(schema.launches.creator, info.creator));
      const dn = walletNode(info.creator, { meta: { role: 'deployer', launchesKnown: launches.length } });
      dn.labels.push({ id: 'deployer', text: 'Deployer', ruleId: 'launch.creator', confidence: 1, evidence: [ev({ signatures: info.creationSignature ? [info.creationSignature] : [], source: info.source === 'coingecko' ? 'coingecko' : 'helius', explanation: info.source === 'coingecko' ? 'CoinGecko developer_address' : 'Fee payer of the mint\'s first transaction' })] });
      return {
        nodes: await withLabels([dn]),
        edges: [edge('DEPLOYED', dn.id, nodeId('token', address), dn.labels[0]!.evidence)],
        truncated: false,
        notes: info.notes,
      };
    }
    case 'wallet.tokens': {
      const [a, b] = await Promise.all([
        getTokenAccountsByOwner(address, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }),
        getTokenAccountsByOwner(address, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }),
      ]);
      const holdings = [...a.value, ...b.value].filter((h) => h.amount > 0);
      let prices: cg.SimplePriceAttrs | null = null;
      try {
        prices = await cg.simpleTokenPrices(holdings.slice(0, 100).map((h) => h.mint));
      } catch {
        /* values unknown */
      }
      const valued = holdings
        .map((h) => ({ ...h, value: (toNum(prices?.token_prices?.[h.mint]) ?? 0) * h.amount }))
        .sort((x, y) => y.value - x.value);
      const c = cap(valued, cursor);
      const wn = nodeId('wallet', address);
      return {
        nodes: c.page.map((h) => tokenNode(h.mint, { valueUsd: h.value || null })),
        edges: c.page.map((h) => edge('HOLDS', wn, nodeId('token', h.mint), [ev({ signatures: [], amount: { value: h.amount, unit: 'TOKEN', mint: h.mint }, source: 'rpc', explanation: `Holds ${h.amount.toLocaleString()} tokens in ${shortAddr(h.account)}${h.value ? ` (~$${Math.round(h.value).toLocaleString()})` : ''}` })])),
        truncated: c.truncated,
        nextCursor: c.nextCursor,
        remaining: c.remaining,
      };
    }
    case 'wallet.counterparties': {
      const page = await historyFull(address, { sortOrder: 'desc', limit: 100 });
      const agg = new Map<string, { inSol: number; outSol: number; sigs: string[]; last: number }>();
      for (const tx of page.data) {
        for (const t of solTransfers(tx)) {
          const other = t.source === address ? t.destination : t.destination === address ? t.source : null;
          if (!other) continue;
          const e = agg.get(other) ?? { inSol: 0, outSol: 0, sigs: [], last: 0 };
          if (t.source === address) e.outSol += t.lamports / 1e9;
          else e.inSol += t.lamports / 1e9;
          if (e.sigs.length < 5) e.sigs.push(sigOf(tx));
          e.last = Math.max(e.last, tx.blockTime ?? 0);
          agg.set(other, e);
        }
      }
      const list = [...agg.entries()].sort((a, b) => b[1].inSol + b[1].outSol - (a[1].inSol + a[1].outSol));
      const c = cap(list, cursor);
      const me = nodeId('wallet', address);
      const nodes = c.page.map(([a]) => walletNode(a));
      const edges: GraphEdge[] = [];
      for (const [a, e] of c.page) {
        const other = walletNode(a).id;
        if (e.outSol > 0) edges.push(edge('TRANSFERRED', me, other, [ev({ signatures: e.sigs, timestamp: e.last, amount: { value: e.outSol, unit: 'SOL' }, source: 'helius', explanation: `Sent ${e.outSol.toFixed(3)} SOL in the last 100 transactions` })]));
        if (e.inSol > 0) edges.push(edge('TRANSFERRED', other, me, [ev({ signatures: e.sigs, timestamp: e.last, amount: { value: e.inSol, unit: 'SOL' }, source: 'helius', explanation: `Received ${e.inSol.toFixed(3)} SOL in the last 100 transactions` })]));
      }
      return { nodes: await withLabels(nodes), edges, truncated: c.truncated, nextCursor: c.nextCursor, remaining: c.remaining, notes: ['Based on the wallet\'s 100 most recent transactions'] };
    }
    case 'tx.participants': {
      const v = await txView(address);
      const tx = nodeId('transaction', address);
      const nodes: BaseNode[] = v.participants.slice(0, EXPAND_CAP).map((p) => walletNode(p));
      const edges: GraphEdge[] = [];
      for (const bc of v.balanceChanges) {
        if (!v.participants.includes(bc.account)) continue;
        const from = bc.delta < 0 ? walletNode(bc.account).id : tx;
        const to = bc.delta < 0 ? tx : walletNode(bc.account).id;
        edges.push(edge('TRANSFERRED', from, to, [ev({ signatures: [address], slot: v.slot ?? undefined, timestamp: v.timestamp ?? undefined, amount: { value: Math.abs(bc.delta), unit: bc.mint ? 'TOKEN' : 'SOL', mint: bc.mint ?? undefined }, source: 'rpc', explanation: `${bc.delta > 0 ? 'Received' : 'Sent'} ${Math.abs(bc.delta).toLocaleString()} ${bc.unit}` })]));
        if (bc.mint) {
          nodes.push(tokenNode(bc.mint));
        }
      }
      return { nodes: await withLabels(nodes), edges, truncated: v.participants.length > EXPAND_CAP };
    }
    case 'cluster.expand': {
      const members = (nodeMeta?.members as string[] | undefined) ?? [];
      const cid = nodeId('cluster', address);
      return {
        nodes: await withLabels(members.map((m) => walletNode(m))),
        edges: members.map((m) => edge('MEMBER_OF', nodeId('wallet', m), cid, [ev({ signatures: [], source: 'derived', confidence: 0.85, explanation: String(nodeMeta?.reason ?? 'Linked by shared funding') })])),
        truncated: false,
      };
    }
    default:
      throw new Error(`Action ${action} must run as a job`);
  }
}

export async function safeExpand(fn: () => Promise<GraphPatch>): Promise<GraphPatch> {
  try {
    return await fn();
  } catch (e) {
    return { nodes: [], edges: [], truncated: false, degraded: true, notes: [describeErr(e)] };
  }
}

// silence unused-import lint for helpers referenced by other modules
void and;
void tokenDeltas;
