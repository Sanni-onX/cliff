import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ReactFlowProvider } from '@xyflow/react';
import { CATEGORY_LABEL, type GraphEdge, type SavedInvestigation } from '@cliff/core';
import { api } from '../lib/api';
import { Canvas, type CanvasModel } from '../workspace/Canvas';
import { CgAttribution, ErrorState, EvidenceList, SeverityChip, Skeleton } from '../components/ui';

export function SharePage() {
  const { slug } = useParams();
  const q = useQuery({ queryKey: ['share', slug], queryFn: () => api<SavedInvestigation>(`/api/share/${slug}`) });
  const [hl, setHl] = useState<CanvasModel['highlight']>(null);
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const [tab, setTab] = useState<'graph' | 'findings'>('graph');
  const model = useMemo<CanvasModel | null>(() => {
    if (!q.data) return null;
    return {
      nodes: Object.fromEntries(q.data.graph.nodes.map((n) => [n.id, n])),
      edges: Object.fromEntries(q.data.graph.edges.map((e) => [e.id, e])),
      positions: q.data.layout,
      hidden: {},
      pinned: {},
      notes: q.data.notes,
      highlight: hl,
      pending: {},
      newIds: {},
      filters: { kinds: {}, hideInfra: false, minAmount: 0 },
      timeRange: null,
      expandedClusters: {},
      selected: null,
      selectedEdge: edge?.id ?? null,
    };
  }, [q.data, hl, edge]);
  if (q.isLoading) return <div className="p-6"><Skeleton className="h-96" /></div>;
  if (q.isError || !q.data || !model) return <div className="p-6 max-w-xl mx-auto"><ErrorState error={q.error} /></div>;
  const inv = q.data;
  return (
    <div className="h-full flex flex-col">
      <header className="shrink-0 flex flex-wrap items-center gap-3 px-4 py-2 border-b border-line bg-s1">
        <img src="/favicon.svg" alt="" width={20} height={20} />
        <div className="min-w-0 flex-1">
          <h1 className="text-sm font-semibold truncate">{inv.title}</h1>
          <div className="text-xs text-ink3 mono">Read-only snapshot · as of {new Date(inv.asOf).toISOString().replace('T', ' ').slice(0, 16)} UTC</div>
        </div>
        <div className="flex md:hidden rounded-ctl border border-line overflow-hidden">
          {(['graph', 'findings'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`px-3 h-7 text-xs capitalize ${tab === t ? 'bg-s3' : 'text-ink3'}`}>
              {t}
            </button>
          ))}
        </div>
        <Link to="/" className="btn-primary">
          Open in Cliff
        </Link>
      </header>
      <div className="flex-1 min-h-0 flex">
        <div className={`flex-1 min-w-0 relative ${tab === 'findings' ? 'hidden md:block' : ''}`}>
          <ReactFlowProvider>
            <Canvas model={model} readOnly onSelectEdge={(id) => setEdge(id ? model.edges[id] ?? null : null)} onPaneClick={() => (setHl(null), setEdge(null))} />
          </ReactFlowProvider>
          {edge ? (
            <div className="absolute right-3 bottom-3 w-80 card p-3 shadow-xl max-h-72 overflow-auto">
              <div className="text-sm font-medium mb-2">{edge.kind.replace(/_/g, ' ')}</div>
              <EvidenceList evidence={edge.evidence} />
            </div>
          ) : null}
        </div>
        <aside className={`w-full md:w-96 shrink-0 border-l border-line bg-s1 overflow-auto p-3 space-y-3 ${tab === 'graph' ? 'hidden md:block' : ''}`}>
          <div className="label-meta">Findings ({inv.findings.length})</div>
          {inv.findings.map((f) => (
            <button key={f.id} onClick={() => setHl(hl?.findingId === f.id ? null : { nodes: f.evidenceNodeIds, edges: f.evidenceEdgeIds, findingId: f.id })} className={`w-full text-left rounded-ctl border px-2.5 py-2 ${hl?.findingId === f.id ? 'border-accent bg-accent-dim' : 'border-line hover:bg-s3'}`}>
              <div className="flex items-start gap-2">
                <SeverityChip s={f.severity} />
                <span className="text-sm">{f.title}</span>
              </div>
              <div className="text-xs text-ink3 mt-1">
                {CATEGORY_LABEL[f.category]} · {f.detail}
              </div>
            </button>
          ))}
          {inv.notes.filter((n) => n.text).length ? (
            <>
              <div className="label-meta pt-2">Analyst notes</div>
              {inv.notes.filter((n) => n.text).map((n) => (
                <div key={n.id} className="rounded-ctl border border-risk-medium/30 bg-[#2a2516] p-2 text-sm whitespace-pre-wrap">
                  {n.text}
                </div>
              ))}
            </>
          ) : null}
          <CgAttribution className="block pt-2" />
        </aside>
      </div>
    </div>
  );
}
