import fs from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

const env = (k, d) => {
  const v = process.env[k];
  return v === undefined || v === '' ? d : v.split('#')[0].trim();
};
const num = (k, d) => Number(env(k, d));
const bool = (k, d) => String(env(k, d)).toLowerCase() === 'true';
const list = (k, d) => env(k, d).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

export const config = {
  port: num('PORT', 8080),
  appToken: env('APP_TOKEN', ''),
  dataDir: path.resolve(env('DATA_DIR', './data')),

  openrouterKey: env('OPENROUTER_API_KEY', ''),
  models: {
    news: env('MODEL_NEWS', 'google/gemini-3.8-flash'),
    technical: env('MODEL_TECHNICAL', 'anthropic/claude-haiku-5.5'),
    bull: env('MODEL_BULL', 'x-ai/grok-4.7'),
    bear: env('MODEL_BEAR', 'deepseek/deepseek-v4.1-flash'),
    risk: env('MODEL_RISK', 'anthropic/claude-haiku-5.5'),
    chair: env('MODEL_CHAIR', 'anthropic/claude-sonnet-5.5'),
  },

  startingCash: num('STARTING_CASH', 100000),
  riskPerTradePct: num('RISK_PER_TRADE_PCT', 1.0),
  maxPositionPct: num('MAX_POSITION_PCT', 20),
  maxOpenPositions: num('MAX_OPEN_POSITIONS', 8),
  maxDailyLossPct: num('MAX_DAILY_LOSS_PCT', 3),
  minConfidence: num('MIN_CONFIDENCE', 65),
  // The OpenRouter key pays for the news reader. The council uses it too only with COUNCIL_AI=true, outside the reader's $5 cap.
  councilAI: bool('COUNCIL_AI', 'false'),
  // The council failed its backtests, so it gives opinions only. Set COUNCIL_TRADES=true to let it trade its old account again.
  councilTrades: bool('COUNCIL_TRADES', 'false'),
  allowShorts: bool('ALLOW_SHORTS', 'true'),

  watchlist: list(
    'WATCHLIST',
    'SPY,QQQ,AAPL,MSFT,NVDA,AMZN,GOOGL,META,TSLA,AMD,AVGO,NFLX,PLTR,COIN,JPM,XOM,LLY,UNH,BA,DIS,INTC,MU,SMCI,SOFI,HOOD',
  ),
  useScreener: bool('USE_SCREENER', 'true'),
  finnhubKey: env('FINNHUB_API_KEY', ''),
  secContact: env('SEC_CONTACT', ''),
  marketData: env('MARKET_DATA', 'yahoo'), // 'yahoo' | 'sim'

  every: {
    quotes: num('QUOTES_EVERY', 60),
    news: num('NEWS_EVERY', 120),
    council: num('COUNCIL_EVERY', 300),
    monitor: num('MONITOR_EVERY', 30),
  },

  // Council tuning
  candidatesPerRound: num('CANDIDATES_PER_ROUND', 3),
  symbolCooldownMin: num('SYMBOL_COOLDOWN_MIN', 90),
};
