# Cliff

**Forensic intelligence for Solana tokens and wallets.** Paste a mint, wallet, pool or transaction signature. Cliff tells you who deployed it, what else they launched and how those launches ended, who funded them, which holders are really one party, whether the launch was bundled, whether the volume is wash, how much it costs to get out, and what profitable wallets are doing. Every claim links to the transactions and accounts behind it.

Built for the CoinGecko API × Superteam hackathon.

**[Watch the demo](docs/demo/cliff-demo.mp4)** (2 min 23 s, with captions) · [Setup](#setup) · [How Coingecko API is used](#how-coingecko-api-is-used) · [How Solana is used](#how-solana-is-used)

[Powered by Coingecko API](https://www.coingecko.com/en/api?utm_source=cliff&utm_medium=referral)

![Investigation canvas: adding the launch bundle, then opening the transaction that links a buyer to the deployer](docs/screenshots/canvas.gif)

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

**Home.** New pools with real buyers, and what smart money is buying.

![Home page with Gaining traction, All new pools and Smart money buying now](docs/screenshots/home.jpg)

**Token page.** The verdict comes first, followed by what was not checked.

![Token page for sherk: 208 of the deployer's 211 launches are dead or rugged](docs/screenshots/token.jpg)

**Smart Money Board.** What wallets with a proven record traded in the last 24 hours. Open a token to see each wallet once, with its totals and its record.

![Smart Money Board](docs/screenshots/smart-money.jpg)

Market and on-chain data in these images: Coingecko API.

## Setup

You need Node 20.6 or newer (22 recommended) and your own API keys.

1. Clone and install.

   ```powershell
   git clone https://github.com/Sanni-onX/cliff.git
   cd cliff
   npm install
   ```

2. Create your `.env` from the template. The template has no keys in it, and `.env` is gitignored.

   ```powershell
   copy .env.example .env
   ```

3. Fill in the keys.

   | Variable | Where to get it | Needed |
   | --- | --- | --- |
   | `COINGECKO_API_KEY` | [coingecko.com/en/api](https://www.coingecko.com/en/api), Analyst plan or above (top holders, top traders and holders chart need it) | Yes |
   | `HELIUS_API_KEY` | [dashboard.helius.dev](https://dashboard.helius.dev) | Yes |
   | `ALCHEMY_SOLANA_RPC_URL` | [dashboard.alchemy.com](https://dashboard.alchemy.com), the full Solana mainnet URL | Yes |
   | `JUPITER_API_KEY` | [developers.jup.ag/portal](https://developers.jup.ag/portal) | No, quotes are slower without it |

   Every other variable has a working default. The database is a local SQLite file, created on first start.

4. Start it.

   ```powershell
   npm run dev
   ```

   Open http://localhost:5173. The API runs on port 8787, and http://localhost:8787/api/health shows whether each provider answers. Features whose provider is missing turn off and say so.

To run the production build, use `npm run build` and then `npm start`: the API serves the web app on `PORT`. For Docker, Railway, Render and Fly, see [docs/DEPLOY.md](docs/DEPLOY.md).

The background crawl and the launch watcher spend Coingecko credits while the server runs. Set `SMART_MONEY_CRAWL=false` and `LAUNCH_WATCH_SECONDS=0` to turn them off.

## How Coingecko API is used

Coingecko is the source for every price, pool, trade, holder and trader on screen. All calls go through [`providers/coingecko.ts`](apps/api/src/providers/coingecko.ts) on the server.

| In the app | Endpoints |
| --- | --- |
| Gaining traction, All new pools | `/onchain/networks/solana/new_pools`, `/pools/multi/{addresses}` |
| Token header, security, deployer address | `/tokens/{mint}`, `/tokens/{mint}/info` |
| Chart, pools, trades, wash-trade check | `/tokens/{mint}/pools`, `/pools/{pool}/ohlcv/{timeframe}`, `/pools/{pool}/trades` |
| Holder distribution and holders over time | `/tokens/{mint}/top_holders`, `/tokens/{mint}/holders_chart` |
| Smart Money Board and live smart buys | `/tokens/{mint}/top_traders`, `/trending_pools`, `/pools`, `/pools/{pool}/trades` |
| How each of a deployer's past launches ended | `/onchain/simple/networks/solana/token_price/{addresses}`, `/tokens/{mint}` |
| Search and tokenized assets | `/onchain/search/pools`, `/coins/markets`, `/coins/categories/list`, `/coins/list`, `/simple/price` |

Paths without a prefix sit under `/onchain/networks/solana`. Responses are validated with zod, cached and rate limited.

## How Solana is used

Coingecko says what a token is worth. Solana's transaction history says who is behind it. Cliff only reads the chain: it never asks for a wallet connection or a signature.

- **Who launched it.** Helius `getTransactionsForAddress` reads a deployer's history oldest-first. Cliff finds each `initializeMint` / `initializeMint2` instruction, including ones called by pump.fun, Raydium LaunchLab and Meteora DBC, and then follows what the creator did with the tokens.
- **Who funded them.** A wallet's first SOL transfer of 0.01 SOL or more is traced back hop by hop until it reaches an exchange or a busy hub.
- **Who bought first.** Wallets whose token balance rose in the creation slot or the next few slots are grouped by slot, with the share they bought and what they still hold.
- **What the issuer can still do.** Alchemy RPC `getAccountInfo` reads mint and freeze authority and Token-2022 extensions from the mint account. `getTransaction`, `getSignaturesForAddress`, `getTokenAccountsByOwner`, `getTokenSupply` and `getBalance` fill in the rest.
- **What it costs to get out.** Live Jupiter quotes, buying and selling at several sizes. Quotes only: Cliff never sends a swap.

Findings built from transactions link to them on Solscan.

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

Verified endpoints and field notes: [docs/API_NOTES.md](docs/API_NOTES.md).

## How the main calls are made

Thresholds live in [`packages/core/src/methodology.ts`](packages/core/src/methodology.ts). The in-app Methodology page has the full text.

- **Launch detection**: the wallet paid the fee for a transaction that ran `initializeMint`/`initializeMint2`, top-level or via CPI. The top-level program names the platform (pump.fun, LaunchLab, Meteora DBC…).
- **Launch outcome**: *dead* means no volume and no tradeable liquidity. *Rugged* means dead and the creator sold or moved out at least half of what it held. *Graduated* means it left its bonding curve. If Coingecko has no data, the outcome is *unknown*.
- **Shared funders**: each deployer's first funder is compared with those of every other deployer Cliff has scanned. Exchanges and hubs are excluded.
- **Funding and siblings**: a wallet's first inbound transfer of at least 0.01 SOL, traced hop by hop until it reaches a known hub. Siblings are wallets the same funder paid around the same time, with confidence scored from timing and amount.
- **Holder clusters**: union-find over shared funders and holder-funds-holder links. *Effective top-10* counts each cluster as one holder.
- **Bundles**: signers whose balance rose in the creation slot or the next few slots, with their funders and what they still hold.
- **Wash trading**: wallets that bought and sold nearly the same dollar amount in the recent trade sample. Their share of volume is graded.
- **Smart money**: realized PnL, win rate and breadth across at least 5 tokens. A background crawl reads trending and top pools, follows promising wallets into the other tokens they hold, and excludes relayers and gas stations that only pay fees for other people's swaps.
- **Risk and verdict**: the worst finding in each category wins. A category with no inputs is *unknown*, never *safe*. The verdict leads with the largest concrete risk and names what was not checked.

## Tests

```powershell
npm test
```

There are 41 tests in `apps/api/test`. They cover launch detection, outcome and rug classification, first funding, sibling confidence, holder clustering, bundles, wash detection, insider grouping, the verdict, smart-money flow, impact and volatility math, risk grading, input classification, transaction summaries, and the `/api/graph/expand` route end-to-end with CoinGecko mocked. Fixtures are synthetic transactions shaped like real provider responses.

## Demo

- [Video](docs/demo/cliff-demo.mp4) (2 min 23 s) and its [subtitles](docs/demo/cliff-demo.srt). Everything in it was recorded from the running app on live data.
- [Script and shot list](docs/DEMO.md), to record it again or present it live.

## Attribution

Market and on-chain DEX data: [Powered by Coingecko API](https://www.coingecko.com/en/api?utm_source=cliff&utm_medium=referral). The app shows this credit, linked, next to the data itself, and PNG, SVG and JSON exports carry it too, following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide). Transaction history: Helius. RPC: Alchemy. Quotes: Jupiter. These companies do not endorse Cliff. Not investment advice.
