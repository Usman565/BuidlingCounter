# ◆ Council Terminal

A Bloomberg-style trading terminal for your phone. It runs a **locked paper test** of one trading rule against SPY, QQQ and
200 random stock pickers, fully automatically. It also has live markets, scored news, and a council of agents you can ask for an opinion.

> Paper trading only. No real money and no broker connection.

## The locked paper test
`server/lab/rule.js` holds the rule, "ride big up days", and the marks it has to hit. Both were fixed before the first trade.
- After each close, find stocks (about 100 large ones) that beat SPY by over 4% on more than 2.5x normal volume.
- Buy at the next open with 10% of the account, sell after 20 sessions, up to 10 at once, spare money in SPY. 0.05% cost a trade.
- Each account starts with $15,000 USD.
- Judged after at least 252 sessions and 70 finished trades. It must beat SPY, QQQ and 90% of the random pickers.

How it stays honest:
- **Prices are recorded once a day and never rewritten.** Accounts are replayed from them, so a server that was asleep catches up
  on the trades it missed, at the official opening prices. Keep `/data` on a volume or the test starts over.
- **Changing the rule starts a new numbered attempt** (the rule is hashed, and a test checks the hash).
- **Skipped jumps are followed too**, so you can see whether the filter helps.
- `node backtest/lab-check.mjs` replays past prices through the same code (run `hunt.mjs` first). It matches the published backtest:
  24.5% a year since February 2024.

### The news reader (record only)
For every jump, bought or skipped, the app saves the news and SEC filings that were public before the next open. With
`OPENROUTER_API_KEY` set, one AI reading labels the reason strong, neutral, weak or insufficient, with word-for-word quotes that the app
checks against the sources. **It never trades and the rule doesn't know it exists.** `server/lab/reader-spec.js` fixes the model, prompt and labels.
- The database refuses edits and deletes. Anything read after the next open would know the future, so it is marked late instead.
- Spending stops at $5 a month. Without a key or budget the sources are still saved.
- First review at 300 finished jumps, 20 trading days each. Three questions fixed in advance: does strong beat weak, does strong beat SPY,
  and would skipping weak jumps improve the whole account after AI costs? It is never promoted to trading automatically.

### Keeping the records safe
- **Team → System health** shows when each source last worked, failed requests, the AI budget, storage and backups. The home tab warns you
  when something stops. On Railway it also warns if the database isn't on a volume.
- The server can't warn you if it is down itself. Point a free uptime monitor at `https://YOUR-APP/health/test`: it answers 200 when all is
  well and 503 when the test has stopped collecting.
- A checked copy of the database is made daily (14 kept, on the same disk). Download your own each week from System health.
  **Restore** there checks the file, sets the old database aside and restarts. It needs `APP_TOKEN`.
- Set `SEC_CONTACT` to an email address: the SEC asks automated tools to give one. Requests are held to 5 a second (the limit is 10).

The council below failed its backtests, so it **no longer trades**. `COUNCIL_TRADES=true` turns its old account back on.

## The council

| Agent | Job |
|---|---|
| **SCOUT** | Runs 11 scans across the watchlist plus today's market movers: gaps, unusual volume, 52-week breakouts and breakdowns, oversold bounces, overbought fades, trend pullbacks, MACD crosses, intraday momentum, and **news + price confirmation**. |
| **NEWS ANALYST** | Pulls headlines for every name and scores sentiment (-1…+1) and impact (1–5). Breaking 4–5/5 news fast-tracks a council session. |
| **TECHNICIAN** | Reads the chart (VWAP, SMAs, RSI, ATR, prior-day and 52-week levels) and proposes direction, entry, stop and target. |
| **BULL / BEAR** | Argue for and against the trade, each with a conviction score. |
| **RISK MGR** | Hard limits that can't be overridden: risk per trade, max position size, max open positions, daily loss limit, no doubling up. It sizes the trade, can shrink it and holds a veto. |
| **CHAIR (PM)** | Weighs the debate and gives a LONG / SHORT / PASS verdict with a confidence score. It trades if confidence ≥ the bar (default 65%). |
| **MONITOR** | Manages open trades: stop loss, take profit, breakeven at +1R, trailing stop beyond +1.5R, a 10-day time stop, and **news exits**. If material news hits a position, the Chair reviews it and decides HOLD or EXIT. |

