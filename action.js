// Price action, read from finished candles only: which way the market is stepping, where big orders probably were,
// and which chart pattern is forming. Nobody can see who traded from a chart: these are the usual signs, not proof.
// Walks forward one candle at a time, so nothing here knows a later candle.
// side is the way each sign points: 1 up, -1 down. at is the candle where it became known.
function priceAction(bars) {
  const REACH = 3, out = { trend: 0, breaks: [], blocks: [], gaps: [], sweeps: [], live: {}, past: [], pattern: null, setups: [], events: [] };
  const turns = [], swing = { 1: null, '-1': null }; // newest turning point on each side that no candle has closed beyond
  const note = (at, name, side, sl) => out.events.push({ at, name, side, sl }); // sl: where the idea is wrong
  for (let i = 14; i < bars.length; i++) {
    const b = bars[i], size = bars.slice(i - 13, i + 1).reduce((s, x) => s + x.high - x.low, 0) / 14, t = i - REACH;
    if (!(size > 0)) continue;

    // a turning point is higher (or lower) than the 3 candles on each side, so it is known 3 candles later
    let fresh = false;
    for (const s of [1, -1]) {
      const reach = x => s > 0 ? x.high : -x.low, p = reach(bars[t]);
      if (!bars.slice(t - REACH, t).every(x => reach(x) <= p) || !bars.slice(t + 1, i + 1).every(x => reach(x) < p)) continue;
      const turn = { i: t, p: p * s, s }, before = turns.at(-1);
      swing[s] = { ...turn }; fresh = true;
      if (before?.s !== s) turns.push(turn); else if ((turn.p - before.p) * s > 0) turns[turns.length - 1] = turn;
    }

    if (i >= 20) watchSetups(out.setups, turns, bars, i, size);

    // zones: gone when a candle closes through them, tested when price first comes back
    for (const list of [out.blocks, out.gaps]) for (let n = list.length - 1; n >= 0; n--) {
      const z = list[n], far = z.side > 0 ? z.bottom : z.top, near = z.side > 0 ? z.top : z.bottom;
      if ((b.close - far) * z.side < 0) { list.splice(n, 1); continue; }
      if (!z.tested && ((z.side > 0 ? b.low : b.high) - near) * z.side <= 0) { z.tested = i; note(i, list === out.blocks ? 'block' : 'gap', z.side, far - z.side * size * .1); }
    }

    for (const s of [1, -1]) {
      const level = swing[s];
      if (!level) continue;
      if ((b.close - level.p) * s > 0) { // structure break: a close beyond the last turning point
        const turn = out.trend === -s;
        out.breaks.push({ at: i, from: level.i, price: level.p, side: s, turn }); out.trend = s; swing[s] = null;
        note(i, turn ? 'turn' : 'break', s, (turns.findLast(t => t.s === -s)?.p ?? NaN) - s * size * .1);
        // big-order zone: the last candle the other way before the strong move that broke the level
        let m = level.i;
        for (let j = level.i; j <= i; j++) if ((s > 0 ? bars[m].low - bars[j].low : bars[j].high - bars[m].high) >= 0) m = j;
        if ((b.close - (s > 0 ? bars[m].low : bars[m].high)) * s < size * 2.5) continue;
        for (let j = m; j >= Math.max(0, m - 3); j--) if ((bars[j].close - bars[j].open) * s < 0) {
          if (!out.blocks.some(z => z.from === j && z.side === s)) out.blocks.push({ side: s, top: bars[j].high, bottom: bars[j].low, from: j, at: i });
          break;
        }
      } else if (!level.swept && ((s > 0 ? b.high : b.low) - level.p) * s > size * .1) { // stop hunt: poked through, closed back
        level.swept = true;
        out.sweeps.push({ at: i, from: level.i, price: level.p, side: -s }); note(i, 'sweep', -s, (s > 0 ? b.high : b.low) + s * size * .1);
      }
    }

    // price gap: a move so fast that the candles before and after it do not overlap
    const a = bars[i - 2];
    if (b.low - a.high > size * .3) out.gaps.push({ side: 1, top: b.low, bottom: a.high, from: i - 1, at: i });
    if (a.low - b.high > size * .3) out.gaps.push({ side: -1, top: a.low, bottom: b.high, from: i - 1, at: i });

    // patterns: one of each family can be live at a time, those that broke stay in past
    const wide = fresh && steps(turns.slice(-40), size * 2.5), find = f => f(turns, size, bars) ?? f(wide, size * 1.5, bars); // small swings first, then only the big ones
    for (let n = out.past.length - 1; n >= 0 && i - out.past[n].done <= TIME; n--) if (!out.past[n].end) settle(out.past[n], out.past[n].plan, out.past[n].done, b, i); // older ones have ended
    for (const family in FAMILIES) {
      let p = out.live[family];
      if (p && !p.done) {
        const dir = [1, -1].find(d => p.edge[d] && (b.close - edgeAt(p.edge[d], i)) * d > 0);
        if (dir && (dir === p.side || p.either)) { p.done = i; p.dir = dir; p.plan = patternPlan(p, i); out.past.push(p); note(i, `${p.name} broke`, dir, edgeAt(p.edge[-dir], i)); }
        else if (dir || i - p.at > (p.from ? 15 : 40)) p = null; // a flag is short
      } else if (p && i - p.done > 10) p = null;
      const waiting = p && !p.done && family === 'tops' && turns.at(-1).s !== p.points.at(-1).s; // a W on its way to the middle line is not replaced by that move
      const found = family === 'flag' ? !p && findFlag(bars, i, size) : fresh && !waiting && (!p || p.done || p.at < i) && find(FAMILIES[family]);
      if (found && (family === 'flag' || !(p && p.points.at(-1).i === found.points.at(-1).i) && !out.past.slice(-60).some(q => q.name === found.name && q.points.at(-1).i === found.points.at(-1).i)
        && [1, -1].every(d => (b.close - edgeAt(found.edge[d], i)) * d <= 0))) {
        p = { ...found, at: i };
        note(i, `${found.name} forming`, found.side);
      }
      out.live[family] = p ?? null;
    }
  }
  out.pattern = Object.values(out.live).filter(Boolean).sort((x, y) => (y.done ?? y.at) - (x.done ?? x.at))[0] ?? null; // the newest
  const last = bars.slice(-14), size = last.reduce((s, x) => s + x.high - x.low, 0) / last.length;
  out.turns = turns;
  out.levels = { 1: swing[1], '-1': swing[-1], sl: s => (turns.findLast(t => t.s === -s)?.p ?? NaN) - s * size * .1 }; // what a close must pass for the next break
  return out;
}

