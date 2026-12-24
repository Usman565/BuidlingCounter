import { config } from '../server/config.js';
// The app's list. Chosen in hindsight (it is full of past winners), so results on it flatter any long strategy.
export const WATCHLIST = config.watchlist.filter((s) => !['SPY', 'QQQ'].includes(s));
export { SP100_2024 } from '../server/lab/rule.js';
