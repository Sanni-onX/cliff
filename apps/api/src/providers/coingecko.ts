// CoinGecko Pro + on-chain (GeckoTerminal) client.
// Endpoints/fields verified against docs.coingecko.com/reference (2026-12-04). See docs/API_NOTES.md.
import { z } from 'zod';
import { cached, TTL } from '../cache';
import { configured, env, NotConfiguredError } from '../env';
import { makeQueue, requestJson } from './http';

export const cgQueue = makeQueue('coingecko', env.COINGECKO_RPS);
const BASE = 'https://pro-api.coingecko.com/api/v3';
const NET = 'solana';

const nstr = z.string().nullable().optional();
const nnum = z.union([z.number(), z.string()]).nullable().optional();

async function cg<T>(path: string, schema: z.ZodType<T>, query: Record<string, string | number | boolean | undefined> = {}) {
  if (!configured.coingecko) throw new NotConfiguredError('CoinGecko');
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return requestJson(cgQueue, `${BASE}${path}${qs ? `?${qs}` : ''}`, schema, {
    endpoint: path.replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, ':addr'),
    headers: { 'x-cg-pro-api-key': env.COINGECKO_API_KEY },
  });
}

/** GeckoTerminal ids look like "solana_<address>". */
export const gtAddr = (id: string | null | undefined) => (id ? id.slice(id.indexOf('_') + 1) : null);

// ── Token info ────────────────────────────────────────────────
export const TokenInfoAttrs = z
  .object({
    address: z.string(),
    name: nstr,
    symbol: nstr,
    decimals: z.number().nullable().optional(),
    image_url: nstr,
    coingecko_coin_id: nstr,
    websites: z.array(z.string()).nullable().optional(),
    discord_url: nstr,
    telegram_handle: nstr,
    twitter_handle: nstr,
    description: nstr,
    gt_score: z.number().nullable().optional(),
    gt_score_details: z.record(z.number().nullable()).nullable().optional(),
    gt_verified: z.boolean().nullable().optional(),
    categories: z.array(z.string()).nullable().optional(),
    gt_category_ids: z.array(z.string()).nullable().optional(),
    holders: z
      .object({
        count: z.number().nullable().optional(),
        distribution_percentage: z.record(nnum).nullable().optional(),
        last_updated: nstr,
      })
      .nullable()
      .optional(),
    mint_authority: nstr,
    freeze_authority: nstr,
    is_honeypot: z.union([z.boolean(), z.string()]).nullable().optional(),
    developer_address: nstr,
    developer_holding_percentage: nnum,
    launchpad_details: z
      .object({
        graduation_percentage: nnum,
        completed: z.boolean().nullable().optional(),
        completed_at: nstr,
        migrated_destination_pool_address: nstr,
      })
      .nullable()
      .optional(),
  })
  .passthrough();
export type TokenInfoAttrs = z.infer<typeof TokenInfoAttrs>;

export const tokenInfo = (mint: string) =>
  cached(`cg:token_info:${mint}`, 'coingecko', TTL.TOKEN_INFO, () =>
    cg(`/onchain/networks/${NET}/tokens/${mint}/info`, z.object({ data: z.object({ attributes: TokenInfoAttrs }) })).then(
      (r) => r.data.attributes,
    ),
  );