// Trades from price action, in the shape of follow() in rules.js: a candle closes beyond the last turning point, and the
// stop loss goes behind the last turning point on the other side. Of all the signs this one lost least after fees, on
// older and newer prices alike. Stop hunts, zones and gaps lost more, as their stops are so near that fees eat them.
// hold: the levels to wait for. top or bottom is null when price has already closed beyond it and no new one has formed.
// against: the first 15 minutes of the day had already broken the other way. On the Indian indexes those trades lost more
// on 1, 3, 5 and 15 minute candles, on older and newer prices alike.
function followAction(bars, sameDay) {
  const checks = votes(bars), found = priceAction(bars), trades = [], n = bars.length - 1;
  const seconds = Math.min(...bars.slice(-20).map((b, i, w) => i ? b.time - w[i - 1].time : Infinity));
  for (const { at, name, side, sl: swing } of found.events) {
    if ((name !== 'break' && name !== 'turn') || !((bars[at].close - swing) * side > 0)) continue;
    const sl = sameDay ? nearStop(bars, at, side, swing) : swing;
    const trade = { from: side > 0 ? 'last swing high' : 'last swing low', kind: side > 0 ? 'long' : 'short', at, since: at, entry: bars[at].close, sl, agree: checks[at] ? checks[at].filter(v => v === side).length : 0 };
    const end = judge(bars, at, trade, sameDay);
    if (end.result !== 'none') trades.push({ ...trade, ...end, against: sameDay && openingRange(bars.slice(Math.max(0, at - 400), at + 1), seconds)?.side === -side });
  }
  const t = trades.at(-1), { levels } = found, stop = s => levels[s] && (bars[n].close - levels.sl(s)) * s > 0 ? sameDay ? nearStop(bars, n, s, levels.sl(s), levels[s].p) : levels.sl(s) : null;
  if (t && agreed(t) && n - t.at < 10 && (t.result === 'open' || t.end > n)) return { trades, hold: null, open: t };
  return { trades, open: null, hold: { kind: 'swing', at: n, top: levels[1]?.p ?? null, bottom: levels[-1]?.p ?? null, stops: { 1: stop(1), '-1': stop(-1) } } };
}

