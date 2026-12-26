import { test, after } from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { adapters, HOUR } from "../dist/index.js";

nock.disableNetConnect();
after(() => nock.cleanAll());
const end = Date.UTC(2025, 0, 3),
  t = end - 24 * HOUR,
  s = t / 1000;
const row = [t, 100, 103, 99, 102, 4, 50];
const object = { open: 100, high: 103, low: 99, close: 102, volume: 4 };
const tick = {
  last: "102",
  open24h: "100",
  lastPrice: "102",
  priceChangePercent: "2",
  price24hPcnt: ".02",
};
const spot = (data) => ({ code: "00000", data });
const list = (...list) => ({ retCode: 0, result: { list } });
const ok = (data) => ({ code: "0", msg: "", data: [data] });
const ku = (data) => ({ code: "200000", data });
const htx = (data) => ({ status: "ok", data: [data] });
const responses = {
  gateio: {
    "/tickers": [{ ...tick, change_percentage: 2 }],
    "/currency_pairs/BTC_USDT": { precision: 2, amount_precision: 5 },
    "/candlesticks": [[s, 50, 102, 103, 99, 100, 4, true]],
  },
  kucoin: {
    "/stats": ku({ ...tick, changeRate: ".02" }),
    "/symbols/BTC-USDT": ku({ priceIncrement: ".01", baseIncrement: ".00001" }),
    "/candles": ku([[s, 100, 102, 103, 99, 4, 50]]),
  },
  coinbase: {
    "/market/products/BTC-USD": {
      price: "102",
      price_percentage_change_24h: "2",
      quote_increment: ".01",
      base_increment: ".00001",
    },
    "/market/products/BTC-USD/candles": { candles: [{ start: s, ...object }] },
  },
  hyperliquid: {
    spotMeta: { tokens: [], universe: [] },
    perpDexs: [null],
    allPerpMetas: [{ universe: [{ name: "BTC" }] }],
    metaAndAssetCtxs: [
      { universe: [{ name: "BTC", szDecimals: 5 }] },
      [{ markPx: "102", prevDayPx: "100" }],
    ],
    candleSnapshot: [{ t, o: 100, h: 103, l: 99, c: 102, v: 4 }],
  },
  kraken: {
    "/Ticker": { error: [], result: { XXBTZUSD: { c: ["102"] } } },
    "/AssetPairs": {
      error: [],
      result: { XXBTZUSD: { pair_decimals: 2, lot_decimals: 5 } },
    },
    "/OHLC": {
      error: [],
      result: { last: s, XXBTZUSD: [[s, 100, 103, 99, 102, 101, 4, 5]] },
    },
  },
  htx: {
    "/market/tickers": htx({ symbol: "btcusdt", ...object }),
    "/market-symbols": htx({ symbol: "btcusdt", pp: 2, ap: 5 }),
    "/history/kline": htx({ id: s, ...object, amount: 4 }),
  },
  binance: {
    "/ticker/24hr": tick,
    "/exchangeInfo": {
      symbols: [
        {
          filters: [
            { filterType: "LOT_SIZE", stepSize: ".00001" },
            { filterType: "PRICE_FILTER", tickSize: ".01" },
          ],
        },
      ],
    },
    "/klines": [row],
  },
  bybit: {
    "/tickers": list(tick),
    "/instruments-info": list({
      lotSizeFilter: { basePrecision: ".00001" },
      priceFilter: { tickSize: ".01" },
    }),
    "/kline": list(row),
  },
  okx: {
    "/ticker": ok(tick),
    "/instruments": ok({ tickSz: ".01", lotSz: ".00001" }),
    "/candles": ok(row),
  },
  bitget: {
    "/tickers": spot([{ lastPr: "102", change24h: ".02" }]),
    "/symbols": spot([{ quantityPrecision: "5", pricePrecision: "2" }]),
    "/candles": spot([row]),
  },
};
for (const [venue, paths] of Object.entries(responses)) {
  test("keyless " + venue, async () => {
    for (const [suffix, body] of Object.entries(paths)) {
      const scope = nock(/https:\/\/.+/);
      const call =
        venue === "hyperliquid"
          ? scope.post("/info", (b) => b.type === suffix)
          : scope
              .get(new RegExp(suffix + "$"))
              .query((q) => !("symbols" in q && venue === "htx"));
      call.reply(200, body);
    }
    const m = await adapters[venue]("BTC", end);
    assert.equal(m.price, "102");
    assert.ok(Math.abs(m.returnPct - 2) < 1e-10);
    assert.deepEqual(m.candles, [{ time: t, ...object }]);
    assert.ok(nock.isDone(), nock.pendingMocks().join(","));
  });
}
