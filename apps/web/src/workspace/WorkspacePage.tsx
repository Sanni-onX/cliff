import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import * as Popover from '@radix-ui/react-popover';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  EXPAND_ACTIONS,
  THRESHOLDS,
  type BaseNode,
  type EdgeKind,
  type ExpandAction,
  type GraphPatch,
  type SavedInvestigation,
} from '@cliff/core';
import { api, expandNode } from '../lib/api';
import { useRisk } from '../lib/queries';
import { Canvas, type CanvasModel } from './Canvas';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { expansionKey, useWorkspace, type WorkspaceState } from './store';
import { NodeActions } from './NodeActions';
import { computeLayout } from './layout';
import { exportFindingsCsv, exportImage, exportJson } from './exporters';
import { EDGE_COLOR } from './edges';
import { FindingsList } from '../components/Dossier';
import { Icon } from '../components/Icon';
import { Banner, Progress, Skeleton, Tip } from '../components/ui';
import { explorerAccount } from '../lib/config';
import { isSmartMoney } from './nodes';

/** Highlight id used when the toolbar's "Smart money" toggle spotlights smart-money wallets. */
const SMART_HIGHLIGHT = '__smart_money';

const ALL_KINDS: EdgeKind[] = ['DEPLOYED', 'FUNDED', 'TRANSFERRED', 'HOLDS', 'TRADED', 'SAME_SLOT_BUY', 'SIBLING', 'LP_PROVIDED', 'POOL_OF', 'MEMBER_OF'];

function useModel(): CanvasModel {
  return useWorkspace((s: WorkspaceState) => s) as unknown as CanvasModel;
}

/** BFS path finder over the current graph (undirected), up to maxHops. */
function findPath(edges: { id: string; from: string; to: string }[], a: string, b: string, maxHops = 6): { nodes: string[]; edges: string[] } | null {
  const adj = new Map<string, { n: string; e: string }[]>();
  for (const e of edges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), { n: e.to, e: e.id }]);
    adj.set(e.to, [...(adj.get(e.to) ?? []), { n: e.from, e: e.id }]);
  }
  const prev = new Map<string, { n: string; e: string } | null>([[a, null]]);
  let frontier = [a];
  for (let d = 0; d < maxHops && frontier.length; d++) {
    const next: string[] = [];
    for (const c of frontier)
      for (const x of adj.get(c) ?? [])
        if (!prev.has(x.n)) {
          prev.set(x.n, { n: c, e: x.e });
          if (x.n === b) {
            const nodes = [b];
            const es: string[] = [];
            let cur = b;
            while (prev.get(cur)) {
              const p = prev.get(cur)!;
              es.push(p.e);
              nodes.push(p.n);
              cur = p.n;
            }
            return { nodes, edges: es };
          }
          next.push(x.n);
        }
    frontier = next;
  }
  return null;
}