// An edge is a line through a point: { i, p, slope }. A close beyond it ends the pattern.
const edgeAt = (e, i) => e.p + e.slope * (i - e.i);
// How a finished pattern went: 'won' at its target, 'lost' at its stop loss, without a plan, or when TIME candles were not enough.
const TIME = 40;
function settle(x, plan, from, b, i) {
  const stop = !plan || (plan.side > 0 ? b.low <= plan.sl : b.high >= plan.sl), win = plan && (plan.side > 0 ? b.high >= plan.tp : b.low <= plan.tp);
  if (stop || win || i - from >= TIME) { x.end = i; x.result = !stop && win ? 'won' : 'lost'; }
}
const FAMILIES = { tops: findTops, cup: (t, size, bars) => findCup(t, size, true, bars) ?? findCup(t, size, false, bars), triangle: findTriangle, flag: findFlag };
function steps(turns, least) { // turning points without the moves smaller than least
  const out = [];
  for (const t of turns) {
    const last = out.at(-1);
    if (!last || last.s !== t.s && Math.abs(t.p - last.p) >= least) out.push(t);
    else if (last.s === t.s && (t.p - last.p) * t.s > 0) out[out.length - 1] = t;
  }
  return out;
}
function findTops(turns, size) {
  const [e, d, c, b, a] = turns.slice(-5).reverse(); // e is the newest
  if (!c) return null;
  const s = e.s, flat = p => ({ i: e.i, p, slope: 0 }), near = (x, y, k) => Math.abs(x.p - y.p) <= size * k, tops = s > 0;
  const up = x => x.p * s; // so tops and bottoms read the same
  if (a && up(c) - Math.max(up(a), up(e)) > size * .7 && near(a, e, 1.2) && near(b, d, 1.2) && up(a) - Math.max(up(b), up(d)) > size)
    return { name: tops ? 'Head and shoulders' : 'Inverted head and shoulders', side: -s, points: [a, b, c, d, e], edge: { [s]: flat(c.p), [-s]: flat((b.p + d.p) / 2) } };
  if (a && near(a, c, .5) && near(c, e, .5) && near(a, e, .5) && e.i - a.i >= 16 && Math.min(up(a), up(c), up(e)) - Math.max(up(b), up(d)) >= size * 2)
    return { name: tops ? 'Triple top' : 'Triple bottom', side: -s, points: [a, b, c, d, e], edge: { [s]: flat(s * Math.max(up(a), up(c), up(e))), [-s]: flat(s * Math.min(up(b), up(d))) } };
  if (b && near(c, e, .5) && near(b, d, .5) && e.i - b.i >= 10 && Math.min(up(c), up(e)) - Math.max(up(b), up(d)) >= size * 2)
    return { name: 'Rectangle', side: 0, either: true, points: [b, c, d, e], edge: { [s]: flat(s * Math.max(up(c), up(e))), [-s]: flat(s * Math.min(up(b), up(d))) } };
  // the second top or bottom is often a little beyond or short of the first, that still counts when the pattern is clearly taller than the difference
  if (near(c, e, 1.75) && Math.abs(c.p - e.p) <= Math.abs((up(e) > up(c) ? e.p : c.p) - d.p) * .4 && e.i - c.i >= 8 && Math.min(up(c), up(e)) - up(d) >= size * 2)
    return { name: tops ? 'Double top (M)' : 'Double bottom (W)', side: -s, points: [c, d, e], edge: { [s]: flat(s * Math.max(up(c), up(e))), [-s]: flat(d.p) } };
  return null;
}
function findTriangle(turns, size) {
  const [e, d, c, b] = turns.slice(-4).reverse();
  if (!b) return null;
  const tops = e.s > 0;
  const [h1, h2, l1, l2] = tops ? [c, e, b, d] : [b, d, c, e], rise = h2.p - h1.p, lift = l2.p - l1.p, small = size * .5;
  const line = (x, y) => ({ i: x.i, p: x.p, slope: (y.p - x.p) / (y.i - x.i) });
  if (e.i - b.i >= 10 && h1.p - l1.p >= size * 1.5 && rise > small && lift < -small)
    return { name: 'Widening triangle', side: 0, either: true, points: [b, c, d, e], edge: { 1: line(h1, h2), '-1': line(l1, l2) } };
  if (e.i - b.i < 10 || h1.p - l1.p < size * 2.5 || lift - rise < size * .8) return null; // must get narrower
  const before = turns.slice(-6, -4).map(t => t.p); // empty right at the start, then neither fell nor rose
  const fell = Math.max(...before) > Math.max(h1.p, h2.p) + size, rose = Math.min(...before) < Math.min(l1.p, l2.p) - size;
  const [name, side] = Math.abs(rise) <= small ? ['Ascending triangle', 1] : Math.abs(lift) <= small ? ['Descending triangle', -1]
    : rise < 0 && lift > 0 ? ['Symmetrical triangle', 0] : rise > 0 ? [fell ? 'Bearish wedge' : 'Rising wedge', -1] : [rose ? 'Bullish wedge' : 'Falling wedge', 1]; // the same wedge, resting inside a move or ending one
  return { name, side, either: true, points: [b, c, d, e], edge: { 1: line(h1, h2), '-1': line(l1, l2) } };
}

