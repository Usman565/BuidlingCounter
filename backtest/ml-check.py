"""Does machine learning choose big up days better than the simple volume rule, and do smarter exits help?
Uses the prices cached by hunt.mjs. Models are retrained each January on finished trades only, then judged on that year.
Settings were fixed before the first run. Needs numpy, scikit-learn, lightgbm."""
import json, os, re, sys, warnings
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
import lightgbm as lgb
warnings.filterwarnings('ignore')
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); DIR = os.path.join(ROOT, 'data/backtest')
names = re.search(r'SP100_2024 = `([^`]+)`', open(os.path.join(ROOT, 'server/lab/rule.js')).read()).group(1).split()
load = lambda s: json.load(open(f'{DIR}/{s}-full.json'))
spy = load('SPY'); days = [b[0] for b in spy]; ix = {d: i for i, d in enumerate(days)}; N = len(days)
def table(rows):
    a = np.full((N, 5), np.nan)
    for d, o, h, l, c, adj, v in rows:
        if d in ix: f = adj / c; a[ix[d]] = (o * f, h * f, l * f, adj, v)
    return a.T
def roll(x, n, f): # value at i uses i-n+1..i
    out = np.full(N, np.nan); w = np.lib.stride_tricks.sliding_window_view(x, n); out[n - 1:] = f(w, axis=1); return out
back = lambda x, n: np.concatenate([np.full(n, np.nan), x[n:] / x[:-n] - 1])
SO, SH, SL, SC, SV = table(spy); sr = back(SC, 1)
mk = np.stack([SC / roll(SC, 200, np.mean) - 1, SC / roll(SC, 50, np.mean) - 1, roll(sr, 20, np.std), back(SC, 20)])
F, meta, EX = [], [], {'hold 20 days (our rule)': [], 'stop at 2x ATR, else 20 days': [], 'trail 3x ATR below the high, up to 20 days': [], 'trail 3x ATR below the high, up to 60 days': []}
COST = 0.001
def trade(x, i, stop, trail, hold):
    O, H, L, C = x; e = O[i + 1]; pr = np.concatenate([[C[i - 14]], C[i - 13:i]]); atr = np.mean(np.maximum(H[i - 13:i + 1], pr) - np.minimum(L[i - 13:i + 1], pr))
    s = e - stop * atr if stop else (e - trail * atr if trail else 0); top = e
    for k in range(i + 1, i + 1 + hold):
        if k > i + 1 and O[k] <= s: return O[k] / e - 1 - COST - (SO[k] / SO[i + 1] - 1)
        if L[k] <= s: return s / e - 1 - COST - (SC[k] / SO[i + 1] - 1)
        top = max(top, H[k])
        if trail: s = max(s, top - trail * atr)
    k = i + 1 + hold; return O[k] / e - 1 - COST - (SO[k] / SO[i + 1] - 1)
for s in names:
    if not os.path.exists(f'{DIR}/{s}-full.json'): continue
    O, H, L, C, V = table(load(s)); r = back(C, 1); pv = np.concatenate([[np.nan], roll(V, 20, np.mean)[:-1]])
    up = np.where(r > 0, r, 0); dn = np.where(r < 0, -r, 0); a = roll(up, 14, np.mean); b = roll(dn, 14, np.mean); pc = np.concatenate([[np.nan], C[:-1]])
    tr = np.maximum(H, pc) - np.minimum(L, pc)
    feats = np.stack([r - sr, V / pv, O / pc - 1, (C - L) / np.maximum(H - L, 1e-9), 100 * a / (a + b), roll(tr, 14, np.mean) / C, C / roll(H, 252, np.max) - 1,
                      back(C, 20), back(C, 60), back(C, 250), roll(r, 20, np.std), C / roll(C, 50, np.mean) - 1, C / roll(C, 200, np.mean) - 1, *mk]).T
    for i in np.where(r - sr > 0.04)[0]:
        if i + 62 >= N or i < 260 or np.isnan(feats[i]).any() or np.isnan(O[i + 1:i + 62]).any(): continue
        x = (O, H, L, C); y = trade(x, i, 0, 0, 20)
        F.append(feats[i]); meta.append((i, y))
        if feats[i][1] > 2.5:
            for (k, v), p in zip(EX.items(), [(0, 0, 20), (2, 0, 20), (0, 3, 20), (0, 3, 60)]): v.append((i, trade(x, i, *p)))
