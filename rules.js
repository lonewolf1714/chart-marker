// The trading rule, shared by index.html (screenshots) and live.html (live prices).
// Candles are { x, top, bottom } with y growing downward, as in a picture.

// Grows a box back from the last candle while it stays within 3 typical candle heights.
function findRange(all) {
  const candles = all.slice(-60); // the backtest used 60
  if (candles.length < 15) return null;
  const heights = candles.map(c => c.bottom - c.top).sort((a, b) => a - b);
  const typical = heights[heights.length >> 1];
  let top = Infinity, bottom = -Infinity, count = 0, x0 = 0;
  for (const c of [...candles].reverse()) {
    const t = Math.min(top, c.top), b = Math.max(bottom, c.bottom);
    if (b - t > typical * 3) break;
    top = t; bottom = b; x0 = c.x; count++;
  }
  return count >= 5 ? { top, bottom, x0, x1: candles.at(-1).x, count } : null;
}

// Chance the box breaks upward first, from where the last candle sits in it.
// Fitted on the older 60% of Nifty, Sensex and BTC data (5m to daily), then checked on the newer 40%.
function chanceUp(range, last) {
  const position = (range.bottom - (last.top + last.bottom) / 2) / (range.bottom - range.top);
  return Math.min(0.85, Math.max(0.15, 0.046 + 0.95 * position));
}

// Where price stayed for the next 10 candles 8 times in 10 when there was no sideways range.
// 4.13 was fitted on the older 60% of the same data; on the newer 40% it held 82% of the time.
function likelyZone(candles) {
  const recent = candles.slice(-10), last = candles.at(-1);
  const middle = (last.top + last.bottom) / 2;
  const reach = 4.13 * recent.reduce((s, c) => s + c.bottom - c.top, 0) / recent.length;
  return { top: middle - reach, bottom: middle + reach };
}

// The same reading from real prices: bars are { high, low }, oldest first, finished candles only.
function readBars(bars) {
  const w = bars.slice(-60);
  if (w.length < 15) return null;
  const high = Math.max(...w.map(b => b.high)), low = Math.min(...w.map(b => b.low));
  if (!(high > low)) return null;
  const k = 400 / (high - low); // picture height used in the backtest
  const candles = w.map((b, i) => ({ x: i, top: (high - b.high) * k, bottom: (high - b.low) * k }));
  const price = y => high - y / k;
  const range = findRange(candles);
  if (!range) {
    const z = likelyZone(candles);
    return { kind: 'zone', top: price(z.top), bottom: price(z.bottom) };
  }
  const up = Math.round(chanceUp(range, candles.at(-1)) * 100);
  return { kind: 'box', up, count: range.count, top: price(range.top), bottom: price(range.bottom) };
}

// Follows price candle by candle and gives a trade only when a finished candle closes outside the box or zone.
// After a break the trade is the call until a new box forms, it ends, or 10 candles pass; then it waits for the next break.
// Returns { trades, hold, open }: hold is the box or zone price is in now ({ kind, top, bottom, at }), open is the
// trade that is the call now. Exactly one of them is set. Give it finished candles only.
// sameDay: close trades at the end of the day, and take none on the day's last candle (used for the indices).
function follow(bars, sameDay, from = 0, stop = STOP) {
  const checks = votes(bars);
  const trades = [], look = i => { const read = readBars(bars.slice(Math.max(from, i - 59), i + 1)); return read && { ...read, at: i }; };
  let hold = null, open = null;
  for (let i = from + 14; i < bars.length; i++) {
    const c = bars[i].close, side = !hold ? 0 : c > hold.top ? 1 : c < hold.bottom ? -1 : 0;
    if (side) {
      const far = side > 0 ? hold.bottom : hold.top, near = side > 0 ? hold.top : hold.bottom;
      const trade = { ...hold, from: hold.kind, kind: side > 0 ? 'long' : 'short', at: i, since: hold.at, entry: c, sl: near + (far - near) * stop[hold.kind], agree: checks[i] ? checks[i].filter(v => v === side).length : 0 };
      if (sameDay) trade.sl = nearStop(bars, i, side, trade.sl);
      const end = judge(bars, i, trade, sameDay);
      if (end.result !== 'none') { trades.push(open = { ...trade, ...end }); hold = null; continue; }
      hold = look(i);
      continue;
    }
    const next = look(i);
    if (open) {
      const over = open.result !== 'open' && open.end <= i, fresh = next?.kind === 'box' && next.count <= i - open.at;
      if (!over && !fresh && i - open.at < 10) continue;
      open = null; hold = next;
    } else if (!hold || next?.kind === 'box' || (hold.kind === 'zone' && i - hold.at >= 10)) hold = next;
  }
  return { trades, hold, open };
}