// Rounded bottom: price returns slowly to an old top. With a small dip after it, it is a cup and handle. Tops are the same upside down.
function findCup(turns, size, handle, bars) {
  if (turns.length < 3) return null;
  const e = turns.at(-1), d = handle ? turns.at(-2) : e, s = d.s, up = x => x.p * s; // e: the handle's end, d: the right rim
  const from = turns.findLastIndex(t => t.s === s && d.i - t.i >= 20 && Math.abs(t.p - d.p) <= size), rim = turns[from];
  if (!rim || d.i - rim.i > 150) return null;
  const between = turns.slice(from + 1, handle ? -2 : -1), low = between.reduce((m, t) => up(t) < up(m) ? t : m, between[0]);
  if (!low || between.some(t => up(t) > Math.max(up(rim), up(d)))) return null;
  const depth = Math.min(up(rim), up(d)) - up(low), part = (low.i - rim.i) / (d.i - rim.i), dip = (up(d) - up(e)) / depth;
  if (depth < size * 4 || part < .25 || part > .75) return null; // the bottom has to be near the middle
  if (handle ? dip < .1 || dip > .5 || e.i - d.i > (d.i - rim.i) / 2 : between.length < 3 || d.i - rim.i < 30) return null;
  // round: price spends most of the time in the far half. A straight drop and rise would spend 50% there
  if (bars && bars.slice(rim.i, d.i + 1).filter(b => b.close * s < up(low) + depth / 2).length < (d.i - rim.i) * .6) return null;
  const flat = p => ({ i: e.i, p, slope: 0 });
  return { name: handle ? (s > 0 ? 'Cup and handle' : 'Inverted cup and handle') : s > 0 ? 'Rounded bottom' : 'Rounded top', side: s, points: handle ? [rim, low, d, e] : [rim, low, d], edge: { [s]: flat(s * Math.max(up(rim), up(d))), [-s]: flat(low.p + (d.p - low.p) / 2) } };
}

