// Graph domain model shared by api and web. Every edge carries evidence.

export type NodeKind = 'token' | 'wallet' | 'pool' | 'program' | 'entity' | 'transaction' | 'cluster' | 'more';
export type AssetClass = 'crypto' | 'tokenized_asset';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical' | 'unknown';

export type BehaviorLabelId =
  | 'serial_deployer'
  | 'rugger'
  | 'sniper'
  | 'bundler'
  | 'smart_money'
  | 'fresh_wallet'
  | 'insider'
  | 'cex'
  | 'hub'
  | 'lp_provider'
  | 'whale'
  | 'deployer'
  | 'program'
  | 'burn'
  | 'relayer';

export interface BehaviorLabel {
  id: BehaviorLabelId;
  /** Human text, e.g. "Serial deployer (37 launches)". */
  text: string;
  /** Methodology rule id that produced it (see methodology.ts). */
  ruleId: string;
  evidence: Evidence[];
  confidence: number;
}

export interface BaseNode {
  /** `${kind}:${address|signature|clusterId}` */
  id: string;
  kind: NodeKind;
  address?: string;
  label?: string;
  labels: BehaviorLabel[];
  assetClass?: AssetClass;
  meta: Record<string, unknown>;
  firstSeen?: number;
  lastSeen?: number;
  riskLevel?: RiskLevel;
}

export type EdgeKind =
  | 'DEPLOYED'
  | 'FUNDED'
  | 'TRANSFERRED'
  | 'HOLDS'
  | 'TRADED'
  | 'SAME_SLOT_BUY'
  | 'SIBLING'
  | 'LP_PROVIDED'
  | 'POOL_OF'
  | 'MEMBER_OF';

export type EvidenceSource = 'coingecko' | 'helius' | 'rpc' | 'jupiter' | 'derived';

export interface Evidence {
  signatures: string[];
  slot?: number;
  /** unix seconds */
  timestamp?: number;
  amount?: { value: number; unit: 'SOL' | 'USD' | 'TOKEN' | 'PCT'; mint?: string };
  source: EvidenceSource;
  /** 0–1; inferred edges < 1 */
  confidence: number;
  explanation: string;
  /** Optional API data point reference, e.g. "coingecko:/onchain/networks/solana/tokens/X/top_holders#rank=3" */
  dataRef?: string;
}

export interface GraphEdge {
  id: string;
  kind: EdgeKind;
  from: string;
  to: string;
  evidence: Evidence[];
}

export const INFERRED_EDGE_KINDS: ReadonlySet<EdgeKind> = new Set(['SIBLING', 'MEMBER_OF', 'SAME_SLOT_BUY']);

export const nodeId = (kind: NodeKind, key: string) => `${kind}:${key}`;
export const edgeId = (kind: EdgeKind, from: string, to: string) => `${kind}:${from}->${to}`;

export function edgeConfidence(e: GraphEdge): number {
  if (e.evidence.length === 0) return 0;
  return Math.max(...e.evidence.map((x) => x.confidence));
}

export interface GraphPatch {
  nodes: BaseNode[];
  edges: GraphEdge[];
  truncated: boolean;
  nextCursor?: string | null;
  /** How many more were available beyond the cap. */
  remaining?: number;
  degraded?: boolean;
  notes?: string[];
}

export type ExpandAction =
  | 'token.deployer'
  | 'token.holders'
  | 'token.traders'
  | 'token.pools'
  | 'token.bundles'
  | 'wallet.funding'
  | 'wallet.siblings'
  | 'wallet.launches'
  | 'wallet.tokens'
  | 'wallet.counterparties'
  | 'tx.participants'
  | 'cluster.expand';

export const EXPAND_ACTIONS: Record<NodeKind, { action: ExpandAction; label: string; heavy: boolean }[]> = {
  token: [
    { action: 'token.deployer', label: 'Show deployer', heavy: false },
    { action: 'token.holders', label: 'Show top holders', heavy: false },
    { action: 'token.traders', label: 'Show top traders', heavy: false },
    { action: 'token.pools', label: 'Show pools', heavy: false },
    { action: 'token.bundles', label: 'Show launch bundles', heavy: true },
  ],
  wallet: [
    { action: 'wallet.funding', label: 'Trace funding', heavy: true },
    { action: 'wallet.siblings', label: 'Find siblings', heavy: true },
    { action: 'wallet.launches', label: 'Show launches', heavy: true },
    { action: 'wallet.tokens', label: 'Show token holdings', heavy: false },
    { action: 'wallet.counterparties', label: 'Show counterparties', heavy: false },
  ],
  pool: [],
  program: [],
  entity: [
    { action: 'wallet.counterparties', label: 'Show counterparties', heavy: false },
  ],
  transaction: [{ action: 'tx.participants', label: 'Show participants', heavy: false }],
  cluster: [{ action: 'cluster.expand', label: 'Expand cluster', heavy: false }],
  more: [],
};

export const EXPAND_CAP = 25;
