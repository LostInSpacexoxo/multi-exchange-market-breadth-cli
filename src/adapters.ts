import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient } from "coinbase-api";
import { RestClientV2 } from "bitget-api";
import { RestClient as Okx } from "okx-api";
import { MainClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { HOUR } from "./analytics.js";
import { symbolFor, type Candle, type Market, type Venue } from "./market.js";

type N = number | string;
function bar(time: N, o: N, h: N, l: N, c: N, v: N): Candle {
  return { time: +time, open: +o, high: +h, low: +l, close: +c, volume: +v };
}
const standard = ([t, o, h, l, c, v]: readonly N[]) => bar(t, o, h, l, c, v);
function unit(d: N | undefined) {
  if (d === undefined || !Number.isInteger(+d) || +d < 0 || +d > 18)
    throw Error("Invalid precision");
  return (10 ** -Number(d)).toFixed(+d);
}
const change = (last: N, open: N) => (+last / +open - 1) * 100;
function quote(
  price: N,
  returnPct: N,
  candles: Candle[],
  tick: N,
  step: N,
  minQty: N = 0,
  minValue: N = 0,
  assetId?: number,
) {
  return {
    price: String(price),
    returnPct: +returnPct,
    candles,
    tick: String(tick),
    step: String(step),
    minQty: String(minQty),
    minValue: String(minValue),
    assetId,
  };
}
export type Adapter = (asset: string, now?: number) => Promise<Market>;
function adapter(
  venue: Venue,
  read: (
    symbol: string,
    start: number,
    end: number,
  ) => Promise<ReturnType<typeof quote>>,
): Adapter {
  return async (asset, now = Date.now()) => {
    const symbol = symbolFor(venue, asset);
    const end = Math.floor(now / HOUR) * HOUR;
    const q = await read(symbol, end - 74 * HOUR, end);
    const candles = q.candles
      .filter(
        (c) =>
          c.time < end &&
          c.time >= end - 74 * HOUR &&
          Object.values(c).every(Number.isFinite) &&
          c.close > 0,
      )
      .sort((a, b) => a.time - b.time);
    if (
      !candles.length ||
      ![q.price, q.tick, q.step].every((n) => Number.isFinite(+n) && +n > 0) ||
      !Number.isFinite(q.returnPct)
    )
      throw Error("Incomplete market data");
    return { ...q, venue, asset, symbol, candles, fixture: false };
  };
}
export const gateio = adapter("gateio", async (currency_pair) => {
  const c = new Gate();
  const [[t], m, b] = await Promise.all([
    c.getSpotTicker({ currency_pair }),
    c.getSpotCurrencyPair({ currency_pair }),
    c.getSpotCandles({ currency_pair, interval: "1h", limit: 75 }),
  ]);
  return quote(
    t.last,
    t.change_percentage,
    b.map(([s, , p, h, l, o, v]) => bar(+s * 1000, o, h, l, p, v)),
    unit(m.precision),
    unit(m.amount_precision),
    m.min_base_amount,
    m.min_quote_amount,
  );
});
export const kucoin = adapter("kucoin", async (symbol, start) => {
  const c = new Kucoin();
  const [{ data: t }, { data: m }, { data: b }] = await Promise.all([
    c.get24hrStats({ symbol }),
    c.getSymbol({ symbol }),
    c.getKlines({ symbol, type: "1hour", startAt: start / 1000 }),
  ]);
  return quote(
    t.last,
    +t.changeRate * 100,
    b.map(([s, o, p, h, l, v]) => bar(+s * 1000, o, h, l, p, v)),
    m.priceIncrement,
    m.baseIncrement,
    m.baseMinSize,
    m.minFunds,
  );
});
export const coinbase = adapter("coinbase", async (product_id, start, end) => {
  const c = new CBAdvancedTradeClient();
  const [t, b] = await Promise.all([
    c.getPublicProduct({ product_id }),
    c.getPublicProductCandles({
      product_id,
      start: String(start / 1000),
      end: String(end / 1000),
      granularity: "ONE_HOUR",
    }),
  ]);
  return quote(
    t.price,
    t.price_percentage_change_24h,
    b.candles.map((x) =>
      bar(+x.start * 1000, x.open, x.high, x.low, x.close, x.volume),
    ),
    t.price_increment || t.quote_increment,
    t.base_increment,
    t.base_min_size,
    t.quote_min_size,
  );
});
export const hyperliquid = adapter(
  "hyperliquid",
  async (coin, startTime, endTime) => {
    const c = new Hyperliquid();
    const [[meta, contexts], b] = await Promise.all([
      c.getPerpAssetContexts(),
      c.getCandles({ coin, interval: "1h", startTime, endTime }),
    ]);
    const id = meta.universe.findIndex((m) => m.name === coin);
    const m = meta.universe[id],
      t = contexts[id];
    if (m.isDelisted) throw Error("Delisted");
    const price = t.midPx ?? t.markPx;
    // Perp prices permit five significant digits, integer prices, and at most 6 - szDecimals decimal places.
    const decimals = Math.max(
      0,
      Math.min(6 - m.szDecimals, 4 - Math.floor(Math.log10(+price))),
    );
    return quote(
      price,
      change(price, t.prevDayPx),
      b.map((x) => bar(x.t, x.o, x.h, x.l, x.c, x.v)),
      unit(decimals),
      unit(m.szDecimals),
      0,
      10,
      id,
    );
  },
);
export const kraken = adapter("kraken", async (pair, start, end) => {
  const c = new Kraken();
  const [ticker, meta, b] = await Promise.all([
    c.getTicker({ pair }),
    c.getAssetPairs({ pair }),
    c.getCandles({ pair, interval: 60, since: start / 1000 }),
  ]);
  const price = Object.values(ticker.result)[0].c[0],
    m = Object.values(meta.result)[0];
  const candles = Object.values(b.result)
    .find(Array.isArray)!
    .map(([s, o, h, l, p, , v]) => bar(s * 1000, o, h, l, p, v));
  // Ticker.o is the UTC day's open. Anchor the rolling change to hourly OHLC instead.
  return quote(
    price,
    change(price, candles.find((x) => x.time === end - 24 * HOUR)!.open),
    candles,
    m.tick_size ?? unit(m.pair_decimals),
    unit(m.lot_decimals),
    m.ordermin,
    m.costmin,
  );
});
export const htx = adapter("htx", async (symbol) => {
  const c = new Htx();
  const [tickers, settings, b] = await Promise.all([
    c.getTickers(),
    c.getMarketSymbolsSettings(),
    c.getKlines({ symbol, period: "60min", size: 75 }),
  ]);
  const t = tickers.data.find((x) => x.symbol === symbol)!,
    m = settings.data.find((x) => x.symbol === symbol)!;
  return quote(
    t.close,
    change(t.close, t.open),
    b.data.map((x) =>
      bar(x.id * 1000, x.open, x.high, x.low, x.close, x.amount),
    ),
    unit(m.pp),
    unit(m.ap),
    m.lominoa,
    m.minov,
  );
});
export const binance = adapter("binance", async (symbol) => {
  const c = new MainClient();
  const [t, meta, b] = await Promise.all([
    c.get24hrChangeStatistics({ symbol }),
    c.getExchangeInfo({ symbol }),
    c.getKlines({ symbol, interval: "1h", limit: 75 }),
  ]);
  const filters = meta.symbols[0].filters;
  const lot = filters.find((f) => f.filterType === "LOT_SIZE")!,
    price = filters.find((f) => f.filterType === "PRICE_FILTER")!;
  const minimum = filters.find(
    (f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL",
  );
  return quote(
    t.lastPrice,
    "priceChangePercent" in t
      ? t.priceChangePercent
      : change(t.lastPrice, t.openPrice),
    b.map(standard),
    price.tickSize,
    lot.stepSize,
    lot.minQty,
    minimum?.minNotional,
  );
});
export const bybit = adapter("bybit", async (symbol) => {
  const c = new RestClientV5(),
    params = { category: "spot" as const, symbol };
  const [tickers, meta, b] = await Promise.all([
    c.getTickers(params),
    c.getInstrumentsInfo(params),
    c.getKline({ ...params, interval: "60", limit: 75 }),
  ]);
  const t = tickers.result.list[0],
    m = meta.result.list[0];
  return quote(
    t.lastPrice,
    +t.price24hPcnt * 100,
    b.result.list.map(standard),
    m.priceFilter.tickSize,
    m.lotSizeFilter.basePrecision,
    m.lotSizeFilter.minOrderQty,
    m.lotSizeFilter.minOrderAmt,
  );
});
export const okx = adapter("okx", async (instId) => {
  const c = new Okx();
  const [[t], [m], b] = await Promise.all([
    c.getTicker({ instId }),
    c.getInstruments({ instType: "SPOT", instId }),
    c.getCandles({ instId, bar: "1H", limit: "75" }),
  ]);
  return quote(
    t.last,
    change(t.last, t.open24h),
    b.map(standard),
    m.tickSz,
    m.lotSz,
    m.minSz,
  );
});
export const bitget = adapter("bitget", async (symbol) => {
  const c = new RestClientV2();
  const [
    {
      data: [t],
    },
    {
      data: [m],
    },
    { data: b },
  ] = await Promise.all([
    c.getSpotTicker({ symbol }),
    c.getSpotSymbolInfo({ symbol }),
    c.getSpotCandles({ symbol, granularity: "1h", limit: "75" }),
  ]);
  return quote(
    t.lastPr,
    +t.change24h * 100,
    b.map(standard),
    unit(m.pricePrecision),
    unit(m.quantityPrecision),
    m.minTradeAmount,
    m.minTradeUSDT,
  );
});
export const adapters: Record<Venue, Adapter> = {
  gateio,
  kucoin,
  coinbase,
  hyperliquid,
  kraken,
  htx,
  binance,
  bybit,
  okx,
  bitget,
};
