// Paper trading and the one-year check of the signals. Uses the prices and settings of live.html.
const START_MONEY = 100000;
const FEE = m => (m === 'BTC' ? 0.001 : 0.0006); // assumed cost of one round trip, as a share of the price
const rupees = x => `${x < 0 ? '-' : ''}₹${Math.abs(Math.round(x)).toLocaleString('en-IN')}`;
const cell = (text, tone) => { const td = document.createElement('td'); td.textContent = text; if (tone) td.style.color = tone > 0 ? UP : DOWN; return td; };
const riskNow = () => Math.min(START_MONEY, Math.max(1, Math.round(+$('risk').value) || 1000));

// ---- one year of signals ----
// Every break that enough strategies agree with is taken, so two trades can run at once. Options are not checked: their old prices are not available. r is profit in units of the amount risked.
function replay(bars, sameDay, fee, from, by) {
  return RULES[by](bars, sameDay).trades.filter(t => agreed(t) && !t.against && t.r !== undefined && bars[t.at].time >= from && fee * t.entry < 10 * Math.abs(t.entry - t.sl)) // a stop this near the entry cannot be traded
    .map(t => ({ r: t.r, net: t.r - fee * t.entry / Math.abs(t.entry - t.sl) }));
}
function replayStars(bars, sameDay, fee, from) { // the same for the pattern trades
  return priceAction(bars).past.filter(p => STEADY.test(p.name) && bars[p.done].time >= from).filter(p => isStrong({ ...p, checks: breakChecks(bars, p) })).map(p => patternTrade(bars, p, sameDay))
    .filter(t => t?.r !== undefined && fee * t.entry < 10 * Math.abs(t.entry - t.sl)).map(t => ({ r: t.r, net: t.r - fee * t.entry / Math.abs(t.entry - t.sl) }));
}
function sumUp(trades) { // worst: the deepest fall from an earlier high, after fees
  let total = 0, high = 0, worst = 0;
  for (const t of trades) { total += t.net; high = Math.max(high, total); worst = Math.min(worst, total - high); }
  return { count: trades.length, won: trades.filter(t => t.net > 0).length, before: trades.reduce((s, t) => s + t.r, 0), after: total, worst };
}

