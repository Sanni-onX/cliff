import { Link } from 'react-router-dom';
import { fmtPct, fmtUsd, type BaseNode, type GraphEdge, type VerdictPoint } from '@cliff/core';
import { useDossier, useRisk, useTx, useWallet } from '../lib/queries';
import { BundlesSection, DeployerSection, DistributionSection, DossierHeader, ExecutionSection, SecuritySection, SmartMoneySection, VerdictStrip } from '../components/Dossier';
import { WalletBody } from '../pages/WalletPage';
import { TxBody } from '../pages/TxPage';
import { Address, EvidenceList, ErrorState, LabelChip, Skeleton } from '../components/ui';
import { EDGE_COLOR } from './edges';
import { InsidersSection, VerdictCard } from '../components/Intelligence';
import { useWorkspace } from './store';

/** Shown under the summary: the add/remove toggles moved to the canvas, so say where they went. */
const CANVAS_HINT = <p className="px-4 pb-3 text-[11px] text-ink3">Add or remove related nodes with the toggles under the node on the canvas.</p>;

function TokenInspector({ node }: { node: BaseNode }) {
  const mint = node.address!;
  const d = useDossier(mint);
  const r = useRisk(mint);
  const setHighlight = useWorkspace((s) => s.setHighlight);
  const present = useWorkspace((s) => s.nodes);
  // Highlight the evidence that is on the canvas; the rest is listed in the point's evidence.
  const showOnCanvas = (p: VerdictPoint) => setHighlight({ nodes: p.nodeIds.filter((n) => present[n]), edges: [] });
  if (d.isLoading) return <Skeleton className="h-64 m-3" />;
  if (d.isError || !d.data) return <div className="p-3"><ErrorState error={d.error} onRetry={() => d.refetch()} /></div>;
  const dd = d.data;
  return (
    <div className="inspector-flat">
      <div className="p-3 pb-2">
        <DossierHeader d={dd} compact />
      </div>
      <div className="px-4 pb-2 flex items-center gap-3 text-xs">
        <Link to={`/token/${mint}`} className="text-accent hover:underline">Open {String(dd.symbol ?? 'token')} dossier page →</Link>
      </div>
      {CANVAS_HINT}
      <VerdictCard mint={mint} onShow={showOnCanvas} className="px-4 pb-4" />
      <VerdictStrip risk={r.data} compact />
      <SecuritySection d={dd} />
      {dd.assetClass === 'crypto' ? <DeployerSection mint={mint} auto /> : null}
      {dd.assetClass === 'crypto' ? <BundlesSection mint={mint} auto /> : null}
      {dd.assetClass === 'crypto' ? <InsidersSection mint={mint} /> : null}
      <SmartMoneySection mint={mint} />
      <DistributionSection d={dd} auto />
      <ExecutionSection d={dd} />
    </div>
  );
}

function WalletInspector({ node }: { node: BaseNode }) {
  const q = useWallet(node.kind === 'wallet' ? node.address : undefined);
  return (
    <div className="inspector-flat">
      <div className="px-4 pt-4 pb-3">
        <div className="label-meta">{node.kind === 'entity' ? 'Known entity' : node.kind === 'program' ? 'Program' : 'Wallet'}</div>
        <div className="mt-1">
          <Address address={node.address!} to={`/wallet/${node.address}`} head={8} tail={8} label={node.label && node.label.length < 30 ? node.label : null} />
        </div>
        {node.labels.length ? (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {node.labels.map((l) => (
              <LabelChip key={l.id} l={l} />
            ))}
          </div>
        ) : null}
        {node.meta.pct !== undefined ? <div className="text-xs text-ink2 mt-2">Holds <span className="mono">{fmtPct(node.meta.pct as number, 2)}</span> of supply ({fmtUsd(node.meta.valueUsd as number | null)})</div> : null}
      </div>
      {CANVAS_HINT}
      {node.kind === 'wallet' ? q.isLoading ? <Skeleton className="h-48 m-3" /> : q.isError ? <div className="p-3"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : q.data ? <WalletBody w={q.data} compact auto /> : null : null}
    </div>
  );
}

