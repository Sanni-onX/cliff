import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type NodeChange,
  type Node,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import { seedLabelFor, type BaseNode, type GraphEdge } from '@cliff/core';
import { isSmartMoney, nodeTypes, SMART_COLOR, type GNode, type NoteData } from './nodes';
import { EDGE_COLOR, edgeTypes, type GEdge } from './edges';
import type { Note, Pos, WorkspaceState } from './store';

export interface CanvasModel {
  nodes: Record<string, BaseNode>;
  edges: Record<string, GraphEdge>;
  positions: Record<string, Pos>;
  hidden: Record<string, true>;
  pinned: Record<string, true>;
  notes: Note[];
  highlight: WorkspaceState['highlight'];
  pending: WorkspaceState['pending'];
  newIds: Record<string, number>;
  filters: WorkspaceState['filters'];
  timeRange: [number, number] | null;
  expandedClusters: Record<string, true>;
  selected: string | null;
  selectedEdge: string | null;
}

const MINIMAP_COLOR: Record<string, string> = { token: '#7AA2F7', wallet: '#C0CAF5', pool: '#9ECE6A', entity: '#E0AF68', program: '#8B93A5', cluster: '#BB9AF7', transaction: '#A3ADBA', more: '#343C47', note: '#D29922' };

export function edgeTime(e: GraphEdge): number | null {
  const t = e.evidence.find((x) => x.timestamp)?.timestamp;
  return t ?? null;
}

function edgeAmount(e: GraphEdge): number | null {
  const a = e.evidence.find((x) => x.amount)?.amount;
  return a ? (a.unit === 'USD' ? a.value : null) : null;
}

