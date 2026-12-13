// API response DTOs shared by api and web.
import type { AssetClass, BaseNode, BehaviorLabel, Evidence, GraphEdge, RiskLevel } from './graph';
import type { Finding, RiskReport, Severity } from './risk';

export interface Degradable {
  degraded?: boolean;
  /** Human-readable notes about missing/delayed data. */
  notes?: string[];
  asOf: number;
}

export type ResolveResult =
  | { kind: 'token'; id: string }
  | { kind: 'wallet'; id: string }
  | { kind: 'pool'; id: string; tokenMint?: string }
  | { kind: 'program'; id: string }
  | { kind: 'transaction'; id: string }
  | { kind: 'search'; candidates: SearchCandidate[] }
  | { kind: 'unknown'; reason: string };

export interface SearchCandidate {
  kind: 'token' | 'pool';
  mint: string;
  pool?: string;
  name: string;
  symbol: string;
  imageUrl?: string | null;
  liquidityUsd?: number | null;
  volume24hUsd?: number | null;
  assetClass: AssetClass;
  source: 'coingecko';
}

export interface PoolSummary {
  address: string;
  name: string;
  dex: string | null;
  baseMint: string | null;
  quoteMint: string | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: number | null;
  createdAt: string | null;
  priceChange24hPct: number | null;
  txns24h: { buys: number; sells: number } | null;
}

export interface TokenDossier extends Degradable {
  mint: string;
  name: string;
  symbol: string;
  decimals: number | null;
  imageUrl: string | null;
  assetClass: AssetClass;
  assetClassReason: string;
  coingeckoCoinId: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  totalSupply: number | null;
  createdAt: string | null;
  gt: {
    score: number | null;
    details: Record<string, number | null> | null;
    verified: boolean | null;
    categories: string[];
  };
  socials: { websites: string[]; twitter: string | null; telegram: string | null; discord: string | null };
  description: string | null;
  security: {
    mintAuthority: string | null; // CoinGecko string ("no"/address) or on-chain authority
    freezeAuthority: string | null;
    mintAuthorityActive: boolean | null;
    freezeAuthorityActive: boolean | null;
    isHoneypot: boolean | 'unknown' | null;
    tokenProgram: 'spl' | 'token2022' | null;
    extensions: string[];
    source: string;
  };
  holders: {
    count: number | null;
    distribution: Record<string, number> | null; // top_10, 11_20, 21_40, rest
    lastUpdated: string | null;
  };
  developerAddress: string | null;
  developerHoldingPct: number | null;
  launchpad: { completed: boolean | null; completedAt: string | null; migratedPool: string | null; graduationPct: number | null } | null;
  pools: PoolSummary[];
  primaryPool: string | null;
}

export interface HolderRow {
  rank: number;
  address: string;
  label: string | null;
  amount: number | null;
  pct: number | null;
  valueUsd: number | null;
  excluded: null | 'pool' | 'program' | 'cex' | 'burn';
  clusterId: string | null;
  labels: BehaviorLabel[];
  funder: string | null;
  fundingSig: string | null;
}

export interface Cluster {
  id: string;
  members: string[];
  pct: number;
  reason: string;
  evidence: Evidence[];
}

export interface HoldersResponse extends Degradable {
  mint: string;
  holders: HolderRow[];
  rawTop10Pct: number | null;
  effectiveTop10Pct: number | null;
  clusters: Cluster[];
  clustered: boolean;
}

export interface TraderRow {
  address: string;
  name: string | null;
  label: string | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  tokenBalance: number | null;
  totalBuyUsd: number | null;
  totalSellUsd: number | null;
  buyCount: number | null;
  sellCount: number | null;
  avgBuyPriceUsd: number | null;
  avgSellPriceUsd: number | null;
  isSmartMoney: boolean;
}

export interface TradersResponse extends Degradable {
  mint: string;
  traders: TraderRow[];
  smartMoneyNetFlowUsd: number | null;
}

export type LaunchOutcome = 'rugged' | 'dead' | 'alive' | 'graduated' | 'unknown';

export interface Launch {
  mint: string;
  signature: string;
  slot: number;
  timestamp: number | null;
  platform: string;
  outcome: LaunchOutcome;
  outcomeReason: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  name?: string | null;
  symbol?: string | null;
}

export interface DeployerSummary extends Degradable {
  creator: string | null;
  creatorSource: 'coingecko' | 'creation_tx' | null;
  creationSignature: string | null;
  scanned: boolean;
  scanState: { txsScanned: number; pages: number; complete: boolean; truncated: boolean } | null;
  launches: Launch[];
  outcomes: Record<LaunchOutcome, number>;
  medianLifespanHours: number | null;
  launchesLast30d: number;
  firstLaunchAt: number | null;
  lastLaunchAt: number | null;
  labels: BehaviorLabel[];
  funder: string | null;
  /** Other deployers Cliff has scanned whose first funding came from the same wallet. */
  sharedFunder?: SharedFunder | null;
}