function Workspace() {
  const [params, setParams] = useSearchParams();
  const { id: savedId } = useParams();
  const nav = useNavigate();
  const rf = useReactFlow();
  // Fit after React Flow has measured new nodes: a fit at 80ms can run before measurement and leave a
  // lone node at the origin under the toolbar, so fit again once layout has settled.
  // Whole-graph fits leave room for the floating toolbar, inspector, timeline and the node toolbar
  // under the selection, so nothing lands underneath a panel. Kept in a ref so callbacks stay stable.
  // React Flow reads bare numbers in a padding object as fractions of the viewport, so these must carry 'px'.
  const fitPad = useRef<{ top: `${number}px`; left: `${number}px`; right: `${number}px`; bottom: `${number}px` }>({ top: '72px', left: '48px', right: '400px', bottom: '140px' });
  const fitAll = useCallback((duration = 300) => void rf.fitView({ padding: fitPad.current, maxZoom: 1.1, duration }), [rf]);
  const fitSoon = useCallback(() => {
    for (const ms of [80, 400]) setTimeout(() => fitAll(), ms);
  }, [fitAll]);
  const qc = useQueryClient();
  const ws = useWorkspace();
  const model = useModel();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [hops, setHops] = useState<number>(THRESHOLDS.funding.defaultHops);
  // Findings start closed to keep the canvas calm; the toolbar toggle opens them.
  const [showFindings, setShowFindings] = useState(false);
  // Below laptop width the inspector would cover most of the graph, so it starts hidden there
  // and opens when something is selected.
  const narrow = typeof window !== 'undefined' && window.innerWidth < 1024;
  const [showInspector, setShowInspector] = useState(!narrow);
  const [showTimeline, setShowTimeline] = useState(true);
  const [search, setSearch] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [seeding, setSeeding] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // Expansions in flight, keyed like store.expansions, so their toolbar toggle shows a spinner.
  const [running, setRunning] = useState<Record<string, true>>({});
  // The node toolbar shows while the pointer is on the selected node or on the bar. Leaving starts a
  // short timer so the pointer can cross the gap between node and bar without the bar vanishing.
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const [hoverBar, setHoverBar] = useState(false);
  const [barOpen, setBarOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();

  // Findings follow the selected token, else the root token.
  const tokenNodeId = ws.selected && ws.nodes[ws.selected]?.kind === 'token' ? ws.selected : Object.values(ws.nodes).find((n) => n.id === ws.rootId && n.kind === 'token')?.id ?? Object.values(ws.nodes).find((n) => n.kind === 'token')?.id ?? null;
  const focusMint = tokenNodeId ? ws.nodes[tokenNodeId]?.address : undefined;
  const risk = useRisk(focusMint);
  useEffect(() => {
    if (risk.data) ws.setFindings(risk.data.findings);
  }, [risk.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const runExpand = useCallback(
    async (node: BaseNode, action: ExpandAction, extra: { cursor?: string; meta?: Record<string, unknown> } = {}) => {
      const s = useWorkspace.getState();
      const parentId = node.kind === 'more' ? (node.meta.parentId as string) : node.id;
      const label = Object.values(EXPAND_ACTIONS).flat().find((a) => a.action === action)?.label ?? action;
      const runKey = expansionKey(parentId, action, extra.meta);
      setRunning((r) => ({ ...r, [runKey]: true }));
      const toastId = s.toast({ text: `${label}…`, tone: 'progress', pct: 0 });
      s.setPending(parentId, { stage: 'Starting', pct: 0 });
      try {
        const patch: GraphPatch = await expandNode(parentId, action, { cursor: extra.cursor, hops: action === 'wallet.funding' ? hops : undefined, meta: extra.meta ?? (action === 'cluster.expand' ? s.nodes[parentId]?.meta : undefined) }, (st) => {
          useWorkspace.getState().setPending(parentId, { stage: st.stage, pct: st.pct });
          useWorkspace.getState().toast({ id: toastId, text: st.stage, tone: 'progress', pct: st.pct });
        });
        const added = useWorkspace.getState().addPatch(patch, parentId, { action, params: extra.meta });
        // New nodes fan out from the parent and can land outside the viewport: bring them into view.
        if (added.length) fitSoon();
        s.dismissToast(toastId);
        const msg = added.length ? `${label}: ${added.length} new node${added.length === 1 ? '' : 's'}${patch.truncated ? ` (+${patch.remaining} more available)` : ''}` : `${label}: nothing new found`;
        useWorkspace.getState().toast({ text: [msg, ...(patch.notes ?? [])].join(' · '), tone: patch.degraded ? 'error' : 'info' });
        if (focusMint) void qc.invalidateQueries({ queryKey: ['risk', focusMint] });
      } catch (e) {
        s.dismissToast(toastId);
        useWorkspace.getState().toast({ text: `${label} failed: ${(e as Error).message}`, tone: 'error' });
      } finally {
        useWorkspace.getState().setPending(parentId, null);
        setRunning(({ [runKey]: _, ...rest }) => rest);
      }
    },
    [hops, focusMint, qc, fitSoon],
  );

  // Seed from URL or load saved.
  useEffect(() => {
    const seed = params.get('seed');
    const expand = params.get('expand') as ExpandAction | null;
    if (savedId) {
      setSeeding('Loading investigation');
      api<SavedInvestigation>(`/api/investigations/${savedId}`)
        .then((inv) => {
          ws.loadSaved({ id: inv.id, slug: inv.slug, isPublic: inv.isPublic, title: inv.title, nodes: inv.graph.nodes, edges: inv.graph.edges, positions: inv.layout, notes: inv.notes, findings: inv.findings });
          setTimeout(() => fitAll(0), 50);
        })
        .catch((e) => ws.toast({ text: (e as Error).message, tone: 'error' }))
        .finally(() => setSeeding(null));
      return;
    }
    if (!seed) return;
    const [kind, id] = [seed.slice(0, seed.indexOf(':')), seed.slice(seed.indexOf(':') + 1)];
    if (!['token', 'wallet', 'transaction'].includes(kind) || !id) return;
    setSeeding(`Loading ${kind}`);
    ws.reset();
    api<GraphPatch>('/api/graph/seed', { json: { kind, id } })
      .then(async (p) => {
        const s = useWorkspace.getState();
        s.addPatch(p, null);
        const root = p.nodes[0];
        if (root) {
          s.setTitle(`${root.kind === 'token' ? (root.meta.symbol as string) ?? 'Token' : root.kind === 'wallet' ? 'Wallet' : 'Transaction'} ${root.address?.slice(0, 4) ?? ''}… investigation`);
          s.select(root.id);
          const auto: ExpandAction[] = expand ? [expand] : root.kind === 'token' ? ['token.deployer', 'token.pools'] : [];
          for (const a of auto) await runExpand(root, a);
        }
        fitSoon();
      })
      .catch((e) => ws.toast({ text: `Could not load: ${(e as Error).message}`, tone: 'error' }))
      .finally(() => {
        setSeeding(null);
        setParams({}, { replace: true });
      });
  }, [savedId, params.get('seed')]); // eslint-disable-line react-hooks/exhaustive-deps

  const relayout = useCallback(
    async (mode = useWorkspace.getState().layoutMode) => {
      const s = useWorkspace.getState();
      const ns = Object.values(s.nodes).filter((n) => !s.hidden[n.id]);
      const pos = await computeLayout(ns, Object.values(s.edges), mode, s.selected ?? s.rootId, s.pinned, s.positions);
      s.setPositions(pos);
      setTimeout(() => fitAll(), 30);
    },
    [fitAll],
  );

  const save = async (makePublic?: boolean) => {
    setSaving(true);
    const s = useWorkspace.getState();
    const body = {
      title: s.title,
      graph: { nodes: Object.values(s.nodes), edges: Object.values(s.edges) },
      layout: s.positions,
      notes: s.notes,
      findings: s.findings,
      isPublic: makePublic ?? s.isPublic,
    };
    try {
      const r = s.id ? await api<{ id: string; slug: string }>(`/api/investigations/${s.id}`, { method: 'PUT', json: body }) : await api<{ id: string; slug: string }>('/api/investigations', { json: body });
      s.setMeta({ id: r.id, slug: r.slug, isPublic: body.isPublic });
      if (makePublic) {
        const url = `${location.origin}/s/${r.slug}`;
        await navigator.clipboard.writeText(url).catch(() => {});
        s.toast({ text: `Public read-only link copied: ${url}`, tone: 'info' });
      } else s.toast({ text: 'Investigation saved', tone: 'info' });
      void qc.invalidateQueries({ queryKey: ['investigations'] });
      if (!savedId) nav(`/investigate/${r.id}`, { replace: true });
    } catch (e) {
      s.toast({ text: `Save failed: ${(e as Error).message}`, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // Keyboard shortcuts.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return;
      const s = useWorkspace.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        return e.shiftKey ? s.redo() : s.undo();
      }
      if (mod && e.key.toLowerCase() === 'y') return s.redo();
      if (mod) return;
      const sel = s.selected ? s.nodes[s.selected] : null;
      switch (e.key) {
        case 'Escape':
          s.setHighlight(null);
          s.select(null);
          setMenu(null);
          setSearch(null);
          break;
        case '/':
          e.preventDefault();
          setSearch('');
          setTimeout(() => searchRef.current?.focus(), 10);
          break;
        case 'e':
        case 'E':
          if (sel) {
            const pos = rf.flowToScreenPosition(s.positions[sel.id] ?? { x: 0, y: 0 });
            setMenu({ id: sel.id, x: pos.x + 40, y: pos.y + 40 });
          }
          break;
        case 'f':
        case 'F':
          if (sel) rf.fitView({ nodes: [{ id: sel.id }], padding: fitPad.current, duration: 300, maxZoom: 1.2 });
          else fitAll();
          break;
        case 'l':
        case 'L': {
          const order = ['layered', 'radial', 'force'] as const;
          const next = order[(order.indexOf(s.layoutMode) + 1) % 3]!;
          s.setLayoutMode(next);
          void relayout(next);
          s.toast({ text: `Layout: ${next}`, tone: 'info' });
          break;
        }
        case 'n':
        case 'N':
          s.addNote({ id: Math.random().toString(36).slice(2), nodeId: sel?.id ?? null, text: '' });
          break;
        case 'h':
        case 'H':
          if (s.multi.length > 1) s.hideNodes(s.multi);
          else if (sel) s.hideNodes([sel.id]);
          break;
        case 'Backspace':
        case 'Delete':
          if (s.multi.length > 1) s.removeNodes(s.multi);
          else if (sel) s.removeNodes([sel.id]);
          break;
        case '?':
          setHelp(true);
          break;
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [rf, relayout, fitAll]);

  const selNode = ws.selected ? ws.nodes[ws.selected] ?? null : null;
  const selEdge = ws.selectedEdge ? ws.edges[ws.selectedEdge] ?? null : null;
  const menuNode = menu ? ws.nodes[menu.id] : null;
  const nodeCount = Object.keys(ws.nodes).length;
  const edgeCount = Object.keys(ws.edges).length;
  const searchHits = useMemo(() => {
    if (search === null || !search.trim()) return [];
    const q = search.toLowerCase();
    return Object.values(ws.nodes).filter((n) => (n.label ?? '').toLowerCase().includes(q) || (n.address ?? '').toLowerCase().includes(q) || String(n.meta.symbol ?? '').toLowerCase().includes(q)).slice(0, 8);
  }, [search, ws.nodes]);

  const smartIds = useMemo(() => Object.values(ws.nodes).filter(isSmartMoney).map((n) => n.id), [ws.nodes]);
  const isSmall = typeof window !== 'undefined' && window.innerWidth < 768;
  const multiPath = ws.multi.length === 2 ? ws.multi : null;

  // Floating chrome geometry: the canvas is full-bleed and panels sit over it.
  const INSPECTOR_W = 360;
  const TIMELINE_H = showTimeline ? 34 : 28;
  const rightInset = showInspector && !narrow ? INSPECTOR_W + 24 : showInspector ? 12 : 56;
  useEffect(() => {
    if (narrow && (ws.selected || ws.selectedEdge)) setShowInspector(true);
  }, [narrow, ws.selected, ws.selectedEdge]);
  const bottomInset = TIMELINE_H + 20;
  const smartActive = ws.highlight?.findingId === SMART_HIGHLIGHT;
  const wantBar = !!ws.selected && (hoverNode === ws.selected || hoverBar);
  useEffect(() => {
    clearTimeout(hideTimer.current);
    if (wantBar) setBarOpen(true);
    else hideTimer.current = setTimeout(() => setBarOpen(false), 220);
    return () => clearTimeout(hideTimer.current);
  }, [wantBar]);
  fitPad.current = { top: '72px', left: `${showFindings ? 360 : 48}px`, right: `${rightInset + 40}px`, bottom: `${bottomInset + 60}px` };

  return (
    <div className="flex-1 min-h-0 relative overflow-hidden">
      {/* toolbar: transparent strip, controls grouped into floating capsules */}
      <div className={`absolute top-3 left-3 z-20 flex items-center gap-2 ${narrow ? "overflow-x-auto no-scrollbar pointer-events-auto" : "pointer-events-none"}`} style={{ right: rightInset }}>
        <div className="float-pill !shrink pointer-events-auto pl-3 pr-2 min-w-[7rem]">
          <input className="bg-transparent text-sm font-medium outline-none rounded px-1 min-w-0 w-full max-w-56 focus:bg-s2" value={ws.title} onChange={(e) => ws.setTitle(e.target.value)} aria-label="Investigation title" />
          <span className="hidden xl:inline text-[11px] text-ink3 mono whitespace-nowrap px-1">
            {nodeCount} nodes · {edgeCount} edges
          </span>
        </div>
        <div className="float-pill pointer-events-auto">
          <button className={`btn-ghost ${showFindings ? 'text-accent' : ''}`} onClick={() => setShowFindings((v) => !v)} aria-pressed={showFindings} aria-label="Findings">
            <Icon name="alert" size={14} /> <span className="hidden xl:inline">Findings</span>
          </button>
          <Tip content={smartIds.length ? 'Highlight smart-money wallets on the canvas' : 'No smart-money wallets on the canvas yet — expand top traders or holders'}>
            <button
              className={`btn-ghost ${smartActive ? '!text-[var(--smart)] !bg-[rgb(227_179_65/0.12)]' : ''}`}
              disabled={!smartIds.length}
              aria-pressed={smartActive}
              aria-label="Highlight smart money"
              onClick={() => {
                if (smartActive) return ws.setHighlight(null);
                ws.setHighlight({ nodes: smartIds, edges: [], findingId: SMART_HIGHLIGHT });
                rf.fitView({ nodes: smartIds.map((id) => ({ id })), padding: fitPad.current, duration: 300, maxZoom: 1.2 });
              }}
            >
              <Icon name="star" size={14} className="text-[var(--smart)]" /> <span className="hidden xl:inline">Smart money</span>
              {smartIds.length ? <span className="mono text-[11px]">{smartIds.length}</span> : null}
            </button>
          </Tip>
        </div>
        <div className="float-pill pointer-events-auto">
        <Tip content="Undo (Ctrl+Z)">
          <button className="btn-ghost" onClick={ws.undo} disabled={!ws.past.length} aria-label="Undo">
            <Icon name="undo" size={15} />
          </button>
        </Tip>
        <Tip content="Redo (Ctrl+Shift+Z)">
          <button className="btn-ghost" onClick={ws.redo} disabled={!ws.future.length} aria-label="Redo">
            <Icon name="redo" size={15} />
          </button>
        </Tip>
        <select
          className="h-7 rounded-full bg-transparent text-xs text-ink2 px-2 outline-none hover:bg-s3 focus:bg-s3"
          value={ws.layoutMode}
          aria-label="Layout"
          onChange={(e) => {
            const m = e.target.value as WorkspaceState['layoutMode'];
            ws.setLayoutMode(m);
            void relayout(m);
          }}
        >
          <option value="layered">Layered</option>
          <option value="radial">Radial</option>
          <option value="force">Force</option>
        </select>
        <Tip content="Re-layout">
          <button className="btn-ghost" onClick={() => relayout()} aria-label="Re-layout">
            <Icon name="layout" size={14} />
          </button>
        </Tip>
        <Popover.Root>
          <Popover.Trigger asChild>
            <button className="btn-ghost" aria-label="Filters">
              <Icon name="filter" size={14} />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content sideOffset={6} className="z-50 card p-3 w-72 text-sm space-y-3 shadow-xl">
              <div>
                <div className="label-meta mb-1.5">Edge kinds</div>
                <div className="grid grid-cols-2 gap-1">
                  {ALL_KINDS.map((k) => (
                    <label key={k} className="flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={ws.filters.kinds[k] !== false} onChange={(e) => ws.setFilters({ kinds: { ...ws.filters.kinds, [k]: e.target.checked } })} />
                      <span className="h-2 w-2 rounded-full" style={{ background: EDGE_COLOR[k] }} />
                      {k.replace(/_/g, ' ').toLowerCase()}
                    </label>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={ws.filters.hideInfra} onChange={(e) => ws.setFilters({ hideInfra: e.target.checked })} /> Hide labeled CEX / programs
              </label>
              <label className="flex items-center gap-2 text-xs">
                Min USD amount
                <input type="number" min={0} className="input h-7 w-24 mono" value={ws.filters.minAmount} onChange={(e) => ws.setFilters({ minAmount: Number(e.target.value) || 0 })} />
              </label>
              {Object.keys(ws.hidden).length ? (
                <button className="btn" onClick={ws.unhideAll}>
                  Show {Object.keys(ws.hidden).length} hidden
                </button>
              ) : null}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        </div>
        <div className="ml-auto float-pill pointer-events-auto">
          {multiPath ? (
            <button
              className="btn-ghost text-accent"
              onClick={() => {
                const p = findPath(Object.values(ws.edges), multiPath[0]!, multiPath[1]!);
                if (p) ws.setHighlight({ nodes: p.nodes, edges: p.edges });
                else ws.toast({ text: 'No connection within 6 hops among known edges', tone: 'info' });
              }}
            >
              <Icon name="route" size={14} /> Find connection
            </button>
          ) : null}
          {ws.multi.length > 1 ? (
            <button className="btn-ghost text-accent" onClick={() => ws.groupAsCluster(ws.multi)}>
              <Icon name="cluster" size={14} /> Group ({ws.multi.length})
            </button>
          ) : null}
          <button className="btn-ghost disabled:opacity-40" onClick={() => save()} disabled={saving || nodeCount === 0} aria-label="Save investigation">
            <Icon name="save" size={14} /> <span className="hidden xl:inline">Save</span>
          </button>
          <button className="btn-ghost disabled:opacity-40" onClick={() => save(true)} disabled={saving || nodeCount === 0} aria-label="Copy public read-only link">
            <Icon name="share" size={14} /> <span className="hidden xl:inline">Share</span>
          </button>
          <Popover.Root>
            <Popover.Trigger asChild>
              <button className="btn-ghost disabled:opacity-40" disabled={nodeCount === 0} aria-label="Export">
                <Icon name="download" size={14} /> <span className="hidden xl:inline">Export</span>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content sideOffset={6} align="end" className="z-50 card p-1 w-48 shadow-xl">
                {[
                  ['PNG image', () => exportImage('png', rf.getNodes(), ws.title)],
                  ['SVG image', () => exportImage('svg', rf.getNodes(), ws.title)],
                  ['Graph JSON (with evidence)', () => exportJson(ws.title, Object.values(ws.nodes), Object.values(ws.edges), ws.findings)],
                  ['Findings CSV', () => exportFindingsCsv(ws.title, ws.findings)],
                ].map(([l, fn]) => (
                  <button
                    key={l as string}
                    className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-s3"
                    onClick={() =>
                      Promise.resolve()
                        .then(fn as () => unknown)
                        .catch((e) => ws.toast({ text: `Export failed: ${e instanceof Error ? e.message : 'an image on the canvas could not be read'}`, tone: 'error' }))
                    }
                  >
                    {l as string}
                  </button>
                ))}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <Tip content="Keyboard shortcuts (?)">
            <button className="btn-ghost" onClick={() => setHelp(true)} aria-label="Shortcuts">
              <Icon name="keyboard" size={15} />
            </button>
          </Tip>
        </div>
      </div>
      {!showInspector ? (
        <Tip content="Show inspector">
          <button className="absolute top-3 right-3 z-20 float-pill pointer-events-auto" onClick={() => setShowInspector(true)} aria-label="Show inspector">
            <span className="btn-ghost px-1.5">
              <Icon name="info" size={15} />
            </span>
          </button>
        </Tip>
      ) : null}
      {isSmall ? (
        <div className="absolute left-3 right-3 top-16 z-20">
          <Banner tone="info">Editing investigations needs a desktop screen. You can pan and zoom here, or open token and wallet pages.</Banner>
        </div>
      ) : null}

      <div className="absolute inset-0">
        <div className="h-full">
          <div className="h-full relative">
            {nodeCount === 0 && !seeding ? (
              <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
                <div className="text-center text-ink3 text-sm max-w-sm pointer-events-auto">
                  <div className="text-ink1 text-md mb-1">Empty canvas</div>
                  Press <kbd className="mono border border-line rounded px-1">Ctrl K</kbd> and paste a mint, wallet or signature — or start from an example on the home page.
                </div>
              </div>
            ) : null}
            {seeding ? (
              <div className="absolute inset-0 z-10 flex items-center justify-center">
                <div className="card p-4 w-80 space-y-2">
                  <div className="text-sm">{seeding}…</div>
                  <Skeleton className="h-2" />
                </div>
              </div>
            ) : null}
            <Canvas
              model={model}
              readOnly={isSmall}
              insets={{ bottom: 12, right: rightInset }}
              onSelect={(id) => {
                ws.select(id);
                setMenu(null);
              }}
              onSelectEdge={(id) => ws.selectEdge(id)}
              onNodeDoubleClick={(id, x, y) => setMenu({ id, x, y })}
              onNodeContextMenu={(id, x, y) => setMenu({ id, x, y })}
              onPaneClick={() => {
                setMenu(null);
                ws.select(null);
              }}
              onPositions={(p) => {
                const notes: Record<string, { x: number; y: number }> = {};
                const nodes: typeof p = {};
                for (const [k, v] of Object.entries(p)) (k.startsWith('note:') ? (notes[k.slice(5)] = v) : (nodes[k] = v));
                if (Object.keys(nodes).length) ws.setPositions(nodes);
                for (const [k, v] of Object.entries(notes)) ws.updateNote(k, v);
              }}
              onMulti={(ids) => ws.setMulti(ids)}
              onNodeHover={setHoverNode}
              onNoteChange={(id, text) => ws.updateNote(id, { text })}
              onNoteRemove={(id) => ws.removeNote(id)}
              onMoreClick={(n) => runExpand(n, n.meta.action as ExpandAction, { cursor: n.meta.cursor as string, meta: n.meta.params as Record<string, unknown> })}
            >
              {selNode && !isSmall && !menu ? <NodeActions node={selNode} running={running} visible={barOpen} onHover={setHoverBar} onAdd={(a, p) => void runExpand(selNode, a, { meta: p })} /> : null}
            </Canvas>

            {/* Findings rail */}
            {showFindings ? (
              <aside className="absolute left-3 top-16 w-80 max-h-[calc(100%-5rem)] float-panel flex flex-col z-10" style={{ bottom: bottomInset }} aria-label="Findings">
                <header className="flex items-center justify-between px-4 py-2.5 border-b border-line/60">
                  <span className="text-sm font-semibold">Findings{focusMint && ws.nodes[tokenNodeId!] ? ` · ${String(ws.nodes[tokenNodeId!]!.meta.symbol ?? '')}` : ''}</span>
                  <button className="btn-ghost" onClick={() => setShowFindings(false)} aria-label="Collapse findings">
                    <Icon name="x" size={13} />
                  </button>
                </header>
                <div className="flex-1 overflow-auto p-3">
                  {!focusMint ? (
                    <div className="text-sm text-ink3">Add a token to the canvas to grade its risk.</div>
                  ) : risk.isLoading ? (
                    <Skeleton className="h-48" />
                  ) : risk.isError ? (
                    <Banner tone="error" onRetry={() => risk.refetch()}>
                      {(risk.error as Error).message}
                    </Banner>
                  ) : risk.data ? (
                    <FindingsList
                      risk={risk.data}
                      activeId={ws.highlight?.findingId ?? null}
                      onSelect={(fid) => {
                        const f = risk.data!.findings.find((x) => x.id === fid)!;
                        if (ws.highlight?.findingId === fid) return ws.setHighlight(null);
                        const present = f.evidenceNodeIds.filter((n) => ws.nodes[n]);
                        ws.setHighlight({ nodes: present, edges: f.evidenceEdgeIds, findingId: fid });
                        if (present.length) rf.fitView({ nodes: present.map((id) => ({ id })), padding: fitPad.current, duration: 300, maxZoom: 1.2 });
                        const missing = f.evidenceNodeIds.length - present.length;
                        if (missing > 0) ws.toast({ text: `${missing} evidence node${missing === 1 ? ' is' : 's are'} not on the canvas yet — expand the related node to add them.`, tone: 'info' });
                      }}
                    />
                  ) : null}
                </div>
                <footer className="px-4 py-2 border-t border-line/60 flex justify-between items-center">
                  <span className="text-[11px] text-ink3">Click a finding to highlight its evidence · Esc clears</span>
                </footer>
              </aside>
            ) : null}

            {/* in-graph search */}
            {search !== null ? (
              <div className="absolute left-1/2 -translate-x-1/2 top-16 z-30 w-96 float-panel p-2">
                <input ref={searchRef} className="input w-full" placeholder="Find in graph…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSearch(null)} />
                {searchHits.map((n) => (
                  <button
                    key={n.id}
                    className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-s3 flex justify-between"
                    onClick={() => {
                      ws.select(n.id);
                      rf.fitView({ nodes: [{ id: n.id }], padding: fitPad.current, duration: 300, maxZoom: 1.2 });
                      setSearch(null);
                    }}
                  >
                    <span>{(n.meta.symbol as string) ?? n.label ?? n.kind}</span>
                    <span className="mono text-xs text-ink3">{n.address?.slice(0, 8)}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {/* expand / context menu */}
            {menu && menuNode ? (
              <div className="fixed z-30 card w-60 p-1 shadow-xl" style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.min(menu.y, window.innerHeight - 380) }} role="menu" onMouseLeave={() => undefined}>
                <div className="px-2 py-1 label-meta">Expand</div>
                {[
                  ...(EXPAND_ACTIONS[menuNode.kind] ?? []).map((a) => ({ ...a, meta: undefined as Record<string, unknown> | undefined })),
                  ...(menuNode.kind === 'token' ? [{ action: 'token.holders' as ExpandAction, label: 'Show holder clusters', heavy: true, meta: { clustered: true } as Record<string, unknown> | undefined }] : []),
                ].map((a) => {
                  const key = expansionKey(menuNode.id, a.action, a.meta);
                  const on = !!ws.expansions[key];
                  return (
                    <button
                      key={key}
                      role="menuitem"
                      className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-s3 flex items-center justify-between"
                      onClick={() => {
                        setMenu(null);
                        if (on) ws.collapseExpansion(key);
                        else void runExpand(menuNode, a.action, { meta: a.meta });
                      }}
                    >
                      <span className={on ? 'text-accent' : ''}>{on ? a.label.replace(/^(Show|Find|Trace|Expand) /, 'Remove ') : a.label}</span>
                      {a.heavy && !on ? <span className="text-[10px] text-ink3">scan</span> : null}
                    </button>
                  );
                })}
                {menuNode.kind === 'wallet' ? (
                  <label className="flex items-center justify-between px-2 py-1 text-xs text-ink3">
                    Funding hops
                    <input type="number" min={1} max={THRESHOLDS.funding.maxHops} value={hops} onChange={(e) => setHops(Math.min(THRESHOLDS.funding.maxHops, Math.max(1, Number(e.target.value))))} className="input h-6 w-12 mono" />
                  </label>
                ) : null}
                <div className="h-px bg-line my-1" />
                {[
                  ['Pin / unpin', () => ws.togglePin(menuNode.id)],
                  ['Hide', () => ws.hideNodes([menuNode.id])],
                  ['Add note', () => ws.addNote({ id: Math.random().toString(36).slice(2), nodeId: menuNode.id, text: '' })],
                  ['Set as focus', () => (ws.select(menuNode.id), ws.setLayoutMode('radial'), void relayout('radial'))],
                  ...(menuNode.kind === 'cluster' ? [['Collapse / expand members', () => ws.toggleCluster(menuNode.id)] as const] : []),
                  ...(menuNode.address ? [['Copy address', () => navigator.clipboard.writeText(menuNode.address!)] as const, ['Open in explorer', () => window.open(explorerAccount(menuNode.address!), '_blank')] as const] : []),
                  ['Remove from canvas', () => ws.removeNodes([menuNode.id])],
                ].map(([l, fn]) => (
                  <button
                    key={l as string}
                    role="menuitem"
                    className="w-full text-left px-2 py-1.5 text-sm rounded hover:bg-s3 text-ink2"
                    onClick={() => {
                      setMenu(null);
                      (fn as () => void)();
                    }}
                  >
                    {l as string}
                  </button>
                ))}
              </div>
            ) : null}

            {/* toasts */}
            <div className="absolute z-20 space-y-2 w-80" style={{ right: rightInset, bottom: bottomInset }} aria-live="polite">
              {ws.toasts.map((t) => (
                <div key={t.id} className="float-panel !rounded-xl px-3 py-2 text-sm" style={{ borderColor: t.tone === 'error' ? 'var(--risk-critical)' : undefined }}>
                  {t.tone === 'progress' ? <Progress stage={t.text} pct={t.pct ?? 0} /> : <div className="flex gap-2"><span className="flex-1 text-ink2">{t.text}</span><button onClick={() => ws.dismissToast(t.id)} aria-label="Dismiss" className="text-ink3"><Icon name="x" size={12} /></button></div>}
                </div>
              ))}
            </div>
          </div>
          {/* timeline: a short floating strip along the bottom */}
          {showTimeline ? (
            <div className="absolute left-14 z-10 float-pill !flex !p-0 overflow-hidden" style={{ right: rightInset + 170, bottom: 12, height: TIMELINE_H }}>
              <Timeline edges={Object.values(ws.edges)} range={ws.timeRange} onRange={ws.setTimeRange} onCollapse={() => setShowTimeline(false)} />
            </div>
          ) : (
            <button className="absolute left-3 bottom-3 z-10 float-pill px-3 text-xs text-ink2 hover:text-ink1 h-7" onClick={() => setShowTimeline(true)}>
              <Icon name="clock" size={12} /> Timeline
            </button>
          )}
        </div>
        {/* inspector: floating card on the right, hideable */}
        {showInspector ? (
          <aside className="absolute top-3 right-3 bottom-3 z-20 float-panel flex flex-col overflow-hidden" style={{ width: `min(${INSPECTOR_W}px, calc(100vw - 24px))` }} aria-label="Inspector">
            <header className="shrink-0 flex items-center justify-between pl-4 pr-2 py-1.5 border-b border-line/60">
              <span className="label-meta">Inspector</span>
              <button className="btn-ghost px-1.5" onClick={() => setShowInspector(false)} aria-label="Hide inspector">
                <Icon name="x" size={13} />
              </button>
            </header>
            <div className="flex-1 min-h-0 overflow-auto">
              <Inspector node={selNode} edge={selEdge} nodes={ws.nodes} />
            </div>
          </aside>
        ) : null}
      </div>

      <Dialog.Root open={help} onOpenChange={setHelp}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 z-40" />
          <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 card p-5 w-[420px]">
            <Dialog.Title className="text-md font-semibold mb-3">Keyboard shortcuts</Dialog.Title>
            <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-sm">
              {[
                ['Ctrl K', 'Omnibox'],
                ['/', 'Search in graph'],
                ['E', 'Expand selected node'],
                ['F', 'Focus selection / fit'],
                ['L', 'Cycle layout'],
                ['N', 'Add note'],
                ['H', 'Hide selection'],
                ['Delete', 'Remove selection'],
                ['Ctrl Z / Shift', 'Undo / redo'],
                ['Shift-drag', 'Lasso select'],
                ['Esc', 'Clear selection & highlight'],
                ['?', 'This sheet'],
              ].map(([k, v]) => (
                <div key={k} className="contents">
                  <dt>
                    <kbd className="mono text-xs border border-line rounded px-1.5 py-0.5">{k}</kbd>
                  </dt>
                  <dd className="text-ink2">{v}</dd>
                </div>
              ))}
            </dl>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

export function WorkspacePage() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  );
}
