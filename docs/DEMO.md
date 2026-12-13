# Demo video and script

The finished video is [docs/demo/cliff-demo.mp4](demo/cliff-demo.mp4): 2 min 23 s, 1080p, narrated (Microsoft neural voice "Andrew"), with burned-in captions and a separate [subtitle file](demo/cliff-demo.srt). It was recorded from the running app on live data on 2026-12-13. The token was scanned beforehand, so the scans finish quickly on screen. The edits are zooms, captions and the two title cards.

To record it again or present it live, use the same token. Its history no longer changes much:

- sherk, mint `VLhRrSBvBD2nXkNyZT3eFfNnpKDB5nTW4u5kPyYpump`
- Open it once beforehand and run the deployer and launch scans, so they are cached.
- Leave the server running for at least 30 minutes first, so the home feeds and the Smart Money Board have data.
- Check the numbers in the script against the screen. Prices, holders and liquidity move.

**0:00 · Title**
- Title card.
> When a new Solana token goes wrong, the warning signs were usually on-chain already. Who launched it, who funded them, and who bought first. Cliff finds those answers, and shows you the evidence.

**0:13 · Home**
- Point at **Gaining traction**, **All new pools**, then **Smart money buying now**.
> The home page is live. New pools stream in from the Coingecko API. The ones gaining traction are ranked by buyers in the past hour. And on the left, purchases by wallets with a proven record.

**0:26 · Search**
- Paste the mint into the search box and press Enter.
> Let's check a real token. I paste its mint address, and Cliff opens an investigation.

**0:32 · Verdict**
- Point at the verdict, then scroll the inspector to **Not covered**.
> The answer comes first. Critical risk: 208 of this deployer's 211 launches are dead or rugged. Cliff also lists what it has not checked, so a gap never looks like a pass.

**0:46 · Deployer record**
- Open the dossier page and scroll to **Deployer**. Show the outcome bar and the launches table.
> Here is that record. Cliff reads the deployer's Solana transaction history, finds every token it created, and uses Coingecko market data to see how each one ended. Rugged means the token died after its creator sold or moved at least half of what they held.

**1:03 · Exit cost and launch**
- Click **Quote buy & sell**, then scroll to **Launch bundles & snipers**.
> A price only matters if you can sell. So Cliff requests live Jupiter quotes, and shows what buying and selling would really cost at each size. Below that, the launch. Early buyers took over a third of the supply, and they hold none of it now.

**1:18 · Canvas**
- Click **Investigate on canvas**, hover the token and click **Launch bundles**.
> Back to the graph. Every button adds one kind of connection, in its own color. I'll add the launch bundle.

**1:27 · Proof**
- Click wallet `3ans…7KFc`, then **Funding trail**. Click the link between it and the deployer.
> These wallets bought within seconds of launch. Trades are teal, and funding is pink. Click a link, and you get the proof. This buyer's first money came from the deployer, and here is the transaction.

**1:40 · Findings and sharing**
- Open **Findings** and click "Launch-window buyers took…". Point at **Save**, **Share** and **Export**.
> Open the findings, pick one, and Cliff lights up exactly the wallets behind it. You can save the investigation, share a read-only link, or export it.

**1:51 · Smart Money Board**
- Open the board, point at the rule under the title, then open the first token to show each wallet once with its totals.
> Smart money is discovered, not hand-picked. Cliff keeps reading Coingecko's top traders, token by token. A wallet qualifies after five tokens, with a win rate of at least fifty-five percent, and ten thousand dollars in realized profit.

**2:07 · Methodology**
- Open **Methodology** at Launch outcome.
> And every rule and threshold is published in the app, so you can check our work.

**2:13 · Close**
- End card with the data sources.
> Cliff. Built on the Coingecko API, and Solana's public transaction history. Paste a mint, and see for yourself.
