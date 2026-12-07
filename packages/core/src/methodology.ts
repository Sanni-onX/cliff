// Every threshold the engines use lives here and is rendered verbatim on the Methodology page.

export const THRESHOLDS = {
  launchOutcome: {
    /** Rugged: pool liquidity now below this fraction of its peak observed reserve… */
    ruggedLiquidityDropPct: 90,
    /** …or the token is dead and was dead within this many hours of launch (fast death). */
    ruggedWithinHours: 72,
    /** Younger launches are never judged dead or rugged: early quiet is not death. */
    minAgeHours: 6,
    deadVolume24hUsd: 100,
    deadLiquidityUsd: 1000,
  },
  deployer: {
    serialDeployerMinLaunches: 5,
    ruggerMinRugged: 3,
    freshDeployerDays: 7,
    maxScanPages: 30,
    pageSize: 100,
  },
  funding: {
    defaultHops: 3,
    maxHops: 5,
    minFundingSol: 0.01,
    /** A funder with >= this many signatures in its recent page is treated as a hub and not walked through. */
    hubSignatureThreshold: 1000,
    siblingWindowHours: 24,
    siblingMaxCandidates: 25,
  },
  bundles: {
    /** Buyers within this many slots of the first trade slot are "launch-window" buyers. */
    launchWindowSlots: 3,
    earlyTxScanLimit: 300,
  },
  distribution: {
    top10HighPct: 50,
    top10MediumPct: 30,
    whaleMinPct: 5,
    clusterMinMembers: 2,
  },
  liquidity: {
    lowLiquidityUsd: 10_000,
    criticalLiquidityUsd: 1_000,
    liqToFdvLowPct: 2,
  },
  execution: {
    defaultSizesUsd: [100, 1_000, 10_000, 50_000],
    highImpactPct: 5,
    mediumImpactPct: 1,
    asymmetryRatioHigh: 2,
  },
  smartMoney: {
    minTokensTraded: 5,
    minWinRate: 0.55,
    minRealizedPnlUsd: 10_000,
  },
  insiders: {
    /** Insider (deployer-linked) holdings at or above these % of supply grade critical / high / medium. */
    criticalPct: 20,
    highPct: 10,
    mediumPct: 3,
    /** Launch-window insiders that sold at least this share of what they bought are "exiting". */
    exitedShare: 0.5,
    /** …and those that kept at least this share still hold an "overhang". */
    overhangShare: 0.8,
    /** Movement between two balance checks smaller than this (percentage points of supply) is noise. */
    minMovePct: 0.5,
    /** At most this many wallets get a live balance check per refresh. */
    maxBalanceChecks: 40,
    /** Balance checks are reused for this long before refreshing. */
    refreshSeconds: 300,
  },
  smartFlow: {
    windowHours: 24,
    /** Tokens bought by at least this many smart-money wallets in the window are flagged as convergence. */
    convergenceWallets: 2,
    pollMinutes: 5,
    maxPoolsPerPoll: 30,
  },
  holderTrend: {
    /** A fall in holder count of at least this % over 7 days is reported. */
    dropPct: 10,
  },
  freshWallet: {
    maxAgeDays: 7,
    maxTxCount: 10,
  },
  tokenized: {
    priceDispersionMediumPct: 1,
    priceDispersionHighPct: 3,
  },
} as const;

export interface MethodologyRule {
  id: string;
  title: string;
  appliesTo: string;
  rule: string;
  sources: string[];
  limitations?: string;
}

const T = THRESHOLDS;

