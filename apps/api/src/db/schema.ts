import { integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const cacheEntries = sqliteTable('cache_entries', {
  key: text('key').primaryKey(),
  provider: text('provider').notNull(),
  payloadJson: text('payload_json').notNull(),
  fetchedAt: integer('fetched_at').notNull(),
  ttlS: integer('ttl_s').notNull(),
});

export const tokens = sqliteTable('tokens', {
  mint: text('mint').primaryKey(),
  symbol: text('symbol'),
  name: text('name'),
  assetClass: text('asset_class'),
  creator: text('creator'),
  createdAt: integer('created_at'),
  lastDossierAt: integer('last_dossier_at'),
});

export const wallets = sqliteTable('wallets', {
  address: text('address').primaryKey(),
  firstSeen: integer('first_seen'),
  funder: text('funder'),
  labelsJson: text('labels_json'),
  updatedAt: integer('updated_at'),
});

export const launches = sqliteTable(
  'launches',
  {
    creator: text('creator').notNull(),
    mint: text('mint').notNull(),
    createdSig: text('created_sig').notNull(),
    createdSlot: integer('created_slot'),
    createdAt: integer('created_at'),
    platform: text('platform'),
    outcome: text('outcome'),
    outcomeReason: text('outcome_reason'),
    outcomeComputedAt: integer('outcome_computed_at'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.creator, t.mint] }) }),
);

export const fundingEdges = sqliteTable(
  'funding_edges',
  {
    from: text('from').notNull(),
    to: text('to').notNull(),
    sig: text('sig').notNull(),
    amountLamports: integer('amount_lamports'),
    ts: integer('ts'),
    slot: integer('slot'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.from, t.to, t.sig] }) }),
);

export const traderObservations = sqliteTable(
  'trader_observations',
  {
    address: text('address').notNull(),
    mint: text('mint').notNull(),
    realizedPnlUsd: real('realized_pnl_usd'),
    unrealizedPnlUsd: real('unrealized_pnl_usd'),
    totalBuyUsd: real('total_buy_usd'),
    totalSellUsd: real('total_sell_usd'),
    tokenBalance: real('token_balance'),
    symbol: text('symbol'),
    observedAt: integer('observed_at').notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.address, t.mint] }) }),
);

export const walletPerformance = sqliteTable('wallet_performance', {
  address: text('address').primaryKey(),
  tokensTraded: integer('tokens_traded'),
  realizedPnlUsd: real('realized_pnl_usd'),
  winRate: real('win_rate'),
  wins: integer('wins'),
  avgHoldS: integer('avg_hold_s'),
  sampleSize: integer('sample_size'),
  lastActive: integer('last_active'),
  isSmartMoney: integer('is_smart_money'),
  updatedAt: integer('updated_at'),
});

export const labels = sqliteTable(
  'labels',
  {
    address: text('address').notNull(),
    label: text('label').notNull(),
    ruleId: text('rule_id').notNull(),
    text: text('text'),
    evidenceJson: text('evidence_json'),
    confidence: real('confidence'),
    updatedAt: integer('updated_at'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.address, t.label] }) }),
);

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  kind: text('kind'),
  paramsJson: text('params_json'),
  status: text('status'),
  stage: text('stage'),
  progress: real('progress'),
  resultJson: text('result_json'),
  error: text('error'),
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
});

export const investigations = sqliteTable('investigations', {
  id: text('id').primaryKey(),
  slug: text('slug').unique(),
  title: text('title'),
  graphJson: text('graph_json'),
  layoutJson: text('layout_json'),
  notesJson: text('notes_json'),
  findingsJson: text('findings_json'),
  owner: text('owner'),
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
  isPublic: integer('is_public'),
  asOf: integer('as_of'),
});

export const scanState = sqliteTable(
  'scan_state',
  {
    address: text('address').notNull(),
    kind: text('kind').notNull(),
    paginationToken: text('pagination_token'),
    pages: integer('pages'),
    txs: integer('txs'),
    complete: integer('complete'),
    updatedAt: integer('updated_at'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.address, t.kind] }) }),
);

/** One row per insider balance check: {address: % of supply} for every wallet checked. */
export const insiderSnapshots = sqliteTable(
  'insider_snapshots',
  {
    mint: text('mint').notNull(),
    ts: integer('ts').notNull(),
    balancesJson: text('balances_json').notNull(),
    insiderPct: real('insider_pct'),
    coordinatedPct: real('coordinated_pct'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.mint, t.ts] }) }),
);

/** Trades signed by smart-money wallets, read from pool trade lists. */
export const smartTrades = sqliteTable(
  'smart_trades',
  {
    signature: text('signature').notNull(),
    wallet: text('wallet').notNull(),
    mint: text('mint').notNull(),
    symbol: text('symbol'),
    pool: text('pool').notNull(),
    kind: text('kind').notNull(),
    volumeUsd: real('volume_usd'),
    ts: integer('ts').notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.signature, t.wallet] }) }),
);
