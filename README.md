# Cliff

**Forensic intelligence for Solana tokens and wallets.** Paste a mint, wallet, pool or transaction signature. Cliff tells you who deployed it, what else they launched and how those launches ended, who funded them, which holders are really one party, whether the launch was bundled, whether the volume is wash, how much it costs to get out, and what profitable wallets are doing. Every claim links to the transactions and accounts behind it.

Built for the CoinGecko API × Superteam hackathon.

> **Data by CoinGecko API.** Market, pool, holder and trader data come from [CoinGecko](https://www.coingecko.com/en/api), and the app credits it wherever that data appears.

![Home: tokens gaining traction, every new pool, and what smart money is buying](docs/screenshots/home.jpg)

## What it does

| Surface | What you get |
| --- | --- |
| **Home** | Tokens gaining real traction in the last 6 h (buyers per hour, volume, safety chips), every new Solana pool as it appears, and smart-money buys as they happen |
| **Token dossier** | A one-line verdict with what it did not cover. Security (mint/freeze authority, Token-2022 extensions), deployer record and shared funders, holder distribution and holders over time, funding-linked holder clusters, launch bundles, wash-trade share, smart money, an exit-cost ladder from live Jupiter quotes, pools and trades |
| **Wallet profile** | Behavior labels, trading performance, funding trace hop by hop to an exchange or hub, sibling wallets, launches, counterparties and holdings |
| **Transaction view** | A plain-language summary of who did what, including relayed swaps where someone else paid the fee |
| **Investigation canvas** | A graph you grow one node at a time: holders, traders, pools, deployer, bundles, funding, siblings, counterparties. Every edge carries its evidence and inferred edges show confidence. Findings rail, path finder, timeline playback, undo/redo, PNG/SVG/JSON/CSV export |
| **Saved and shared** | Save an investigation, reopen it later, or share a read-only link that shows when the data was read |
| **Smart Money Board** | Wallets ranked by realized PnL across every token Cliff has read, found by a background crawl rather than by user searches |
| **Methodology** | Every rule and threshold the engines use, served from `/api/methodology` and linked from each finding |

| Token dossier | Investigation canvas |
| --- | --- |
| ![Token dossier for BONK](docs/screenshots/token.jpg) | ![Investigation canvas](docs/screenshots/canvas.jpg) |

## Principles

- **No mock data in the product.** Fixtures exist only in tests.
- **Evidence or nothing.** Findings carry a rule id, signatures and accounts. Inferred links show their confidence.
- **Honest under uncertainty.** When a provider fails or a check can't run, the app says *unknown* and lists what it did not cover.
- **Secrets stay server-side.** Provider keys live only in the backend `.env`. The browser talks only to `/api/*`.
- **Expensive work runs when asked.** Deep scans (deployer history, bundles, holder clustering) start on user action, run as jobs and stream progress over SSE.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    W[apps/web<br/>React · Vite · React Flow · ELK]
  end
  subgraph API[apps/api · Hono on Node]
    R[Routes + rate limit + CORS]
    E[Engines<br/>deployer · funding · holders · bundles<br/>wash · risk · verdict · smart money · relayer]
    J[Jobs + SSE progress]
    B[Background<br/>launch watcher · smart-money discovery]
    Q[Provider queues<br/>Bottleneck · LRU + SQLite cache]
  end
  DB[(SQLite / Turso<br/>Drizzle)]
  CG[CoinGecko Pro<br/>on-chain DEX API]
  H[Helius<br/>tx history]
  AL[Alchemy<br/>Solana RPC]
  JU[Jupiter<br/>quotes]
  W -- /api/* --> R --> E
  R --> J --> E
  B --> E
  E --> Q
  Q --> CG & H & AL & JU
  E <--> DB
```

```
apps/web       React + Vite + Tailwind + Radix + cmdk + TanStack Query + Zustand,
               React Flow + elkjs canvas, lightweight-charts. Pages and heavy libraries load lazily.
apps/api       Hono on Node: providers → engines → routes. Per-provider queues, cache, in-flight dedupe,
               jobs with SSE, background workers. Serves the built web app in production.
packages/core  Shared DTOs, graph types, risk grading, methodology rules and thresholds, formatting.
```

Providers:

- **CoinGecko Pro (on-chain DEX API)**: token info, pools, multi-pool stats, OHLCV, trades, top holders, top traders, holders chart, new and trending pools, simple token prices.
- **Helius**: `getTransactionsForAddress`, read oldest-first, for launch detection, creator token flows and first funding.
- **Alchemy Solana RPC**: mint and account reads, token accounts, signatures and transactions.
- **Jupiter `/order`**: quotes only, for the buy/sell impact ladder.

Verified endpoints and field notes: [docs/API_NOTES.md](docs/API_NOTES.md).

## How the main calls are made

Thresholds live in [`packages/core/src/methodology.ts`](packages/core/src/methodology.ts). The in-app Methodology page has the full text.

- **Launch detection**: the wallet paid the fee for a transaction that ran `initializeMint`/`initializeMint2`, top-level or via CPI. The top-level program names the platform (pump.fun, LaunchLab, Meteora DBC…).
- **Launch outcome**: *dead* means no volume and no tradeable liquidity. *Rugged* means dead and the creator sold or moved out at least half of what it held. *Graduated* means it left its bonding curve. If CoinGecko has no data, the outcome is *unknown*.
- **Shared funders**: each deployer's first funder is compared with those of every other deployer Cliff has scanned. Exchanges and hubs are excluded.
- **Funding and siblings**: a wallet's first inbound transfer of at least 0.01 SOL, traced hop by hop until it reaches a known hub. Siblings are wallets the same funder paid around the same time, with confidence scored from timing and amount.
- **Holder clusters**: union-find over shared funders and holder-funds-holder links. *Effective top-10* counts each cluster as one holder.
- **Bundles**: signers whose balance rose in the creation slot or the next few slots, with their funders and what they still hold.
- **Wash trading**: wallets that bought and sold nearly the same dollar amount in the recent trade sample. Their share of volume is graded.
- **Smart money**: realized PnL, win rate and breadth across at least 5 tokens. A background crawl reads trending and top pools, follows promising wallets into the other tokens they hold, and excludes relayers and gas stations that only pay fees for other people's swaps.
- **Risk and verdict**: the worst finding in each category wins. A category with no inputs is *unknown*, never *safe*. The verdict leads with the largest concrete risk and names what was not checked.

## Run it

Requires Node 20.6+ (Node 22 recommended).

```powershell
npm install
copy .env.example .env   # then fill in the keys
npm run dev              # api on :8787, web on :5173
```

Production (or see [docs/DEPLOY.md](docs/DEPLOY.md) for Docker, Railway, Render and Fly):

```powershell
npm run build
npm start                # the API serves apps/web/dist on PORT
```

Required keys: `COINGECKO_API_KEY` (Analyst plan or above), `HELIUS_API_KEY`, `ALCHEMY_SOLANA_RPC_URL`. `JUPITER_API_KEY` is optional. Features whose provider is missing turn off and say so. `/api/health` reports which providers are configured.

## Tests

```powershell
npm test
```

There are 41 tests in `apps/api/test`. They cover launch detection, outcome and rug classification, first funding, sibling confidence, holder clustering, bundles, wash detection, insider grouping, the verdict, smart-money flow, impact and volatility math, risk grading, input classification, transaction summaries, and the `/api/graph/expand` route end-to-end with CoinGecko mocked. Fixtures are synthetic transactions shaped like real provider responses.

## Demo

A 3-minute walkthrough script is in [docs/DEMO.md](docs/DEMO.md).

## Attribution

Market and on-chain DEX data: **Data by CoinGecko API**. Transaction history: Helius. RPC: Alchemy. Quotes: Jupiter. Not investment advice.