// Flag: a fast move, then a short, narrow rest that drifts sideways or a little back. When the rest gets narrower it is a pennant.
function findFlag(bars, i, size) {
  for (const s of [1, -1]) for (let n = 5; n <= 15 && i - n >= 12; n++) {
    const m = i - n, tip = b => s > 0 ? b.high : -b.low, foot = b => s > 0 ? b.low : -b.high, pole = bars.slice(m - 10, m + 1), rest = bars.slice(m + 1, i + 1);
    let base = m; for (let j = m - 10; j < m; j++) if (foot(bars[j]) < foot(bars[base])) base = j;
    const height = tip(bars[m]) - foot(bars[base]), usual = usualBefore(bars, base) || size;
    if (height < usual * 5 || pole.some(b => tip(b) > tip(bars[m]))) continue;
    const middle = (n - 1) / 2, tilt = part => { const mean = rest.reduce((t, b) => t + b[part], 0) / n; return rest.reduce((t, b, j) => t + (j - middle) * (b[part] - mean), 0) / rest.reduce((t, b, j) => t + (j - middle) ** 2, 0); };
    const slope = tilt('close'), pennant = tilt('high') < -size * .05 && tilt('low') > size * .05;
    const line = (pickMax, part) => { const k = pennant ? tilt(part) : slope; return { i: m + 1, p: Math[pickMax](...rest.map((b, j) => b[part] - k * j)), slope: k }; }, edge = { 1: line('max', 'high'), '-1': line('min', 'low') };
    if (edge[1].p - edge[-1].p > height * .4 || slope * s > size * .05 || tip(bars[m]) - Math.min(...rest.map(foot)) > height * .5) continue;
    const point = (j, p) => ({ i: j, p });
    return { name: `${s > 0 ? 'Bullish' : 'Bearish'} ${pennant ? 'pennant' : 'flag'}`, side: s, from: m + 1, points: [point(base, foot(bars[base]) * s), point(m, tip(bars[m]) * s), point(i, bars[i].close)], edge };
  }
  return null;
}
// Entry, stop loss and target the way pattern sheets draw them: in at the broken line, out behind the last turn on the other
// side, target as far away as the pattern is high. null while it can still break either way.
function patternPlan(p, i) {
  const d = p.dir ?? p.side, at = p.done ?? i, prices = p.points.map(q => q.p);
  if (!d) return null;
  const entry = edgeAt(p.edge[d], at), sl = p.name.endsWith('shoulders') ? p.points.at(-1).p : edgeAt(p.edge[-d], at), tp = entry + d * (Math.max(...prices) - Math.min(...prices));
  return (entry - sl) * d > 0 ? { side: d, entry, sl, tp } : null;
}
// What backed a pattern's break: price also crossed a trend line, crossed a support or resistance level, or did it with a big candle.
// Only the lines known before that candle count.
function breakChecks(bars, p) {
  const i = p.done, d = p.dir, w = bars.slice(Math.max(0, i - 13), i + 1), size = w.reduce((s, b) => s + b.high - b.low, 0) / w.length;
  const crossed = (findLines(bars.slice(Math.max(0, i - 251), i))?.lines ?? []).filter(l => l.side === (d > 0 ? 'resistance' : 'support')
    && (bars[i].close - l.price - l.slope) * d > 0 && (bars[i - 3].close - l.price + l.slope * 2) * d <= 0); // price is the line's value one candle before the break
  return [crossed.some(l => l.shape !== 'level') && 'a trend line', crossed.some(l => l.shape === 'level') && (d > 0 ? 'resistance' : 'support'), Math.abs(bars[i].close - bars[i].open) >= size * .8 && 'a strong candle'].filter(Boolean);
}
// These shapes reached their target most often on older and on newer prices alike, and more often with two of the checks above.
// Their targets are also nearer, so this is a higher success rate, not proof of profit.
const STEADY = /^(Double|Triple|Rectangle)/;
// How often, in percent, on 1,970 of them from the six test markets, 5 minute to 1 hour candles. All other patterns: 24.
const strongRate = name => name.startsWith('Double top') ? 52 : name.startsWith('Triple') ? 53 : name.startsWith('Double') ? 46 : 45;
const isStrong = p => STEADY.test(p.name) && p.checks?.length >= 2;
// The trade of a strong pattern, apart from the normal signals: in at the next candle's open, stop loss behind the pattern,
// T1 one pattern height past the broken line, T2 two heights. Half is closed at T1, then the stop of the rest moves to the entry.
// Index trades within the day get the near stop loss, with T1 and T2 at 1 and 2 times the risk.
// Without T1 within TIME candles it is closed. fixed: keep the given entry (a paper trade).
// result: 'open' | 'sl' | 't2' | 'even' (T1, then back to the entry) | 'time' | 'day end' | 'none'; hit: the candle that reached T1; r: profit in units of risk.
function patternTrade(bars, p, sameDay) {
  if (!p.plan) return null;
  const { side, entry, sl, tp } = p.plan, trade = { name: p.name, kind: side > 0 ? 'long' : 'short', at: p.done, entry: bars[p.done].close, sl, t1: tp, t2: tp + (tp - entry) };
  if (sameDay) {
    trade.sl = nearStop(bars, p.done, side, sl);
    [trade.t1, trade.t2] = [1, 2].map(n => trade.entry + n * (trade.entry - trade.sl));
  }
  return { ...trade, ...judgeTwo(bars, p.done, trade, sameDay) };
}
function judgeTwo(bars, i, { kind, sl, t1, t2, entry: given, fixed }, sameDay) {
  const side = kind === 'long' ? 1 : -1, day = b => new Date(b.time * 1000).toDateString(), first = bars[i + 1];
  const entry = first && !fixed ? first.open : given, risk = (entry - sl) * side, gain = price => (price - entry) * side / risk;
  if (risk <= 0 || (t1 - entry) * side <= 0 || (first && sameDay && day(first) !== day(bars[i]))) return { entry, result: 'none', end: i };
  let hit;
  const over = (result, price, end) => ({ entry, result, hit, end, r: hit === undefined ? gain(price) : (gain(t1) + gain(price)) / 2 });
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j], stop = hit === undefined ? sl : entry, reached = price => side > 0 ? b.high >= price : b.low <= price;
    if (sameDay && day(b) !== day(bars[i])) return over('day end', bars[j - 1].close, j - 1);
    if (side > 0 ? b.low <= stop : b.high >= stop) return over(hit === undefined ? 'sl' : 'even', side > 0 ? Math.min(b.open, stop) : Math.max(b.open, stop), j); // a candle touching both counts as the stop
    if (hit === undefined && reached(t1)) hit = j;
    if (hit !== undefined && reached(t2)) return over('t2', t2, j);
    if (hit === undefined && j - i >= TIME) return over('time', b.close, j);
  }
  return { entry, result: 'open', hit, end: bars.length - 1 };
}
const REVERSAL = /shoulders|Double|Triple|Rounded|Rising wedge|Falling wedge/, CONTINUES = /flag|pennant|Ascending|Descending|Symmetrical|Bullish wedge|Bearish wedge|Cup|cup/;
const patternKind = name => REVERSAL.test(name) ? 'Reversal' : CONTINUES.test(name) ? 'Continuation' : '';
const usualBefore = (bars, i) => { const w = bars.slice(Math.max(0, i - 14), i); return w.length ? w.reduce((t, b) => t + b.high - b.low, 0) / w.length : 0; };