F = np.array(F); I = np.array([m[0] for m in meta]); Y = np.array([m[1] for m in meta]); year = np.array([int(days[i][:4]) for i in I])
rng = np.random.default_rng(1)
def line(name, i, y, base=None):
    w = np.asarray(i) // 21; u = np.unique(w); g = [y[w == q] for q in u] # resample whole months: trades close in time move together
    bs = [np.concatenate([g[j] for j in rng.integers(0, len(u), len(u))]).mean() for _ in range(1000)]
    lo, hi = np.percentile(bs, [2.5, 97.5]); print(f'  {name:46s} n={len(y):5d}  avg vs SPY {100*y.mean():+5.2f}%  [{100*lo:+.2f}, {100*hi:+.2f}]  beat SPY {100*(y>0).mean():.0f}%')
P = {k: np.full(len(Y), np.nan) for k in ('Logistic regression', 'LightGBM: chance of beating SPY', 'LightGBM: expected return')}
for yr in range(2008, 2027):
    first = next(i for i, d in enumerate(days) if d >= f'{yr}-01-01'); tr = I + 21 < first; te = year == yr
    if not te.any(): continue
    p = dict(n_estimators=200, learning_rate=0.03, num_leaves=8, min_child_samples=80, subsample=0.7, subsample_freq=1, colsample_bytree=0.7, reg_lambda=5, verbose=-1, random_state=1, n_jobs=2)
    P['Logistic regression'][te] = make_pipeline(StandardScaler(), LogisticRegression(C=0.1)).fit(F[tr], Y[tr] > 0).predict_proba(F[te])[:, 1]
    P['LightGBM: chance of beating SPY'][te] = lgb.LGBMClassifier(**p).fit(F[tr], Y[tr] > 0).predict_proba(F[te])[:, 1]
    P['LightGBM: expected return'][te] = lgb.LGBMRegressor(**p).fit(F[tr], np.clip(Y[tr], -0.3, 0.3)).predict(F[te])
print(f'{len(Y)} jumps of 4%+ over SPY, {days[I.min()]} to {days[I.max()]}. After 0.05% a side. 20-day trades.')
for a, b in ((2008, 2015), (2016, 2026), (2024, 2026)):
    m = (year >= a) & (year <= b); rule = m & (F[:, 1] > 2.5); q = rule.sum() / m.sum()
    print(f'\n{a}-{b}: each picker takes the same share of jumps ({100*q:.0f}%)'); line('Every jump', I[m], Y[m]); line('Simple rule: volume over 2.5x', I[rule], Y[rule])
    for k, p in P.items():
        # threshold per year, from that year's own scores: generous to the models
        sel = np.zeros(len(Y), bool)
        for yr in range(a, b + 1):
            t = year == yr
            if t.any(): sel |= t & (p >= np.quantile(p[t], 1 - (rule & t).sum() / t.sum()))
        line(f'{k} (AUC {roc_auc_score(Y[m] > 0, p[m]):.3f})', I[sel], Y[sel])
p = P['LightGBM: chance of beating SPY']; m = year >= 2008; o = np.argsort(p[m]); print('\nDid "win probability" mean anything? (LightGBM, 2008 on, five equal groups)')
for g in np.array_split(o, 5): print(f'  said {100*p[m][g].mean():.0f}%  ->  happened {100*(Y[m][g]>0).mean():.0f}%')
bull = F[:, 13] > 0
print('\nMarket filter on the simple rule, 2008 on'); r = (year >= 2008) & (F[:, 1] > 2.5); line('SPY above its 200-day average', I[r & bull], Y[r & bull]); line('SPY below its 200-day average', I[r & ~bull], Y[r & ~bull])
print('\nExits on the simple rule, 2008 on')
for k, v in EX.items(): v = np.array([z for z in v if days[int(z[0])] >= '2008']); line(k, v[:, 0].astype(int), v[:, 1])

# ---- Whole accounts: 10 slots of 10%, the rest in SPY, kept at those weights daily. ----
print('\nWhole accounts. LightGBM here uses the cut-off from the year before, so nothing is known early.')
PX = {}
for s in names:
    if os.path.exists(f'{DIR}/{s}-full.json'): PX[s] = table(load(s))
# rebuild which stock each jump belongs to, in the same order as above
who = []
for s in names:
    if s not in PX: continue
    O, H, L, C, V = PX[s]; r = back(C, 1); pv = np.concatenate([[np.nan], roll(V, 20, np.mean)[:-1]])
    who.append((s, r, pv))
key = {(int(i), round(float(y), 12)) for i, y in zip(I, Y)}
sym = []; ptr = 0
for s, r, pv in who:
    x = PX[s][:4]; n = 0
    while ptr < len(I) and (n == 0 or I[ptr] > I[ptr - 1]) and abs(r[I[ptr]] - sr[I[ptr]] - F[ptr][0]) < 1e-12: sym.append(s); ptr += 1; n += 1
