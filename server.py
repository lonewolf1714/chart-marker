"""Serves the live chart on this computer only, and fetches index prices the browser cannot fetch itself."""
import datetime
import gzip
import html
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8793
SYMBOLS = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK", "SENSEX": "^BSESN", "CRUDE": "CL=F"}
RANGES = {"1m": "5d", "3m": "5d", "5m": "5d", "15m": "1mo", "1h": "3mo", "1d": "1y"}
SECONDS = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "1h": 3600, "1d": 86400}

FEEDS = {
    "Economic Times": "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
    "Mint": "https://www.livemint.com/rss/markets",
    "BusinessLine": "https://www.thehindubusinessline.com/markets/feeder/default.rss",
    "Cointelegraph": "https://cointelegraph.com/rss/tag/bitcoin",
    "OilPrice": "https://oilprice.com/rss/main",
    "Yahoo Finance": "https://feeds.finance.yahoo.com/rss/2.0/headline?s=CL=F&region=US&lang=en-US",
    "BBC World": "https://feeds.bbci.co.uk/news/world/rss.xml",
    "BBC Business": "https://feeds.bbci.co.uk/news/business/rss.xml",
}
INDIA = (["Economic Times", "Mint", "BusinessLine"], r"nifty(?! ?500)|sensex|(?<!US )(?<!global )stock market|\bindian? (stock|share|equit|market)|\bfiis?\b|\bfpis?\b|\brbi\b|d-street|dalal")
NEWS = {
    "BTC": (["Cointelegraph", "Economic Times"], r"bitcoin|\bbtc\b|crypto"),
    "NIFTY": INDIA,
    "SENSEX": INDIA,
    "BANKNIFTY": (INDIA[0], r"nifty bank|\bbank(s|ing)?\b|\blenders?\b|\bhdfc\b|\bicici\b|\bsbi\b|\bkotak\b|\brbi\b"),
    "CRUDE": (["OilPrice", "Yahoo Finance", "Economic Times"], r"\b(oil|crude|brent|wti|opec|petroleum|hormuz)\b"),
    "WORLD": (list(FEEDS), r"."),
}
NEWS_MAX_AGE = 2 * 86400
cache = {}  # feed name -> (time fetched, items), and "INR" -> (time fetched, rupees per dollar)


paused = {}  # part of Upstox -> when it may be asked again. Asking during a block makes the block longer.


def fetch(address, key=None):
    part = address.split("/")[4] if key else None  # "market-quote", "historical-candle" and "option" have their own limits
    if key and time.time() < paused.get(part, 0):
        raise OSError("Upstox asked to wait")
    request = urllib.request.Request(address, headers={"User-Agent": "Mozilla/5.0", "Accept": "*/*"})
    if key:
        request.add_unredirected_header("Authorization", f"Bearer {key}")  # never passed on to another site
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            return r.read(5_000_000)
    except urllib.error.HTTPError as e:
        if key and e.code == 429:
            wait = (e.headers or {}).get("Retry-After") or ""
            paused[part] = time.time() + (min(int(wait), 1800) if wait.isdecimal() else 10)
        raise


def feed(name):
    """Items of one news feed, asked for at most once every 5 minutes. None if it fails and nothing is saved."""
    saved = cache.get(name)
    if saved and time.time() - saved[0] < 300:
        return saved[1]
    try:
        items = []
        for item in ET.fromstring(fetch(FEEDS[name])).iter("item"):
            title = html.unescape((item.findtext("title") or "").strip())
            link = (item.findtext("link") or "").strip()
            if title and link.startswith("https://") and item.findtext("pubDate"):
                items.append({"title": title, "link": link, "source": name,
                              "time": parsedate_to_datetime(item.findtext("pubDate")).timestamp()})
    except (OSError, ValueError, TypeError, ET.ParseError):
        items = saved[1] if saved else None
    cache[name] = (time.time(), items)
    return items


