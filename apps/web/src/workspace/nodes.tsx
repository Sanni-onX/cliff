import { memo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { fmtPct, fmtUsd, shortAddr, type BaseNode } from '@cliff/core';
import { riskColor, TokenLogo } from '../components/ui';
import { Icon } from '../components/Icon';

export type GNodeData = {
  node: BaseNode;
  dimmed: boolean;
  isNew: boolean;
  pending?: { stage: string; pct: number };
  pinned: boolean;
  collapsedCount?: number;
  [k: string]: unknown;
};
export type GNode = Node<GNodeData>;

const handles = (
  <>
    <Handle type="target" position={Position.Left} className="!opacity-0 !w-1 !h-1 !min-w-0 !border-0" />
    <Handle type="source" position={Position.Right} className="!opacity-0 !w-1 !h-1 !min-w-0 !border-0" />
  </>
);

function Shell({ data, selected, children, className = '', style }: { data: GNodeData; selected: boolean; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div
      className={`relative ${data.isNew ? 'node-enter' : ''} ${className}`}
      style={{
        opacity: data.dimmed ? 0.25 : 1,
        filter: selected ? 'drop-shadow(0 0 6px var(--accent))' : undefined,
        ...style,
      }}
    >
      {handles}
      {children}
      {data.pending ? <PendingRing pct={data.pending.pct} /> : null}
      {data.pinned ? (
        <span className="absolute -top-2 -right-2 text-ink3 bg-s1 rounded-full p-0.5 border border-line">
          <Icon name="pin" size={10} />
        </span>
      ) : null}
    </div>
  );
}

function PendingRing({ pct }: { pct: number }) {
  return (
    <span className="absolute -top-2 -left-2 h-5 w-5" role="status" aria-label={`Working ${Math.round(pct)}%`}>
      <svg viewBox="0 0 20 20" className="animate-spin" style={{ animationDuration: '1.2s' }}>
        <circle cx="10" cy="10" r="8" stroke="var(--surface-3)" strokeWidth="3" fill="var(--surface-1)" />
        <circle cx="10" cy="10" r="8" stroke="var(--accent)" strokeWidth="3" fill="none" strokeDasharray={`${Math.max(6, (pct / 100) * 50)} 50`} />
      </svg>
    </span>
  );
}

const riskDot = (n: BaseNode) => (n.riskLevel && n.riskLevel !== 'unknown' ? <span className="h-2 w-2 rounded-full shrink-0" style={{ background: riskColor(n.riskLevel) }} title={`Risk: ${n.riskLevel}`} /> : null);

/** Deterministic 5x5 identicon from the address. */
function Identicon({ seed, size = 22 }: { seed: string; size?: number }) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const cells: boolean[] = [];
  let x = h;
  for (let i = 0; i < 15; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    cells.push((x >> 16) % 2 === 0);
  }
  return (
    <svg width={size} height={size} viewBox="0 0 5 5" className="rounded-[4px] shrink-0" style={{ background: 'var(--surface-3)' }}>
      {cells.map((on, i) => {
        if (!on) return null;
        const col = Math.floor(i / 5);
        const row = i % 5;
        return (
          <g key={i} fill={`hsl(${hue} 45% 65%)`}>
            <rect x={col} y={row} width={1} height={1} />
            <rect x={4 - col} y={row} width={1} height={1} />
          </g>
        );
      })}
    </svg>
  );
}

