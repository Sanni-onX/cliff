import { memo, useState } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react';
import { edgeConfidence, INFERRED_EDGE_KINDS, type EdgeKind, type GraphEdge } from '@cliff/core';

export const EDGE_COLOR: Record<EdgeKind, string> = {
  DEPLOYED: 'var(--entity)',
  FUNDED: 'var(--funded)',
  TRANSFERRED: 'var(--transfer)',
  HOLDS: 'var(--token)',
  TRADED: 'var(--accent)',
  SAME_SLOT_BUY: 'var(--risk-high)',
  SIBLING: 'var(--cluster)',
  LP_PROVIDED: 'var(--pool)',
  POOL_OF: 'var(--pool)',
  MEMBER_OF: 'var(--cluster)',
};

export type GEdgeData = { edge: GraphEdge; dimmed: boolean; highlighted: boolean; animate: boolean; lane?: number; [k: string]: unknown };
export type GEdge = Edge<GEdgeData>;

function widthFor(e: GraphEdge): number {
  const a = e.evidence.find((x) => x.amount)?.amount;
  if (!a) return 1.25;
  const v = a.unit === 'PCT' ? a.value * 100 : a.unit === 'SOL' ? a.value * 150 : a.value;
  return Math.max(1, Math.min(4.5, Math.log10(1 + Math.abs(v)) / 1.4));
}

function amountText(e: GraphEdge): string | null {
  const a = e.evidence.find((x) => x.amount)?.amount;
  if (!a) return null;
  if (a.unit === 'USD') return `$${Math.round(a.value).toLocaleString()}`;
  if (a.unit === 'PCT') return `${a.value.toFixed(2)}%`;
  if (a.unit === 'SOL') return `${a.value.toFixed(3)} SOL`;
  return `${a.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} tok`;
}

/** Vertical gap between parallel links, equal to the clickable width so each one can be picked. */
const LANE_GAP = 14;

export const EvidenceEdge = memo((p: EdgeProps<GEdge>) => {
  const [hover, setHover] = useState(false);
  const e = p.data!.edge;
  const shift = (p.data!.lane ?? 0) * LANE_GAP;
  const [path, lx, ly] = getBezierPath({ ...p, sourceY: p.sourceY + shift, targetY: p.targetY + shift });
  const inferred = INFERRED_EDGE_KINDS.has(e.kind) || e.evidence.some((x) => x.confidence < 1);
  const color = p.selected || p.data!.highlighted ? 'var(--accent)' : EDGE_COLOR[e.kind];
  const conf = edgeConfidence(e);
  const ts = e.evidence.find((x) => x.timestamp)?.timestamp;
  return (
    <>
      <BaseEdge
        id={p.id}
        path={path}
        markerEnd={p.markerEnd}
        interactionWidth={14}
        className={p.data!.animate ? 'edge-flow' : undefined}
        style={{
          stroke: color,
          strokeWidth: widthFor(e) + (p.selected ? 1 : 0),
          strokeDasharray: inferred && !p.data!.animate ? '6 4' : undefined,
          opacity: p.data!.dimmed ? 0.12 : 0.85,
        }}
      />
      <path d={path} fill="none" stroke="transparent" strokeWidth={14} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} />
      {(hover || p.selected) && !p.data!.dimmed ? (
        <EdgeLabelRenderer>
          <div className="absolute pointer-events-none rounded-ctl border border-line-strong bg-s3 px-2 py-1 text-[11px] shadow-lg" style={{ transform: `translate(-50%,-50%) translate(${lx}px,${ly}px)` }}>
            <span className="font-medium" style={{ color: EDGE_COLOR[e.kind] }}>{e.kind.replace(/_/g, ' ')}</span>
            {amountText(e) ? <span className="mono text-ink1 ml-1.5">{amountText(e)}</span> : null}
            {ts ? <span className="mono text-ink3 ml-1.5">{new Date(ts * 1000).toISOString().slice(0, 10)}</span> : null}
            {inferred ? <span className="text-ink3 ml-1.5">{Math.round(conf * 100)}% conf.</span> : null}
            <span className="text-ink3 ml-1.5">· click for evidence</span>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

export const edgeTypes = { evidence: EvidenceEdge };
