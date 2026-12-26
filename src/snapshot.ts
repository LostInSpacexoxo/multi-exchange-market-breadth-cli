import { setTimeout as delay } from "node:timers/promises";
import { adapters } from "./adapters.js";
import { breadth, btcBeta, consensus, dispersion, HOUR } from "./analytics.js";
import {
  majors,
  symbolFor,
  venues,
  type Venue,
  type Market,
} from "./market.js";

export function fixtureMarket(venue: Venue, asset: string): Market {
  const i = majors.indexOf(asset),
    j = venues.indexOf(venue);
  if (i < 0 || j < 0) throw Error("Unknown fixture market");
  const price = [60000, 3000, 150, 0.52, 0.12, 0.38, 12, 24, 1.3, 70][i];
  const candles = Array.from({ length: 74 }, (_, n) => {
    const at = (k: number) =>
      price *
      (1 +
        0.02 * Math.sin(k * 0.7) * (1 + i / 10) +
        0.005 * Math.cos(k + i + j));
    const open = at(n - 1),
      close = at(n);
    return {
      time: Date.UTC(2025, 0, 1, n),
      open,
      close,
      high: Math.max(open, close),
      low: Math.min(open, close),
      volume: n + 50,
    };
  });
  return {
    venue,
    asset,
    symbol: symbolFor(venue, asset),
    fixture: true,
    price: String(price),
    returnPct: [2, 3, 5, -1, 0, 1, 2, -2, 6, 1][i] + ((j % 3) - 1) * 0.1,
    candles,
    tick: i < 3 ? "0.01" : "0.0001",
    step: i < 2 ? "0.00001" : "0.01",
    minQty: "0",
    minValue: "5",
    assetId: venue === "hyperliquid" ? i : undefined,
  };
}
export interface SnapshotOptions {
  venues?: Venue[];
  assets?: string[];
  fixture?: boolean;
}
export interface Snapshot {
  markets: Market[];
  missing: { venue: Venue; asset: string }[];
  fixture: boolean;
  asOf: number;
}
export async function snapshot(
  options: SnapshotOptions = {},
): Promise<Snapshot> {
  const selected = [...new Set(options.venues ?? venues)],
    assets = [...new Set(options.assets ?? majors)];
  const fixture = options.fixture === true;
  if (
    !selected.length ||
    selected.some((v) => !venues.includes(v)) ||
    !assets.length
  )
    throw Error("Invalid universe");
  for (const asset of assets) symbolFor(selected[0], asset);
  const asOf = fixture ? Date.UTC(2025, 0, 1, 74) : Date.now();
  const results = await Promise.all(
    selected.map(async (venue) => {
      const markets: Market[] = [],
        missing: Snapshot["missing"] = [];
      for (const asset of assets) {
        try {
          markets.push(
            fixture
              ? fixtureMarket(venue, asset)
              : await adapters[venue](asset, asOf),
          );
        } catch {
          missing.push({ venue, asset });
        }
        if (!fixture && asset !== assets.at(-1))
          await delay(venue === "kraken" ? 3000 : 350);
      }
      return { markets, missing };
    }),
  );
  const markets = results.flatMap((x) => x.markets);
  if (!markets.length) throw Error("No usable market data");
  return { asOf, fixture, markets, missing: results.flatMap((x) => x.missing) };
}
export function analyze({ markets }: Snapshot, count = 3) {
  const rows = Array.from(
    Map.groupBy(markets, (m) => m.venue),
    ([venue, list]) => ({
      venue,
      ...breadth(list.map((x) => x.returnPct)),
      ...dispersion(list, count),
    }),
  );
  const cross = Array.from(
    Map.groupBy(markets, (m) => m.asset),
    ([asset, list]) => ({
      asset,
      returnPct: list.reduce((s, m) => s + m.returnPct, 0) / list.length,
    }),
  );
  return [
    ...rows,
    { venue: "consensus", ...consensus(markets), ...dispersion(cross, count) },
  ];
}
export function betas({ markets }: Snapshot, window = 24) {
  return markets.map(({ venue, asset, candles }) => {
    const btc = markets.find((m) => m.venue === venue && m.asset === "BTC");
    return {
      venue,
      asset,
      window,
      ...btcBeta(candles, btc?.candles ?? [], window),
    };
  });
}
