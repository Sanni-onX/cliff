import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { env } from '../env';
import * as schema from './schema';

function prepareUrl(url: string): string {
  if (url.startsWith('file:')) {
    const p = resolve(process.cwd(), url.slice('file:'.length));
    mkdirSync(dirname(p), { recursive: true });
    return 'file:' + p;
  }
  return url;
}

export const client = createClient({
  url: prepareUrl(env.DATABASE_URL),
  authToken: env.DATABASE_AUTH_TOKEN || undefined,
});

export const db = drizzle(client, { schema });

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS cache_entries (key TEXT PRIMARY KEY, provider TEXT NOT NULL, payload_json TEXT NOT NULL, fetched_at INTEGER NOT NULL, ttl_s INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tokens (mint TEXT PRIMARY KEY, symbol TEXT, name TEXT, asset_class TEXT, creator TEXT, created_at INTEGER, last_dossier_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS wallets (address TEXT PRIMARY KEY, first_seen INTEGER, funder TEXT, labels_json TEXT, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS launches (creator TEXT NOT NULL, mint TEXT NOT NULL, created_sig TEXT NOT NULL, created_slot INTEGER, created_at INTEGER, platform TEXT, outcome TEXT, outcome_reason TEXT, outcome_computed_at INTEGER, PRIMARY KEY (creator, mint))`,
  `CREATE TABLE IF NOT EXISTS funding_edges ("from" TEXT NOT NULL, "to" TEXT NOT NULL, sig TEXT NOT NULL, amount_lamports INTEGER, ts INTEGER, slot INTEGER, PRIMARY KEY ("from", "to", sig))`,
  `CREATE INDEX IF NOT EXISTS funding_edges_to ON funding_edges("to")`,
  `CREATE INDEX IF NOT EXISTS funding_edges_from ON funding_edges("from")`,
  `CREATE TABLE IF NOT EXISTS trader_observations (address TEXT NOT NULL, mint TEXT NOT NULL, realized_pnl_usd REAL, unrealized_pnl_usd REAL, total_buy_usd REAL, total_sell_usd REAL, token_balance REAL, symbol TEXT, observed_at INTEGER NOT NULL, PRIMARY KEY (address, mint))`,
  `CREATE TABLE IF NOT EXISTS wallet_performance (address TEXT PRIMARY KEY, tokens_traded INTEGER, realized_pnl_usd REAL, win_rate REAL, wins INTEGER, avg_hold_s INTEGER, sample_size INTEGER, last_active INTEGER, is_smart_money INTEGER, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS labels (address TEXT NOT NULL, label TEXT NOT NULL, rule_id TEXT NOT NULL, text TEXT, evidence_json TEXT, confidence REAL, updated_at INTEGER, PRIMARY KEY (address, label))`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, kind TEXT, params_json TEXT, status TEXT, stage TEXT, progress REAL, result_json TEXT, error TEXT, created_at INTEGER, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS investigations (id TEXT PRIMARY KEY, slug TEXT UNIQUE, title TEXT, graph_json TEXT, layout_json TEXT, notes_json TEXT, findings_json TEXT, owner TEXT, created_at INTEGER, updated_at INTEGER, is_public INTEGER, as_of INTEGER)`,
  `CREATE TABLE IF NOT EXISTS scan_state (address TEXT NOT NULL, kind TEXT NOT NULL, pagination_token TEXT, pages INTEGER, txs INTEGER, complete INTEGER, updated_at INTEGER, PRIMARY KEY (address, kind))`,
  `CREATE TABLE IF NOT EXISTS insider_snapshots (mint TEXT NOT NULL, ts INTEGER NOT NULL, balances_json TEXT NOT NULL, insider_pct REAL, coordinated_pct REAL, PRIMARY KEY (mint, ts))`,
  `CREATE TABLE IF NOT EXISTS smart_trades (signature TEXT NOT NULL, wallet TEXT NOT NULL, mint TEXT NOT NULL, symbol TEXT, pool TEXT NOT NULL, kind TEXT NOT NULL, volume_usd REAL, ts INTEGER NOT NULL, PRIMARY KEY (signature, wallet))`,
  `CREATE INDEX IF NOT EXISTS smart_trades_ts ON smart_trades(ts)`,
  `CREATE TABLE IF NOT EXISTS creator_moves (creator TEXT NOT NULL, mint TEXT NOT NULL, sig TEXT NOT NULL, delta REAL NOT NULL, ts INTEGER, PRIMARY KEY (creator, mint, sig))`,
  `CREATE TABLE IF NOT EXISTS relayer_checks (address TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, sampled INTEGER NOT NULL, relayed INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS crawl_tokens (mint TEXT PRIMARY KEY, symbol TEXT, source TEXT NOT NULL, priority INTEGER NOT NULL, queued_at INTEGER NOT NULL, crawled_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS wallet_expansions (address TEXT PRIMARY KEY, expanded_at INTEGER NOT NULL, mints_queued INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS launch_pools (pool TEXT PRIMARY KEY, mint TEXT NOT NULL, symbol TEXT, name TEXT, image_url TEXT, dex TEXT, created_at INTEGER, first_seen INTEGER NOT NULL, reserve_usd REAL, fdv_usd REAL, vol_m5 REAL, vol_h1 REAL, buys_h1 INTEGER, sells_h1 INTEGER, buyers_h1 INTEGER, sellers_h1 INTEGER, price_change_h1 REAL, mint_authority TEXT, freeze_authority TEXT, top10_pct REAL, deployer TEXT, checked_at INTEGER, updated_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS launch_pools_created ON launch_pools(created_at)`,
];

export async function migrate() {
  for (const sql of MIGRATIONS) await client.execute(sql);
}

export { schema };