function TxInspector({ node }: { node: BaseNode }) {
  const sig = (node.meta.signature as string) ?? node.id.slice('transaction:'.length);
  const q = useTx(sig);
  return (
    <div className="p-3 space-y-3">
      {q.isLoading ? <Skeleton className="h-40" /> : q.isError ? <ErrorState error={q.error} /> : q.data ? (
        <>
          <div className="text-sm text-ink1 leading-relaxed">{q.data.summary}</div>
          <TxBody t={q.data} />
        </>
      ) : null}
    </div>
  );
}

function ClusterInspector({ node }: { node: BaseNode }) {
  const members = (node.meta.members as string[]) ?? [];
  return (
    <div className="p-4 space-y-3">
      <div>
        <div className="text-sm font-medium text-cluster">{node.label}</div>
        <div className="text-xs text-ink2 mt-1">{String(node.meta.reason ?? '')}</div>
        {node.meta.pct !== undefined ? <div className="text-xs mt-1">Combined: <span className="mono">{fmtPct(node.meta.pct as number, 2)}</span> of supply</div> : null}
        <div className="text-xs text-ink3 mt-1">{node.meta.manual ? 'Grouped manually.' : 'Inferred link — see methodology “cluster.holders”.'}</div>
      </div>
      <div className="label-meta">{members.length} members</div>
      <ul className="space-y-1">
        {members.map((m) => (
          <li key={m}>
            <Address address={m} to={`/wallet/${m}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function EdgeInspector({ edge, nodes }: { edge: GraphEdge; nodes: Record<string, BaseNode> }) {
  const from = nodes[edge.from];
  const to = nodes[edge.to];
  const name = (n?: BaseNode) => (n ? (n.meta.symbol as string) ?? n.label ?? n.address?.slice(0, 6) ?? n.id : '?');
  return (
    <div className="p-3 space-y-3">
      <div className="card p-3">
        <div className="text-sm font-medium" style={{ color: EDGE_COLOR[edge.kind] }}>{edge.kind.replace(/_/g, ' ')}</div>
        <div className="text-sm text-ink2 mt-1">
          {name(from)} <span className="text-ink3">→</span> {name(to)}
        </div>
      </div>
      <div className="card p-3">
        <div className="label-meta mb-2">Evidence</div>
        <EvidenceList evidence={edge.evidence} />
      </div>
    </div>
  );
}

export function Inspector({ node, edge, nodes }: { node: BaseNode | null; edge: GraphEdge | null; nodes: Record<string, BaseNode> }) {
  if (edge) return <EdgeInspector edge={edge} nodes={nodes} />;
  if (!node) return <div className="p-6 text-sm text-ink3">Click a node to see everything Cliff knows about it. Click an edge to see the transactions behind it.</div>;
  if (node.kind === 'token') return <TokenInspector key={node.id} node={node} />;
  if (node.kind === 'wallet' || node.kind === 'entity' || node.kind === 'program') return <WalletInspector key={node.id} node={node} />;
  if (node.kind === 'transaction') return <TxInspector key={node.id} node={node} />;
  if (node.kind === 'cluster') return <ClusterInspector key={node.id} node={node} />;
  if (node.kind === 'pool')
    return (
      <div className="p-3 space-y-2">
        <div className="card p-3">
          <div className="text-sm">{node.label}</div>
          <Address address={node.address!} />
          <div className="text-xs text-ink2 mt-2">Venue {String(node.meta.dex ?? '—')} · Liquidity {fmtUsd(node.meta.reserveUsd as number | null)} · Vol 24h {fmtUsd(node.meta.volume24hUsd as number | null)}</div>
        </div>
      </div>
    );
  return null;
}