def news(market):
    names, pattern = NEWS[market]
    with ThreadPoolExecutor() as pool:
        results = list(pool.map(feed, names))
    found = {}
    for item in (i for r in results if r for i in r):
        if re.search(pattern, item["title"], re.I) and item["time"] > time.time() - NEWS_MAX_AGE:
            found.setdefault(item["title"].lower(), item)
    return {"items": sorted(found.values(), key=lambda i: -i["time"])[:300],
            "failed": [n for n, r in zip(names, results) if r is None]}


def yahoo(symbol, tf, span):
    address = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?interval={'1m' if tf == '3m' else tf}&range={span}"  # Yahoo has no 3 minute candles, tidy() joins them
    return json.loads(fetch(address))["chart"]["result"][0]


def rupees_per_dollar():
    """Asked for every 3 hours, as each change makes the open chart reload. An old rate is better than none."""
    saved = cache.get("INR")
    if saved and time.time() - saved[0] < 3 * 3600:
        return saved[1]
    try:
        rate = float(yahoo("INR=X", "1d", "1d")["meta"]["regularMarketPrice"])
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        if not saved:
            raise
        rate = saved[1]
    cache["INR"] = (time.time(), rate)
    return rate


# ---- live prices from Upstox, used only when the user has put their own free read-only key in KEY_FILE ----
KEY_FILE = Path(__file__).parent / "upstox-key.txt"
UPSTOX = "https://api.upstox.com/v3"
CONTRACTS = "https://assets.upstox.com/market-quote/instruments/exchange/MCX.json.gz"
INDEX_KEYS = {"NIFTY": "NSE_INDEX|Nifty 50", "BANKNIFTY": "NSE_INDEX|Nifty Bank", "SENSEX": "BSE_INDEX|SENSEX"}
UPSTOX_TF = {"1m": ("minutes/1", 5), "3m": ("minutes/3", 7), "5m": ("minutes/5", 10), "15m": ("minutes/15", 28), "1h": ("hours/1", 85), "1d": ("days/1", 730)}  # candle, days of history
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
minutes = {}  # instrument: {start: [open, high, low, close]} of the last 1 minute candles
failed = {}  # (market, candle), or "all" for a refused key -> the key used, when to try again, what to tell the user


def session(market, now):
    """Today's opening and closing time. MCX crude closes at 11:30 pm, or 11:55 pm while the US is on winter time."""
    day = datetime.datetime.fromtimestamp(now, IST)
    at = lambda h, m: day.replace(hour=h, minute=m, second=0, microsecond=0).timestamp()
    if market != "CRUDE":
        return at(9, 15), at(15, 30)
    sunday = lambda month, nth: datetime.date(day.year, month, 1 + (6 - datetime.date(day.year, month, 1).weekday()) % 7 + 7 * (nth - 1))
    summer = sunday(3, 2) <= day.date() < sunday(11, 1)
    return at(9, 0), at(23, 30 if summer else 55)


locks = defaultdict(threading.Lock)
rests = {}  # name -> when to ask again after a failure, while the old answer serves


def kept(name, seconds, get, spare=0):
    """The remembered answer, asked again after `seconds`. When asking fails, the old one still serves for `spare` seconds more."""
    with locks[name]:  # pages asking at the same time share one request
        saved = cache.get(name)
        usable = saved and time.time() - saved[0] < seconds + spare
        if not saved or time.time() - saved[0] >= seconds and not (usable and time.time() < rests.get(name, 0)):
            try:
                saved = cache[name] = (time.time(), get())
            except (OSError, ValueError, KeyError) as e:
                rests[name] = time.time() + min(seconds, 10)
                if not usable or isinstance(e, urllib.error.HTTPError) and e.code in (401, 403):
                    raise
        return saved[1]


