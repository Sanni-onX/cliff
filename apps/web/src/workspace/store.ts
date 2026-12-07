import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { BaseNode, EdgeKind, ExpandAction, Finding, GraphEdge, GraphPatch } from '@cliff/core';
import { nodeSize } from './layout';

export interface Pos {
  x: number;
  y: number;
}
export interface Note {
  id: string;
  nodeId: string | null;
  text: string;
  x?: number;
  y?: number;
}
interface Snapshot {
  nodes: Record<string, BaseNode>;
  edges: Record<string, GraphEdge>;
  positions: Record<string, Pos>;
  hidden: Record<string, true>;
  notes: Note[];
}
export type LayoutMode = 'layered' | 'radial' | 'force';

export interface Toast {
  id: string;
  text: string;
  tone: 'info' | 'error' | 'progress';
  pct?: number;
}

export interface WorkspaceState {
  id: string | null;
  slug: string | null;
  isPublic: boolean;
  title: string;
  nodes: Record<string, BaseNode>;
  edges: Record<string, GraphEdge>;
  positions: Record<string, Pos>;
  pinned: Record<string, true>;
  hidden: Record<string, true>;
  notes: Note[];
  findings: Finding[];
  rootId: string | null;
  selected: string | null;
  selectedEdge: string | null;
  multi: string[];
  highlight: { nodes: string[]; edges: string[]; findingId?: string } | null;
  pending: Record<string, { stage: string; pct: number }>;
  newIds: Record<string, number>;
  filters: { kinds: Partial<Record<EdgeKind, boolean>>; hideInfra: boolean; minAmount: number };
  timeRange: [number, number] | null;
  layoutMode: LayoutMode;
  expandedClusters: Record<string, true>;
  /** What each expansion brought onto the canvas, keyed `${parentId}|${action}`, so it can be toggled off again. */
  expansions: Record<string, { nodes: string[]; edges: string[] }>;
  past: Snapshot[];
  future: Snapshot[];
  toasts: Toast[];

  reset(title?: string): void;
  loadSaved(s: { id: string | null; slug: string | null; isPublic: boolean; title: string; nodes: BaseNode[]; edges: GraphEdge[]; positions: Record<string, Pos>; notes: Note[]; findings: Finding[] }): void;
  addPatch(patch: GraphPatch, parentId: string | null, more?: { action: ExpandAction; params?: Record<string, unknown> }): string[];
  removeNodes(ids: string[]): void;
  /** Take an expansion back off the canvas: removes the nodes it added (and anything expanded from them), except pinned ones. */
  collapseExpansion(key: string): number;
  hideNodes(ids: string[]): void;
  unhideAll(): void;
  togglePin(id: string): void;
  setPositions(p: Record<string, Pos>): void;
  select(id: string | null): void;
  selectEdge(id: string | null): void;
  setMulti(ids: string[]): void;
  setHighlight(h: WorkspaceState['highlight']): void;
  setPending(id: string, v: { stage: string; pct: number } | null): void;
  setTitle(t: string): void;
  setFindings(f: Finding[]): void;
  setFilters(f: Partial<WorkspaceState['filters']>): void;
  setTimeRange(r: [number, number] | null): void;
  setLayoutMode(m: LayoutMode): void;
  addNote(n: Note): void;
  updateNote(id: string, patch: Partial<Note>): void;
  removeNote(id: string): void;
  groupAsCluster(ids: string[]): void;
  toggleCluster(id: string): void;
  setMeta(m: { id?: string | null; slug?: string | null; isPublic?: boolean }): void;
  undo(): void;
  redo(): void;
  toast(t: Omit<Toast, 'id'> & { id?: string }): string;
  dismissToast(id: string): void;
}

/** Identifies one expansion of one node; the clustered holder view is tracked apart from the plain one. */
export const expansionKey = (parentId: string, action: ExpandAction, params?: Record<string, unknown>) => `${parentId}|${action}${params?.clustered ? ':clustered' : ''}`;

const snap = (s: WorkspaceState): Snapshot => ({ nodes: s.nodes, edges: s.edges, positions: s.positions, hidden: s.hidden, notes: s.notes });
const pushHistory = (s: WorkspaceState) => ({ past: [...s.past.slice(-49), snap(s)], future: [] as Snapshot[] });

