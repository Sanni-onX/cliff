# Provider API notes

These are the endpoints and fields Cliff relies on, checked against provider docs during development. Every response is validated with zod in `apps/api/src/providers/*`. When a field is missing, the app reports it as unknown and never fills in a substitute value.

## CoinGecko Pro

Base `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`. Onchain ids use the form `solana_<address>`.

| Use | Endpoint | Notes |
| --- | --- | --- |
| Token info | `GET /onchain/networks/solana/tokens/{addr}/info` | authorities, socials, categories |
| Token + pools | `GET /onchain/networks/solana/tokens/{addr}?include=top_pools` | |
| Top holders | `GET /onchain/networks/solana/tokens/{addr}/top_holders?holders=40` | Solana max 40 |
| Holders chart | `GET /onchain/networks/solana/tokens/{addr}/holders_chart?days=7\|30\|max` | |
| Top traders | `GET /onchain/networks/solana/tokens/{addr}/top_traders?traders=50&include_address_label=true` | |
| Holder distribution | token info `distribution_percentage` | keys `top_10`, `11_20`, `21_40`, `rest` |
| Pool trades | `GET /onchain/networks/solana/pools/{pool}/trades` | |
| Pool OHLCV | `GET /onchain/networks/solana/pools/{pool}/ohlcv/{day\|hour\|minute}?aggregate&limit≤1000&currency=usd` | |
| New / trending pools | `GET /onchain/networks/solana/new_pools?page=`, `/trending_pools?duration=5m\|1h\|6h\|24h` with `include=base_token,dex` | |
| Top pools by volume | `GET /onchain/networks/solana/pools?sort=h24_volume_usd_desc&page=` | smart-money discovery |
| Many pools at once | `GET /onchain/networks/solana/pools/multi/{addr,addr,…}` | ≤30 pools; `transactions.{m5,m15,m30,h1,h6,h24}` include `buyers`/`sellers` |
| Pool search | `GET /onchain/search/pools?query&network=solana` | |
| Token prices | `GET /onchain/simple/networks/solana/token_price/{addrs}` | ≤100 addresses; `include_24hr_vol`, `include_total_reserve_in_usd`, `include_market_cap` |
| Categories | `GET /coins/categories/list`, `GET /coins/markets?vs_currency=usd&category=` | tokenized-asset categories are found at runtime with a regex |
| Coin list | `GET /coins/list?include_platform=true` | maps Solana mints to coin ids |
| Reference price | `GET /simple/price` | |

## Helius

`POST https://mainnet.helius-rpc.com/?api-key=…`, JSON-RPC method `getTransactionsForAddress`:

```json
[address, { "transactionDetails": "full" | "signatures", "sortOrder": "asc" | "desc", "limit": 100,
            "paginationToken": "…", "encoding": "jsonParsed", "maxSupportedTransactionVersion": 1,
            "filters": { "status": "succeeded", "blockTime": {…}, "tokenAccounts": "…" } }]
```

The response is `result: { data: [...], paginationToken }`. Full ascending pages are immutable, so they are cached permanently. Use `maxSupportedTransactionVersion: 1`: Solana now has version-1 transactions (pump.fun creates use them), and asking for 0 returns error -32015. The legacy enhanced-transactions API is in maintenance mode, so Cliff does not use it.

## Alchemy Solana RPC

Standard JSON-RPC: `getAccountInfo` (jsonParsed), `getBalance`, `getTokenAccountsByOwner`, `getTokenSupply`, `getTransaction`, `getSignaturesForAddress`.

## Jupiter

`GET https://api.jup.ag/swap/v2/order?inputMint&outputMint&amount` with no `taker` parameter returns a quote only and never builds a transaction. `x-api-key` is optional (keyless: 0.5 rps, free key: 1 rps). `priceImpact` is in percentage points. `priceImpactPct` is deprecated and unused.
