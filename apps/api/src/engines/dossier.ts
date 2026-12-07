import { toNum, type PoolSummary, type TokenDossier } from '@cliff/core';
import * as cg from '../providers/coingecko';
import { getAccountInfo } from '../providers/rpc';
import { classifyAssetClass } from './tokenized';
import { db, schema } from '../db';
import { describeErr } from './util';

export function poolToSummary(p: cg.PoolResource): PoolSummary {
  const a = p.attributes;
  const tx = a.transactions?.['h24'];
  return {
    address: a.address,
    name: a.name ?? a.address,
    dex: p.relationships?.dex?.data?.id ?? null,
    baseMint: cg.gtAddr(p.relationships?.base_token?.data?.id),
    quoteMint: cg.gtAddr(p.relationships?.quote_token?.data?.id),
    reserveUsd: toNum(a.reserve_in_usd),
    volume24hUsd: toNum(a.volume_usd?.['h24']),
    priceUsd: toNum(a.base_token_price_usd),
    createdAt: a.pool_created_at ?? null,
    priceChange24hPct: toNum(a.price_change_percentage?.['h24']),
    txns24h: tx ? { buys: tx.buys ?? 0, sells: tx.sells ?? 0 } : null,
  };
}

interface MintOnChain {
  program: 'spl' | 'token2022';
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number | null;
  supply: number | null;
  extensions: string[];
}

export async function readMint(mint: string): Promise<MintOnChain | null> {
  const acct = (await getAccountInfo(mint)).value;
  if (!acct || Array.isArray(acct.data) || typeof acct.data === 'string') return null;
  const parsed = acct.data.parsed as { type?: string; info?: Record<string, unknown> } | undefined;
  if (parsed?.type !== 'mint' || !parsed.info) return null;
  const info = parsed.info;
  const dec = typeof info.decimals === 'number' ? info.decimals : null;
  const exts = Array.isArray(info.extensions) ? (info.extensions as { extension?: string }[]).map((e) => e.extension ?? '').filter(Boolean) : [];
  return {
    program: acct.data.program === 'spl-token-2022' ? 'token2022' : 'spl',
    mintAuthority: typeof info.mintAuthority === 'string' ? info.mintAuthority : null,
    freezeAuthority: typeof info.freezeAuthority === 'string' ? info.freezeAuthority : null,
    decimals: dec,
    supply: typeof info.supply === 'string' && dec !== null ? Number(info.supply) / 10 ** dec : null,
    extensions: exts,
  };
}

/** CoinGecko reports authorities as strings ("no", or an address). */
const cgAuthorityActive = (v: string | null | undefined): boolean | null => {
  if (v === null || v === undefined || v === '') return null;
  const s = v.toLowerCase();
  if (s === 'no' || s === 'none' || s === 'false' || s === 'renounced') return false;
  return true;
};

