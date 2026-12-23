// More price action signs. Like action.js, each one is read from finished candles only.
// Bars are finished candles, oldest first; size is the usual height of a candle.
const usualSize = (bars, i) => { const w = bars.slice(Math.max(0, i - 13), i + 1); return w.reduce((s, b) => s + b.high - b.low, 0) / w.length; };
const dayNumber = (time, utc) => Math.floor((time + (utc ? 0 : 19800)) / 86400); // Bitcoin's day starts at midnight UTC, the others' in India

// The last full day before `time`. days: 1 day candles.
const dayBefore = (days, time, utc) => days.findLast(d => dayNumber(d.time, utc) < dayNumber(time, utc)) ?? null;

// High and low of 9:15 to 9:30 on the day of the last candle, and the first close outside. null before 9:30.
function openingRange(bars, seconds) {
  const clock = b => (b.time + 19800) % 86400, last = bars.at(-1), today = dayNumber(last.time);
  if (seconds > 900 || clock(last) + seconds < 34200) return null;
  let from = bars.length - 1;
  while (from > 0 && dayNumber(bars[from - 1].time) === today) from--;
  if (clock(bars[from]) !== 33300) return null; // the first candle of the day is missing
  let until = from;
  while (bars[until + 1] && clock(bars[until + 1]) < 34200) until++;
  const first = bars.slice(from, until + 1), top = Math.max(...first.map(b => b.high)), bottom = Math.min(...first.map(b => b.low));
  const at = bars.findIndex((b, i) => i > until && (b.close > top || b.close < bottom));
  return { top, bottom, from, until, at: at < 0 ? null : at, side: at < 0 ? 0 : bars[at].close > top ? 1 : -1 };
}

// After a break, price comes back to the level within 20 candles and closes away from it again. sl: just past that dip.
function retest(bars, { at, price, side }) {
  let far = null;
  for (let i = at + 1; i < bars.length && i <= at + 20; i++) {
    const b = bars[i], size = usualSize(bars, i), dip = side > 0 ? b.low : b.high;
    if ((b.close - price) * side < -size * .25) return null; // it fell back through
    if ((dip - price) * side <= size * .15) far = far === null ? dip : side > 0 ? Math.min(far, dip) : Math.max(far, dip);
    if (far !== null && (b.close - price) * side > size * .2 && (b.close - b.open) * side > 0) return { at: i, price, side, sl: far - side * size * .1 };
  }
  return null;
}

// A candle that turned price away from a level: a long wick, or a body that swallows the one before it.
// levels: [{ price, name }]. Without a level near it, the same candle means little, so it is left out.
function candleSign(bars, i, levels) {
  const b = bars[i], a = bars[i - 1], size = usualSize(bars, i), body = Math.abs(b.close - b.open), whole = b.high - b.low;
  if (!a || whole < size * .8) return null;
  for (const side of [1, -1]) {
    const tip = side > 0 ? Math.min(a.low, b.low) : Math.max(a.high, b.high), wick = side > 0 ? Math.min(b.open, b.close) - b.low : b.high - Math.max(b.open, b.close);
    const swallows = (b.close - b.open) * side > 0 && (a.close - a.open) * side < 0 && (b.close - a.open) * side > 0 && (b.open - a.close) * side <= size * .05 && body > size * .6;
    const name = swallows ? 'Engulfing candle' : wick > whole * .6 && wick > body * 2 ? 'Long wick' : '';
    const level = name && levels.find(l => Math.abs(l.price - tip) <= size * .3 && (b.close - l.price) * side > 0);
    if (level) return { name, side, at: i, price: level.price, level: level.name };
  }
  return null;
}

// Where price sits in the last big move, from the turning points: 0 at its low, 1 at its high. null outside it.
function placeInMove(turns, close) {
  const p = turns.slice(-4).map(t => t.p), top = Math.max(...p), bottom = Math.min(...p), part = (close - bottom) / (top - bottom);
  return p.length === 4 && part >= 0 && part <= 1 ? { top, bottom, part } : null;
}

// Volume of candle i against the 20 before it: 1 is normal. null when the volumes are not known.
function volumeRatio(bars, i) {
  const before = bars.slice(Math.max(0, i - 20), i).map(b => b.volume).filter(v => v > 0);
  return before.length >= 15 && bars[i].volume > 0 ? bars[i].volume / (before.reduce((s, v) => s + v, 0) / before.length) : null;
}

// Self-check: open live.html#test and look at the console.
if (location.hash === '#test') {
  const open = 1798070400 - 19800 + 33300, bar = (n, o, h, l, c, volume = 10) => ({ time: open + n * 300, open: o, high: h, low: l, close: c, volume });
  const day = [bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12), bar(2, 12, 12.5, 11, 12), bar(3, 12, 13, 11, 12.5), bar(4, 12.5, 15, 12, 14)], r = openingRange(day, 300);
  console.assert(r.top === 13 && r.bottom === 9 && r.at === 4 && r.side === 1 && !openingRange(day.slice(0, 2), 300) && openingRange(day.slice(0, 4), 300).side === 0, 'first 15 minutes', r);
  console.assert(dayBefore([{ time: open - 86400 }, { time: open }], open + 900).time === open - 86400, 'yesterday is the day before, not today');
  const up = [bar(0, 10, 11, 9.5, 10.5), bar(1, 10.5, 13, 10.4, 12.8), bar(2, 12.8, 12.9, 11.1, 11.6), bar(3, 11.5, 12.8, 11.4, 12.7)];
  console.assert(retest(up, { at: 1, price: 11, side: 1 })?.at === 3 && !retest(up.slice(0, 3), { at: 1, price: 11, side: 1 }), 'retest', retest(up, { at: 1, price: 11, side: 1 }));
  const wick = [bar(0, 10, 11, 9.8, 10), bar(1, 10, 10.4, 8, 10.3)];
  console.assert(candleSign(wick, 1, [{ price: 8.1 }])?.side === 1 && !candleSign(wick, 1, [{ price: 6 }]), 'long wick only at a level');
  console.assert(volumeRatio([...Array(20)].map((_, i) => bar(i, 1, 2, 0, 1)).concat(bar(20, 1, 2, 0, 1, 25)), 20) === 2.5, 'volume');
}
