# Cliff: build status against the master spec

Snapshot as of 2026-12-11. Legend:

- ✅ **Built and verified on live data**
- 🟡 **Built, not yet verified live**, or only partly built
- ❌ **Not built**

## Phase 1 — Foundation
| Item | Status | Notes |
| --- | --- | --- |
| Monorepo (web / api / core) | ✅ | npm workspaces, because pnpm isn't installed on this machine |
| Env handling, `.env.example` with every variable | ✅ | |
| Design tokens, app shell (nav, top bar, inspector, timeline, footer attribution) | ✅ | |
| Hono backend, SQLite via Drizzle + libsql, migrations | ✅ | |
| Provider clients with per-provider queues, retries, zod validation | ✅ | CoinGecko, Helius, Alchemy, Jupiter |
| Cache: LRU → DB with TTLs, in-flight dedupe, hit/miss logging | ✅ | |
| `/api/health` shows all 4 providers reachable | ✅ | Verified live |
| No key in the client bundle | ✅ | Built bundle scanned for all four keys: 0 matches |
| ESLint | ❌ | Prettier is set up; ESLint isn't |

## Phase 2 — Deployer launch history
| Item | Status | Notes |
| --- | --- | --- |
| Creator identification (CoinGecko `developer_address`, then creation-tx fallback) | ✅ | |
| History scan as a job with SSE progress, resumable, cached permanently | ✅ | Live: 211 launches found for one serial deployer |
| Launch detection (`initializeMint`/`initializeMint2`, pump.fun, LaunchLab, Meteora DBC) | ✅ | Works with Token-2022 and the new v1 transactions |
| Outcome classification (rugged / dead / alive / graduated / unknown) | ✅ | Fixed so new tokens and stranded bonding curves are classified correctly |
| Tested on 3–4 serial deployers, checked against an explorer by hand | 🟡 | Only one deployer tested so far; no manual explorer check yet |
| Rug rule: dead and the creator sold ≥ 50% of what it held | ✅ | Read from the creator's own history. Live: one deployer went from 0 rugged / 208 dead to 42 rugged / 166 dead. Falls back to fast death, marked approximate, when the creator never held the token |
| Deployer summary: funding wallets reused across launches | ✅ | Each scan records the creator's first funder and lists other scanned deployers with the same funder (exchanges and hubs excluded). Live: no matches yet among the 6 deployers scanned |

## Phase 3 — Resolver and token dossier
| Item | Status | Notes |
| --- | --- | --- |
| Omnibox: mint / wallet / signature / name search | ✅ | All four tested live |
| Dossier: header, GT score ring + breakdown, verdict strip, security, deployer card, distribution, smart money, chart with markers, execution, pools, trades | ✅ | Tested live on BONK and a new pump.fun token |
| Asset-class detection (tokenized vs crypto), class-aware wording | 🟡 | Built; no tokenized-stock dossier opened yet |
| Holders-over-time chart (`holders_chart`) | ✅ | 7d / 30d / all-time chart in the Distribution section. Live on BONK: 1,015,295 holders, −1.1% over 30 days |
| Coingecko attribution | ✅ | "Powered by Coingecko API" or "Price data by Coingecko", linked, beside every section that shows its data, plus the footer and PNG/SVG/JSON exports. Wording follows the official attribution guide |

## Phase 4 — Graph and canvas
| Item | Status | Notes |
| --- | --- | --- |
| Node/edge model, custom nodes (token, wallet, pool, entity, cluster, tx, more, note) | ✅ | |
| ELK layouts: layered, force, radial; pinned nodes stay put | ✅ | Layered tested live |
| Inspector bound to the selected node | ✅ | |
| Expand actions: deployer, pools, bundles, siblings | ✅ | Tested live on the canvas |
| Expand actions: holders, traders, launches, funding, tokens, counterparties, tx participants, cluster | ✅ | Every action exercised live through the API |
| Max 25 nodes per expansion with "+N more" paging | ✅ | Live: 25 + 15 holders with no overlap; also covered by the integration test |
| Edge evidence popover with signature links | ✅ | |
| Canvas crash (infinite render loop) | ✅ | Fixed this session |

## Phase 5 — Money tracing
| Item | Status | Notes |
| --- | --- | --- |
| Multi-hop funding trace that stops at hubs | ✅ | Live |
| Siblings (shared funder) with confidence | ✅ | Live; correctly refuses when the funder is a hub |
| Holder clustering, raw vs effective top-10 | ✅ | Live on WIF: 0 clusters, with a note explaining hub-funded holders |
| A positive cluster seen on live data | 🟡 | Not yet; needs a token with linked holders |
| Bundle detection: groups, % supply, % still held, funder | ✅ | Live |
| "Bundle sold into later buyers" | 🟡 | Only "% still held" is shown |
| Inferred edges dashed with confidence | 🟡 | Built |