export const TokenNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  const ring = n.riskLevel ? riskColor(n.riskLevel) : 'var(--token)';
  const outcome = n.meta.outcome as string | undefined;
  return (
    <Shell data={data} selected={selected} className="w-24 flex flex-col items-center">
      <div className="h-14 w-14 rounded-full flex items-center justify-center bg-s2" style={{ border: `2px solid ${ring}`, boxShadow: selected ? '0 0 0 2px var(--accent)' : undefined }}>
        <TokenLogo src={n.meta.imageUrl as string | undefined} symbol={(n.meta.symbol as string) ?? n.label} size={40} />
      </div>
      {n.assetClass === 'tokenized_asset' ? (
        <span className="absolute top-9 right-3 bg-s1 border border-line rounded-full p-0.5 text-token" title="Tokenized asset">
          <Icon name="stock" size={10} />
        </span>
      ) : null}
      <div className="mt-1 text-xs font-medium text-ink1 truncate max-w-full">{(n.meta.symbol as string) ?? n.label ?? shortAddr(n.address ?? '')}</div>
      {outcome ? <div className="text-[10px] mono" style={{ color: ring }}>{outcome}</div> : n.meta.liquidityUsd ? <div className="text-[10px] mono text-ink3">{fmtUsd(n.meta.liquidityUsd as number)}</div> : null}
    </Shell>
  );
});

export const SMART_COLOR = '#E3B341';
/** A wallet the smart-money engine has labelled (rule label.smart_money). */
export const isSmartMoney = (n: BaseNode) => n.kind === 'wallet' && n.labels.some((l) => l.id === 'smart_money');

export const WalletNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  const smart = isSmartMoney(n);
  // Smart money leads the label line so it's the first thing read on the node.
  const labels = smart ? [...n.labels].sort((a, b) => Number(b.id === 'smart_money') - Number(a.id === 'smart_money')) : n.labels;
  const primary = labels[0];
  const pct = n.meta.pct as number | undefined;
  return (
    <Shell data={data} selected={selected}>
      <div
        className={`w-44 h-12 rounded-ctl border flex items-center gap-2 px-2 ${selected ? 'border-accent bg-s3' : smart ? 'bg-s2 hover:bg-s3' : 'border-line-strong bg-s2 hover:bg-s3'}`}
        style={smart && !selected ? { borderColor: SMART_COLOR, boxShadow: `0 0 0 1px ${SMART_COLOR}55, 0 0 14px ${SMART_COLOR}30` } : undefined}
      >
        <Identicon seed={n.address ?? n.id} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="mono text-xs text-wallet truncate">{n.label && n.label.length < 18 ? n.label : shortAddr(n.address ?? '')}</span>
            {riskDot(n)}
          </div>
          <div className="flex items-center gap-1 text-[10px] text-ink3 truncate">
            {primary ? (
              <span className="truncate" style={{ color: primary.id === 'smart_money' ? SMART_COLOR : 'var(--ink-2)' }}>
                {primary.text}
              </span>
            ) : pct !== undefined ? (
              <span className="mono">{fmtPct(pct, 2)} supply</span>
            ) : (
              <span className="mono">{shortAddr(n.address ?? '', 6, 4)}</span>
            )}
            {labels.length > 1 ? <span>+{labels.length - 1}</span> : null}
          </div>
        </div>
      </div>
      {smart ? (
        <span className="absolute -top-2 -left-2 h-5 w-5 rounded-full flex items-center justify-center shadow" style={{ background: SMART_COLOR, color: '#1a1405' }} title="Smart money" aria-label="Smart money">
          <Icon name="star" size={11} />
        </span>
      ) : null}
    </Shell>
  );
});

export const EntityNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  const color = n.kind === 'program' ? 'var(--program)' : 'var(--entity)';
  return (
    <Shell data={data} selected={selected}>
      <div className={`w-44 h-12 rounded-ctl border bg-s2 flex items-center gap-2 px-2.5 ${selected ? 'border-accent' : 'border-line-strong'}`} style={{ borderLeft: `3px solid ${color}` }}>
        <div className="min-w-0">
          <div className="text-xs font-medium truncate" style={{ color }}>{n.label ?? shortAddr(n.address ?? '')}</div>
          <div className="mono text-[10px] text-ink3">{shortAddr(n.address ?? '')}</div>
        </div>
      </div>
    </Shell>
  );
});

