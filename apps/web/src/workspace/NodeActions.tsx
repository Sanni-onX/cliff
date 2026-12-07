import { NodeToolbar, Position } from '@xyflow/react';
import type { BaseNode, ExpandAction } from '@cliff/core';
import { Icon } from '../components/Icon';
import { expansionKey, useWorkspace } from './store';

interface Toggle {
  action: ExpandAction;
  label: string;
  /** What the nodes are called, for the remove tooltip: "Remove 20 holders". */
  noun: string;
  params?: Record<string, unknown>;
  slow?: boolean;
}

/** Short labels: these sit on the canvas next to the node, so the verb is implied by the toggle. */
const TOGGLES: Partial<Record<BaseNode['kind'], Toggle[]>> = {
  token: [
    { action: 'token.deployer', label: 'Deployer', noun: 'deployer nodes' },
    { action: 'token.holders', label: 'Top holders', noun: 'holders' },
    { action: 'token.holders', label: 'Holder clusters', noun: 'cluster nodes', params: { clustered: true }, slow: true },
    { action: 'token.traders', label: 'Top traders', noun: 'traders' },
    { action: 'token.pools', label: 'Pools', noun: 'pools' },
    { action: 'token.bundles', label: 'Launch bundles', noun: 'bundle wallets', slow: true },
  ],
  wallet: [
    { action: 'wallet.funding', label: 'Funding trail', noun: 'funders', slow: true },
    { action: 'wallet.siblings', label: 'Siblings', noun: 'sibling wallets', slow: true },
    { action: 'wallet.launches', label: 'Launches', noun: 'launched tokens', slow: true },
    { action: 'wallet.tokens', label: 'Holdings', noun: 'tokens' },
    { action: 'wallet.counterparties', label: 'Counterparties', noun: 'counterparties' },
  ],
  entity: [{ action: 'wallet.counterparties', label: 'Counterparties', noun: 'counterparties' }],
  transaction: [{ action: 'tx.participants', label: 'Participants', noun: 'participants' }],
  cluster: [{ action: 'cluster.expand', label: 'Members', noun: 'members' }],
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
  if (!toggles.length) return null;
  return (
    <NodeToolbar nodeId={node.id} isVisible position={Position.Bottom} offset={14}>
      <div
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
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs transition-colors ${on ? 'bg-accent-dim text-accent' : 'text-ink2 hover:text-ink1 hover:bg-s3'} disabled:opacity-60`}
            >
              {busy ? <span className="h-3 w-3 rounded-full border-2 border-accent border-t-transparent animate-spin" aria-hidden /> : <Icon name={on ? 'check' : 'expand'} size={12} />}
              {t.label}
              {on && count ? <span className="mono text-[11px] opacity-80">{count}</span> : null}
            </button>
          );
        })}
      </div>
    </NodeToolbar>
  );
}
