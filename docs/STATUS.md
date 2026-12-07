# Cliff: build status against the master spec

Snapshot as of 2026-12-07. Legend:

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
| Deployer summary: funding wallets reused across launches | ❌ | Count, outcomes, median lifespan and 30-day cadence are built |

## Phase 3 — Resolver and token dossier
| Item | Status | Notes |
| --- | --- | --- |
| Omnibox: mint / wallet / signature / name search | 🟡 | Mint and name tested live; wallet and signature inputs not yet |
| Dossier: header, GT score ring + breakdown, verdict strip, security, deployer card, distribution, smart money, chart with markers, execution, pools, trades | ✅ | Tested live on BONK and a new pump.fun token |
| Asset-class detection (tokenized vs crypto), class-aware wording | 🟡 | Built; no tokenized-stock dossier opened yet |
| Holders-over-time chart (`holders_chart`) | 🟡 | The 7-day holder trend feeds the verdict; there is still no chart of it |
| "Data by CoinGecko API" attribution | ✅ | |

## Phase 4 — Graph and canvas
| Item | Status | Notes |
| --- | --- | --- |
| Node/edge model, custom nodes (token, wallet, pool, entity, cluster, tx, more, note) | ✅ | |
| ELK layouts: layered, force, radial; pinned nodes stay put | ✅ | Layered tested live |
| Inspector bound to the selected node | ✅ | |
| Expand actions: deployer, pools, bundles, siblings | ✅ | Tested live on the canvas |
| Expand actions: holders, traders, launches, funding, tokens, counterparties, tx participants, cluster | 🟡 | Built; not clicked through live yet |
| Max 25 nodes per expansion with "+N more" paging | 🟡 | Built |
| Edge evidence popover with signature links | 🟡 | Built; not clicked live yet |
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
| Findings rail with evidence highlighting | 🟡 | The rail renders live; clicking a finding to highlight hasn't been tested |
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
| Smart-money discovery without users | ✅ | Trending pools over 4 windows, top pools by volume, and the holdings of promising wallets; 17 → 33 smart wallets in the first 20 min |
| Home: "Gaining traction", live smart buys, every new pool stored | ✅ | Launch watcher reads new pools every 15 s, so launches are no longer missed between visits |
| Labels: serial_deployer, rugger, smart_money, fresh_wallet, whale, hub, sniper, bundler | ✅ | |
| Label: insider | ✅ | From the insider engine |
| Labels: lp_provider, `LP_PROVIDED` edges | ❌ | No LP engine yet |
| CEX seed list | ❌ | Left empty on purpose: no verified CEX addresses were available |
| Methodology page (rules and thresholds, served from the API) | ✅ | |

## Phase 8 — Investigations
| Item | Status | Notes |
| --- | --- | --- |
| Local autosave, server save, notes, read-only share link `/s/:slug` with "as of" timestamp | 🟡 | Built; not tested live this session |
| Export: PNG/SVG with watermark, JSON with evidence, CSV of findings | 🟡 | Built |
| Timeline drawer with brushing and playback | 🟡 | Renders live; brushing and playback not tested |
| Undo/redo, keyboard shortcuts (`/` `E` `F` `L` `N` `H` `?` Esc ⌘Z) | 🟡 | Built |
| Path finder, group as cluster, lasso multi-select | 🟡 | Built |
| Shared view usable on mobile | 🟡 | Built with tabs on small screens; not tested on a phone |

## Phase 9 — Home, polish, launch
| Item | Status | Notes |
| --- | --- | --- |
| Home: omnibox, example cases, live launch feed with risk chips, recent investigations | ✅ | Live |
| Tokenized Assets explorer | 🟡 | List loads (a live SpaceX tokenized example appears on Home); page not reviewed |
| Loading / empty / error / degraded states | ✅ | Several fixed this session to say "no data" instead of 0% or an error |
| Tablet inspector as a sheet; "desktop only" message for the workspace on mobile | ❌ | |
| Accessibility pass (WCAG AA, keyboard navigation audit) | ❌ | |
| Performance pass | 🟡 | Code-split: the home page loads about 117 KB gzipped (it was about 700 KB). No Lighthouse run yet |
| README | 🟡 | No screenshots, GIF or architecture diagram yet |
| Demo video script and video | ❌ | |
| Deployed public URL | 🟡 | Dockerfile, rate limits, same-origin CORS and `docs/DEPLOY.md` are ready; not deployed yet |

## Quality bar
| Item | Status | Notes |
| --- | --- | --- |
| TypeScript strict, both apps typecheck | ✅ | |
| Engine unit tests | ✅ | 37 passing |
| Tests use recorded real fixtures | ❌ | Fixtures are hand-built synthetic transactions |
| Integration test for `/api/graph/expand` | ❌ | |
| Structured logging (provider, endpoint, latency, cache) | ✅ | |
| Optional Jupiter swap handoff | ❌ | Optional in the spec |
| Git history | ✅ | |
