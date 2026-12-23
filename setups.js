// Setups where price leaves a level fast and often comes back to it, from the "Institutional Price Action" sheet: the QM kinds,
// 2R/2S, Ruler, V Twin, MPL, Double SSR, Flag A and B, Can-Can. wayBack names how price returns: Fakeout, 3 Drive, Compression.
// Known as soon as price has left the level (at), so before it comes back (hit). The entry is the first candle that turns
// away from the level again (turned). Heights are flipped for s = -1, so everything below reads as a sell from above.
function watchSetups(list, turns, bars, i, size) {
  const b = bars[i];
  for (const z of list) { // follow the levels already known
    if (z.turned && !z.end) settle(z, { side: z.side, sl: z.sl, tp: z.level * 3 - z.sl * 2 }, z.turned, b, i);
    if (z.over) continue;
    const s = -z.side, tip = s > 0 ? b.high : -b.low;
    if (z.hit === undefined) {
      if (tip >= z.level * s) z.hit = i;
      else if (i - z.at > 200) { z.over = i; continue; }
      z.way = wayBack(z, turns, size);
    }
    if (z.hit === undefined) continue;
    if (tip >= z.sl * s) z.over = i;
    else if ((b.close - z.level) * s < 0 && (b.close - b.open) * s < 0) { z.turned = i; z.over = i; }
    else if (i - z.hit >= 5) z.over = i;
  }
  for (const s of [1, -1]) {
    const T = turns.slice(-16), up = x => x.p * s, close = b.close * s, was = bars[i - 1].close * s, near = (x, y) => Math.abs(x - y) <= size * .7;
    const add = (name, level, stop, points, flip) => {
      if (stop - level < size * .3 || stop - level > size * 8 || level - close < size * .8) return;
      if (list.some(z => !z.over && z.hit === undefined && z.side === -s && z.name === name && Math.abs(z.level * s - level) < size * .3)) return;
      list.push({ name, side: -s, at: i, level: level * s, sl: (stop + size * .1) * s, points, flip });
    };
    let k = -1; // the highest top of the last 80 candles
    T.forEach((x, n) => { if (x.s === s && n >= 2 && i - x.i <= 80 && (k < 0 || up(x) >= up(T[k]))) k = n; });
    if (k < 2) continue;
    const head = T[k], low = T[k - 1], left = T[k - 2], low0 = T[k - 3], top0 = T[k - 4];
    if (close < up(low) && bars.slice(head.i + 1, i).every(x => x.close * s >= up(low)) && up(head) - up(left) > size * .3 && up(left) - up(low) > size && low0) {
      const same = x => x && Math.abs(up(x) - up(left)) <= size * .8, points = [low0, left, low, head];
      if (same(top0) && up(head) - Math.max(up(left), up(top0)) <= size * 1.5) add(same(T[k - 6]) ? 'Ruler' : '2R/2S fakeout', Math.max(up(left), up(top0)), up(head), [top0, ...points]); // two or three equal tops, then a poke above them
      else if (up(low0) > up(low)) add('Ignored QM', up(low0), up(head), points); // a setup to buy at low0 that failed
      else if (up(low0) < up(low)) {
        if (top0 && up(top0) > up(head)) add('Continuation QM', up(left), up(head), points); // inside a move that was already going this way
        else if (list.some(z => z.side === -s && z.name.startsWith('QM') && z.turned && i - z.turned <= 60 && up(left) < z.level * s)) add('QM re-entry', up(left), up(head), points);
        else add(bars.slice(low.i, i).every(x => x.close * s <= up(left)) ? 'QM shadow' : 'QM', up(left), up(head), points); // shadow: only wicks went above the left top
      }
    }
    for (let a = k - 2; a >= 0 && a >= k - 8; a -= 2) { // an old top that was broken, held from above, then lost again
      const top = up(T[a]), base = T[a + 1], rest = T.slice(a + 2);
      if (!(close < up(base) && was >= up(base)) || top > up(head) - size) continue;
      const held = rest.filter(x => x.s !== s && x.i > T[a + 2].i && near(up(x), top)), under = rest.filter(x => x.s === s && x.i > head.i && near(up(x), top));
      if (!held.length || rest.some(x => x.s !== s && up(x) < top - size * 1.5 && x.i < head.i)) continue;
      add(under.length >= 2 ? 'MPL' : held.length < 3 ? 'V Twin' : 'Double SSR', top, up(head), [T[a], base, head, ...under].sort((x, y) => x.i - y.i), true);
      break;
    }
    const [f1, dip, f2] = T.slice(k + 1).filter(x => x.i < i).slice(-4).filter((x, n, l) => n >= l.findIndex(q => q.s === s)).slice(0, 3), dips = T.slice(k + 1).filter(x => x.s !== s && f1 && x.i < f1.i);
    if (f2 && dips.length && near(up(f1), up(f2)) && up(head) - Math.max(up(f1), up(f2)) > size) { // a small rest below the head, then price breaks the last low
      const floor = Math.min(...dips.map(up)), before = T.slice(0, k).filter(x => x.s === s && Math.abs(up(x) - up(f1)) <= size);
      if (close < floor && was >= floor && up(dip) > floor - size * .5) add(before.length >= 2 ? 'Flag A + Flag B' : 'Flag B', up(dip), Math.max(up(f1), up(f2)), [head, f1, dip, f2]);
    }
    const tops = T.filter(x => x.s === s && Math.abs(head.i - x.i) <= 30 && near(up(x), up(head))); // three tight tops, then a clear drop
    if (tops.length >= 3) {
      const floor = Math.min(...T.filter(x => x.s !== s && x.i > tops[0].i && x.i < tops.at(-1).i).map(up));
      if (up(head) - floor <= size * 2.5 && floor - close > size * 1.5 && floor - was <= size * 1.5) add(head === tops.at(-1) && up(head) - Math.max(...tops.slice(0, -1).map(up)) >= size * .25 ? 'Can-Can + fakeout' : 'Can-Can', floor, up(head), T.filter(x => x.i >= tops[0].i && x.i <= tops.at(-1).i));
    }
  }
}
// How price comes back to the level, read from its turning points since it left. '' when nothing special.
function wayBack(z, turns, size) {
  const s = -z.side, up = x => x.p * s, back = turns.filter(x => x.i > z.at - 3), tops = back.filter(x => x.s === s), dips = back.filter(x => x.s !== s), [d1, d2] = dips.slice(-2);
  const equal = tops.slice(1).some((x, n) => Math.abs(x.p - tops[n].p) <= size * .5 && z.level * s - up(x) > size * .7); // two equal tops under the level
  if (equal && d2 && up(d2) - up(d1) < -size * .2) return z.flip ? 'Fakeout V3 (diamond SSR)' : 'Fakeout V3 (diamond)'; // and its last dip is lower
  const low = dips.reduce((m, x) => !m || up(x) < up(m) ? x : m, null), climb = low ? back.filter(x => x.i >= low.i) : [], T = climb.filter(x => x.s === s), D = climb.filter(x => x.s !== s);
  const rising = (l, least) => l.slice(1).every((x, n) => up(x) - up(l[n]) > least);
  const [a, b, c] = T.slice(-3).map(up), pulls = D.slice(1).map((x, n) => up(T[n]) - up(x)); // three pushes of about the same size, each with a real step back
  if (T.length === 3 && b - a > size * .3 && c - b > size * .3 && (c - b) / (b - a) > .4 && (c - b) / (b - a) < 2.5 && Math.min(...pulls) >= size * 1.2) return '3 Drive';
  if (T.length >= 3 && D.length >= 3 && rising(T, 0) && rising(D, 0)) { // squeezing up in small, overlapping steps
    const p = D[0], q = D.at(-1), straight = D.every(x => Math.abs(up(x) - up(p) - (up(q) - up(p)) * (x.i - p.i) / (q.i - p.i)) <= size * .4);
    return straight ? 'Compression liquidity' : 'Compression'; // stops gather under a straight line of lows
  }
  if (equal) return z.flip ? 'Fakeout V2 (SR flip)' : 'Fakeout V1';
  return z.name === 'QM' ? tops.length >= 2 ? 'late retest' : 'quick retest' : '';
}
const setupName = z => !z.way ? z.name : / retest$/.test(z.way) ? `${z.name} ${z.way}` : `${z.name}, ${z.way}`;
// The ones to show, most important first: price is at the level or turned from it in the last 10 candles, then the nearest still waited for.
function setupsNow(list, i, close, size) {
  const now = list.filter(z => z.hit !== undefined && (!z.over || z.turned && i - z.turned <= 10)).reverse();
  const wait = list.filter(z => z.hit === undefined && !z.over && Math.abs(z.level - close) <= size * 8).sort((x, y) => Math.abs(x.level - close) - Math.abs(y.level - close));
  return [...now, ...wait].filter((z, n, all) => !all.slice(0, n).some(q => q.side === z.side && Math.abs(q.level - z.level) <= size * .7)).slice(0, 3);
}

// Self-check: open live.html#test and look at the console.
if (location.hash === '#test') addEventListener('load', () => { // action.js loads after this file
  const path = [108, 100, 104, 98, 110, 105, 120, 111, 118, 100, 103, 99, 112, 100], prices = path.slice(1).flatMap((p, n) => [...Array(8)].map((_, j) => path[n] + (p - path[n]) * (j + 1) / 8));
  const bars = prices.map((p, n) => { const o = prices[n - 1] ?? path[0]; return { time: n * 300, open: o, close: p, high: Math.max(o, p) + .2, low: Math.min(o, p) - .2 }; });
  const z = priceAction(bars).setups.find(q => q.name === 'V Twin');
  console.assert(z && z.side === -1 && Math.abs(z.level - 110.2) < .5 && z.hit - z.at > 5 && z.turned > z.hit - 1, 'V Twin seen before price is back', z);
});