export interface SharedFunder {
  funder: string;
  fundingSignature: string;
  /** True when the funder is an exchange or high-activity hub: shared funding then means nothing. */
  funderIsHub: boolean;
  funderLabel: string | null;
  otherDeployers: { creator: string; fundingSignature: string; launches: number; rugged: number; dead: number }[];
}

export interface BundleBuyer {
  wallet: string;
  slot: number;
  /** Block time, unix seconds; missing in results cached before it was recorded. */
  timestamp?: number | null;
  signature: string;
  amount: number;
  pctSupply: number | null;
  stillHeldPct: number | null;
  funder: string | null;
}
export interface BundleGroup {
  id: string;
  slot: number;
  buyers: BundleBuyer[];
  pctSupply: number | null;
  stillHeldPct: number | null;
  sharedFunder: string | null;
}
export interface BundlesResponse extends Degradable {
  mint: string;
  creationSlot: number | null;
  creationSignature: string | null;
  firstBuySlot: number | null;
  groups: BundleGroup[];
  launchWindowSupplyPct: number | null;
  launchWindowStillHeldPct: number | null;
  txsScanned: number;
}

export interface ImpactRung {
  sizeUsd: number;
  buyImpactPct: number | null;
  sellImpactPct: number | null;
  buyRoute: string[];
  sellRoute: string[];
  buyHops: number | null;
  sellHops: number | null;
  error?: string;
}
export interface ExecutionResponse extends Degradable {
  mint: string;
  rungs: ImpactRung[];
  maxSizeUnder1Pct: number | null;
  maxSizeUnder5Pct: number | null;
  exitAsymmetry: number | null;
  realizedVolatilityPct: number | null;
  summary: string;
}

export interface FundingHop {
  wallet: string;
  funder: string | null;
  signature: string | null;
  amountSol: number | null;
  timestamp: number | null;
  stopReason?: 'cex' | 'hub' | 'hop_limit' | 'no_funding_found' | 'program';
  funderLabel?: string | null;
}

export interface WalletProfile extends Degradable {
  address: string;
  accountType: 'wallet' | 'program' | 'token' | 'unknown';
  solBalance: number | null;
  firstSeen: number | null;
  firstSeenSignature: string | null;
  funder: FundingHop | null;
  labels: BehaviorLabel[];
  performance: WalletPerformance | null;
  launchCount: number | null;
  holdings: { mint: string; amount: number; symbol?: string | null; valueUsd?: number | null }[];
}

export interface WalletPerformance {
  address: string;
  tokensTraded: number;
  realizedPnlUsd: number;
  winRate: number;
  wins: number;
  sampleSize: number;
  lastActive: number;
  isSmartMoney: boolean;
}

export interface TxView extends Degradable {
  signature: string;
  slot: number | null;
  timestamp: number | null;
  feePayer: string | null;
  success: boolean | null;
  summary: string;
  programs: string[];
  instructions: { program: string; type: string; info?: Record<string, unknown> }[];
  balanceChanges: { account: string; mint: string | null; delta: number; unit: string }[];
  participants: string[];
}

export interface LaunchFeedRow {
  pool: string;
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  dex: string | null;
  createdAt: string | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  fdvUsd: number | null;
  chips: { mintAuthority: string | null; freezeAuthority: string | null; top10Pct: number | null; launches: number | null };
}

export interface SmartBuy {
  signature: string;
  wallet: string;
  mint: string;
  symbol: string | null;
  volumeUsd: number | null;
  timestamp: number;
  walletRealizedPnlUsd: number | null;
  walletWinRate: number | null;
  walletTokens: number | null;
}

export interface TractionRow extends LaunchFeedRow {
  volH1Usd: number | null;
  volM5Usd: number | null;
  buysH1: number | null;
  sellsH1: number | null;
  buyersH1: number | null;
  sellersH1: number | null;
  priceChangeH1Pct: number | null;
  /** Distinct smart-money wallets that bought within the traction window. */
  smartBuyers: number;
  statsAt: number | null;
}

export interface TokenizedAssetRow {
  coinId: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  mint: string | null;
  category: string;
  priceUsd: number | null;
  onchainPriceUsd: number | null;
  dispersionPct: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  holders: number | null;
}

export interface JobState<T = unknown> {
  id: string;
  kind: string;
  status: 'queued' | 'running' | 'done' | 'error';
  stage: string;
  pct: number;
  partial?: unknown;
  result?: T;
  error?: string;
}