def crude_contract():
    """The MCX crude future that expires next."""
    rows = json.loads(gzip.decompress(fetch(CONTRACTS)))
    futures = [r for r in rows if r.get("asset_symbol") == "CRUDEOIL" and r.get("instrument_type") == "FUT" and r["expiry"] / 1000 > time.time()]
    first = min(futures, key=lambda r: r["expiry"])
    return first["instrument_key"], first["trading_symbol"]


def candles(path, key):
    rows = json.loads(fetch(f"{UPSTOX}/historical-candle/{path}", key))["data"]["candles"]
    return {int(datetime.datetime.fromisoformat(r[0]).timestamp()): r[1:6] for r in rows}  # prices and volume


SPARE = 1500  # seconds the minutes from quotes() can stand in for the other candles


def newer(seen, asked, now):
    """The remembered minutes that candles asked for at `asked` may lack. Fails when they are old and minutes in between are missing."""
    found = sorted((t, m) for t, m in seen.items() if t >= asked - 240)
    times = [asked, *(t for t, _ in found if t > asked), now]
    if now - asked > 260 and max(b - a for a, b in zip(times, times[1:])) > 180:
        raise ValueError("minutes are missing")
    return found


def quotes(keys, key):
    """The running and the last 1 minute candle of all markets, remembered because Upstox publishes its other candles up to a minute late, and sometimes blocks them for minutes."""
    rows = json.loads(fetch(f"{UPSTOX}/market-quote/ohlc?interval=I1&instrument_key={urllib.parse.quote(','.join(keys))}", key))["data"].values()
    for q in rows:
        seen = {t: m for t, m in minutes.get(q["instrument_token"], {}).items() if t > time.time() - SPARE - 400}
        for m in (q.get("prev_ohlc"), q.get("live_ohlc")):
            if m:
                seen[m["ts"] // 1000] = [float(m[part]) for part in ("open", "high", "low", "close")]
        minutes[q["instrument_token"]] = seen


def add_minutes(bars, seen, tf):
    """Put the newest 1 minute candles into the candles they belong to. seen: [(start, [open, high, low, close])], oldest first."""
    for when, (first, high, low, close) in seen:
        n = next((n for n in range(len(bars) - 1, -1, -1) if bars[n][0] <= when), None) if tf != "1d" else len(bars) - 1
        if n is None:
            continue
        t, o, h, l, c, *volume = bars[n]
        ahead = 0 if tf == "1d" else (when - t) // SECONDS[tf]
        if ahead == 0:
            bars[n] = [t, o, max(h, high), min(l, low), close, *volume]
        elif n == len(bars) - 1:
            start = t + ahead * SECONDS[tf]
            o = first if when == start else c  # joined late: the last close is nearer to the real open than a later price
            bars.append([start, o, max(o, high), min(o, low), close])


def from_upstox(market, tf, key):
    now, today = time.time(), datetime.datetime.now(IST).date()
    contract, name = kept(f"contract {today}", 6 * 3600, crude_contract)
    keys = {**INDEX_KEYS, "CRUDE": contract}
    path, (size, days) = urllib.parse.quote(keys[market]), UPSTOX_TF[tf]
    start = today - datetime.timedelta(days=days)
    old = kept(f"old {keys[market]} {tf} {today}", 6 * 3600, lambda: candles(f"{path}/{size}/{today}/{start}", key))
    # Upstox allows 2000 requests per 30 minutes for all devices of one user together. These times use about 1000, so a computer and a phone fit.
    # quotes() fills the gap until these are asked again, also when Upstox blocks them for a while.
    label = f"new {keys[market]} {tf}"
    new = kept(label, 200 if tf == "1d" and cache.get(label, (0, 0))[1] else 60, lambda: candles(f"intraday/{path}/{size}", key), SPARE)
    bars = [[t, *prices] for t, prices in sorted({**old, **new}.items())]
    opens, closes = session(market, now)
    last_day = datetime.datetime.fromtimestamp(bars[-1][0], IST).date()
    live = opens <= now < closes and last_day == today
    if live:
        kept("quotes", 2.2, lambda: quotes(keys.values(), key), 12)  # one request for all markets
        add_minutes(bars, [(t, m) for t, m in newer(minutes.get(keys[market], {}), cache[label][0], now) if t >= opens], tf)
    ends = session(market, bars[-1][0] + 1)[1] + (0 if market == "CRUDE" else 600)  # indexes get a closing price until 3:40 pm
    return {"bars": bars, "priceTime": cache["quotes"][0] if live else min(bars[-1][0] + SECONDS[tf], ends),
            "live": live, "closes": closes if live else None, "source": f"Upstox {name if market == 'CRUDE' else ''}".strip(), "rate": 1}


def volumes(market, tf, key):
    """An index has no volume of its own, so this is the volume of its future that expires next: { time: contracts }."""
    def future():
        rows = json.loads(gzip.decompress(fetch(CONTRACTS.replace("MCX", "BSE" if market == "SENSEX" else "NSE"))))
        found = [r for r in rows if r.get("asset_symbol") == market and r.get("instrument_type") == "FUT" and r["expiry"] / 1000 > time.time()]
        return min(found, key=lambda r: r["expiry"])["instrument_key"]
    today = datetime.datetime.now(IST).date()
    path, (size, days) = urllib.parse.quote(kept(f"future {market} {today}", 6 * 3600, future)), UPSTOX_TF[tf]
    old = kept(f"volume {market} {tf} {today}", 6 * 3600, lambda: candles(f"{path}/{size}/{today}/{today - datetime.timedelta(days=days)}", key))
    new = kept(f"volume now {market} {tf}", 60, lambda: candles(f"intraday/{path}/{size}", key))
    return {t: row[4] for t, row in {**old, **new}.items()}


STRIKE = {"NIFTY": 100, "BANKNIFTY": 500, "SENSEX": 500, "CRUDE": 100}  # distance between the strikes that are read


def option_keys(market, key):
    """The first expiry after today: { (strike, "CE" or "PE"): instrument key }."""
    today = datetime.datetime.now(IST).date().isoformat()
    under = INDEX_KEYS.get(market) or kept(f"contract {today}", 6 * 3600, crude_contract)[0]
    rows = json.loads(fetch(f"https://api.upstox.com/v2/option/contract?instrument_key={urllib.parse.quote(under)}", key))["data"]
    expiry = min(r["expiry"] for r in rows if r["expiry"] > today)
    return expiry, {(r["strike_price"], r["instrument_type"]): r["instrument_key"] for r in rows if r["expiry"] == expiry}


def option_candles(name, need, key):
    """{ time: (price, open interest) } in 15 minute candles. need: the candle that must be finished in it."""
    today = datetime.datetime.now(IST).date()
    old = datetime.datetime.fromtimestamp(need, IST).date() < today
    path = f"{urllib.parse.quote(name)}/minutes/15" + (f"/{today}/{today - datetime.timedelta(days=27)}" if old else "")
    label = f"option {name} {today if old else 'today'}"
    saved = cache.get(label)
    if not saved or (time.time() - saved[0] > 10 and saved[0] < need + 905 or old and time.time() - saved[0] > 6 * 3600):
        rows = json.loads(fetch(f"{UPSTOX}/historical-candle/{'' if old else 'intraday/'}{path}", key))["data"]["candles"]
        saved = cache[label] = (time.time(), {int(datetime.datetime.fromisoformat(r[0]).timestamp()): (r[4], r[6]) for r in rows})
    return saved[1]


def options(market, at, spot, key):
    """What calls and puts near the price did in the hour before `at`. side: 1 up, -1 down, 0 mixed, None when it cannot be told.
    Up means more open interest was added in puts than in calls, and call prices gained more than put prices."""
    expiry, names = kept(f"options {market} {datetime.datetime.now(IST).date()}", 6 * 3600, lambda: option_keys(market, key))
    last, gap = int(at) // 900 * 900 - 900, STRIKE[market]
    strikes = [k for k in (round(spot / gap) * gap + n * gap for n in range(-3, 4)) if (k, "CE") in names and (k, "PE") in names]
    wanted = [names[k, side] for k in strikes for side in ("CE", "PE")]
    with ThreadPoolExecutor(5) as pool:
        past = dict(zip(wanted, pool.map(lambda n: option_candles(n, last, key), wanted)))
    ask = f"{UPSTOX}/market-quote/option-greek?instrument_key={urllib.parse.quote(','.join(wanted))}"
    greeks = {q["instrument_token"]: q for q in kept(f"greeks {ask}", 20, lambda: json.loads(fetch(ask, key))["data"]).values()}
    rows, total = [], {"CE": [0, 0], "PE": [0, 0]}
    for k in strikes:
        pair = {}
        for side in ("CE", "PE"):
            then, now, g = past[names[k, side]].get(last - 3600), past[names[k, side]].get(last), greeks.get(names[k, side], {})
            pair[side] = {"price": now and now[0], "oi": now and now[1], "move": then and now and now[0] - then[0], "added": then and now and now[1] - then[1],
                          **{x: g.get(x) for x in ("delta", "theta", "iv")}}
        rows.append({"strike": k, **pair})
        if pair["CE"]["added"] is not None and pair["PE"]["added"] is not None:
            for side in total:
                total[side][0] += pair[side]["added"]
                total[side][1] += pair[side]["move"]
    ready = sum(r["CE"]["added"] is not None and r["PE"]["added"] is not None for r in rows) >= 4
    sign = lambda x: (x > 0) - (x < 0)
    oi, move = sign(total["PE"][0] - total["CE"][0]), sign(total["CE"][1] - total["PE"][1])
    return {"expiry": expiry, "side": (oi if oi == move else 0) if ready else None, "calls": total["CE"], "puts": total["PE"], "rows": rows}


def from_yahoo(market, tf):
    result = kept(f"yahoo {market} {tf}", 30 if tf == "1d" else 8, lambda: yahoo(SYMBOLS[market], tf, RANGES[tf]))
    # US crude is in dollars. MCX trades in rupees, and today's rate on every candle keeps the chart's shape.
    rate = rupees_per_dollar() if market == "CRUDE" else 1
    now = time.time()
    return {"bars": [[t, *(p * rate for p in prices), volume] for t, *prices, volume in tidy(result, SECONDS[tf])],
            "priceTime": result["meta"]["regularMarketTime"], "live": False, "source": "Yahoo", "rate": rate,
            "closes": None if market == "CRUDE" else session(market, now)[1]}


def read_key():
    return KEY_FILE.read_text(encoding="utf-8-sig", errors="ignore").strip() if KEY_FILE.exists() else ""


def past(market, tf):
    """Candles for the one-year check. Yahoo has only 7 days of 1 minute and 60 days of 5 and 15 minute candles; Upstox has the full year."""
    key = read_key()
    if key and re.fullmatch(r"[\w.-]+", key, re.A) and failed.get("all", {}).get("key") != key and market in INDEX_KEYS and tf in ("1m", "3m", "5m", "15m"):
        path, size, today = urllib.parse.quote(INDEX_KEYS[market]), UPSTOX_TF[tf][0], datetime.datetime.now(IST).date()
        day = lambda n: today - datetime.timedelta(days=n)
        try:  # at most a month per request
            with ThreadPoolExecutor(4) as pool:
                months = list(pool.map(lambda n: candles(f"{path}/{size}/{day(n)}/{day(n + 27)}", key), range(0, 370, 28)))
            return [[t, *p] for t, p in sorted({t: p for month in months for t, p in month.items()}.items())]
        except (OSError, ValueError, KeyError, TypeError):
            pass  # the shorter Yahoo history still answers
    span = {"1m": "7d", "3m": "7d", "5m": "60d", "15m": "60d", "1h": "730d", "1d": "2y"}[tf]
    rate = rupees_per_dollar() if market == "CRUDE" else 1
    return [[t, *(p * rate for p in row), volume] for t, *row, volume in tidy(yahoo(SYMBOLS[market], tf, span), SECONDS[tf])]


def prices(market, tf):
    key = read_key()
    note, last = "", failed.get("all") or failed.get((market, tf)) or {}
    if key and not re.fullmatch(r"[\w.-]+", key, re.A):
        note = "The Upstox key file should hold only the key."
    elif key and last.get("key") == key and time.time() < last["until"]:
        note = last["note"]
    elif key:
        try:
            answer = from_upstox(market, tf, key)
            failed.pop("all", None)
            return answer
        except (OSError, ValueError, KeyError, TypeError, IndexError, StopIteration) as e:
            refused = isinstance(e, urllib.error.HTTPError) and e.code in (401, 403)
            note = "Upstox did not accept the key. It may be wrong or older than a year." if refused else "Upstox is not answering right now."
            failed["all" if refused else (market, tf)] = {"key": key, "until": time.time() + (60 if refused else 15), "note": note}
    return {**from_yahoo(market, tf), "note": note}


def tidy(result, seconds):
    """Yahoo rows to [time, open, high, low, close, volume], folding its extra 'latest price' row into the candle it belongs to."""
    q = result["indicators"]["quote"][0]
    bars = []
    times = result.get("timestamp", [])
    for t, o, h, l, c, v in zip(times, q["open"], q["high"], q["low"], q["close"], q.get("volume") or [0] * len(times)):
        if None in (o, h, l, c):
            continue
        if seconds == 180:
            t -= t % seconds  # made from 1 minute rows, where one can be missing
        if bars and t - bars[-1][0] < seconds:
            last = bars[-1]
            bars[-1] = [last[0], last[1], max(last[2], h), min(last[3], l), c, last[5] + (v or 0)]
        else:
            bars.append([t, o, h, l, c, v or 0])
    return bars


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        if url.path == "/api/news":
            if q.get("market") not in NEWS:
                return self.reply(400, {"error": "unknown market"})
            return self.reply(200, news(q["market"]))
        if url.path == "/api/options":
            return self.options(q)
        if url.path == "/api/volume":
            key = read_key()
            if q.get("market") not in INDEX_KEYS or q.get("tf") not in UPSTOX_TF:
                return self.reply(400, {"error": "unknown market or timeframe"})
            if not re.fullmatch(r"[\w.-]+", key, re.A):
                return self.reply(200, {})
            try:
                return self.reply(200, volumes(q["market"], q["tf"], key))
            except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
                return self.reply(502, {"error": f"volume source failed: {e}"})
        if url.path not in ("/api/bars", "/api/history"):
            return super().do_GET()
        market, tf = q.get("market"), q.get("tf")
        if market not in SYMBOLS or tf not in RANGES:
            return self.reply(400, {"error": "unknown market or timeframe"})
        try:
            if url.path == "/api/history":
                return self.reply(200, {"bars": kept(f"past {market} {tf}", 1800, lambda: past(market, tf))})
            self.reply(200, {**prices(market, tf), "quick": True})  # quick: asking often is fine, the answers are remembered
        except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
            self.reply(502, {"error": f"price source failed: {e}"})

    def options(self, q):
        key = read_key()
        try:
            at, spot = int(q["at"]), float(q["spot"])
            if q["market"] not in STRIKE or not time.time() - 26 * 86400 < at < time.time() + 60 or not 0 < spot < 1e7:
                raise ValueError
        except (KeyError, ValueError):
            return self.reply(400, {"error": "unknown market, time or price"})
        if not re.fullmatch(r"[\w.-]+", key, re.A):
            return self.reply(200, {"off": True})
        try:
            self.reply(200, options(q["market"], at, spot, key))
        except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
            self.reply(502, {"error": f"option source failed: {e}"})

    def send_head(self):
        # only the page's own files: the key file sits in the same folder and must never be served
        if urllib.parse.urlparse(self.path).path != "/" and Path(self.translate_path(self.path)).suffix not in (".html", ".js", ".css"):
            self.send_error(404)
            return None
        return super().send_head()

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    allow_reuse_address = False  # on Windows True would let two copies share the port


if __name__ == "__main__":
    # self-check: the extra row joins its candle, empty rows are dropped
    assert tidy({"timestamp": [0, 300, 600, 700], "indicators": {"quote": [{
        "open": [1, None, 5, 9], "high": [2, 3, 6, 9], "low": [1, 1, 4, 9], "close": [2, 2, 5, 9], "volume": [7, 1, 2, None]}]}}, 300) \
        == [[0, 1, 2, 1, 2, 7], [600, 5, 9, 4, 9, 2]]
    assert tidy({"timestamp": [0, 60, 240, 300], "indicators": {"quote": [{
        "open": [1, 2, 3, 4], "high": [2, 5, 6, 4], "low": [1, 1, 3, 2], "close": [2, 3, 4, 3]}]}}, 180) \
        == [[0, 1, 5, 1, 3, 0], [180, 3, 6, 2, 3, 0]]
    # new minutes join their candle, a late start opens at the last close, a daily candle never splits
    test = [[0, 10, 12, 9, 11]]
    add_minutes(test, [(240, [11, 14, 11, 13]), (300, [11.5, 12, 10, 10.5])], "5m")
    assert test == [[0, 10, 14, 9, 13], [300, 11.5, 12, 10, 10.5]]
    test = [[0, 10, 12, 9, 11, 5]]
    add_minutes(test, [(420, [14, 15, 13, 14])], "5m")
    assert test == [[0, 10, 12, 9, 11, 5], [300, 11, 15, 11, 14]]
    test = [[0, 1, 2, 1, 2]]
    add_minutes(test, [(90000, [2, 3, 2, 3])], "1d")
    assert test == [[0, 1, 3, 1, 3]]
    ist = lambda *t: datetime.datetime(*t, tzinfo=IST).timestamp()
    assert session("CRUDE", ist(2026, 12, 23, 18))[1] == ist(2026, 12, 23, 23, 55)
    assert session("CRUDE", ist(2027, 3, 15, 18))[1] == ist(2027, 3, 15, 23, 30)
    def fail(code):
        raise urllib.error.HTTPError("", code, "", None, None)
    # a short failure keeps the last answer, a long one or a refused key does not
    now = time.time()
    cache["t"] = (now - 5, "old")
    assert kept("t", 2, lambda: fail(429), 12) == "old"
    for age, code in ((20, 429), (5, 401)):
        rests.clear()
        cache["t"] = (now - age, "old")
        try:
            kept("t", 2, lambda: fail(code), 12)
        except urllib.error.HTTPError:
            continue
        raise AssertionError(age, code)
    rests.clear()
    # while Upstox blocks us it is not asked, and remembered minutes serve only without holes
    paused["test"] = now + 60
    try:
        fetch("https://api.upstox.com/v3/test/", "key")
        raise AssertionError("asked during a block")
    except OSError as e:
        assert str(e) == "Upstox asked to wait"
    seen = {t: [1, 1, 1, 1] for t in range(0, 1200, 60)}
    assert len(newer(seen, 300, 1200)) == 19 and len(newer({}, 1150, 1200)) == 0
    try:
        newer({t: m for t, m in seen.items() if not 500 < t < 900}, 300, 1200)
        raise AssertionError("missed a hole")
    except ValueError:
        pass
    page = f"http://127.0.0.1:{PORT}/live.html"
    try:
        server = Server(("127.0.0.1", PORT), partial(Handler, directory=str(Path(__file__).parent)))
    except OSError:
        print("Already running. Opening the page.")
        webbrowser.open(page)
    else:
        print(f"Live chart: {page}\nKeep this window open while you use it.")
        webbrowser.open(page)
        server.serve_forever()
