// Setups where price leaves a level fast and often comes back to it: V Twin, MPL, Ignored QM, Can-Can and Fakeout V3.
// Of the 20 or so on the "Institutional Price Action" sheet these were common and lost least on past prices.
// Known as soon as price has left the level (at), so before it comes back (hit). The entry is the first candle that turns
// away from the level again (turned). Heights are flipped for s = -1, so everything below reads as a sell from above.
function watchSetups(list, turns, bars, i, size) {
  const b = bars[i];
  for (const z of list) { // follow the levels already known
    if (z.over) continue;
    const s = -z.side, tip = s > 0 ? b.high : -b.low;
    if (z.hit === undefined) {
      if (tip >= z.level * s) { z.hit = i; z.v3 = isV3(z, turns, size); }
      else if (i - z.at > 200) { z.over = i; continue; }
      else z.v3 = isV3(z, turns, size);
    }
    if (z.hit === undefined) continue;
    if (tip >= z.sl * s) z.over = i;
    else if ((b.close - z.level) * s < 0 && (b.close - b.open) * s < 0) { z.turned = i; z.over = i; }
    else if (i - z.hit >= 5) z.over = i;
  }
  for (const s of [1, -1]) {
    const T = turns.slice(-16), up = x => x.p * s, close = b.close * s, was = bars[i - 1].close * s, near = (x, y) => Math.abs(x - y) <= size * .7;
    const add = (name, level, stop, points) => {
      if (stop - level < size * .3 || level - close < size * .8) return;
      if (list.some(z => !z.over && z.hit === undefined && z.side === -s && z.name === name && Math.abs(z.level * s - level) < size * .3)) return;
      list.push({ name, side: -s, at: i, level: level * s, sl: (stop + size * .1) * s, points });
    };
    let k = -1; // the highest top of the last 80 candles
    T.forEach((x, n) => { if (x.s === s && n >= 2 && i - x.i <= 80 && (k < 0 || up(x) >= up(T[k]))) k = n; });
    if (k < 2) continue;
    const head = T[k], low = T[k - 1], left = T[k - 2], low0 = T[k - 3], top0 = T[k - 4];
    if (close < up(low) && bars.slice(head.i + 1, i).every(x => x.close * s >= up(low)) && up(head) - up(left) > size * .3 && up(left) - up(low) > size && low0) {
      if (up(low0) > up(low)) add('Ignored QM', up(low0), up(head), [low0, left, low, head]); // a setup to buy at low0 that failed
      else if (up(low0) < up(low) && !(top0 && up(top0) > up(head)) && !(top0 && Math.abs(up(top0) - up(left)) <= size * .5 && up(head) - Math.max(up(left), up(top0)) <= size * 1.5)) add('QM', up(left), up(head), [low0, left, low, head]);
    }
    for (let a = k - 2; a >= 0 && a >= k - 8; a -= 2) { // an old top that was broken, held from above, then lost again
      const top = up(T[a]), base = T[a + 1], rest = T.slice(a + 2);
      if (!(close < up(base) && was >= up(base)) || top > up(head) - size) continue;
      const held = rest.filter(x => x.s !== s && x.i > T[a + 2].i && near(up(x), top)), under = rest.filter(x => x.s === s && x.i > head.i && near(up(x), top));
      if (!held.length || rest.some(x => x.s !== s && up(x) < top - size * 1.5 && x.i < head.i)) continue;
      if (under.length >= 2 || held.length < 3) add(under.length >= 2 ? 'MPL' : 'V Twin', top, up(head), [T[a], base, head, ...under].sort((x, y) => x.i - y.i));
      break;
    }
    const tops = T.filter(x => x.s === s && Math.abs(head.i - x.i) <= 30 && near(up(x), up(head))); // three tight tops, then a clear drop
    if (tops.length >= 3) {
      const floor = Math.min(...T.filter(x => x.s !== s && x.i > tops[0].i && x.i < tops.at(-1).i).map(up));
      if (up(head) - floor <= size * 2.5 && floor - close > size * 1.5 && floor - was <= size * 1.5) add('Can-Can', floor, up(head), T.filter(x => x.i >= tops[0].i && x.i <= tops.at(-1).i));
    }
  }
}
// Fakeout V3: on the way back price makes two equal tops under the level, and its last dip is lower than the one before.
function isV3(z, turns, size) {
  const s = -z.side, back = turns.filter(x => x.i > z.at - 3), tops = back.filter(x => x.s === s), dips = back.filter(x => x.s !== s).slice(-2);
  return dips.length === 2 && (dips[1].p - dips[0].p) * s < -size * .2 && tops.slice(1).some((x, n) => Math.abs(x.p - tops[n].p) <= size * .5 && (z.level - x.p) * s > size * .7);
}
const setupName = z => z.v3 ? 'Fakeout V3' : z.name;
// The one to show: price is at the level or turned from it in the last 10 candles, else the nearest one still waited for.
function setupNow(list, i, close, size) {
  const known = list.filter(z => z.v3 || z.name !== 'QM'); // a plain QM lost too much
  return known.findLast(z => z.hit !== undefined && (!z.over || z.turned && i - z.turned <= 10))
    ?? known.filter(z => z.hit === undefined && !z.over && Math.abs(z.level - close) <= size * 8).sort((x, y) => Math.abs(x.level - close) - Math.abs(y.level - close))[0] ?? null;
}

// Self-check: open live.html#test and look at the console.
if (location.hash === '#test') addEventListener('load', () => { // action.js loads after this file
  const path = [108, 100, 104, 98, 110, 105, 120, 111, 118, 100, 103, 99, 112, 100], prices = path.slice(1).flatMap((p, n) => [...Array(8)].map((_, j) => path[n] + (p - path[n]) * (j + 1) / 8));
  const bars = prices.map((p, n) => { const o = prices[n - 1] ?? path[0]; return { time: n * 300, open: o, close: p, high: Math.max(o, p) + .2, low: Math.min(o, p) - .2 }; });
  const z = priceAction(bars).setups.find(q => q.name === 'V Twin');
  console.assert(z && z.side === -1 && Math.abs(z.level - 110.2) < .5 && z.hit - z.at > 5 && z.turned > z.hit - 1, 'V Twin seen before price is back', z);
});
