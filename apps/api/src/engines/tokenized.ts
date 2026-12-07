import { THRESHOLDS, toNum, type AssetClass, type TokenizedAssetRow } from '@cliff/core';
import * as cg from '../providers/coingecko';
import { cached, TTL } from '../cache';
import { configured } from '../env';

export const TOKENIZED_CATEGORY_RE = /tokeni[sz]ed[\s-]*(stock|equit|etf|fund|securit)|xstock|stock[\s-]*token|tokeni[sz]ed[\s-]*(gold|commodit)/i;

/** Category ids discovered at runtime from /coins/categories/list — never hard-coded. */
export async function tokenizedCategories(): Promise<{ id: string; name: string }[]> {
  const r = await cg.categoriesList();
  return r.value.filter((c) => TOKENIZED_CATEGORY_RE.test(c.name) || TOKENIZED_CATEGORY_RE.test(c.category_id)).map((c) => ({ id: c.category_id, name: c.name }));
}

interface TokenizedIndex {
  byCoin: Record<string, { row: cg.MarketRow; category: string }>;
  categories: { id: string; name: string }[];
}

export async function tokenizedIndex(): Promise<TokenizedIndex> {
  const r = await cached('engine:tokenized_index', 'derived', TTL.CATEGORIES, async () => {
    const categories = await tokenizedCategories();
    const byCoin: TokenizedIndex['byCoin'] = {};
    for (const c of categories) {
      const rows = (await cg.marketsByCategory(c.id)).value;
      for (const row of rows) byCoin[row.id] ??= { row, category: c.name };
    }
    return { byCoin, categories };
  });
  return r.value;
}

export async function classifyAssetClass(coinId: string | null | undefined, gtCategories: string[]): Promise<{ assetClass: AssetClass; reason: string }> {
  const gtHit = gtCategories.find((c) => TOKENIZED_CATEGORY_RE.test(c));
  if (gtHit) return { assetClass: 'tokenized_asset', reason: `GeckoTerminal category "${gtHit}"` };
  if (!coinId || !configured.coingecko) return { assetClass: 'crypto', reason: coinId ? 'CoinGecko unavailable' : 'Not mapped to a CoinGecko tokenized-asset category' };
  try {
    const idx = await tokenizedIndex();
    const hit = idx.byCoin[coinId];
    if (hit) return { assetClass: 'tokenized_asset', reason: `CoinGecko category "${hit.category}"` };
    return { assetClass: 'crypto', reason: 'Not in any CoinGecko tokenized-asset category' };
  } catch {
    return { assetClass: 'crypto', reason: 'Tokenized-asset categories could not be loaded' };
  }
}

export async function listTokenizedAssets(): Promise<{ rows: TokenizedAssetRow[]; categories: string[]; notes: string[] }> {
  const notes: string[] = [];
  const idx = await tokenizedIndex();
  const platforms = (await cg.coinsListWithPlatforms()).value;
  const solMint = new Map(platforms.map((p) => [p.id, p.solana]));
  const entries = Object.entries(idx.byCoin).filter(([id]) => solMint.has(id));
  const mints = entries.map(([id]) => solMint.get(id)!);
  let onchain: cg.SimplePriceAttrs | null = null;
  try {
    onchain = await cg.simpleTokenPrices(mints);
  } catch (e) {
    notes.push(`On-chain prices unavailable: ${(e as Error).message}`);
  }
  const rows: TokenizedAssetRow[] = entries.map(([id, { row, category }]) => {
    const mint = solMint.get(id)!;
    const agg = toNum(row.current_price);
    const oc = toNum(onchain?.token_prices?.[mint]);
    return {
      coinId: id,
      name: row.name,
      symbol: row.symbol.toUpperCase(),
      imageUrl: row.image ?? null,
      mint,
      category,
      priceUsd: agg,
      onchainPriceUsd: oc,
      dispersionPct: agg && oc ? (Math.abs(oc - agg) / agg) * 100 : null,
      marketCapUsd: toNum(row.market_cap),
      liquidityUsd: toNum(onchain?.total_reserve_in_usd?.[mint]),
      holders: null,
    };
  });
  rows.sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
  if (idx.categories.length === 0) notes.push('No tokenized-asset category was found in CoinGecko /coins/categories/list.');
  return { rows, categories: idx.categories.map((c) => c.name), notes };
}

export const dispersionSeverity = (pct: number) =>
  pct >= THRESHOLDS.tokenized.priceDispersionHighPct ? 'high' : pct >= THRESHOLDS.tokenized.priceDispersionMediumPct ? 'medium' : 'info';