export function Canvas({
  model,
  readOnly,
  onSelect,
  onSelectEdge,
  onNodeDoubleClick,
  onNodeContextMenu,
  onPaneClick,
  onPositions,
  onMulti,
  onNoteChange,
  onNoteRemove,
  onMoreClick,
  onNodeHover,
  insets,
  children,
}: {
  /** Overlays that live in flow space, such as the selected node's toolbar. */
  children?: ReactNode;
  model: CanvasModel;
  readOnly?: boolean;
  /** Space taken by floating panels, so zoom controls and minimap stay clear of them. */
  insets?: { bottom: number; right: number };
  onSelect?: (id: string | null) => void;
  onSelectEdge?: (id: string | null) => void;
  onNodeDoubleClick?: (id: string, x: number, y: number) => void;
  onNodeContextMenu?: (id: string, x: number, y: number) => void;
  onPaneClick?: () => void;
  onPositions?: (p: Record<string, Pos>) => void;
  onMulti?: (ids: string[]) => void;
  onNoteChange?: (id: string, text: string) => void;
  onNoteRemove?: (id: string) => void;
  onMoreClick?: (n: BaseNode) => void;
  onNodeHover?: (id: string | null) => void;
}) {
  // Depend only on the fields the canvas draws: the model is the whole workspace store, and
  // recomputing nodes on unrelated changes makes React Flow re-sync and re-emit selection.
  const { nodes, edges, positions, hidden, pinned, notes, highlight, pending, newIds, filters, timeRange, expandedClusters, selected, selectedEdge } = model;
  const m = useMemo<CanvasModel>(
    () => ({ nodes, edges, positions, hidden, pinned, notes, highlight, pending, newIds, filters, timeRange, expandedClusters, selected, selectedEdge }),
    [nodes, edges, positions, hidden, pinned, notes, highlight, pending, newIds, filters, timeRange, expandedClusters, selected, selectedEdge],
  );
  // Note callbacks are usually inline closures; read them through a ref so they don't invalidate the memo.
  const noteCbs = useRef({ onNoteChange, onNoteRemove });
  noteCbs.current = { onNoteChange, onNoteRemove };

  const { rfNodes, rfEdges } = useMemo(() => {
    const visible = new Set<string>();
    const all = Object.values(m.nodes);
    // Cluster auto-collapse above 150 nodes: members of collapsed clusters are hidden.
    const collapsed = new Map<string, number>();
    const memberOf = new Map<string, string>();
    for (const e of Object.values(m.edges)) if (e.kind === 'MEMBER_OF') memberOf.set(e.from, e.to);
    const autoCollapse = all.length > 150;
    for (const n of all) {
      if (m.hidden[n.id]) continue;
      if (m.filters.hideInfra && n.address && seedLabelFor(n.address) && n.kind !== 'token') continue;
      const cl = memberOf.get(n.id);
      if (cl && autoCollapse && !m.expandedClusters[cl]) {
        collapsed.set(cl, (collapsed.get(cl) ?? 0) + 1);
        continue;
      }
      visible.add(n.id);
    }
    const hl = m.highlight ? { n: new Set(m.highlight.nodes), e: new Set(m.highlight.edges) } : null;
    const tr = m.timeRange;
    const edgesOut: GEdge[] = [];
    const nodesTouchedInRange = new Set<string>();
    for (const e of Object.values(m.edges)) {
      if (!visible.has(e.from) || !visible.has(e.to)) continue;
      if (m.filters.kinds[e.kind] === false) continue;
      const amt = edgeAmount(e);
      if (m.filters.minAmount > 0 && amt !== null && amt < m.filters.minAmount) continue;
      const t = edgeTime(e);
      const outOfRange = !!tr && (t === null || t < tr[0] || t > tr[1]);
      if (!outOfRange && tr) (nodesTouchedInRange.add(e.from), nodesTouchedInRange.add(e.to));
      const highlighted = !!hl && (hl.e.has(e.id) || (hl.n.has(e.from) && hl.n.has(e.to)));
      const isMore = e.id.startsWith('more:');
      edgesOut.push({
        id: e.id,
        source: e.from,
        target: e.to,
        type: 'evidence',
        selected: m.selectedEdge === e.id,
        markerEnd: isMore ? undefined : { type: MarkerType.ArrowClosed, width: 14, height: 14, color: highlighted ? '#4FD1C5' : EDGE_COLOR[e.kind].startsWith('var') ? '#6B7585' : EDGE_COLOR[e.kind] },
        data: { edge: e, dimmed: (!!hl && !highlighted) || outOfRange, highlighted, animate: highlighted && (e.kind === 'FUNDED' || e.kind === 'TRANSFERRED') },
        selectable: !isMore,
      });
    }
    // Links between the same two nodes are drawn side by side; on top of each other only one could be seen or clicked.
    const pairs = new Map<string, GEdge[]>();
    for (const e of edgesOut) {
      const k = [e.source, e.target].sort().join('|');
      pairs.set(k, [...(pairs.get(k) ?? []), e]);
    }
    for (const list of pairs.values()) list.forEach((e, i) => (e.data!.lane = i - (list.length - 1) / 2));
    const now = Date.now();
    const nodesOut: Node[] = [...visible].map((id) => {
      const n = m.nodes[id]!;
      const p = m.positions[id] ?? { x: 0, y: 0 };
      const dimmedByHl = !!hl && !hl.n.has(id);
      const dimmedByTime = !!tr && !nodesTouchedInRange.has(id) && n.kind !== 'token';
      return {
        id,
        type: n.kind,
        position: p,
        selected: m.selected === id,
        draggable: !readOnly,
        data: {
          node: n,
          dimmed: dimmedByHl || dimmedByTime,
          isNew: now - (m.newIds[id] ?? 0) < 600,
          pending: m.pending[id],
          pinned: !!m.pinned[id],
          collapsedCount: collapsed.get(id),
        },
      } satisfies GNode;
    });
    for (const note of m.notes) {
      const anchor = note.nodeId ? m.positions[note.nodeId] : null;
      nodesOut.push({
        id: `note:${note.id}`,
        type: 'note',
        position: note.x !== undefined && note.y !== undefined ? { x: note.x, y: note.y } : anchor ? { x: anchor.x + 40, y: anchor.y - 110 } : { x: 0, y: 0 },
        draggable: !readOnly,
        selectable: false,
        data: { text: note.text, noteId: note.id, readOnly, onChange: (t: string) => noteCbs.current.onNoteChange?.(note.id, t), onRemove: () => noteCbs.current.onNoteRemove?.(note.id) } satisfies NoteData,
      });
    }
    return { rfNodes: nodesOut, rfEdges: edgesOut };
  }, [m, readOnly]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      if (readOnly || !onPositions) return;
      const pos: Record<string, Pos> = {};
      for (const c of changes) if (c.type === 'position' && c.position) pos[c.id] = c.position;
      if (Object.keys(pos).length) onPositions(pos);
    },
    [readOnly, onPositions],
  );

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeClick={(_, n) => {
        if (n.type === 'more') return onMoreClick?.(m.nodes[n.id]!);
        if (n.type !== 'note') onSelect?.(n.id);
      }}
      onNodeDoubleClick={(e, n) => n.type !== 'note' && n.type !== 'more' && onNodeDoubleClick?.(n.id, e.clientX, e.clientY)}
      onNodeContextMenu={(e, n) => {
        if (n.type === 'note' || n.type === 'more' || readOnly) return;
        e.preventDefault();
        onNodeContextMenu?.(n.id, e.clientX, e.clientY);
      }}
      onNodeMouseEnter={(_, n) => n.type !== 'note' && n.type !== 'more' && onNodeHover?.(n.id)}
      onNodeMouseLeave={() => onNodeHover?.(null)}
      onEdgeClick={(_, e) => !e.id.startsWith('more:') && onSelectEdge?.(e.id)}
      onPaneClick={onPaneClick}
      onSelectionChange={(p: OnSelectionChangeParams) => onMulti?.(p.nodes.filter((n) => n.type !== 'note').map((n) => n.id))}
      selectionKeyCode="Shift"
      multiSelectionKeyCode={['Meta', 'Control']}
      deleteKeyCode={null}
      nodesConnectable={false}
      fitView
      fitViewOptions={{ padding: { top: '72px', left: '48px', right: `${(insets?.right ?? 12) + 40}px`, bottom: `${(insets?.bottom ?? 12) + 60}px` }, maxZoom: 1.1 }}
      minZoom={0.1}
      maxZoom={2}
      onlyRenderVisibleElements={rfNodes.length > 120}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#252B34" />
      <MiniMap
        className="hidden md:block"
        pannable
        zoomable
        style={{ width: 150, height: 96, right: (insets?.right ?? 12) - 15, bottom: (insets?.bottom ?? 12) - 15 }}
        nodeColor={(n) => (n.type === 'wallet' && isSmartMoney((n.data as GNode['data']).node) ? SMART_COLOR : MINIMAP_COLOR[n.type ?? ''] ?? '#6B7585')}
        maskColor="rgba(10,12,15,0.7)"
      />
      <Controls showInteractive={false} style={{ bottom: (insets?.bottom ?? 12) - 15, left: -3 }} />
      {children}
    </ReactFlow>
  );
}