assert ptr == len(I), (ptr, len(I))
sym = np.array(sym); score = P['LightGBM: expected return']; rule = F[:, 1] > 2.5; pick = np.zeros(len(Y), bool)
for yr in range(2009, 2027):
    q = year == yr - 1; pick |= (year == yr) & (score > np.quantile(score[q], 1 - rule[q].mean()))
def account(sel, a, b, stop=0):
    until, st, trades = {}, {}, []; ev = {}
    for j in np.where(sel)[0]: ev.setdefault(I[j], []).append(j)
    out = np.zeros(b - a); held = {}
    for i in range(a, b): # positions decided at the close of i-1, traded at the open of i
        for j in ev.get(i - 1, []): until[sym[j]] = i - 1 + 20
        want = sorted([s for s in until if until[s] > i - 1], key=lambda s: -until[s])[:10]; day = SC[i] / SC[i - 1] - 1
        for s in list(held):
            if s not in want: # sold at this open
                O, H, L, C, _ = PX[s]; day += 0.1 * ((O[i] / C[i - 1] - 1) - (SO[i] / SC[i - 1] - 1)) - 0.0001; trades.append(O[i] / held.pop(s) - 1)
        for s in want:
            O, H, L, C, _ = PX[s]
            if np.isnan(O[i]) or np.isnan(C[i - 1]): continue
            new = s not in held
            if new: held[s] = O[i]; pr = C[i - 15:i - 1]; st[s] = O[i] - stop * np.mean(np.maximum(H[i - 14:i], pr) - np.minimum(L[i - 14:i], pr)) if stop else 0
            p0, m0 = (O[i], SO[i]) if new else (C[i - 1], SC[i - 1])
            if L[i] <= st[s]:
                x = min(O[i], st[s]) if not new else st[s]; m = SO[i] if x == O[i] else SC[i]
                day += 0.1 * ((x / p0 - 1) - (m / m0 - 1)) - 0.0002; trades.append(x / held.pop(s) - 1); until.pop(s)
            else: day += 0.1 * ((C[i] / p0 - 1) - (SC[i] / m0 - 1)) - (0.0001 if new else 0)
        out[i - a] = day
    return out, np.array(trades)
def show(name, r, t, a):
    e = np.cumprod(1 + r); m = e / np.maximum.accumulate(np.concatenate([[1], e]))[1:] - 1; ym = np.array([int(days[a + k][:4]) * 12 + int(days[a + k][5:7]) for k in range(len(r))])
    mo = np.array([np.prod(1 + r[ym == q]) - 1 for q in np.unique(ym)])
    extra = '' if t is None else f' | {len(t)} trades, average loss {100*t[t<0].mean():.1f}%, worst {100*t.min():.0f}%, profit factor {t[t>0].sum()/-t[t<0].sum():.2f}'
    print(f'  {name:30s} {100*(e[-1]**(252/len(r))-1):5.1f}%/yr  worst drop {100*m.min():.0f}%  worst month {100*mo.min():.0f}%  Sharpe {r.mean()/r.std()*252**.5:.2f}{extra}'); return mo
end = N - 62
for y0 in (2009, 2016, 2024):
    a = next(i for i, d in enumerate(days) if d >= f'{y0}-01-01'); print(f'\n{y0} to {days[end-1]}')
    runs = {'Simple rule': account(rule, a, end), 'Simple rule with 2x ATR stop': account(rule, a, end, 2), 'LightGBM expected return': account(pick, a, end)}
    M = {k: show(k, *v, a) for k, v in runs.items()}; M['SPY'] = show('SPY', SC[a:end] / SC[a - 1:end - 1] - 1, None, a)
    def diff(x, y):
        d = np.log1p(M[x]) - np.log1p(M[y]); n = len(d); L_ = 3; bs = []
        for _ in range(4000): s0 = rng.integers(0, n, n // L_ + 1); bs.append(np.concatenate([np.take(d, range(q, q + L_), mode='wrap') for q in s0])[:n].mean() * 12)
        print(f'  {x} minus {y}: {100*d.mean()*12:+.1f} points a year, 95% range [{100*np.percentile(bs,2.5):+.1f}, {100*np.percentile(bs,97.5):+.1f}]')
    diff('LightGBM expected return', 'Simple rule'); diff('Simple rule with 2x ATR stop', 'Simple rule'); diff('Simple rule', 'SPY'); diff('LightGBM expected return', 'SPY')