// Four other strategies, each pointing up (1), down (-1) or nowhere (0) at every candle. null until there are 60 candles.
// A break is a trade signal only when at least NEED of them point the same way. NEED was chosen on the older 60% of the
// prices. On the newer 40% it made the 1 hour result better, and 5 and 15 minutes still lost after fees.
const NEED = 3, STRATEGIES = ['Trend (20 and 50 candle averages)', 'Long trend (200 candle average)', 'Momentum (MACD)', 'Strength (RSI)'];
const agreed = trade => trade.agree >= NEED;
function votes(bars) {
  const average = n => { let e = bars[0]?.close; return bars.map(b => e += (b.close - e) * 2 / (n + 1)); };
  const e12 = average(12), e20 = average(20), e26 = average(26), e50 = average(50), e200 = average(200);
  let signal = 0, up = 0, down = 0;
  return bars.map((b, i) => {
    const change = b.close - bars[Math.max(0, i - 1)].close, macd = e12[i] - e26[i];
    signal += (macd - signal) / 5; up += (Math.max(change, 0) - up) / 14; down += (Math.max(-change, 0) - down) / 14;
    if (i < 60) return null;
    const rsi = 100 * up / (up + down || 1);
    return [Math.sign(e20[i] - e50[i]), i < 200 ? 0 : Math.sign(b.close - e200[i]), Math.sign(macd - signal), rsi > 55 ? 1 : rsi < 45 ? -1 : 0];
  });
}

// How a trade given at the close of bars[i] went. It is entered at the next candle's open, the target is 2x the
// risk, and a candle touching both SL and target counts as SL.
// fixed: keep the given entry instead (a paper trade, entered at the live price).
// result: 'open' | 'sl' | 'target' | 'day end' | 'none'; r = profit in units of risk.
function judge(bars, i, { kind, sl, entry: given, fixed }, sameDay) {
  const side = kind === 'long' ? 1 : -1, day = b => new Date(b.time * 1000).toDateString(), first = bars[i + 1];
  const entry = first && !fixed ? first.open : given, risk = (entry - sl) * side;
  if (first && ((sameDay && day(first) !== day(bars[i])) || risk <= 0)) return { result: 'none', end: i };
  const target = entry + side * 2 * risk;
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j];
    if (sameDay && day(b) !== day(bars[i])) return { entry, result: 'day end', r: side * (bars[j - 1].close - entry) / risk, end: j - 1 };
    if (side > 0 ? b.low <= sl : b.high >= sl) return { entry, result: 'sl', r: side * ((side > 0 ? Math.min(b.open, sl) : Math.max(b.open, sl)) - entry) / risk, end: j };
    if (side > 0 ? b.high >= target : b.low <= target) return { entry, result: 'target', r: 2, end: j };
  }
  return { entry, result: 'open', end: bars.length - 1 };
}
// Where the stop loss goes: 1 is the other side of the box or zone, 0.5 its middle.
const STOP = { box: 1, zone: 1 };
// Index trades within the day are made with options, where a far stop loss costs too much: it is at most NEAR average candles away.
// On past prices that halved the stop loss and the time in a trade, with about the same average result in points. Bitcoin and crude oil did worse, so they keep the far one.
const NEAR = 1.5;
function nearStop(bars, i, side, sl, from = bars[i].close) {
  const w = bars.slice(Math.max(0, i - 13), i + 1), limit = from - side * NEAR * w.reduce((s, b) => s + b.high - b.low, 0) / w.length;
  return (sl - limit) * side > 0 ? sl : limit;
}

