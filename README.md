# Cliff

**Forensic intelligence for Solana tokens and wallets.** Paste a mint, wallet, pool or transaction signature and Cliff builds an evidence-backed dossier: who deployed it, what else they launched and how those launches ended, who funded them, which holders are linked, whether the launch was bundled, how deep the liquidity really is, and what smart money is doing. Each claim links to the transactions and accounts behind it.

Built for the CoinGecko API × Superteam "Long Tail" hackathon.

> Data by CoinGecko API: market, pool, holder and trader data are provided by [CoinGecko](https://www.coingecko.com/en/api). The app shows attribution wherever this data appears.

## What it does

| Surface | What you get |
| --- | --- |
| **Omnibox** | Resolves mints, wallets, pools and signatures, plus a CoinGecko pool search, into the right view |
| **Token dossier** | Security (mint/freeze authority, Token-2022 extensions), deployer history, holder distribution and clusters, smart money, a price chart with event markers, an execution ladder (Jupiter quotes), pools, trades and launch bundles. The verdict is graded per category. |
| **Wallet profile** | Holdings, funding trace (first inbound SOL, hop by hop to a hub), launches, counterparties, trading performance |
| **Workspace canvas** | Infinite graph (React Flow + ELK) that you expand one node at a time. Every edge carries evidence; inferred edges show confidence. Filters, timeline, path finder, undo/redo, PNG/SVG/JSON/CSV export. |
| **Investigations** | Save a workspace, reopen it, and share a read-only link |
| **Smart money / Launch feed / Tokenized assets** | Board ranked by realized performance, live new-pool feed, and the tokenized-asset list with class-aware risk |
| **Methodology** | Every rule and threshold the engines use, served from `/api/methodology` |

## Principles

- **No mock data in the product.** Fixtures exist only in tests, and they are synthetic (see Testing).
- **Evidence or nothing.** Findings carry a rule id, signatures and accounts. Inferred links show their confidence.
- **Honest under uncertainty.** If a provider fails or a category can't be analyzed, the app says *unknown* and does not guess.
- **Secrets stay server-side.** Provider keys live only in the backend `.env`. The browser talks only to `/api/*`.
- **Expensive work runs only when you ask.** Deep scans (deployer history, bundles, holder clustering) start only on user action. They run as jobs and stream progress over SSE.

## Architecture

```
apps/web     React + Vite + Tailwind + Radix + cmdk + TanStack Query + Zustand
             React Flow + elkjs canvas, lightweight-charts
apps/api     Hono on Node: providers → engines → routes
             Per-provider Bottleneck queues, LRU + SQLite cache, in-flight dedupe
             Drizzle + libsql (SQLite file locally, Turso-compatible)
             Jobs table + SSE stream for long-running scans
packages/core  Shared types, DTOs, risk grading, methodology thresholds, base58, formatting
```

Providers:

- **CoinGecko Pro (onchain/GeckoTerminal)**: token info, pools, OHLCV, trades, top holders/traders, holders chart, new and trending pools, categories.
- **Helius**: `getTransactionsForAddress`, read oldest-first, for launch detection and first-funding discovery.
- **Alchemy Solana RPC**: account and mint reads, balances, token accounts, supply.
- **Jupiter Swap v2 `/order`**: quote only, for the buy/sell impact ladder.

Verified endpoint and field notes are in [docs/API_NOTES.md](docs/API_NOTES.md).

## Setup

Requires Node 20.6+ (for `--env-file-if-exists`, Node 22 recommended).

```powershell
npm install
copy .env.example .env   # then fill in the keys
npm run dev              # api on :8787, web on :5173
```

Production:

```powershell
npm run build
npm start                # api serves apps/web/dist on PORT
```

### Environment

See `.env.example`. The required keys are `COINGECKO_API_KEY`, `HELIUS_API_KEY` and `ALCHEMY_SOLANA_RPC_URL`. `JUPITER_API_KEY` is optional: keyless Jupiter works at 0.5 rps. Features whose provider is missing turn off and say so. `/api/health` reports which providers are configured.

## Methodology (summary)

- **Launch detection**: the wallet is the fee payer of a transaction that runs `initializeMint`/`initializeMint2`, either top-level or via CPI. The top-level program identifies the platform (pump.fun, LaunchLab, Meteora DBC…).
- **Launch outcome**: classified from current liquidity, price drawdown from peak, and age (thresholds in `packages/core/src/methodology.ts`).
- **Funding**: the earliest inbound system transfer ≥ 0.01 SOL. The trace stops at a known hub (a seed label, or very high activity).
- **Siblings**: wallets funded by the same source. Confidence is 0.4 + 0.3·timing + 0.3·amount similarity, capped at 0.95.
- **Holder clusters**: union-find over shared funders and holder-funds-holder links.
- **Bundles**: signers whose token balance rose within 3 slots of the first buy.
- **Risk**: per category, the worst severity wins. A category with no inputs is `unknown`, not `safe`. Tokenized assets (detected from CoinGecko categories) use a different category set, such as price dispersion vs reference.

## Testing

```powershell
npm test
```

The engine tests (`apps/api/test`) cover launch detection, outcome classification, first funding, sibling confidence, holder clustering, bundle detection, impact/volatility math, risk grading and input classification. **The fixtures are hand-built, synthetic jsonParsed transactions** that mirror the Helius response shape. They are not recorded mainnet data. Replace them with recorded responses once keys are configured.

## Status and known gaps

- Not yet exercised against live providers in this repo: no keys were available during development.
- Still to do: a holders-chart UI, a dedicated LP-provision engine, recorded fixtures, a graph-expand integration test, deployment, and a demo video.

## Attribution

Market and on-chain DEX data: **Data by CoinGecko API**. Transaction history: Helius. RPC: Alchemy. Quotes: Jupiter.
