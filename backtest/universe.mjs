import { config } from '../server/config.js';
// The app's list. Chosen in hindsight (it is full of past winners), so results on it flatter any long strategy.
export const WATCHLIST = config.watchlist.filter((s) => !['SPY', 'QQQ'].includes(s));
// Approximate S&P 100 membership in January 2024, from memory: what a neutral observer would have picked then.
export const SP100_2024 = `AAPL ABBV ABT ACN ADBE AIG AMD AMGN AMT AMZN AVGO AXP BA BAC BK BKNG BLK BMY BRK-B C CAT CHTR CL CMCSA COF COP
COST CRM CSCO CVS CVX DE DHR DIS DOW DUK EMR EXC F FDX GD GE GILD GM GOOGL GS HD HON IBM INTC JNJ JPM KHC KO LIN LLY LMT LOW MA MCD MDLZ
MDT MET META MMM MO MRK MS MSFT NEE NFLX NKE NVDA ORCL PEP PFE PG PM PYPL QCOM RTX SBUX SCHW SO SPG T TGT TMO TMUS TSLA TXN UNH UNP UPS
USB V VZ WBA WFC WMT XOM`.split(/\s+/);