// Support, resistance and trend lines from real prices (finished candles, oldest first).
// Returns { size, lines: [{ side: 'support' | 'resistance', shape: 'level' | 'trend' | 'channel', price, slope, from, touches }] }.
// price is the line's value at the last candle, slope is per candle, from is the index of its first touch,
// size is the average candle height, used as the ruler for "near".
function findLines(bars) {
  const start = Math.max(0, bars.length - 120), w = bars.slice(start), n = w.length;
  if (n < 30) return null;
  const size = w.slice(-14).reduce((s, b) => s + b.high - b.low, 0) / 14;
  if (!(size > 0)) return null;
  const now = w[n - 1].close, REACH = 3, lines = [];
  // turning points: higher (or lower) than the 3 candles on each side
  const turns = [];
  for (let i = REACH; i < n - REACH; i++) {
    const near = [...w.slice(i - REACH, i), ...w.slice(i + 1, i + 1 + REACH)];
    if (near.every(b => b.high <= w[i].high)) turns.push({ i, p: w[i].high, top: true });
    if (near.every(b => b.low >= w[i].low)) turns.push({ i, p: w[i].low, top: false });
  }
  // flat levels: groups of turning points at about the same price
  const groups = [];
  for (const t of [...turns].sort((a, b) => a.p - b.p)) {
    const g = groups.at(-1);
    if (g && t.p - g[0].p <= size * 0.6) g.push(t); else groups.push([t]);
  }
  const flat = groups.filter(g => g.length > 1).map(g => ({
    shape: 'level', slope: 0, touches: g.length, from: start + Math.min(...g.map(t => t.i)), price: g.reduce((s, t) => s + t.p, 0) / g.length }));
  const above = flat.filter(l => l.price > now).sort((a, b) => a.price - b.price)[0];
  const below = flat.filter(l => l.price < now).sort((a, b) => b.price - a.price)[0];
  if (above) lines.push({ side: 'resistance', ...above });
  if (below) lines.push({ side: 'support', ...below });
  // trend lines: through two tops (or two bottoms) that no later candle has broken
  for (const top of [true, false]) {
    const pts = turns.filter(t => t.top === top), dir = top ? 1 : -1;
    let best = null;
    for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
      if (pts[b].i - pts[a].i < 10) continue;
      const slope = (pts[b].p - pts[a].p) / (pts[b].i - pts[a].i), at = i => pts[a].p + slope * (i - pts[a].i);
      if ((at(n - 1) - now) * dir <= 0) continue;
      let broken = false;
      for (let i = pts[a].i; i < n && !broken; i++) broken = ((top ? w[i].high : w[i].low) - at(i)) * dir > size * 0.3;
      if (broken) continue;
      const touches = pts.filter(t => t.i >= pts[a].i && Math.abs(t.p - at(t.i)) <= size * 0.3).length;
      if (!best || touches > best.touches || (touches === best.touches && pts[a].i + start < best.from))
        best = { side: top ? 'resistance' : 'support', shape: 'trend', slope, touches, from: start + pts[a].i, price: at(n - 1) };
    }
    if (best) lines.push(best);
  }
  const channel = findChannel(w, size).map(l => ({ ...l, from: start + l.from, hits: l.hits.map(i => start + i) }));
  // a trend line lying on a channel edge would only draw it twice
  return { size, lines: [...lines.filter(l => l.shape !== 'trend' || !channel.some(c => c.side === l.side && Math.abs(c.price - l.price) < size * 0.5)), ...channel] };
}

