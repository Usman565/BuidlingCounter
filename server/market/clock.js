// US equity market clock (NYSE regular session, America/New_York).

// Full-day NYSE holidays. Extend each year.
const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19',
  '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18',
  '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);
// Early closes (1:00pm ET)
const HALF_DAYS = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
});

export function nyParts(ts = Date.now()) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: p.weekday,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

export function marketStatus(ts = Date.now()) {
  const { date, weekday, minutes } = nyParts(ts);
  // Testing aid: pretend the market is mid-session.
  if (process.env.FORCE_MARKET_OPEN === 'true') {
    return { date, session: 'regular', isOpen: true, minutesToClose: 180, minutesSinceOpen: 210, label: 'OPEN*' };
  }
  const weekend = weekday === 'Sat' || weekday === 'Sun';
  const holiday = HOLIDAYS.has(date);
  const open = 9 * 60 + 30;
  const close = HALF_DAYS.has(date) ? 13 * 60 : 16 * 60;
  let session = 'closed';
  if (!weekend && !holiday) {
    if (minutes >= open && minutes < close) session = 'regular';
    else if (minutes >= 4 * 60 && minutes < open) session = 'pre';
    else if (minutes >= close && minutes < 20 * 60) session = 'post';
  }
  return {
    date,
    session,
    isOpen: session === 'regular',
    minutesToClose: session === 'regular' ? close - minutes : null,
    minutesSinceOpen: session === 'regular' ? minutes - open : null,
    label: holiday ? 'HOLIDAY' : weekend ? 'WEEKEND' : session.toUpperCase(),
  };
}