// ── Pools ─────────────────────────────────────────────────────
const windowed = z.record(nnum).nullable().optional();
export const PoolResource = z
  .object({
    id: z.string(),
    attributes: z
      .object({
        address: z.string(),
        name: nstr,
        pool_created_at: nstr,
        base_token_price_usd: nnum,
        quote_token_price_usd: nnum,
        fdv_usd: nnum,
        market_cap_usd: nnum,
        reserve_in_usd: nnum,
        price_change_percentage: windowed,
        volume_usd: windowed,
        transactions: z
          .record(z.object({ buys: z.number().nullable().optional(), sells: z.number().nullable().optional(), buyers: z.number().nullable().optional(), sellers: z.number().nullable().optional() }).passthrough())
          .nullable()
          .optional(),
      })
      .passthrough(),
    relationships: z
      .object({
        base_token: z.object({ data: z.object({ id: z.string() }).nullable() }).optional(),
        quote_token: z.object({ data: z.object({ id: z.string() }).nullable() }).optional(),
        dex: z.object({ data: z.object({ id: z.string() }).nullable() }).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type PoolResource = z.infer<typeof PoolResource>;

const IncludedToken = z
  .object({
    id: z.string(),
    type: z.string(),
    attributes: z
      .object({ address: z.string().optional(), name: nstr, symbol: nstr, image_url: nstr, coingecko_coin_id: nstr, decimals: z.number().nullable().optional() })
      .passthrough(),
  })
  .passthrough();

const PoolList = z.object({ data: z.array(PoolResource), included: z.array(IncludedToken).optional() });
export type PoolList = z.infer<typeof PoolList>;

export const tokenPools = (mint: string) =>
  cached(`cg:token_pools:${mint}`, 'coingecko', TTL.POOLS, () => cg(`/onchain/networks/${NET}/tokens/${mint}/pools`, PoolList));

export const pool = (address: string) =>
  cached(`cg:pool:${address}`, 'coingecko', TTL.POOLS, () =>
    cg(`/onchain/networks/${NET}/pools/${address}`, z.object({ data: PoolResource })).then((r) => r.data),
  );

// ── Token data (price etc) ────────────────────────────────────
export const TokenDataAttrs = z
  .object({
    address: z.string(),
    name: nstr,
    symbol: nstr,
    decimals: z.number().nullable().optional(),
    image_url: nstr,
    coingecko_coin_id: nstr,
    total_supply: nnum,
    normalized_total_supply: nnum,
    price_usd: nnum,
    fdv_usd: nnum,
    total_reserve_in_usd: nnum,
    volume_usd: windowed,
    market_cap_usd: nnum,
    last_trade_timestamp: z.union([z.number(), z.string()]).nullable().optional(),
    launchpad_details: TokenInfoAttrs.shape.launchpad_details,
  })
  .passthrough();
export const tokenData = (mint: string) =>
  cached(`cg:token:${mint}`, 'coingecko', TTL.PRICE, () =>
    cg(
      `/onchain/networks/${NET}/tokens/${mint}`,
      z.object({ data: z.object({ attributes: TokenDataAttrs }), included: z.array(PoolResource.passthrough()).optional() }),
      { include: 'top_pools' },
    ),
  );

// ── Holders / traders (Analyst+) ──────────────────────────────
export const HolderRowCg = z
  .object({
    rank: z.number().nullable().optional(),
    address: z.string(),
    label: nstr,
    amount: nnum,
    percentage: nnum,
    value: nnum,
  })
  .passthrough();
export const topHolders = (mint: string) =>
  cached(`cg:top_holders:${mint}`, 'coingecko', TTL.HOLDERS, () =>
    cg(
      `/onchain/networks/${NET}/tokens/${mint}/top_holders`,
      z.object({ data: z.object({ attributes: z.object({ holders: z.array(HolderRowCg), last_updated_at: nstr }).passthrough() }) }),
      { holders: 40 },
    ).then((r) => r.data.attributes),
  );

export const TraderRowCg = z
  .object({
    address: z.string(),
    name: nstr,
    label: nstr,
    type: nstr,
    realized_pnl_usd: nnum,
    unrealized_pnl_usd: nnum,
    token_balance: nnum,
    average_buy_price_usd: nnum,
    average_sell_price_usd: nnum,
    total_buy_count: nnum,
    total_sell_count: nnum,
    total_buy_usd: nnum,
    total_sell_usd: nnum,
  })
  .passthrough();
export type TraderRowCg = z.infer<typeof TraderRowCg>;
export const topTraders = (mint: string) =>
  cached(`cg:top_traders:${mint}`, 'coingecko', TTL.TRADERS, () =>
    cg(
      `/onchain/networks/${NET}/tokens/${mint}/top_traders`,
      z.object({ data: z.object({ attributes: z.object({ traders: z.array(TraderRowCg) }).passthrough() }) }),
      { traders: 50, include_address_label: true },
    ).then((r) => r.data.attributes.traders),
  );

export const holdersChart = (mint: string, days: '7' | '30' | 'max' = '30') =>
  cached(`cg:holders_chart:${mint}:${days}`, 'coingecko', TTL.HOLDERS, () =>
    cg(
      `/onchain/networks/${NET}/tokens/${mint}/holders_chart`,
      z.object({ data: z.object({ attributes: z.object({ token_holders_list: z.array(z.tuple([z.string(), z.number()])) }).passthrough() }) }),
      { days },
    ).then((r) => r.data.attributes.token_holders_list),
  );

// ── Trades / OHLCV ────────────────────────────────────────────
export const TradeCg = z
  .object({
    attributes: z
      .object({
        block_number: z.number().nullable().optional(),
        tx_hash: z.string(),
        tx_from_address: nstr,
        from_token_amount: nnum,
        to_token_amount: nnum,
        price_from_in_usd: nnum,
        price_to_in_usd: nnum,
        block_timestamp: z.string(),
        kind: nstr,
        volume_in_usd: nnum,
        from_token_address: nstr,
        to_token_address: nstr,
      })
      .passthrough(),
  })
  .passthrough();
export type TradeCg = z.infer<typeof TradeCg>;
export const poolTrades = (poolAddr: string, ttl: number = TTL.TRADES) =>
  cached(`cg:trades:${poolAddr}`, 'coingecko', ttl, () =>
    cg(`/onchain/networks/${NET}/pools/${poolAddr}/trades`, z.object({ data: z.array(TradeCg) })).then((r) => r.data),
  );

export type OhlcvTf = 'day' | 'hour' | 'minute';
export const poolOhlcv = (poolAddr: string, tf: OhlcvTf, aggregate: number, limit = 300) =>
  cached(`cg:ohlcv:${poolAddr}:${tf}:${aggregate}:${limit}`, 'coingecko', tf === 'day' ? 600 : 60, () =>
    cg(
      `/onchain/networks/${NET}/pools/${poolAddr}/ohlcv/${tf}`,
      z.object({ data: z.object({ attributes: z.object({ ohlcv_list: z.array(z.array(z.number())) }) }) }),
      { aggregate, limit, currency: 'usd' },
    ).then((r) => r.data.attributes.ohlcv_list),
  );

// ── Feeds / search / simple price ─────────────────────────────
export const newPools = () =>
  cached(`cg:new_pools`, 'coingecko', TTL.FEED, () => cg(`/onchain/networks/${NET}/new_pools`, PoolList, { include: 'base_token,dex' }));
export const newPoolsPage = (page: number, ttl: number = TTL.FEED) =>
  cached(`cg:new_pools:p${page}`, 'coingecko', ttl, () => cg(`/onchain/networks/${NET}/new_pools`, PoolList, { include: 'base_token,dex', page }));
export type TrendingDuration = '5m' | '1h' | '6h' | '24h';
export const trendingPools = (duration: TrendingDuration = '24h') =>
  cached(duration === '24h' ? `cg:trending_pools` : `cg:trending_pools:${duration}`, 'coingecko', duration === '5m' ? 120 : 300, () =>
    cg(`/onchain/networks/${NET}/trending_pools`, PoolList, { include: 'base_token,dex', duration }),
  );
/** Top pools on the network by 24 h volume. */
export const topPools = (page = 1) =>
  cached(`cg:top_pools:p${page}`, 'coingecko', 600, () =>
    cg(`/onchain/networks/${NET}/pools`, PoolList, { include: 'base_token,dex', sort: 'h24_volume_usd_desc', page }),
  );
/** Current stats for up to 30 pools in one call. */
export const poolsMulti = (addresses: string[], ttl = 60) =>
  cached(`cg:pools_multi:${[...addresses].sort().join(',')}`, 'coingecko', ttl, () =>
    cg(`/onchain/networks/${NET}/pools/multi/${addresses.slice(0, 30).join(',')}`, PoolList, { include: 'base_token' }),
    { persist: false },
  );
export const searchPools = (query: string) =>
  cached(`cg:search_pools:${query.toLowerCase()}`, 'coingecko', 300, () =>
    cg(`/onchain/search/pools`, PoolList, { query, network: NET, include: 'base_token,dex' }),
  );

const SimplePrice = z.object({
  data: z.object({
    attributes: z
      .object({
        token_prices: z.record(nnum).nullable().optional(),
        market_cap_usd: z.record(nnum).nullable().optional(),
        h24_volume_usd: z.record(nnum).nullable().optional(),
        total_reserve_in_usd: z.record(nnum).nullable().optional(),
        last_trade_timestamp: z.record(z.union([z.number(), z.string()]).nullable()).nullable().optional(),
      })
      .passthrough(),
  }),
});
export type SimplePriceAttrs = z.infer<typeof SimplePrice>['data']['attributes'];
/** Batch price (max 100 addresses per call on Analyst). */
export async function simpleTokenPrices(addresses: string[]): Promise<SimplePriceAttrs> {
  const out: SimplePriceAttrs = { token_prices: {}, h24_volume_usd: {}, total_reserve_in_usd: {}, last_trade_timestamp: {}, market_cap_usd: {} };
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    const r = await cached(`cg:simple:${chunk.join(',')}`, 'coingecko', TTL.PRICE, () =>
      cg(`/onchain/simple/networks/${NET}/token_price/${chunk.join(',')}`, SimplePrice, {
        include_24hr_vol: true,
        include_total_reserve_in_usd: true,
        include_market_cap: true,
      }),
      { persist: false },
    );
    const a = r.value.data.attributes;
    for (const k of ['token_prices', 'h24_volume_usd', 'total_reserve_in_usd', 'last_trade_timestamp', 'market_cap_usd'] as const) {
      Object.assign(out[k] as object, a[k] ?? {});
    }
  }
  return out;
}

// ── Aggregated coins API (tokenized assets) ───────────────────
export const categoriesList = () =>
  cached(`cg:categories_list`, 'coingecko', TTL.CATEGORIES, () =>
    cg(`/coins/categories/list`, z.array(z.object({ category_id: z.string(), name: z.string() }))),
  );

export const MarketRow = z
  .object({
    id: z.string(),
    symbol: z.string(),
    name: z.string(),
    image: nstr,
    current_price: nnum,
    market_cap: nnum,
    total_volume: nnum,
  })
  .passthrough();
export type MarketRow = z.infer<typeof MarketRow>;
export const marketsByCategory = (category: string, page = 1) =>
  cached(`cg:markets:${category}:${page}`, 'coingecko', 300, () =>
    cg(`/coins/markets`, z.array(MarketRow), { vs_currency: 'usd', category, per_page: 250, page }),
  );

export const coinsListWithPlatforms = () =>
  cached(
    `cg:coins_list_platforms`,
    'coingecko',
    TTL.CATEGORIES,
    () =>
      cg(
        `/coins/list`,
        z.array(z.object({ id: z.string(), symbol: z.string(), name: z.string(), platforms: z.record(z.string().nullable()).optional() })),
        { include_platform: true },
      ).then((rows) =>
        // keep only coins with a Solana deployment to bound payload size
        rows
          .filter((r) => r.platforms && r.platforms['solana'])
          .map((r) => ({ id: r.id, symbol: r.symbol, name: r.name, solana: r.platforms!['solana'] as string })),
      ),
  );

export const coinSimplePrice = (ids: string[]) =>
  cached(`cg:simple_price:${ids.join(',')}`, 'coingecko', TTL.PRICE, () =>
    cg(`/simple/price`, z.record(z.object({ usd: z.number().optional() }).passthrough()), { ids: ids.join(','), vs_currencies: 'usd' }),
  );
