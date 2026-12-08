# Deploying Cliff

Cliff runs as one Node process. It serves the API under `/api/*` and the built web app on every other path, so a deployment needs one service, one persistent disk and the provider keys.

## What the host needs

| Need | Why |
| --- | --- |
| A Docker host, or Node 22.9+ | The `Dockerfile` builds the web app and starts the API with `tsx` |
| A persistent volume at `/data` | SQLite holds the cache, deployer history, funding edges, smart-money wallets, insider snapshots and saved investigations. Without a volume this is all lost on every redeploy. Alternative: point `DATABASE_URL` at Turso (`libsql://…`) and set `DATABASE_AUTH_TOKEN`. |
| An always-on instance | The smart-money crawl and the 5-minute smart-trade poll run in the background. A host that sleeps idle services leaves the "Bought by smart money" feed empty. |
| HTTPS in front | Every platform listed below provides it |

Railway, Render (with a disk) and Fly.io (with a volume) all meet these needs. Vercel and Netlify do not: the server is long-running and writes to disk.

## Environment

Set these in the platform's environment or secrets settings. Never commit them, and never bake them into the image: `.dockerignore` excludes `.env`.

| Variable | Value in production |
| --- | --- |
| `COINGECKO_API_KEY` | Analyst plan or above. `top_holders`, `top_traders` and `holders_chart` need it. |
| `HELIUS_API_KEY` | Required for deployer scans and funding traces |
| `ALCHEMY_SOLANA_RPC_URL` | Full URL, including the key |
| `JUPITER_API_KEY` | Optional |
| `PUBLIC_APP_URL` | The public origin, e.g. `https://cliff.example.com`. Share links and the CORS allow-list use it. |
| `DATABASE_URL` | Set to `file:/data/cliff.db` by the image; override it for Turso |
| `TRUST_PROXY` | Set to `true` by the image, so rate limits apply per visitor, not per proxy |
| `RATE_LIMIT_READS_PER_MIN` / `RATE_LIMIT_WRITES_PER_MIN` | Defaults: 240 and 20 per address per minute |
| `SMART_MONEY_CRAWL`, `SMART_MONEY_CRAWL_MINUTES`, `SMART_MONEY_CRAWL_TOKENS` | Smart-money discovery. Defaults: a run every 10 min that reads the top traders of 25 tokens |
| `LAUNCH_WATCH_SECONDS` | Reads CoinGecko new pools every 15 s by default, for the home page feeds. Set `0` to turn it off. |
| `COINGECKO_RPS`, `HELIUS_RPS`, `ALCHEMY_RPS`, `JUPITER_RPS` | Match these to your plans |

The platform sets `PORT`, and the server reads it.

## Background CoinGecko usage

Everything below runs whether or not anyone visits. These are rough call counts per day at the defaults; each CoinGecko call costs one credit.

| Job | Default | Calls per day |
| --- | --- | --- |
| Launch watcher: new pools, young-pool stats, token checks | every 15 s | about 12,000 |
| Smart-money discovery: 6 pool lists and 25 top-trader reads per run | every 10 min | about 4,500 |
| Smart-trade poll: 30 pools every 5 min, plus up to 8 active pools every minute | | about 20,000 at most |

That comes to roughly 35,000 a day, or about 1M a month. Lower `LAUNCH_WATCH_SECONDS`, raise `SMART_MONEY_CRAWL_MINUTES`, or turn jobs off to fit a smaller plan. Visitor requests come on top of this, and most of them are served from the cache.

## What protects the keys on a public URL

- Keys stay on the server. The web build only exposes `VITE_PUBLIC_*` variables, and none are defined.
- The API answers browser requests only from `PUBLIC_APP_URL` (plus `CORS_EXTRA_ORIGINS`), so other sites cannot drive it from their pages.
- Each visitor address has a cap on reads and writes per minute. POST routes (scans, graph expansion, saves) get the tighter cap because they spend the most credits. Over the cap, the API returns `429` with `Retry-After`.
- Request bodies over 2 MB are rejected with `413`.

## Deploy with Docker (any host)

```powershell
docker build -t cliff .
```

```powershell
docker run -p 8787:8787 -v cliff-data:/data --env-file .env -e PUBLIC_APP_URL=http://localhost:8787 cliff
```

The health check calls `/api/methodology`, which costs no credits. `/api/health` probes all four providers and shows which are configured and reachable. Open it once after deploying.

## Railway

1. Create a new project from the GitHub repository. Railway detects the `Dockerfile`.
2. Add a volume mounted at `/data`.
3. Add the variables above, plus `PORT=8787` so the app and the generated domain agree on the port. Generate a domain (Settings → Networking, target port 8787), then set `PUBLIC_APP_URL` to it.
4. Deploy, then open `https://<domain>/api/health`.

## Render

1. Create a new Web Service from the repository, with Docker as the runtime, on an instance type that does not sleep.
2. Add a disk mounted at `/data`.
3. Add the variables, deploy, then open `/api/health`.

## Fly.io

```powershell
fly launch --no-deploy
```

```powershell
fly volumes create cliff_data --size 1
```

Mount the volume in `fly.toml` (`[mounts] source = "cliff_data"`, `destination = "/data"`). Set the keys with `fly secrets set COINGECKO_API_KEY=…`, keep one machine always running, then run `fly deploy`.

## After deploying

- Open `/api/health` and confirm all four providers are reachable.
- Open one token page and wait for the verdict. The first view of a token is slow because it runs the scans; later views come from the cache.
- Leave the instance running for an hour so the smart-money crawl and smart-trade poll can fill their tables.
