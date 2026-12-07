import type { NodeKind } from '@cliff/core';
import type { LayoutMode, Pos } from './store';

export function nodeSize(kind: NodeKind): { w: number; h: number } {
  switch (kind) {
    case 'token':
      return { w: 96, h: 84 };
    case 'pool':
      return { w: 96, h: 80 };
    case 'cluster':
      return { w: 200, h: 56 };
    case 'transaction':
      return { w: 96, h: 64 };
    case 'more':
      return { w: 120, h: 32 };
    default:
      return { w: 176, h: 48 };
  }
}

// ELK is ~1.4 MB; load it the first time a layout runs, not with the page.
let elkP: Promise<{ layout: (g: any) => Promise<any> }> | null = null;
const getElk = () => (elkP ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default()));

export async function computeLayout(
  nodes: { id: string; kind: NodeKind }[],
  edges: { from: string; to: string }[],
  mode: LayoutMode,
  focusId: string | null,
  pinned: Record<string, true>,
  current: Record<string, Pos>,
): Promise<Record<string, Pos>> {
  if (nodes.length === 0) return {};
  const ids = new Set(nodes.map((n) => n.id));
  const es = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  let out: Record<string, Pos> = {};
  if (mode === 'radial') {
    // BFS rings around the focus node.
    const root = focusId && ids.has(focusId) ? focusId : nodes[0]!.id;
    const adj = new Map<string, string[]>();
    for (const e of es) {
      adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
      adj.set(e.to, [...(adj.get(e.to) ?? []), e.from]);
    }
    const depth = new Map<string, number>([[root, 0]]);
    const q = [root];
    while (q.length) {
      const c = q.shift()!;
      for (const n of adj.get(c) ?? []) if (!depth.has(n)) (depth.set(n, depth.get(c)! + 1), q.push(n));
    }
    let maxD = Math.max(0, ...depth.values());
    for (const n of nodes) if (!depth.has(n.id)) depth.set(n.id, ++maxD);
    const rings = new Map<number, string[]>();
    for (const [id, d] of depth) rings.set(d, [...(rings.get(d) ?? []), id]);
    for (const [d, list] of rings) {
      const r = d * 260;
      list.forEach((id, i) => {
        const a = (2 * Math.PI * i) / list.length;
        out[id] = { x: Math.cos(a) * r, y: Math.sin(a) * r };
      });
    }
  } else {
    const graph = {
      id: 'root',
      layoutOptions: (mode === 'layered'
          ? {
              'elk.algorithm': 'layered',
              'elk.direction': 'RIGHT',
              'elk.layered.spacing.nodeNodeBetweenLayers': '120',
              'elk.spacing.nodeNode': '24',
              'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
              'elk.separateConnectedComponents': 'true',
            }
          : { 'elk.algorithm': 'force', 'elk.force.iterations': '300', 'elk.spacing.nodeNode': '80' }) as Record<string, string>,
      children: nodes.map((n) => ({ id: n.id, width: nodeSize(n.kind).w, height: nodeSize(n.kind).h })),
      edges: es.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
    };
    const res = await (await getElk()).layout(graph);
    for (const c of res.children ?? []) out[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  }
  // Pinned nodes stay put.
  for (const id of Object.keys(pinned)) if (current[id]) out[id] = current[id]!;
  return out;
}