Every decision is saved with its full transcript, and that includes passes. After a day, each call is graded in hindsight
(e.g. "good pass" or "missed winner"), so the **AGENTS** tab shows each agent's real hit rate over time.

### AI vs rules mode
- Set `OPENROUTER_API_KEY` and `COUNCIL_AI=true` and each agent runs on **its own AI model**: Claude, GPT, Gemini, Grok, DeepSeek… (pick them per agent
  in `.env`). Using different models means real disagreement instead of one model agreeing with itself.
- Otherwise every agent uses a built-in rule-based version, so the desk still runs end to end. If an AI call fails,
  that agent quietly falls back to its rules for that step.

## The app
A dark, data-dense design system: an 8-pt grid, tabular figures, one amber accent, and green/red used only for money and direction.

| Tab | What's on it |
|---|---|
| **Portfolio** | The paper test: value and chart against SPY, QQQ and random pickers, scoreboard, progress to a verdict, planned trades, holdings, jumps taken and skipped, finished trades, the rule |
| **Council** | "Ask the council" on any ticker; the live debate as a timeline (one avatar per agent, its model, conviction meters, Bull-vs-Bear bar, the Chair's verdict with a confidence ring); every decision, filterable by trades/passes |
| **Markets** | S&P 500 / Nasdaq cards; Watchlist · Scanner · Movers |
| **News** | Scored headlines with bullish/bearish tags and impact bars; filters for high impact, my positions, bullish, bearish |
| **Team** | Paper test and data status, each agent's hit rate. With `COUNCIL_TRADES=true`: auto-trading switch, risk limits, account reset |

Tap any stock to open a sheet with the chart (VWAP, entry, stop and target lines), key stats, your position, council history, news, and **Debate long / Debate short** buttons.
Tap any decision to see its trade plan (stop / entry / target with reward:risk), the result, and the full debate.

## Run it
Requires Node 22.13+ (no npm dependencies).
```bash
cp .env.example .env      # optional: add OPENROUTER_API_KEY, APP_TOKEN, tweak risk
npm start                 # http://localhost:8080
```
Or with Docker:
```bash
docker build -t council . && docker run -d -p 8080:8080 -v council-data:/data --env-file .env council
```

### Deploy on Railway (recommended)
`railway.json` is included, so Railway builds and runs it with no extra configuration.
1. railway.app → **New Project → Deploy from GitHub repo** → pick this repo.
2. Service → **Variables**: add `APP_TOKEN` (your passcode). Recommended: `OPENROUTER_API_KEY`, `FINNHUB_API_KEY`, `SEC_CONTACT`.
3. Service → right-click/⋯ → **Attach volume**, mount path `/data` (keeps your account and history across redeploys).
4. Service → **Settings → Networking → Generate Domain**. That's your app's address.

### Put it on your phone
The agents need to run 24/7, so host the server somewhere always-on: a $5 VPS, Fly.io, Railway or Render (with a persistent disk for `/data`).
1. Deploy, and **set `APP_TOKEN`**. The app will ask for that passcode once.
2. Open the URL on your phone → **Share → Add to Home Screen** (iPhone) or **⋮ → Install app** (Android).
It opens full-screen like a native app.

## How the council trades (only with `COUNCIL_TRADES=true`)
- Market data and news come from Yahoo Finance (free, no key).
- With a free Finnhub key (`FINNHUB_API_KEY`): no new trades the session before an earnings report, half size if one is due within
  10 days (or if the calendar can't be loaded), backup prices if Yahoo fails, and extra headlines (Benzinga, CNBC, Seeking Alpha).
- Official company filings come from the SEC (free), checked about every 4 minutes. They are scored from the filing's item codes, not its
  text: clear negatives (bankruptcy, delisting, unreliable financials) are bearish; earnings, deals and executive changes are
  neutral, so the council only acts if price moves. Set `SEC_CONTACT` (an email) to also cover movers and custom tickers.
- Prices are near real-time during the regular session.
- The council meets every 5 min during pre-market and regular hours, plus immediately on breaking high-impact news.
- Orders fill at the live price during the regular session (9:30–16:00 ET). Decisions made pre-market or after hours are
  **queued for the open**. A queued order is cancelled if the stock opens beyond the stop or gaps far from the plan.
- Default limits: $100k account, 1% risk per trade, max 20% of equity per position, 8 positions, 3% daily loss stop. All of these
  can be changed in the AGENTS tab.

## Backtest
`backtest/run.mjs` replays the app's own scan, scoring, sizing and exit code over past prices, and compares it with random entries.
```bash
node backtest/download.mjs            # price history from Yahoo, cached in data/backtest
node backtest/run.mjs sp100 1h        # hourly, about 3 years
node backtest/run.mjs sp100 1d        # daily, about 9 years (decide after the close, fill at the next open)
node backtest/run.mjs watchlist 1h 10 # the app's list, 10 bps slippage a side
```
**Result, December 2026: the rules show no measurable edge over random entries, and the account trailed SPY in every main run.**
`backtest/slow.mjs` tests slower, published strategies (trend, dual and sector momentum, volatility control, strongest stocks).
**None passed the bar set in advance** (beat SPY, or within 2 points a year with a third less drawdown, in both 2007-13 and 2014-now,
across nudged settings). Most cut losses in 2008 and lagged SPY badly afterwards.

`backtest/hunt.mjs` searches 250 versions of 13 ideas on 2005-2015, then gives one pick per idea a single exam on 2016-now
(`STRESS=1` adds stress tests). Two passed, both unproven leads rather than proven edges:
- **Drift after big up days** (+4% vs SPY on 2.5x volume, hold 20 days, SPY in unused slots): 18.8%/yr vs 14.2% for SPY since 2016.
  Flattered before 2024 by a hindsight stock list; against simply owning that list the edge is small (t about 1), and dropping its
  best 6 stocks erases it.
- **SPY plus borrowed QQQ on sharp dips**: 18.8%/yr vs 14.2%, but it needs borrowing and the edge has shrunk (t = 1.0 since 2016).

The exam period has now been used, so further tuning on it proves nothing. The next fair test is live paper trading.

`backtest/explode.mjs` and `explode-test.mjs` test explosive stocks across 4,787 companies, using the headlines out before each open
(`wide-download.mjs`, then `explode-news.mjs`, then `explode-test.mjs exam`). Buying after a jump loses on average, and the bigger the
jump the worse. Raised outlooks did best and vague or missing news worst, but **both rules built on that failed the Jul-Dec 2026 exam**.
Companies that have since delisted are missing. News was sorted by keywords, not read by AI.

`REVIEW=1 node backtest/hunt.mjs 5` runs checks an outside reviewer asked for on "ride big up days". It already buys at the next open, and
buying one to five days later still beats SPY. But QQQ made about the same since 2016 (18.7% against 18.8% a year), the chance of luck is
about 26% allowing for the 9 finalists, and it makes only about 70-75 trades a year, so a fair live test takes a year or more.

`backtest/ml-check.py` asks whether machine learning picks big up days better than the volume rule, retraining each January on past
trades only. It doesn't, reliably: 2008-15 worse or level, 2016-26 a little better within the noise, 2024-26 level or worse. The model's stated
win chances did not match what happened. A 2x ATR stop and a 3x ATR trailing stop both lowered the average result.
As whole accounts from 2016 to September 2026: simple rule 20.0% a year (worst drop -35%), with a 2x ATR stop 17.5% (-36%), LightGBM 17.5% (-37%),
SPY 15.1% (-34%). LightGBM minus the rule: -2.1 points a year on log returns (-2.5 on plain yearly returns), 95% range -7.1 to +3.0. The stock list has hindsight in it before 2024.

Not covered by `run.mjs`: headlines, AI agents, market movers outside the list, the earnings rule, dividends and short-borrow fees.

## Testing
```bash
npm test
MARKET_DATA=sim FORCE_MARKET_OPEN=true COUNCIL_EVERY=5 QUOTES_EVERY=3 npm start   # simulated market, always open
```

## Layout
```
server/
  index.js            HTTP API + live stream (SSE) + static app
  lab/                the locked paper test: rule.js (rule and replay), index.js (price recorder, scoreboard),
                      reader.js, reader-spec.js and sources.js (the news reader)
  engine.js           background loops: quotes, news, council rounds, position monitor
  scanner.js          the Scout's scans
  news.js             headline ingestion + scoring
  broker.js           paper account, fills, P&L
  monitor.js          stops/targets/trailing, hindsight grading, agent scoreboard
  llm.js              OpenRouter client
  agents/             roster, newsAnalyst, technical, debaters (bull/bear), risk, chair, council (orchestration)
  market/             yahoo + sim data providers, US market clock
public/               the phone app (installable web app)
```