export interface SavedInvestigation {
  id: string;
  slug: string;
  title: string;
  graph: { nodes: BaseNode[]; edges: GraphEdge[] };
  layout: Record<string, { x: number; y: number }>;
  notes: { id: string; nodeId: string | null; text: string; x?: number; y?: number }[];
  findings: Finding[];
  createdAt: number;
  updatedAt: number;
  isPublic: boolean;
  asOf: number;
}

export interface HealthResponse {
  ok: boolean;
  providers: Record<
    'coingecko' | 'helius' | 'alchemy' | 'jupiter',
    { configured: boolean; reachable: boolean | null; latencyMs: number | null; queued: number; running: number; error?: string }
  >;
  cache: { hits: number; misses: number; memoryEntries: number };
}

export type { RiskReport, Finding, RiskLevel };

// ── Insiders ─────────────────────────────────────────────────
/**
 * insider: the deployer, or a wallet linked to it by funding (it funded the deployer, was funded by it,
 * or shares its funder). coordinated: wallets linked to each other by a shared funder but not to the
 * deployer. sniper: launch-window buyer with no funding link found.
 */
export type InsiderGroup = 'insider' | 'coordinated' | 'sniper';
export interface InsiderWallet {
  address: string;
  group: InsiderGroup;
  /** Plain-language reasons this wallet is in its group, each backed by `signatures`. */
  reasons: string[];
  /** % of supply bought in the launch window (null if it was not a launch-window buyer). */
  acquiredPct: number | null;
  /** % of supply held at the latest balance check. */
  currentPct: number | null;
  /** % held at the previous snapshot, to show movement between checks. */
  previousPct: number | null;
  funder: string | null;
  signatures: string[];
}
export interface InsiderGroupTotals {
  wallets: number;
  currentPct: number | null;
  acquiredPct: number | null;
  previousPct: number | null;
}
export interface InsidersResponse extends Degradable {
  mint: string;
  creator: string | null;
  wallets: InsiderWallet[];
  totals: Record<InsiderGroup, InsiderGroupTotals>;
  /** Combined insider + coordinated holdings over time, one point per balance check. */
  history: { t: number; insiderPct: number; coordinatedPct: number }[];
  previousAt: number | null;
  inputs: { deployerKnown: boolean; bundlesScanned: boolean; holdersClustered: boolean };
}

// ── Verdict ──────────────────────────────────────────────────
export interface VerdictPoint {
  id: string;
  severity: Severity;
  /** Under ~8 words, used to build the headline. */
  short: string;
  text: string;
  ruleId: string;
  signatures: string[];
  accounts: string[];
  nodeIds: string[];
}
export interface TokenVerdict {
  mint: string;
  level: RiskLevel;
  headline: string;
  points: VerdictPoint[];
  /** Inputs that were not available, so the reader knows what the verdict does not cover. */
  gaps: string[];
  asOf: number;
}

// ── Smart-money flow ─────────────────────────────────────────
export interface SmartTrade {
  wallet: string;
  mint: string;
  symbol: string | null;
  pool: string;
  signature: string;
  kind: 'buy' | 'sell';
  volumeUsd: number | null;
  timestamp: number;
}
export interface SmartFlowRow {
  mint: string;
  symbol: string | null;
  buyers: number;
  sellers: number;
  buyUsd: number;
  sellUsd: number;
  netUsd: number;
  firstAt: number;
  lastAt: number;
  trades: SmartTrade[];
  /** One entry per wallet with its totals in this token, most recently active first. */
  wallets: SmartFlowWallet[];
}
export interface SmartFlowWallet {
  wallet: string;
  buys: number;
  sells: number;
  buyUsd: number;
  sellUsd: number;
  lastAt: number;
  lastSignature: string;
  /** The wallet's record across every token Cliff has read; null when not loaded. */
  realizedPnlUsd: number | null;
  winRate: number | null;
  tokensTraded: number | null;
}
export interface SmartFlowResponse extends Degradable {
  windowHours: number;
  rows: SmartFlowRow[];
  smartWallets: number;
  poolsWatched: number;
  lastPollAt: number | null;
}

// ── Wash trading ─────────────────────────────────────────────
export interface WashWallet {
  address: string;
  buys: number;
  sells: number;
  buyUsd: number;
  sellUsd: number;
  signatures: string[];
}
export interface WashReport {
  mint: string;
  pool: string;
  tradesSampled: number;
  uniqueWallets: number;
  sampleVolumeUsd: number;
  /** Minutes between the oldest and newest trade in the sample. */
  windowMinutes: number;
  washVolumeUsd: number;
  washSharePct: number | null;
  top3SharePct: number | null;
  /** Wallets that bought and sold about the same dollar amount, largest first. */
  wallets: WashWallet[];
  enoughData: boolean;
}
