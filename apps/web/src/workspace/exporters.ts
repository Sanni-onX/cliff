import { getNodesBounds, getViewportForBounds, type Node } from '@xyflow/react';
import type { BaseNode, Finding, GraphEdge } from '@cliff/core';

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'investigation';

/** Exports the canvas with an attribution watermark. */
export async function exportImage(kind: 'png' | 'svg', nodes: Node[], title: string) {
  const viewport = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport || nodes.length === 0) return;
  const bounds = getNodesBounds(nodes);
  const w = Math.min(4000, Math.max(800, bounds.width + 200));
  const h = Math.min(4000, Math.max(500, bounds.height + 200));
  const vp = getViewportForBounds(bounds, w, h, 0.1, 2, 0.1);
  const opts = {
    backgroundColor: '#0A0C0F',
    width: w,
    height: h,
    style: { width: `${w}px`, height: `${h}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
  };
  if (kind === 'svg') {
    download(`${slug(title)}.svg`, await (await import('html-to-image')).toSvg(viewport, opts));
    return;
  }
  const png = await (await import('html-to-image')).toPng(viewport, opts);
  const img = new Image();
  img.src = png;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height + 28;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0A0C0F';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0);
  ctx.fillStyle = '#6B7585';
  ctx.font = '12px Inter, sans-serif';
  ctx.fillText(`${title} · Cliff · Data by CoinGecko API · exported ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, 12, c.height - 10);
  download(`${slug(title)}.png`, c.toDataURL('image/png'));
}

export function exportJson(title: string, nodes: BaseNode[], edges: GraphEdge[], findings: Finding[]) {
  const blob = new Blob([JSON.stringify({ title, exportedAt: new Date().toISOString(), attribution: 'Data by CoinGecko API', nodes, edges, findings }, null, 2)], { type: 'application/json' });
  download(`${slug(title)}.json`, URL.createObjectURL(blob));
}

export function exportFindingsCsv(title: string, findings: Finding[]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['category', 'severity', 'title', 'detail', 'source', 'rule', 'signatures', 'accounts'].join(',')];
  for (const f of findings) rows.push([f.category, f.severity, f.title, f.detail, f.source, f.ruleId, (f.signatures ?? []).join(' '), (f.accounts ?? []).join(' ')].map(esc).join(','));
  download(`${slug(title)}-findings.csv`, URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })));
}