function mergeNode(a: BaseNode | undefined, b: BaseNode): BaseNode {
  if (!a) return b;
  const labels = [...a.labels];
  for (const l of b.labels) if (!labels.some((x) => x.id === l.id)) labels.push(l);
  return { ...a, ...b, label: b.label ?? a.label, labels, meta: { ...a.meta, ...b.meta }, assetClass: b.assetClass ?? a.assetClass, riskLevel: b.riskLevel ?? a.riskLevel };
}
function mergeEdge(a: GraphEdge | undefined, b: GraphEdge): GraphEdge {
  if (!a) return b;
  const ev = [...a.evidence];
  for (const e of b.evidence) if (!ev.some((x) => x.explanation === e.explanation && x.signatures.join() === e.signatures.join())) ev.push(e);
  return { ...a, evidence: ev };
}

/** Fan new nodes out from the parent: sources of edges into the parent go left, targets go right. */
function fanPositions(parent: Pos, newNodes: BaseNode[], edges: GraphEdge[], parentId: string, existing: Record<string, Pos>): Record<string, Pos> {
  const left: BaseNode[] = [];
  const right: BaseNode[] = [];
  for (const n of newNodes) {
    const intoParent = edges.some((e) => e.from === n.id && e.to === parentId);
    (intoParent ? left : right).push(n);
  }
  const out: Record<string, Pos> = {};
  const place = (list: BaseNode[], dir: -1 | 1) => {
    const gap = 60;
    const total = list.reduce((s, n) => s + nodeSize(n.kind).h + 16, 0);
    let y = parent.y - total / 2;
    let x = parent.x + dir * 300;
    // avoid stacking on top of an existing column
    while (Object.values(existing).some((p) => Math.abs(p.x - x) < 40 && Math.abs(p.y - parent.y) < total / 2 + gap)) x += dir * 230;
    for (const n of list) {
      out[n.id] = { x, y };
      y += nodeSize(n.kind).h + 16;
    }
  };
  place(left, -1);
  place(right, 1);
  return out;
}

const initial = {
  id: null,
  slug: null,
  isPublic: false,
  title: 'Untitled investigation',
  nodes: {},
  edges: {},
  positions: {},
  pinned: {},
  hidden: {},
  notes: [],
  findings: [],
  rootId: null,
  selected: null,
  selectedEdge: null,
  multi: [],
  highlight: null,
  pending: {},
  newIds: {},
  filters: { kinds: {}, hideInfra: false, minAmount: 0 },
  timeRange: null,
  layoutMode: 'layered' as LayoutMode,
  expandedClusters: {},
  expansions: {} as Record<string, { nodes: string[]; edges: string[] }>,
  past: [],
  future: [],
  toasts: [],
};

