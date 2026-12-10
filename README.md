# ◆ Council Terminal

A Bloomberg-style trading terminal for your phone. A **council of AI agents** paper-trades US stocks for you, fully automatically.
They scan the market, read the news, argue every trade out, then execute. You watch the debate live, read every decision and
step in whenever you want.

> Paper trading only. No real money and no broker connection.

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
- Set `OPENROUTER_API_KEY` and each agent runs on **its own AI model**: Claude, GPT, Gemini, Grok, DeepSeek… (pick them per agent
  in `.env`). Using different models means real disagreement instead of one model agreeing with itself.
- Without a key, every agent falls back to a built-in rule-based version, so the desk still runs end to end. If an AI call fails,
  that agent quietly falls back to its rules for that step.

## Screens (bottom bar)
- **F1 DESK**: equity, day/total P&L, open positions with stop/target bars, orders queued for the open, watchlist with sparklines, activity feed
- **F2 COUNCIL**: watch the debate live, message by message; ask the council about any ticker
- **F3 SCAN**: everything the Scout flagged and why
- **F4 NEWS**: scored headline feed (all / impact 3+ / my positions)
- **F5 LOG**: every decision, trade and pass, with hindsight grades; closed trades
- **F6 AGENTS**: pause/resume, agent hit rates, scorecard, risk limits, account reset

Tap any ticker for a chart, key stats, news, past decisions and **DEBATE LONG / DEBATE SHORT** buttons.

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

### Put it on your phone
The agents need to run 24/7, so host the server somewhere always-on: a $5 VPS, Fly.io, Railway or Render (with a persistent disk for `/data`).
1. Deploy, and **set `APP_TOKEN`**. The app will ask for that passcode once.
2. Open the URL on your phone → **Share → Add to Home Screen** (iPhone) or **⋮ → Install app** (Android).
It opens full-screen like a native app.

## How trading works
- Market data and news come from Yahoo Finance (free, no key). Prices are near real-time during the regular session.
- The council meets every 5 min during pre-market and regular hours, plus immediately on breaking high-impact news.
- Orders fill at the live price during the regular session (9:30–16:00 ET). Decisions made pre-market or after hours are
  **queued for the open**. A queued order is cancelled if the stock opens beyond the stop or gaps far from the plan.
- Default limits: $100k account, 1% risk per trade, max 20% of equity per position, 8 positions, 3% daily loss stop. All of these
  can be changed in the AGENTS tab.

## Testing
```bash
npm test
MARKET_DATA=sim FORCE_MARKET_OPEN=true COUNCIL_EVERY=5 QUOTES_EVERY=3 npm start   # simulated market, always open
```

## Layout
```
server/
  index.js            HTTP API + live stream (SSE) + static app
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