export const PoolNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  return (
    <Shell data={data} selected={selected} className="w-24 flex flex-col items-center">
      <svg width="52" height="56" viewBox="0 0 52 56">
        <path d="M26 2l23 13v26L26 54 3 41V15z" fill="var(--surface-2)" stroke={selected ? 'var(--accent)' : 'var(--pool)'} strokeWidth="2" />
        <text x="26" y="32" textAnchor="middle" fontSize="9" fill="var(--pool)" fontFamily="JetBrains Mono">{String(n.meta.dex ?? 'pool').slice(0, 7)}</text>
      </svg>
      <div className="text-[10px] mono text-ink2 mt-0.5">{fmtUsd(n.meta.reserveUsd as number | null)}</div>
    </Shell>
  );
});

export const ClusterNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  const members = (n.meta.members as string[] | undefined)?.length ?? 0;
  return (
    <Shell data={data} selected={selected}>
      <div className={`w-[200px] h-14 rounded-card border-2 border-dashed flex items-center gap-2 px-3 bg-cluster/5 ${selected ? 'border-accent' : 'border-cluster'}`}>
        <Icon name="cluster" size={18} className="text-cluster" />
        <div className="min-w-0">
          <div className="text-xs font-medium text-cluster truncate">{n.label}</div>
          <div className="text-[10px] text-ink3 mono">
            {members} members{n.meta.pct !== undefined ? ` · ${fmtPct(n.meta.pct as number, 1)}` : ''}
            {data.collapsedCount ? ` · ${data.collapsedCount} collapsed` : ''}
          </div>
        </div>
      </div>
    </Shell>
  );
});

export const TxNode = memo(({ data, selected }: NodeProps<GNode>) => {
  const n = data.node;
  return (
    <Shell data={data} selected={selected} className="w-24 flex flex-col items-center">
      <div className={`h-9 w-9 rotate-45 border-2 bg-s2 ${selected ? 'border-accent' : 'border-ink3'}`} />
      <div className="mono text-[10px] text-ink2 mt-2">{n.label}</div>
    </Shell>
  );
});

export const MoreNode = memo(({ data }: NodeProps<GNode>) => (
  <Shell data={data} selected={false}>
    <div className="w-[120px] h-8 rounded-full border border-dashed border-line-strong bg-s1 text-xs text-ink2 flex items-center justify-center hover:text-accent hover:border-accent cursor-pointer">{data.node.label}</div>
  </Shell>
));

export type NoteData = { text: string; noteId: string; onChange: (t: string) => void; onRemove: () => void; readOnly?: boolean; [k: string]: unknown };
export const NoteNode = memo(({ data }: NodeProps<Node<NoteData>>) => (
  <div className="w-52 rounded-ctl border border-risk-medium/40 bg-[#2a2516] p-2 shadow-lg">
    <Handle type="source" position={Position.Left} className="!opacity-0" />
    <div className="flex justify-between items-center mb-1">
      <span className="label-meta text-risk-medium">Note</span>
      {!data.readOnly ? (
        <button onClick={data.onRemove} className="text-ink3 hover:text-ink1" aria-label="Delete note">
          <Icon name="x" size={12} />
        </button>
      ) : null}
    </div>
    {data.readOnly ? (
      <div className="text-xs text-ink1 whitespace-pre-wrap">{data.text}</div>
    ) : (
      <textarea className="nodrag w-full bg-transparent text-xs text-ink1 outline-none resize-none" rows={3} defaultValue={data.text} placeholder="Write an annotation…" onBlur={(e) => data.onChange(e.target.value)} />
    )}
  </div>
));

export const nodeTypes = {
  token: TokenNode,
  wallet: WalletNode,
  entity: EntityNode,
  program: EntityNode,
  pool: PoolNode,
  cluster: ClusterNode,
  transaction: TxNode,
  more: MoreNode,
  note: NoteNode,
};