async function pastBars(market, tf, since = Date.now() / 1000 - 365 * 86400 - 60 * SECONDS[tf]) { // as far back as the free source goes, up to a year plus the candles needed for the first signal
  if (market !== 'BTC') return toBars(await getJson(`/api/history?market=${market}&tf=${tf}`));
  const s = SECONDS[tf] * 1000, end = Date.now(), starts = [];
  for (let t = since * 1000; t < end; t += 1000 * s) starts.push(t);
  const parts = [];
  for (let n = 0; n < starts.length; n += 8) parts.push(...await Promise.all(starts.slice(n, n + 8).map(async t => {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=${tf}&limit=1000&startTime=${Math.floor(t)}`;
    const r = await fetch(url).catch(() => new Promise(done => setTimeout(done, 1500)).then(() => fetch(url))); // a year is over 100 requests, so one dropped connection is likely
    if (!r.ok) throw new Error(`Binance answered ${r.status}`);
    return r.json();
  })));
  return toBars({ bars: [...new Map(parts.flat().map(k => [k[0], [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]])).values()] });
}

let yearResult = null; // { market, rule, rows: [{ tf, days, sum } or { tf, error }] }
async function checkYear() {
  const id = market, by = rule, rows = [], stars = [], button = $('yearRun'), from = Date.now() / 1000 - 365 * 86400;
  button.disabled = true;
  for (const t of Object.keys(TFS)) {
    $('yearNote').textContent = `Checking ${MARKETS[id]}, ${TFS[t]} candles...`;
    try {
      const all = (await pastBars(id, t)).filter(b => b.time + SECONDS[t] <= Date.now() / 1000);
      await new Promise(done => setTimeout(done, 30)); // let the page show the line above
      if (all.length < 100) throw new Error('not enough prices');
      const sameDay = INDEX(id) && t !== '1d', days = Math.round((all.at(-1).time - Math.max(from, all[59].time)) / 86400);
      rows.push({ tf: t, days, sum: sumUp(replay(all, sameDay, FEE(id), from, by)) });
      stars.push({ tf: t, star: true, days, sum: sumUp(replayStars(all, sameDay, FEE(id), from)) });
    } catch (e) { rows.push({ tf: t, error: e.message }); }
  }
  button.disabled = false;
  yearResult = { market: id, rule: by, rows: [...rows, ...stars] };
  showYear();
}
function showYear() {
  const have = yearResult?.market === market && yearResult.rule === rule;
  $('yearTitle').textContent = `If you had followed every ${MARKETS[market]} ${byAction() ? 'price action' : 'box break'} signal`;
  $('yearTable').hidden = !have;
  if (!have) { if (!$('yearRun').disabled) $('yearNote').textContent = 'Checks each candle size separately and takes every trade from ' + (byAction() ? 'price action' : 'box breaks') + ' that at least 3 of the 4 strategies agree with.'; return; }
  const risk = riskNow();
  $('yearRows').replaceChildren(...yearResult.rows.map(({ tf, days, sum, error, star }) => {
    const tr = document.createElement('tr'), name = document.createElement('th');
    name.scope = 'row'; name.textContent = (star ? '★ ' : '') + TFS[tf]; tr.append(name);
    if (error) { const td = cell(`Could not check: ${error}`); td.colSpan = 6; tr.append(td); return tr; }
    tr.append(cell(rupees(sum.after * risk), sum.after), cell(sum.count), cell(sum.count ? `${Math.round(sum.won / sum.count * 100)}%` : '-'),
      cell(rupees(sum.before * risk), sum.before), cell(rupees(sum.worst * risk), sum.worst), cell(days >= 355 ? '1 year' : `last ${days} days`));
    return tr;
  }));
  const short = yearResult.rows.some(r => r.days < 355);
  $('yearNote').textContent = `Risking ${rupees(risk)} on every trade, the same amount each time. Leaves out the few trades with the stop almost at the entry.${short ? ' Where it says fewer days, that is as far back as this check can go.' : ''}`;
}

// ---- paper trades ----
// A trade is judged from the candles after its signal, so it stays right even when the page was closed.
let paperMemory = [];
function papers() { try { return JSON.parse(localStorage.getItem('paper')) ?? []; } catch { return paperMemory; } }
function savePapers(list) {
  paperMemory = list;
  try { localStorage.setItem('paper', JSON.stringify(list)); $('paperNote').textContent = ''; } catch { $('paperNote').textContent = 'Paper trades could not be saved, so they will be gone after a refresh.'; }
  showPaper();
}
const change = (id, values) => savePapers(papers().map(t => t.id === id ? { ...t, ...values } : t));

function whyNot() { // '' when the call on the page can be taken now
  const read = shown?.read, live = bars.at(-1)?.close;
  if (!live || !read) return 'Waiting for prices.';
  if (picked !== null) return 'Go back to live to take a trade.';
  if (read.entry === undefined) return byAction() ? 'Wait for a candle to close past the last swing high or low.' : `Price is still inside the ${read.kind}. Wait for a candle to close outside it.`;
  if (shown.block) return shown.block;
  if (Date.now() / 1000 - priceTime > 1200) return 'The market is closed.';
  if (papers().some(t => !t.star && t.market === market && t.tf === tf && t.time === bars[read.at].time)) return 'You already took this one.';
  if (shown.i > read.at) return 'Too late for this one. You can take a trade during the first candle after the break.';
  const long = read.kind === 'long', sl = long ? b => b.low <= read.sl : b => b.high >= read.sl;
  if (bars.slice(read.at + 1).some(sl)) return 'Price already hit the stop loss. Wait for the next break.';
  return '';
}
function takeTrade() {
  if (whyNot()) return showPaper();
  const { kind, sl, at } = shown.read, entry = bars.at(-1).close;
  savePapers([{ id: Date.now(), market, tf, time: bars[at].time, kind, entry, sl, fixed: true, risk: riskNow(), source: source.source ?? '', rate: source.rate ?? 1, state: 'open', price: entry }, ...papers()]);
}
function whyNotStar() { // the same for the pattern trade
  const s = starOpen(), live = bars.at(-1)?.close, side = s?.kind === 'long' ? 1 : -1, now = bars.slice(s?.at + 1);
  if (!live || !s) return 'Wait for a ★ pattern to finish.';
  if (picked !== null) return 'Go back to live to take a trade.';
  if (Date.now() / 1000 - priceTime > 1200) return 'The market is closed.';
  if (papers().some(t => t.star && t.market === market && t.tf === tf && t.time === bars[s.at].time)) return 'You already took this one on paper.';
  if (shown.i > s.at) return 'Too late to join this one. You can take it during the first candle after the pattern finishes.';
  if (now.some(b => side > 0 ? b.low <= s.sl : b.high >= s.sl)) return 'Price already hit the stop loss.';
  if (now.some(b => side > 0 ? b.high >= s.t1 : b.low <= s.t1)) return 'Price already reached T1.';
  return '';
}
function takeStar() {
  if (whyNotStar()) return showStar();
  const { name, kind, sl, t1, t2, at } = starOpen(), entry = bars.at(-1).close;
  savePapers([{ id: Date.now(), market, tf, time: bars[at].time, star: name, kind, entry, sl, t1, t2, fixed: true, risk: riskNow(), source: source.source ?? '', rate: source.rate ?? 1, state: 'open', price: entry }, ...papers()]);
  showStar();
}
const feeOf = t => FEE(t.market) * t.entry / Math.abs(t.entry - t.sl);
const ENDS = { t2: 'T1 and T2 hit', even: 'T1 hit, rest closed at entry', time: 'Closed, T1 took too long', expired: 'Never reached entry', 'other side': 'Cancelled, broke the other way', sl: 'Stop loss', target: 'Target hit', 'day end': 'Closed at day end', none: 'Cancelled, the day ended' };

async function updatePapers() {
  const active = papers().filter(t => t.state === 'open'), groups = {};
  for (const t of active) (groups[t.market + t.tf] ??= []).push(t);
  for (const group of Object.values(groups)) {
    const { market: m, tf: f } = group[0];
    try {
      const data = await fetchBars(m, f, 1000);
      let list = toBars(data);
      for (const t of group) {
        if (m === 'CRUDE' && data.source !== t.source) { change(t.id, { note: 'Crude prices now come from another source, so this cannot be followed. Close it.', price: null }); continue; }
        if (list[0].time > t.time) list = [...(await pastBars(m, f, Math.min(...group.map(t => t.time)))).filter(b => b.time < list[0].time), ...list];
        const i = list.findLastIndex(b => b.time <= t.time);
        if (i < 0) { change(t.id, { note: 'Too old to follow with free prices.', price: null }); continue; }
        const k = t.rate / (data.rate ?? 1); // crude: keep the dollar rate of the day it was taken
        const own = k === 1 ? list : list.map(b => ({ time: b.time, open: b.open * k, high: b.high * k, low: b.low * k, close: b.close * k }));
        const end = (t.star ? judgeTwo : judge)(own, i, { ...t, fixed: true }, INDEX(m) && f !== '1d');
        if (!papers().some(p => p.id === t.id && p.state === t.state)) continue; // closed by hand meanwhile
        const price = own.at(-1).close;
        if (end.r !== undefined) change(t.id, { state: 'done', result: ENDS[end.result], pnl: (end.r - feeOf(t)) * t.risk, note: '' });
        else if (ENDS[end.result]) change(t.id, { state: 'done', result: ENDS[end.result], pnl: 0, note: '' });
        else change(t.id, { state: end.result, price, half: end.hit !== undefined, note: '' });
      }
    } catch { for (const t of group) change(t.id, { note: 'Prices are not loading.' }); }
  }
}
const openGain = t => t.state === 'open' && t.price ? (((t.half ? (t.price + t.t1) / 2 : t.price) - t.entry) / (t.entry - t.sl) - feeOf(t)) * t.risk : 0; // half: that part was closed at T1
function closeTrade(id) {
  const t = papers().find(p => p.id === id);
  if (t) change(id, { state: 'done', result: t.price ? 'Closed by you' : 'Closed without a price', pnl: openGain(t), note: '' });
}

let paperKey = ''; // the rows on screen, so a redraw does not swallow a click on Close
function showPaper() {
  const list = papers(), done = list.filter(t => t.state === 'done'), traded = done.filter(t => t.pnl), total = done.reduce((s, t) => s + t.pnl, 0);
  const running = list.reduce((s, t) => s + openGain(t), 0), why = whyNot(), read = shown?.read;
  $('paperMoney').textContent = rupees(START_MONEY + total);
  $('paperSum').textContent = `${traded.length} finished, ${traded.filter(t => t.pnl > 0).length} won. ${total >= 0 ? 'Made' : 'Lost'} ${rupees(Math.abs(total))} after fees.${running ? ` Open trades: ${rupees(running)}.` : ''}`;
  $('take').disabled = !!why;
  $('take').textContent = why ? 'Take this trade' : `Take this ${read.kind.toUpperCase()}`;
  $('takeWhy').textContent = why || `${MARKETS[market]}, ${TFS[tf]}: ${read.kind === 'long' ? 'buy' : 'sell'} at about ${money(bars.at(-1).close)}, stop loss ${money(read.sl)}, target ${money(targetOf({ entry: bars.at(-1).close, sl: read.sl }))}.`;
  $('paperTable').hidden = !list.length; $('paperReset').hidden = !list.length;
  const key = JSON.stringify(list);
  if (key === paperKey) return;
  paperKey = key;
  $('paperRows').replaceChildren(...list.slice(0, 50).map(t => {
    const tr = document.createElement('tr'), gain = t.state === 'done' ? t.pnl : openGain(t);
    const status = t.state === 'done' ? t.result : t.half ? 'Open, T1 hit' : 'Open';
    const state = cell(t.note ? `${status}. ${t.note}` : status);
    tr.append(cell(`${MARKETS[t.market]}, ${TFS[t.tf] ?? t.tf.replace('m', ' min')}${t.star ? `, ★ ${t.star}` : ''}`), cell(t.kind.toUpperCase(), t.kind === 'long' ? 1 : -1), cell(gain ? rupees(gain) : '-', gain), state,
      cell(money(t.entry)), cell(money(t.sl)), cell(t.star ? `T1 ${money(t.t1)}, T2 ${money(t.t2)}` : money(targetOf(t))), cell(when(t.id / 1000)));
    if (t.state !== 'done') {
      const b = document.createElement('button');
      b.textContent = 'Close'; b.onclick = () => closeTrade(t.id);
      state.append(b);
    }
    return tr;
  }));
}
function setUpPaper() {
  const old = papers(); // taken under the earlier rule, which could wait for an entry
  if (old.some(t => t.state === 'waiting')) savePapers(old.map(t => t.state === 'waiting' ? { ...t, state: 'done', result: 'Cancelled, the rule changed', pnl: 0 } : t));
  try { $('risk').value = +localStorage.getItem('risk') || 1000; } catch {}
  $('risk').onchange = () => { $('risk').value = riskNow(); try { localStorage.setItem('risk', riskNow()); } catch {} showYear(); };
  $('take').onclick = takeTrade; $('starTake').onclick = takeStar; $('yearRun').onclick = checkYear;
  $('paperReset').onclick = () => { if (confirm('Delete all paper trades and start again with ₹1,00,000?')) savePapers([]); };
  const loop = async () => { await updatePapers(); setTimeout(loop, 15000); };
  loop();
}
