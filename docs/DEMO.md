# Demo script (about 3 minutes)

Recorded against the live deployment. Pick tokens on the day: the home feeds change by the minute, so choose a fresh token from **Gaining traction** and a known one (BONK) for the steady parts.

Before recording:

- Leave the server running for at least 30 minutes so the smart-money crawl and the launch watcher have data.
- Run one deployer scan on a pump.fun token from a serial deployer, so its launch history is cached and the scan finishes on camera in seconds.
- Use a 1280×800 or larger window.

---

**0:00 · The problem (15 s)**
> "Most Solana tokens die within a day. The data to see it coming is on-chain: who launched it, who funded them, who bought in the first slot. It's just scattered across a dozen tools. Cliff puts it in one place, and every claim links to the transaction behind it."

**0:15 · Home (25 s)**
- Point at **Gaining traction**. These pools launched in the last 6 h and have real buyers per hour. Show the chips: mint and freeze authority, top-10 share, the deployer record.
- Point at **All new pools**, which shows every pool as it appears, then **Smart money buying now**.
> "Smart money here isn't a list we typed in. A background crawl reads trending pools, follows profitable wallets into the other tokens they hold, and drops relayers that only pay fees for other people's swaps."

**0:40 · A fresh token (45 s)**
- Click a token from Gaining traction.
- Read the **verdict** line out loud, then the "Not covered" line under it.
> "It tells you what it didn't check. That matters as much as what it found."
- Scroll to **Deployer** and click **Scan deployer's past launches**. Show the progress, then the outcome bar (rugged, dead, alive, graduated) and the launches table.
- If shown, point at the shared-funder box: "The same wallet funded these other deployers."
- Show **Distribution** (raw vs. effective top-10), then click **Cluster holders by funding**.

**1:25 · Canvas (50 s)**
- Click **Investigate on canvas**.
- Select the token node and expand **Holders**, then **Bundles**.
- Select a bundled wallet and expand **Funding**. The path back to the funder appears.
- Click a finding in the **Findings** rail. Its evidence lights up and everything else dims.
- Click an edge. The inspector lists the signatures behind it.
- Press play on the **timeline** to replay the launch slot by slot.

**2:15 · Share and export (20 s)**
- Click **Share** to copy the read-only link, then open it in a new tab: same graph, with "as of" shown, and nothing editable.
- Open **Export** and choose **PNG image**.

**2:35 · Methodology and close (25 s)**
- Open **Methodology** from any finding's info icon.
> "Every rule and threshold is published. Data by CoinGecko API, Helius for history, Alchemy for RPC, Jupiter for exit quotes. Keys stay on the server."
- End on the home page.
