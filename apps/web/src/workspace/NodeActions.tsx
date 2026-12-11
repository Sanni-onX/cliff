import { useLayoutEffect, useRef, useState } from 'react';
import { NodeToolbar, Position } from '@xyflow/react';
import type { BaseNode, EdgeKind, ExpandAction } from '@cliff/core';
import { Icon } from '../components/Icon';
import { EDGE_COLOR } from './edges';
import { expansionKey, useWorkspace } from './store';

interface Toggle {
  action: ExpandAction;
  label: string;
  /** The link this adds to the canvas; the button takes that link's color. */
  edge: EdgeKind;
  /** What the nodes are called, for the remove tooltip: "Remove 20 holders". */
  noun: string;
  params?: Record<string, unknown>;
  slow?: boolean;
}

/** Short labels: these sit on the canvas next to the node, so the verb is implied by the toggle. */
const TOGGLES: Partial<Record<BaseNode['kind'], Toggle[]>> = {
  token: [
    { action: 'token.deployer', label: 'Deployer', edge: 'DEPLOYED', noun: 'deployer nodes' },
    { action: 'token.holders', label: 'Top holders', edge: 'HOLDS', noun: 'holders' },
    { action: 'token.holders', label: 'Holder clusters', edge: 'MEMBER_OF', noun: 'cluster nodes', params: { clustered: true }, slow: true },
    { action: 'token.traders', label: 'Top traders', edge: 'TRADED', noun: 'traders' },
    { action: 'token.pools', label: 'Pools', edge: 'POOL_OF', noun: 'pools' },
    { action: 'token.bundles', label: 'Launch bundles', edge: 'SAME_SLOT_BUY', noun: 'bundle wallets', slow: true },
  ],
  wallet: [
    { action: 'wallet.funding', label: 'Funding trail', edge: 'FUNDED', noun: 'funders', slow: true },
    { action: 'wallet.siblings', label: 'Siblings', edge: 'SIBLING', noun: 'sibling wallets', slow: true },
    { action: 'wallet.launches', label: 'Launches', edge: 'DEPLOYED', noun: 'launched tokens', slow: true },
    { action: 'wallet.tokens', label: 'Holdings', edge: 'HOLDS', noun: 'tokens' },
    { action: 'wallet.counterparties', label: 'Counterparties', edge: 'TRANSFERRED', noun: 'counterparties' },
  ],
  entity: [{ action: 'wallet.counterparties', label: 'Counterparties', edge: 'TRANSFERRED', noun: 'counterparties' }],
  transaction: [{ action: 'tx.participants', label: 'Participants', edge: 'TRANSFERRED', noun: 'participants' }],
  cluster: [{ action: 'cluster.expand', label: 'Members', edge: 'MEMBER_OF', noun: 'members' }],
};

/**
 * Toggles under the selected node. Off → fetch and add the nodes; on → take those same nodes off again.
 * Lives on the canvas so the inspector can stay a read-only view of the selection.
 */
export function NodeActions({
  node,
  running,
  onAdd,
  visible,
  onHover,
}: {
  node: BaseNode;
  running: Record<string, true>;
  onAdd: (a: ExpandAction, params?: Record<string, unknown>) => void;
  /** Shown only while the pointer is on the selected node or on the bar itself. */
  visible: boolean;
  onHover: (over: boolean) => void;
}) {
  const expansions = useWorkspace((s) => s.expansions);
  const nodes = useWorkspace((s) => s.nodes);
  const collapse = useWorkspace((s) => s.collapseExpansion);
  const toast = useWorkspace((s) => s.toast);
  const toggles = TOGGLES[node.kind] ?? [];
  // The bar is centered on its node, so near the right edge it would slide under the
  // inspector and hide its last buttons. Shift it back into the visible canvas.
  const bar = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const applied = useRef(0);
  useLayoutEffect(() => {
    if (!visible || !bar.current) return;
    const r = bar.current.getBoundingClientRect();
    const left = r.left - applied.current;
    const limit = (document.querySelector('aside[aria-label="Inspector"]')?.getBoundingClientRect().left ?? window.innerWidth) - 12;
    applied.current = Math.round(Math.max(12 - left, Math.min(0, limit - (left + r.width))));
    setShift(applied.current);
  }, [visible, node.id, expansions]);
  if (!toggles.length) return null;
  return (
    <NodeToolbar nodeId={node.id} isVisible position={Position.Bottom} offset={14}>
      <div
        ref={bar}
        style={{ transform: `translateX(${shift}px)` }}
        className={`float-pill nodrag nopan transition-opacity duration-150 ${visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        role="toolbar"
        aria-label="Add or remove related nodes"
        aria-hidden={!visible}
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
      >
        {toggles.map((t) => {
          const key = expansionKey(node.id, t.action, t.params);
          const rec = expansions[key];
          const count = rec ? rec.nodes.filter((id) => nodes[id]).length : 0;
          const on = !!rec;
          const busy = !!running[key];
          const color = EDGE_COLOR[t.edge];
          return (
            <button
              key={key}
              tabIndex={visible ? 0 : -1}
              disabled={busy}
              aria-pressed={on}
              title={busy ? 'Loading…' : on ? (count ? `Remove the ${count} ${t.noun} this added` : 'Nothing was added — click to reset') : `Add ${t.noun}${t.slow ? ' (runs a scan, can take a minute)' : ''}`}
              onClick={() => {
                if (!on) return onAdd(t.action, t.params);
                const removed = collapse(key);
                toast({ text: removed ? `Removed ${removed} ${t.noun}` : `${t.label} cleared`, tone: 'info' });
              }}
              // Off: grey text with the link color on the icon, so each button says what it will draw.
              // On: tinted in that link color, matching the edges it added.
              style={on ? { color, background: `color-mix(in srgb, ${color} 16%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 45%, transparent)` } : undefined}
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs transition-colors ${on ? '' : 'text-ink2 hover:text-ink1 hover:bg-s3'} disabled:opacity-60`}
            >
              {busy ? <span className="h-3 w-3 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: color, borderTopColor: 'transparent' }} aria-hidden /> : <span style={{ color }} className="inline-flex"><Icon name={on ? 'check' : 'expand'} size={12} /></span>}
              {t.label}
              {on && count ? <span className="mono text-[11px] opacity-80">{count}</span> : null}
            </button>
          );
        })}
      </div>
    </NodeToolbar>
  );
}