export const METHODOLOGY: MethodologyRule[] = [
  {
    id: 'launch.detect',
    title: 'Launch detection',
    appliesTo: 'Deployer history',
    rule: 'A wallet "launched" a token when it is the fee payer of a successful transaction that contains an SPL Token or Token-2022 `initializeMint` / `initializeMint2` instruction (top-level or inner/CPI). The launch platform is the top-level program of that transaction (e.g. pump.fun, Raydium LaunchLab, Meteora DBC), otherwise "SPL".',
    sources: ['Helius getTransactionsForAddress (oldest first, jsonParsed)'],
    limitations: `Scans at most ${T.deployer.maxScanPages} pages × ${T.deployer.pageSize} transactions per run; results say when history was truncated. Launches signed by a different fee payer are not attributed.`,
  },
  {
    id: 'launch.creator',
    title: 'Token creator identification',
    appliesTo: 'Token → deployer',
    rule: 'Use CoinGecko `developer_address` when present. Otherwise read the mint\'s oldest transaction and take its fee payer as the creator.',
    sources: ['CoinGecko token info', 'Helius getTransactionsForAddress (asc, limit 1)'],
  },
  {
    id: 'launch.outcome',
    title: 'Launch outcome',
    appliesTo: 'Each launched token',
    rule: `Dead: 24h volume < $${T.launchOutcome.deadVolume24hUsd} and either liquidity < $${T.launchOutcome.deadLiquidityUsd} or the token never graduated (reserve stranded in a bonding curve is not tradeable liquidity). Graduated: CoinGecko launchpad_details.completed is true (migrated off the bonding curve). Rugged: dead AND it was launched within the last ${T.launchOutcome.ruggedWithinHours}h, or dead AND its last trade happened within ${T.launchOutcome.ruggedWithinHours}h of launch. Alive: otherwise. Unknown: CoinGecko has no price, volume or reserve data for the token, has no 24h volume figure yet, or the launch is under ${T.launchOutcome.minAgeHours}h old and looks dead (too new to judge).`,
    sources: ['CoinGecko simple token price (volume, reserve, last trade)', 'CoinGecko token data (launchpad_details)'],
    limitations: 'Without historical liquidity per launch we approximate "rug" by fast death rather than measuring a >90% liquidity drop.',
  },
  {
    id: 'label.serial_deployer',
    title: 'Serial deployer',
    appliesTo: 'Wallet label',
    rule: `Wallet launched ≥ ${T.deployer.serialDeployerMinLaunches} tokens (launch detection rule).`,
    sources: ['Helius'],
  },
  {
    id: 'label.rugger',
    title: 'Rugger',
    appliesTo: 'Wallet label',
    rule: `Wallet has ≥ ${T.deployer.ruggerMinRugged} launches classified as Rugged.`,
    sources: ['Helius', 'CoinGecko'],
  },
  {
    id: 'funding.first',
    title: 'Funding source',
    appliesTo: 'Wallet → funder',
    rule: `The funder is the sender of the earliest successful native SOL system transfer of ≥ ${T.funding.minFundingSol} SOL into the wallet. The walk repeats up to ${T.funding.defaultHops} hops (max ${T.funding.maxHops}) and stops at a seeded CEX/hub label or at a high-activity hub (≥ ${T.funding.hubSignatureThreshold} recent signatures).`,
    sources: ['Helius getTransactionsForAddress (asc)'],
  },
  {
    id: 'funding.sibling',
    title: 'Siblings (inferred)',
    appliesTo: 'Wallet ↔ wallet',
    rule: `Other wallets that received SOL from the same funder within ±${T.funding.siblingWindowHours}h of the wallet's own funding. Confidence = 0.4 + 0.3 × timing proximity + 0.3 × amount similarity (capped at 0.95).`,
    sources: ['Helius'],
    limitations: 'Does not verify that the transfer was the sibling\'s first funding. Always drawn dashed.',
  },
  {
    id: 'cluster.holders',
    title: 'Holder clusters & effective concentration',
    appliesTo: 'Top holders',
    rule: 'Top holders (excluding pools, programs and known CEX/burn accounts) are merged with union-find when they share a first funder, or one funded the other. Effective top-10 = share of supply held by the 10 largest entities after merging.',
    sources: ['CoinGecko top_holders', 'Helius'],
  },
  {
    id: 'bundle.launch',
    title: 'Launch bundles / snipers',
    appliesTo: 'Token launch',
    rule: `From the mint's first ${T.bundles.earlyTxScanLimit} transactions, wallets whose balance of the token increased within ${T.bundles.launchWindowSlots} slots of the first acquisition are launch-window buyers. Buyers in the same slot form a bundle; buyers sharing a first funder are linked.`,
    sources: ['Helius getTransactionsForAddress (asc, jsonParsed)', 'Alchemy RPC getTokenAccountsByOwner'],
  },
  {
    id: 'risk.authorities',
    title: 'Mint / freeze authority',
    appliesTo: 'Contract',
    rule: 'Crypto assets: an active mint authority (supply can be inflated) is HIGH; an active freeze authority (holders can be frozen) is HIGH. Tokenized assets: both are expected for issuer compliance and reported as informational unless the issuer is unknown.',
    sources: ['CoinGecko token info', 'Alchemy getAccountInfo (jsonParsed mint)'],
  },
  {
    id: 'risk.honeypot',
    title: 'Honeypot flag',
    appliesTo: 'Contract',
    rule: 'CoinGecko `is_honeypot = true` is CRITICAL. "unknown" is reported as a data gap, not as safe.',
    sources: ['CoinGecko token info'],
  },
  {
    id: 'risk.token2022',
    title: 'Token-2022 extensions',
    appliesTo: 'Contract',
    rule: 'Read from the mint account (jsonParsed). transferFeeConfig and transferHook are MEDIUM; permanentDelegate is HIGH (an authority can move anyone\'s tokens); nonTransferable/defaultAccountState=frozen are HIGH for crypto assets.',
    sources: ['Alchemy getAccountInfo'],
  },
  {
    id: 'risk.concentration',
    title: 'Concentration',
    appliesTo: 'Distribution',
    rule: `Top-10 ≥ ${T.distribution.top10HighPct}% is HIGH, ≥ ${T.distribution.top10MediumPct}% is MEDIUM. Evaluated on effective concentration when clustering has run, otherwise raw.`,
    sources: ['CoinGecko token info holders.distribution_percentage', 'CoinGecko top_holders'],
  },
  {
    id: 'risk.liquidity',
    title: 'Liquidity',
    appliesTo: 'Liquidity',
    rule: `Total pool reserve < $${T.liquidity.criticalLiquidityUsd.toLocaleString()} is CRITICAL, < $${T.liquidity.lowLiquidityUsd.toLocaleString()} is HIGH. Liquidity/FDV < ${T.liquidity.liqToFdvLowPct}% is MEDIUM.`,
    sources: ['CoinGecko token pools'],
  },
  {
    id: 'risk.execution',
    title: 'Execution risk',
    appliesTo: 'Execution',
    rule: `Jupiter quotes for buy (USDC→token) and sell (token→USDC) at each ladder size. Price impact ≥ ${T.execution.highImpactPct}% is HIGH and ≥ ${T.execution.mediumImpactPct}% MEDIUM at the $1k size. Exit asymmetry = sell impact ÷ buy impact; ≥ ${T.execution.asymmetryRatioHigh}× is flagged.`,
    sources: ['Jupiter Swap API v2 /order (quote only, no taker)'],
  },
  {
    id: 'label.smart_money',
    title: 'Smart money',
    appliesTo: 'Wallet label',
    rule: `Across every token Cliff has analyzed (plus a background crawl of trending Solana pools), a wallet with ≥ ${T.smartMoney.minTokensTraded} tokens traded, win rate ≥ ${T.smartMoney.minWinRate * 100}% (tokens with positive realized PnL) and realized PnL ≥ $${T.smartMoney.minRealizedPnlUsd.toLocaleString()}.`,
    sources: ['CoinGecko top_traders'],
    limitations: 'Sample is limited to tokens Cliff has seen; PnL is CoinGecko\'s per-token figure.',
  },
  {
    id: 'label.fresh_wallet',
    title: 'Fresh wallet',
    appliesTo: 'Wallet label',
    rule: `First transaction < ${T.freshWallet.maxAgeDays} days ago, or fewer than ${T.freshWallet.maxTxCount} transactions in total.`,
    sources: ['Helius'],
  },
  {
    id: 'label.whale',
    title: 'Whale',
    appliesTo: 'Wallet label',
    rule: `Holds ≥ ${T.distribution.whaleMinPct}% of supply (CoinGecko top_holders).`,
    sources: ['CoinGecko top_holders'],
  },
  {
    id: 'label.insider',
    title: 'Insider (inferred)',
    appliesTo: 'Wallet label',
    rule: 'Launch-window buyer whose funding traces to the deployer, or who shares a funder with the deployer.',
    sources: ['Helius'],
  },
  {
    id: 'insider.supply',
    title: 'Insider and coordinated supply',
    appliesTo: 'Token',
    rule: `Wallets are grouped from data already collected for the token. Insider: the deployer; a wallet that funded the deployer, was first funded by it, or shares its first funder. Coordinated: launch-window buyers or top holders that share a first funder with each other but not with the deployer. Sniper: any other launch-window buyer. Current holdings come from a live token-account balance check (RPC) of up to ${T.insiders.maxBalanceChecks} wallets, reused for ${T.insiders.refreshSeconds / 60} minutes. Insider holdings ≥ ${T.insiders.criticalPct}% of supply are CRITICAL, ≥ ${T.insiders.highPct}% HIGH, ≥ ${T.insiders.mediumPct}% MEDIUM.`,
    sources: ['Helius (funding, launch window)', 'CoinGecko top_holders', 'Solana RPC getTokenAccountsByOwner'],
    limitations: `Only wallets already seen in the launch scan, top holders or the deployer's funding records are considered. Funding through an exchange or a high-activity hub is not treated as a link. Wallets that moved tokens to a fresh address look like sellers.`,
  },
  {
    id: 'insider.exit',
    title: 'Insider selling',
    appliesTo: 'Token',
    rule: `Compares what insider and coordinated launch-window buyers acquired with what they hold now. Having sold ≥ ${T.insiders.exitedShare * 100}% of the launch buy is reported as exiting; keeping ≥ ${T.insiders.overhangShare * 100}% is reported as an overhang. Every balance check is stored, and a change of ≥ ${T.insiders.minMovePct} percentage points of supply between checks is reported with its direction.`,
    sources: ['Helius', 'Solana RPC'],
    limitations: 'Movement between checks is only visible once Cliff has checked the token at least twice.',
  },
  {
    id: 'verdict.token',
    title: 'Token verdict',
    appliesTo: 'Token',
    rule: 'Short statements built by fixed rules from the findings, insider groups, holder trend and smart-money trades, ordered by severity. Each statement lists the transactions or accounts it rests on. Inputs that were not available are listed under "Not covered", never treated as clean.',
    sources: ['All of the above'],
  },
  {
    id: 'smart.flow',
    title: 'Smart-money buying',
    appliesTo: 'Feed',
    rule: `Every ${T.smartFlow.pollMinutes} minutes Cliff reads the latest trades of trending Solana pools and of pools where smart-money wallets hold a position (up to ${T.smartFlow.maxPoolsPerPoll} pools), and keeps trades signed by smart-money wallets. A token bought by ≥ ${T.smartFlow.convergenceWallets} distinct smart-money wallets in ${T.smartFlow.windowHours} h is flagged.`,
    sources: ['CoinGecko pool trades', 'Cliff smart-money table'],
    limitations: 'Only the most recent trades of each pool are visible per poll, so trades in very busy pools can be missed. Pools outside the watched set are not seen.',
  },
  {
    id: 'holders.trend',
    title: 'Holder count trend',
    appliesTo: 'Token',
    rule: `Change in total holder count over 7 days from CoinGecko's holder chart. A drop of ≥ ${T.holderTrend.dropPct}% is reported.`,
    sources: ['CoinGecko holders_chart'],
  },
  {
    id: 'label.seed',
    title: 'Seeded labels (CEX, hubs, programs)',
    appliesTo: 'Wallet label',
    rule: 'Public seed list in packages/core/src/labels.ts, plus CoinGecko holder/trader labels when provided.',
    sources: ['Seed list', 'CoinGecko'],
  },
  {
    id: 'tokenized.class',
    title: 'Asset class',
    appliesTo: 'Token',
    rule: 'Tokenized asset if the token\'s CoinGecko coin id belongs to a CoinGecko category whose name mentions tokenized stocks/ETFs/RWA equities, or the GeckoTerminal categories on the token mention tokenized stocks. Otherwise crypto.',
    sources: ['CoinGecko /coins/categories/list', 'CoinGecko /coins/markets?category=', 'CoinGecko token info'],
  },
  {
    id: 'tokenized.dispersion',
    title: 'Price dispersion',
    appliesTo: 'Price integrity',
    rule: `Difference between the on-chain pool price (GeckoTerminal) and CoinGecko's aggregated price. ≥ ${T.tokenized.priceDispersionMediumPct}% is MEDIUM, ≥ ${T.tokenized.priceDispersionHighPct}% is HIGH. No external underlying price is fabricated.`,
    sources: ['CoinGecko onchain token data', 'CoinGecko /coins/{id}'],
  },
];