## Phase 6 — Risk and execution
| Item | Status | Notes |
| --- | --- | --- |
| Crypto risk model: graded categories, every grade backed by findings | ✅ | Live |
| Tokenized-asset risk model (issuer, price dispersion, liquidity) | 🟡 | Built; not verified live |
| Findings rail with evidence highlighting | ✅ | Live: clicking a finding lit its 6 evidence nodes and dimmed 35; Esc clears |
| Jupiter buy/sell impact ladder, exit asymmetry, routes, max size at 1%/5% | ✅ | Live |
| Insider supply % (deployer-linked, shared-funder and launch buyers; held now vs bought; change since last check) | ✅ | Live; snapshots stored per check |
| Answer-first token verdict: ranked, evidence-linked points plus what was not covered | ✅ | Live on the token page and canvas inspector |
| Wash trading (flat round-trip volume share of the main pool's last 300 trades) | ✅ | Live: one fresh launch showed 85% |
| Missing risk factors: metadata mutability, LP concentration, funding linked to known ruggers | ❌ | |
| Dispersion across several tokenized versions of the same underlying | ❌ | Only on-chain vs aggregated price |

## Phase 7 — Smart money and labels
| Item | Status | Notes |
| --- | --- | --- |
| `wallet_performance` fed by `top_traders`, plus a background crawl of trending tokens | ✅ | The board fills live |
| Smart Money Board | ✅ | |
| "What are they buying now" feed (≥2 smart wallets in 24 h, net flow) | ✅ | 30 pools every 5 min; pools with smart trades in the last 2 h every minute |
| Smart-money discovery without users | ✅ | Trending pools over 4 windows, top pools by volume, and the holdings of promising wallets. 102 smart wallets after a day |
| Relayers and gas stations excluded from smart money | ✅ | A wallet that mostly pays fees for other signers' swaps is labeled `relayer` and dropped. Live: 4 found, including a gas station. Transaction summaries name the real trader |
| Home: "Gaining traction", live smart buys, every new pool stored | ✅ | Launch watcher reads new pools every 15 s, so launches are no longer missed between visits |
| Labels: serial_deployer, rugger, smart_money, fresh_wallet, whale, hub, sniper, bundler | ✅ | |
| Label: insider | ✅ | From the insider engine |
| Labels: lp_provider, `LP_PROVIDED` edges | ❌ | No LP engine yet |
| CEX seed list | ❌ | Left empty on purpose: no verified CEX addresses were available |
| Methodology page (rules and thresholds, served from the API) | ✅ | |

## Phase 8 — Investigations
| Item | Status | Notes |
| --- | --- | --- |
| Local autosave, server save, notes, read-only share link `/s/:slug` with "as of" timestamp | ✅ | Live: saved, reopened, shared; the shared view renders read-only without exposing the investigation id |
| Export: PNG/SVG with watermark, JSON with evidence, CSV of findings | ✅ | All four verified. PNG/SVG skip token logos from other hosts, which used to make the export fail |
| Timeline drawer with brushing and playback | ✅ | Bundle events carry block times, so launches replay slot by slot |
| Undo/redo, keyboard shortcuts (`/` `E` `F` `L` `N` `H` `?` Esc ⌘Z) | 🟡 | Built |
| Path finder, group as cluster, lasso multi-select | 🟡 | Built |
| Shared view usable on mobile | ✅ | Checked at 375 px |

## Phase 9 — Home, polish, launch
| Item | Status | Notes |
| --- | --- | --- |
| Home: omnibox, example cases, live launch feed with risk chips, recent investigations | ✅ | Live |
| Tokenized Assets explorer | 🟡 | List loads (a live SpaceX tokenized example appears on Home); page not reviewed |
| Loading / empty / error / degraded states | ✅ | Several fixed this session to say "no data" instead of 0% or an error |
| Tablet inspector as a sheet; "desktop only" message for the workspace on mobile | ✅ | Below 1024 px the inspector starts hidden and opens over the canvas when something is selected. Phones get a view-only canvas with a notice, a scrolling toolbar and no minimap |
| Accessibility pass (WCAG AA, keyboard navigation audit) | 🟡 | Automated sweep of every page at 375 px: no unnamed buttons or links, no unlabeled inputs, no images without alt, no horizontal overflow. Icon-only toolbar buttons labeled. No screen-reader or contrast audit yet |
| Performance pass | 🟡 | Code-split: the home page loads about 117 KB gzipped (it was about 700 KB). No Lighthouse run yet |
| README | ✅ | Setup steps, how Coingecko API and Solana are used, three screenshots and a GIF, architecture diagram and methodology summary |
| Demo video script and video | ✅ | `docs/demo/cliff-demo.mp4`, 2 min 23 s; script in `docs/DEMO.md` |
| Deployed public URL | 🟡 | Dockerfile, rate limits, same-origin CORS and `docs/DEPLOY.md` are ready; not deployed yet |

## Quality bar
| Item | Status | Notes |
| --- | --- | --- |
| TypeScript strict, both apps typecheck | ✅ | |
| Engine unit tests | ✅ | 41 passing |
| Tests use recorded real fixtures | ❌ | Fixtures are hand-built synthetic transactions |
| Integration test for `/api/graph/expand` | ✅ | Through the HTTP layer with CoinGecko mocked: patch shape, evidence, paging, validation, background jobs |
| Structured logging (provider, endpoint, latency, cache) | ✅ | |
| Optional Jupiter swap handoff | ❌ | Optional in the spec |
| Git history | ✅ | |

## Planned after submission
| Item | Status | Notes |
| --- | --- | --- |
| Wallet watchlist with in-app alerts | ❌ | "Watch" a wallet, saved in the browser; a pop-up while Cliff is open when it buys or sells, and when several smart wallets start buying the same token. No login needed |
| Accounts and alerts when the app is closed | ❌ | Sign-in, watchlists that follow the user across devices, and email or push alerts. Builds on the watchlist |