// Parallel channel: a line through two tops (or bottoms), and a copy of it through a turning point on the other side.
// Each edge needs at least two touches 10 candles apart, all within the last 90 candles so they can be seen on the
// chart, and both edges must be touched early on. No candle may close outside, and only a few wicks may poke out. The one with the most touches wins, then the
// longest. Returns its two edges, with the candles that touch them, or [] when there is no such channel.
function findChannel(w, size) {
  const n = w.length, first = Math.max(0, n - 90), now = w[n - 1].close, near = size * 0.25, pts = { 1: [], '-1': [] }; // 1: tops, -1: bottoms
  for (let i = first + 2; i < n - 1; i++) for (const d of [1, -1]) { // higher (or lower) than the candles next to it
    const p = k => d > 0 ? w[k].high : -w[k].low;
    if ([i - 2, i - 1, i + 1, i + 2].every(k => k >= n || p(k) <= p(i))) pts[d].push({ i, p: d * p(i) });
  }
  const touching = (list, from, at) => { // touches at least 4 candles apart, so one turn counts once
    const found = [];
    for (const t of list) if (t.i >= from && Math.abs(t.p - at(t.i)) <= near && !(t.i - found.at(-1) < 4)) found.push(t.i);
    return found;
  };
  const enough = t => t.length > 1 && t.at(-1) - t[0] >= 10;
  let best = null;
  for (const d of [1, -1]) for (const a of pts[d]) for (const b of pts[d]) {
    if (b.i - a.i < 10) continue;
    const slope = (b.p - a.p) / (b.i - a.i), at = i => a.p + slope * (i - a.i);
    if ((at(n - 1) - now) * d <= 0) continue;
    const mine = touching(pts[d], a.i, at);
    for (const o of pts[-d]) {
      const width = (at(o.i) - o.p) * d, other = i => at(i) - d * width;
      if (o.i < a.i - 15 || width < size * 2 || width > size * 12 || (now - other(n - 1)) * d <= 0) continue;
      const from = Math.min(a.i, o.i), theirs = touching(pts[-d], from, other);
      if (!enough(mine) || !enough(theirs) || Math.max(mine[0], theirs[0]) - from > (n - from) * 0.35 || n - Math.max(mine.at(-1), theirs.at(-1)) > 30) continue;
      const score = mine.length + theirs.length + (n - from) / 100;
      if (best && score <= best.score) continue;
      let pokes = 0, ok = true;
      for (let i = from; i < n && ok; i++) {
        const top = d > 0 ? at(i) : other(i), bottom = d > 0 ? other(i) : at(i);
        if (w[i].high > top + near || w[i].low < bottom - near) pokes++;
        ok = w[i].close <= top + near && w[i].close >= bottom - near && pokes <= (n - from) * 0.05;
      }
      if (!ok) continue;
      const edge = (price, side, hits) => ({ side: side > 0 ? 'resistance' : 'support', shape: 'channel', price, slope, from: hits[0], touches: hits.length, hits });
      best = { score, edges: [edge(at(n - 1), d, mine), edge(other(n - 1), -d, theirs)] };
    }
  }
  return best ? best.edges : [];
}

// Chance that price touches a line within 20 candles, from its distance in average candle heights.
// Measured on past Nifty, Sensex and Bitcoin prices, and about the same on newer data.
function hitChance(distance) {
  const table = [[0, 95], [.25, 91], [.75, 80], [1.25, 67], [1.75, 57], [2.5, 43], [3.5, 28], [5, 16], [7.5, 7], [12, 1]];
  const k = table.findIndex(([d]) => d >= distance);
  if (k < 0) return 1;
  if (k === 0) return 95;
  const [d0, c0] = table[k - 1], [d1, c1] = table[k];
  return Math.round(c0 + (c1 - c0) * (distance - d0) / (d1 - d0));
}
// After a touch: how often price moved one candle height back before one candle height through.
// Made-up lines at the same distances scored 43, so a line does not make a turn more likely.
const REVERSE_CHANCE = { level: 42, trend: 40, channel: 39 };
