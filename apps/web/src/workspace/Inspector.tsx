import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtPct, fmtUsd, type BaseNode, type GraphEdge, type VerdictPoint } from '@cliff/core';
import { useDossier, useRisk, useTx, useWallet } from '../lib/queries';
import { DossierHeader, ExecutionSection, SecuritySection, VerdictStrip } from '../components/Dossier';
import { WalletBody } from '../pages/WalletPage';
import { TxBody } from '../pages/TxPage';
import { Address, EvidenceList, ErrorState, LabelChip, Skeleton } from '../components/ui';
import { EDGE_COLOR } from './edges';
import { InsidersSection, VerdictCard } from '../components/Intelligence';
import { useWorkspace } from './store';

/** Shown under the summary: related data lives on the canvas, so say where it went. */
const CANVAS_HINT = <p className="px-4 pb-3 text-[11px] text-ink3">Deployer, holders, traders, pools and bundles open as nodes: hover the node and use its toggles.</p>;

type TokenTab = 'verdict' | 'risk' | 'holders' | 'trade';
const TOKEN_TABS: { id: TokenTab; label: string }[] = [
  { id: 'verdict', label: 'Verdict' },
  { id: 'risk', label: 'Risk' },
  { id: 'holders', label: 'Who holds' },
  { id: 'trade', label: 'Trade' },
];

/** Text tabs: one short panel at a time instead of one long scroll. */
function TabBar<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="sticky top-0 z-10 flex gap-4 px-4 border-b border-line bg-s1">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`py-2 text-xs -mb-px border-b-2 transition-colors ${value === t.id ? 'border-accent text-ink1' : 'border-transparent text-ink3 hover:text-ink2'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

function TokenInspector({ node }: { node: BaseNode }) {
  const mint = node.address!;
  const d = useDossier(mint);
  const r = useRisk(mint);
  const [tab, setTab] = useState<TokenTab>('verdict');
  const setHighlight = useWorkspace((s) => s.setHighlight);
  const present = useWorkspace((s) => s.nodes);
  // Highlight the evidence that is on the canvas; the rest is listed in the point's evidence.
  const showOnCanvas = (p: VerdictPoint) => setHighlight({ nodes: p.nodeIds.filter((n) => present[n]), edges: [] });
  if (d.isLoading) return <Skeleton className="h-64 m-3" />;
  if (d.isError || !d.data) return <div className="p-3"><ErrorState error={d.error} onRetry={() => d.refetch()} /></div>;
  const dd = d.data;
  const crypto = dd.assetClass === 'crypto';
  const tabs = crypto ? TOKEN_TABS : TOKEN_TABS.filter((t) => t.id !== 'holders');
  return (
    <div className="inspector-flat">
      <div className="p-3 pb-2">
        <DossierHeader d={dd} compact />
      </div>
      <div className="px-4 pb-2 flex items-center gap-3 text-xs">
        <Link to={`/token/${mint}`} className="text-accent hover:underline">Open {String(dd.symbol ?? 'token')} dossier page →</Link>
      </div>
      {CANVAS_HINT}
      <TabBar tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'verdict' ? <VerdictCard mint={mint} onShow={showOnCanvas} className="px-4 py-4" /> : null}
      {tab === 'risk' ? (
        <>
          <VerdictStrip risk={r.data} compact />
          <SecuritySection d={dd} />
        </>
      ) : null}
      {tab === 'holders' && crypto ? <InsidersSection mint={mint} /> : null}
      {tab === 'trade' ? <ExecutionSection d={dd} /> : null}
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
        <Link to={`/wallet/${node.address}`} className="inline-block mt-2 text-xs text-accent hover:underline">Open wallet page →</Link>
      </div>
      <p className="px-4 pb-3 text-[11px] text-ink3">Funding trail, siblings, launches, holdings and counterparties open as nodes from the toggles under this node.</p>
      {node.kind === 'wallet' ? q.isLoading ? <Skeleton className="h-32 m-3" /> : q.isError ? <div className="p-3"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : q.data ? <WalletBody w={q.data} compact summary /> : null : null}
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