export async function buildDossier(mint: string): Promise<TokenDossier> {
  const notes: string[] = [];
  const [infoR, dataR, poolsR, mintR] = await Promise.allSettled([cg.tokenInfo(mint), cg.tokenData(mint), cg.tokenPools(mint), readMint(mint)]);
  const info = infoR.status === 'fulfilled' ? infoR.value.value : null;
  if (infoR.status === 'rejected') notes.push(`Token info: ${describeErr(infoR.reason)}`);
  const data = dataR.status === 'fulfilled' ? dataR.value.value : null;
  if (dataR.status === 'rejected') notes.push(`Token market data: ${describeErr(dataR.reason)}`);
  const poolsList = poolsR.status === 'fulfilled' ? poolsR.value.value.data : data?.included ?? [];
  if (poolsR.status === 'rejected') notes.push(`Pools: ${describeErr(poolsR.reason)}`);
  const onchain = mintR.status === 'fulfilled' ? mintR.value : null;
  if (mintR.status === 'rejected') notes.push(`On-chain mint account: ${describeErr(mintR.reason)}`);

  if (!info && !data && !onchain) {
    throw new Error(notes.join(' · ') || 'No data available for this token');
  }

  const pools = poolsList.map(poolToSummary).sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0));
  const d = data?.data.attributes;
  const categories = info?.categories ?? [];
  const coinId = info?.coingecko_coin_id ?? d?.coingecko_coin_id ?? null;
  const { assetClass, reason } = await classifyAssetClass(coinId, categories);
  const liquidity = pools.length ? pools.reduce((s, p) => s + (p.reserveUsd ?? 0), 0) : toNum(d?.total_reserve_in_usd);
  const oldestPool = pools.map((p) => p.createdAt).filter(Boolean).sort()[0] ?? null;
  const dist = info?.holders?.distribution_percentage
    ? Object.fromEntries(Object.entries(info.holders.distribution_percentage).map(([k, v]) => [k, toNum(v) ?? 0]))
    : null;
  const honeypot = info?.is_honeypot;

  const dossier: TokenDossier = {
    mint,
    name: info?.name ?? d?.name ?? 'Unknown token',
    symbol: info?.symbol ?? d?.symbol ?? '?',
    decimals: onchain?.decimals ?? info?.decimals ?? d?.decimals ?? null,
    imageUrl: info?.image_url && info.image_url !== 'missing.png' ? info.image_url : d?.image_url ?? null,
    assetClass,
    assetClassReason: reason,
    coingeckoCoinId: coinId,
    priceUsd: toNum(d?.price_usd),
    priceChange24hPct: pools[0]?.priceChange24hPct ?? null,
    fdvUsd: toNum(d?.fdv_usd),
    marketCapUsd: toNum(d?.market_cap_usd),
    volume24hUsd: toNum(d?.volume_usd?.['h24']),
    liquidityUsd: liquidity,
    totalSupply: onchain?.supply ?? toNum(d?.normalized_total_supply),
    createdAt: oldestPool,
    gt: {
      score: info?.gt_score ?? null,
      details: info?.gt_score_details ?? null,
      verified: info?.gt_verified ?? null,
      categories,
    },
    socials: {
      websites: info?.websites ?? [],
      twitter: info?.twitter_handle ?? null,
      telegram: info?.telegram_handle ?? null,
      discord: info?.discord_url ?? null,
    },
    description: info?.description ?? null,
    security: {
      mintAuthority: onchain ? onchain.mintAuthority : info?.mint_authority ?? null,
      freezeAuthority: onchain ? onchain.freezeAuthority : info?.freeze_authority ?? null,
      mintAuthorityActive: onchain ? onchain.mintAuthority !== null : cgAuthorityActive(info?.mint_authority),
      freezeAuthorityActive: onchain ? onchain.freezeAuthority !== null : cgAuthorityActive(info?.freeze_authority),
      isHoneypot: honeypot === true ? true : honeypot === false ? false : honeypot === 'unknown' ? 'unknown' : null,
      tokenProgram: onchain?.program ?? null,
      extensions: onchain?.extensions ?? [],
      source: onchain ? 'On-chain mint account (Alchemy RPC)' : 'CoinGecko token info',
    },
    holders: { count: info?.holders?.count ?? null, distribution: dist, lastUpdated: info?.holders?.last_updated ?? null },
    developerAddress: info?.developer_address ?? null,
    developerHoldingPct: toNum(info?.developer_holding_percentage),
    launchpad: info?.launchpad_details || d?.launchpad_details
      ? {
          completed: (info?.launchpad_details ?? d?.launchpad_details)?.completed ?? null,
          completedAt: (info?.launchpad_details ?? d?.launchpad_details)?.completed_at ?? null,
          migratedPool: (info?.launchpad_details ?? d?.launchpad_details)?.migrated_destination_pool_address ?? null,
          graduationPct: toNum((info?.launchpad_details ?? d?.launchpad_details)?.graduation_percentage),
        }
      : null,
    pools,
    primaryPool: pools[0]?.address ?? null,
    degraded: notes.length > 0,
    notes,
    asOf: Date.now(),
  };

  await db
    .insert(schema.tokens)
    .values({ mint, symbol: dossier.symbol, name: dossier.name, assetClass, lastDossierAt: Date.now() })
    .onConflictDoUpdate({ target: schema.tokens.mint, set: { symbol: dossier.symbol, name: dossier.name, assetClass, lastDossierAt: Date.now() } })
    .catch(() => {});
  return dossier;
}