export const useWorkspace = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      ...initial,
      reset: (title) => set({ ...initial, title: title ?? initial.title }),
      loadSaved: (s) => {
        const nodes = Object.fromEntries(s.nodes.map((n) => [n.id, n]));
        set({
          ...initial,
          id: s.id,
          slug: s.slug,
          isPublic: s.isPublic,
          title: s.title,
          nodes,
          edges: Object.fromEntries(s.edges.map((e) => [e.id, e])),
          positions: s.positions,
          notes: s.notes,
          findings: s.findings,
          rootId: s.nodes[0]?.id ?? null,
        });
      },
      addPatch: (patch, parentId, more) => {
        const s = get();
        const nodes = { ...s.nodes };
        const edges = { ...s.edges };
        const fresh: BaseNode[] = [];
        const freshEdges: string[] = [];
        for (const n of patch.nodes) {
          if (!nodes[n.id]) fresh.push(n);
          nodes[n.id] = mergeNode(nodes[n.id], n);
        }
        for (const e of patch.edges) {
          if (!nodes[e.from] || !nodes[e.to]) continue; // never draw dangling edges
          if (!edges[e.id]) freshEdges.push(e.id);
          edges[e.id] = mergeEdge(edges[e.id], e);
        }
        const moreId = parentId && more ? `more:${parentId}:${more.action}` : null;
        if (moreId) {
          delete nodes[moreId];
          for (const k of Object.keys(edges)) if (edges[k]!.from === moreId || edges[k]!.to === moreId) delete edges[k];
        }
        if (moreId && patch.truncated && patch.nextCursor) {
          const mn: BaseNode = { id: moreId, kind: 'more', label: `+${patch.remaining ?? '?'} more`, labels: [], meta: { parentId, action: more!.action, cursor: patch.nextCursor, params: more!.params ?? {} } };
          nodes[moreId] = mn;
          fresh.push(mn);
          edges[`more:${moreId}`] = { id: `more:${moreId}`, kind: 'TRANSFERRED', from: parentId!, to: moreId, evidence: [] };
        }
        const parentPos = parentId ? s.positions[parentId] : undefined;
        const positions = { ...s.positions };
        if (parentPos) Object.assign(positions, fanPositions(parentPos, fresh, Object.values(edges), parentId!, s.positions));
        else fresh.forEach((n, i) => (positions[n.id] = { x: (i % 6) * 220, y: Math.floor(i / 6) * 120 }));
        const now = Date.now();
        const newIds = { ...s.newIds };
        fresh.forEach((n) => (newIds[n.id] = now));
        let expansions = s.expansions;
        if (parentId && more) {
          const key = expansionKey(parentId, more.action, more.params);
          const prev = s.expansions[key] ?? { nodes: [], edges: [] };
          const added = fresh.filter((n) => n.kind !== 'more').map((n) => n.id);
          expansions = { ...s.expansions, [key]: { nodes: [...prev.nodes, ...added], edges: [...prev.edges, ...freshEdges] } };
        }
        set({ ...pushHistory(s), nodes, edges, positions, newIds, expansions, rootId: s.rootId ?? fresh[0]?.id ?? null });
        return fresh.map((n) => n.id);
      },
      removeNodes: (ids) => {
        const s = get();
        const nodes = { ...s.nodes };
        const edges = { ...s.edges };
        for (const id of ids) delete nodes[id];
        for (const [k, e] of Object.entries(edges)) if (ids.includes(e.from) || ids.includes(e.to)) delete edges[k];
        set({ ...pushHistory(s), nodes, edges, selected: ids.includes(s.selected ?? '') ? null : s.selected, multi: [] });
      },
      collapseExpansion: (rootKey) => {
        const s = get();
        const remove = new Set<string>();
        const dropEdges = new Set<string>();
        const expansions = { ...s.expansions };
        const collapse = (key: string) => {
          const rec = expansions[key];
          if (!rec) return;
          delete expansions[key];
          rec.edges.forEach((e) => dropEdges.add(e));
          for (const id of rec.nodes) {
            if (!s.nodes[id] || s.pinned[id] || id === s.rootId) continue;
            remove.add(id);
            // Anything expanded out of a node that is going away goes with it.
            for (const k of Object.keys(expansions)) if (k.startsWith(`${id}|`)) collapse(k);
          }
        };
        collapse(rootKey);
        const [parentId, action] = rootKey.split('|') as [string, string];
        remove.add(`more:${parentId}:${action.split(':')[0]}`);
        const nodes = { ...s.nodes };
        const edges = { ...s.edges };
        for (const id of remove) delete nodes[id];
        for (const [k, e] of Object.entries(edges)) if (dropEdges.has(k) || remove.has(e.from) || remove.has(e.to)) delete edges[k];
        const removed = [...remove].filter((id) => s.nodes[id] && !id.startsWith('more:')).length;
        set({ ...pushHistory(s), nodes, edges, expansions, selected: s.selected && remove.has(s.selected) ? null : s.selected, multi: [] });
        return removed;
      },
      hideNodes: (ids) => {
        const s = get();
        const hidden = { ...s.hidden };
        ids.forEach((i) => (hidden[i] = true));
        set({ ...pushHistory(s), hidden, selected: null });
      },
      unhideAll: () => set((s) => ({ ...pushHistory(s), hidden: {} })),
      togglePin: (id) =>
        set((s) => {
          const pinned = { ...s.pinned };
          if (pinned[id]) delete pinned[id];
          else pinned[id] = true;
          return { pinned };
        }),
      setPositions: (p) => set((s) => ({ positions: { ...s.positions, ...p } })),
      select: (id) => set({ selected: id, selectedEdge: null }),
      selectEdge: (id) => set({ selectedEdge: id, selected: null }),
      // React Flow reports selection on every node update; ignore reports that change nothing,
      // otherwise the store update re-renders the canvas and re-triggers the report in a loop.
      setMulti: (ids) => set((s) => (s.multi.length === ids.length && s.multi.every((x, i) => x === ids[i]) ? s : { multi: ids })),
      setHighlight: (h) => set({ highlight: h }),
      setPending: (id, v) =>
        set((s) => {
          const pending = { ...s.pending };
          if (v) pending[id] = v;
          else delete pending[id];
          return { pending };
        }),
      setTitle: (title) => set({ title }),
      setFindings: (findings) => set({ findings }),
      setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
      setTimeRange: (timeRange) => set({ timeRange }),
      setLayoutMode: (layoutMode) => set({ layoutMode }),
      addNote: (n) => set((s) => ({ ...pushHistory(s), notes: [...s.notes, n] })),
      updateNote: (id, patch) => set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) })),
      removeNote: (id) => set((s) => ({ ...pushHistory(s), notes: s.notes.filter((n) => n.id !== id) })),
      groupAsCluster: (ids) => {
        const s = get();
        const members = ids.filter((i) => s.nodes[i]?.kind === 'wallet');
        if (members.length < 2) return;
        const cid = `cluster:manual-${Date.now().toString(36)}`;
        const nodes = { ...s.nodes, [cid]: { id: cid, kind: 'cluster' as const, label: `Group · ${members.length} wallets`, labels: [], meta: { members: members.map((m) => s.nodes[m]!.address), manual: true, reason: 'Grouped manually by the analyst' } } };
        const edges = { ...s.edges };
        for (const m of members) edges[`MEMBER_OF:${m}->${cid}`] = { id: `MEMBER_OF:${m}->${cid}`, kind: 'MEMBER_OF', from: m, to: cid, evidence: [{ signatures: [], source: 'derived', confidence: 1, explanation: 'Grouped manually by the analyst (not an inferred link)' }] };
        const xs = members.map((m) => s.positions[m]).filter(Boolean) as Pos[];
        const positions = { ...s.positions, [cid]: { x: Math.max(...xs.map((p) => p.x)) + 260, y: xs.reduce((a, p) => a + p.y, 0) / xs.length } };
        set({ ...pushHistory(s), nodes, edges, positions, expandedClusters: { ...s.expandedClusters, [cid]: true } });
      },
      toggleCluster: (id) =>
        set((s) => {
          const e = { ...s.expandedClusters };
          if (e[id]) delete e[id];
          else e[id] = true;
          return { expandedClusters: e };
        }),
      setMeta: (m) => set((s) => ({ id: m.id !== undefined ? m.id : s.id, slug: m.slug !== undefined ? m.slug : s.slug, isPublic: m.isPublic ?? s.isPublic })),
      undo: () => {
        const s = get();
        const prev = s.past[s.past.length - 1];
        if (!prev) return;
        set({ ...prev, past: s.past.slice(0, -1), future: [snap(s), ...s.future] });
      },
      redo: () => {
        const s = get();
        const next = s.future[0];
        if (!next) return;
        set({ ...next, past: [...s.past, snap(s)], future: s.future.slice(1) });
      },
      toast: (t) => {
        const id = t.id ?? Math.random().toString(36).slice(2);
        set((s) => ({ toasts: [...s.toasts.filter((x) => x.id !== id), { ...t, id }] }));
        if (t.tone !== 'progress') setTimeout(() => get().dismissToast(id), t.tone === 'error' ? 8000 : 4000);
        return id;
      },
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: 'cliff.workspace',
      storage: createJSONStorage(() => {
        try {
          return localStorage;
        } catch {
          return sessionStorage;
        }
      }),
      partialize: (s) => ({ id: s.id, slug: s.slug, isPublic: s.isPublic, title: s.title, nodes: s.nodes, edges: s.edges, positions: s.positions, pinned: s.pinned, hidden: s.hidden, notes: s.notes, expansions: s.expansions, rootId: s.rootId, layoutMode: s.layoutMode, filters: s.filters }),
    },
  ),
);