// The signs that count now, each with the way it usually points: the steps, the pattern, a recent stop hunt, and a zone price is in.
function actionSigns(a, i, close) {
  const hunt = a.sweeps.at(-1), p = a.pattern, zone = a.blocks.findLast(z => z.bottom <= close && close <= z.top);
  return [a.trend && { name: 'steps', side: a.trend }, p && (p.dir ?? p.side) && { name: 'pattern', side: p.dir ?? p.side },
    hunt && i - hunt.at <= 10 && { name: 'hunt', side: hunt.side }, zone && { name: 'zone', side: zone.side }].filter(Boolean);
}

// Self-check: open live.html#test and look at the console.
if (location.hash === '#test') {
  const shape = (...list) => { const t = list.map(([i, p], n) => ({ i, p, s: (n % 2 ? -1 : 1) * (list[0][1] > list[1][1] ? 1 : -1) })); return (findTops(t, 1) ?? FAMILIES.cup(t, 1) ?? findTriangle(t, 1))?.name; };
  const got = [shape([0, 110], [10, 105], [20, 110], [30, 105.8], [40, 110.2]), shape([0, 105], [10, 110], [20, 105.2], [30, 110.1]), shape([0, 104], [10, 106], [20, 102], [30, 108]),
    shape([0, 110], [6, 106], [12, 108], [20, 103], [28, 107], [34, 104.5], [40, 110]), shape([0, 110], [6, 106], [12, 108], [20, 103], [28, 107], [34, 104.5], [40, 110], [46, 108])].join();
  console.assert(got === 'Triple top,Rectangle,Widening triangle,Rounded bottom,Cup and handle', 'pattern shapes', got);
  const uneven = [shape([0, 107], [9, 110], [20, 105.5]), shape([0, 107], [9, 108], [20, 104])].join(); // lows of a W: a little uneven, too uneven
  console.assert(uneven === 'Double bottom (W),', 'uneven W', uneven);
  const top = patternPlan({ name: 'Double top', side: -1, points: [{ p: 110 }, { p: 100 }, { p: 110 }], edge: { 1: { i: 0, p: 110, slope: 0 }, '-1': { i: 0, p: 100, slope: 0 } } }, 5);
  const went = (...list) => { const x = {}; list.forEach(([high, low], n) => x.end || settle(x, top, 0, { high, low }, n + 1)); return x.result; };
  console.assert(went([99, 95], [96, 89]) === 'won' && went([111, 99], [96, 89]) === 'lost' && went(...Array(40).fill([99, 95])) === 'lost' && !went([99, 95]), 'pattern result');
  const quiet = [...Array(60)].map((_, i) => ({ time: i, open: 100, high: 101 + (i % 10 === 5 ? 1 : 0), low: 99, close: 100 })), jump = [...quiet, { time: 60, open: 100, high: 105, low: 100, close: 104.5 }];
  const backed = breakChecks(jump, { done: 60, dir: 1 }), weak = breakChecks([...quiet, quiet[0]], { done: 60, dir: 1 });
  console.assert(backed.includes('resistance') && backed.includes('a strong candle') && !weak.length, 'what backed a break', backed, weak);
  console.assert(isStrong({ name: 'Double top (M)', checks: backed }) && !isStrong({ name: 'Bullish flag', checks: backed }) && !isStrong({ name: 'Double top (M)', checks: ['a trend line'] }), 'strong pattern');
  const two = (...list) => { const x = judgeTwo([[100, 100], ...list].map(([high, low], n) => ({ time: n, open: 100, high, low, close: low })), 0, { kind: 'long', entry: 100, sl: 90, t1: 110, t2: 120 }, false); return `${x.result} ${x.r}`; };
  const twos = [two([111, 99], [121, 105]), two([111, 101], [112, 99]), two([101, 89]), two([111, 89]), two([121, 100]), two([105, 99]), two(...Array(40).fill([105, 99]))].join();
  console.assert(twos === 't2 1.5,even 0.5,sl -1,sl -1,t2 1.5,open undefined,time -0.1', 'two targets', twos);
  const flat = Array(14).fill({ high: 102, low: 100, close: 100 });
  console.assert(nearStop(flat, 13, 1, 80) === 97 && nearStop(flat, 13, 1, 99) === 99 && nearStop(flat, 13, -1, 130) === 103, 'near stop loss');
  console.assert(top.entry === 100 && top.sl === 110 && top.tp === 90, 'pattern plan', top);
  const bar = (m, close = m) => ({ time: 0, open: m, high: Math.max(m, close) + 1, low: Math.min(m, close) - 1, close }), wave = i => 100 + i * .2 + 6 * Math.sin(i * Math.PI / 10);
  const bars = [...Array(116)].map((_, i) => bar(wave(i))), before = followAction(bars, false);
  const edges = findLines(bars).lines.filter(l => l.shape === 'channel');
  console.assert(edges.length === 2 && edges.every(l => l.hits.length > 1 && l.hits.every(n => Math.abs((l.side === 'support' ? bars[n].low : bars[n].high) - l.price - l.slope * (n - 115)) < .6)), 'candles touch both channel lines', edges);
  const { top: high, bottom, stops } = before.hold ?? {}, after = close => followAction([...bars, bar(wave(116), close)], false).trades.findLast(t => t.at === 116);
  console.assert(after(high + 1)?.kind === 'long' && Math.abs(after(high + 1).sl - stops[1]) < .1 && !after(high - .1), 'long only past the last swing high', high, stops);
  console.assert(after(bottom - 1)?.kind === 'short' && after(bottom - 1).sl > bottom, 'short below the last swing low', bottom, stops);
}
