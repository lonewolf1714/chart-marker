// Big scheduled events and which result usually helps or hurts each market. Rules of thumb, not measured results.
// Dates checked on 23 Dec 2026: RBI, federalreserve.gov, bls.gov, MoSPI calendar, NSE circular FAOP78112, OPEC+ statement.
// shortcut: dates are typed in, add new ones here when the page says they are running out.
const DATES_UNTIL = Date.parse('2027-03-18');
const BIG = {
  FED: { name: 'US Fed interest rate decision', until: 60,
    BTC: ['It cuts rates, or says more cuts are coming', 'It raises rates, or says rates must stay high for longer'],
    INDEX: ['It cuts rates or hints at cuts, so foreign money tends to come to India', 'It raises rates or worries about inflation, so foreign money tends to go back to the US'],
    CRUDE: ['It cuts rates, which weakens the dollar and helps oil demand', 'It raises rates or warns that growth is slowing'] },
  USCPI: { name: 'US inflation (CPI)',
    BTC: ['Inflation is lower than expected, so rate cuts look more likely', 'Inflation is higher than expected, so rates may stay high'],
    INDEX: ['Inflation is lower than expected, so rate cuts look more likely', 'Inflation is higher than expected, so foreign investors may sell'],
    CRUDE: ['Inflation is lower than expected, which can weaken the dollar', 'Inflation is higher than expected, which can lift the dollar'] },
  JOBS: { name: 'US jobs report',
    BTC: ['Job growth is a bit weaker than expected, so rate cuts look more likely', 'Job growth is much stronger than expected, or so weak that it scares investors'],
    INDEX: ['Job growth is a bit weaker than expected, so rate cuts look more likely', 'Job growth is much stronger than expected, or so weak that it scares investors'],
    CRUDE: ['Job growth is strong, which points to more fuel use', 'Job growth is weak, which points to less fuel use'] },
  RBI: { name: 'RBI interest rate decision', until: 120,
    INDEX: ['It cuts the repo rate, or says inflation is under control', 'It raises the repo rate, or warns about inflation or the rupee'],
    BANKNIFTY: ['It cuts the repo rate, or leaves banks with more cash to lend (a CRR cut)', 'It raises the repo rate, takes cash out of banks, or sets stricter loan rules'] },
  INCPI: { name: 'India inflation (CPI)',
    INDEX: ['Inflation is lower than expected, so the RBI has room to cut rates', 'Inflation is higher than expected, so the RBI may raise rates'] },
  BUDGET: { name: 'Union Budget (expected date, not confirmed yet)', until: 180,
    INDEX: ['Lower tax on people or investing, more spending on roads and factories, borrowing under control', 'Higher tax on share profits or trading (STT), or much more government borrowing'],
    BANKNIFTY: ['Less government borrowing, or fresh money and support for banks', 'Much more government borrowing, or loan waivers'] },
  OPEC: { name: 'OPEC+ oil meeting (may be held earlier)', until: 180,
    CRUDE: ['It cuts oil output, or delays an increase', 'It raises oil output'],
    INDEX: ['It raises oil output, so India pays less for oil', 'It cuts oil output, so India pays more for oil'] },
  STOCKS: { name: 'US weekly oil stocks (can move a day later in holiday weeks)',
    CRUDE: ['Oil in storage falls more than expected', 'Oil in storage rises more than expected'] },
  EXPIRY: { name: 'Options expiry', until: 0 },
};
// New York clock time on a day, with summer time handled
function newYork(day, time) {
  const winter = new Date(`${day}T${time}:00-05:00`);
  const shown = winter.toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' });
  return shown === time ? +winter : winter - 3600000;
}
const india = (day, time) => Date.parse(`${day}T${time}:00+05:30`);
const FIXED = [
  ...['2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-10-27', '2027-11-17'].map(d => ['FED', newYork(d, '14:00')]),
  ...['2027-01-13', '2027-02-11', '2027-03-10'].map(d => ['USCPI', newYork(d, '08:30')]),
  ...['2027-01-08', '2027-02-05', '2027-03-05'].map(d => ['JOBS', newYork(d, '08:30')]),
  ['RBI', india('2027-02-05', '10:00')],
  ...['2027-01-12', '2027-02-12', '2027-03-12'].map(d => ['INCPI', india(d, '16:00')]),
  ['BUDGET', india('2027-02-01', '11:00')],
  ['OPEC', india('2027-06-06', '17:30')],
];
const NSE_HOLIDAYS = ['2026-12-25', '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29'];

const DAY = 86400000, iso = t => new Date(t).toISOString().slice(0, 10);
// Nifty expires every Tuesday, Sensex every Thursday, Bank Nifty on the month's last Tuesday; a holiday moves it to the trading day before.
function nextExpiry(market, now) {
  const weekday = market === 'SENSEX' ? 4 : 2;
  for (let t = Date.parse(iso(now + 5.5 * 3600000)); ; t += DAY) {
    if (new Date(t).getUTCDay() !== weekday) continue;
    if (market === 'BANKNIFTY' && new Date(t + 7 * DAY).getUTCMonth() === new Date(t).getUTCMonth()) continue;
    let d = t;
    while (NSE_HOLIDAYS.includes(iso(d)) || [0, 6].includes(new Date(d).getUTCDay())) d -= DAY;
    if (india(iso(d), '15:30') > now) return india(iso(d), '15:30');
  }
}
function nextOilStocks(now) { // Wednesdays, 10:30 in New York
  for (let t = Date.parse(iso(now)) - DAY; ; t += DAY)
    if (new Date(t).getUTCDay() === 3 && newYork(iso(t), '10:30') + 30 * 60000 > now) return newYork(iso(t), '10:30');
}
// Events for one market, soonest first. An event stays listed for a while after it starts, as that is when price jumps.
function upcoming(market, now) {
  const all = [...FIXED];
  if (INDEX(market)) all.push(['EXPIRY', nextExpiry(market, now)]);
  if (market === 'CRUDE') all.push(['STOCKS', nextOilStocks(now)]);
  return all.map(([id, time]) => {
    const e = BIG[id], sides = e[market] ?? (INDEX(market) ? e.INDEX : undefined);
    return { id, time, name: e.name, sides, live: time <= now, end: time + (e.until ?? 30) * 60000 };
  }).filter(e => (e.sides || e.id === 'EXPIRY') && e.end > now).sort((a, b) => a.time - b.time);
}

if (location.hash === '#test') {
  const is = (got, want, what) => console.assert(got === want, what, got, want);
  is(iso(nextExpiry('NIFTY', india('2027-01-21', '12:00'))), '2027-01-25', 'Republic Day moves expiry to Monday');
  is(iso(nextExpiry('NIFTY', india('2027-01-25', '16:00'))), '2027-02-02', 'after that expiry, the next week');
  is(iso(nextExpiry('SENSEX', india('2027-04-12', '12:00'))), '2027-04-13', 'two holidays in a row');
  is(iso(nextExpiry('BANKNIFTY', india('2026-12-23', '12:00'))), '2026-12-29', 'last Tuesday of the month');
  is(newYork('2027-03-17', '14:00'), Date.parse('2027-03-17T18:00Z'), 'summer time');
  is(newYork('2027-01-27', '14:00'), Date.parse('2027-01-27T19:00Z'), 'winter time');
  is(upcoming('NIFTY', india('2027-02-05', '10:30'))[0].id, 'RBI', 'still listed just after it starts');
  console.log('events self-check done');
}
