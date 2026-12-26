import type { Mover, Close } from "./analytics.js";
export const venues = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Venue = (typeof venues)[number];
export const majors = [
  "BTC",
  "ETH",
  "SOL",
  "XRP",
  "DOGE",
  "ADA",
  "LINK",
  "AVAX",
  "SUI",
  "LTC",
];
export interface Candle extends Close {
  open: number;
  high: number;
  low: number;
  volume: number;
}
export interface Market extends Mover {
  venue: Venue;
  symbol: string;
  price: string;
  candles: Candle[];
  tick: string;
  step: string;
  minQty: string;
  minValue: string;
  assetId?: number;
  fixture: boolean;
}
export function symbolFor(venue: Venue, asset: string) {
  if (!/^[A-Z0-9]{2,15}$/.test(asset)) throw Error("Invalid asset");
  switch (venue) {
    case "kraken":
      return (
        (asset === "BTC" ? "XBT" : asset === "DOGE" ? "XDG" : asset) + "USD"
      );
    case "coinbase":
      return asset + "-USD";
    case "hyperliquid":
      return asset;
    case "gateio":
      return asset + "_USDT";
    case "kucoin":
    case "okx":
      return asset + "-USDT";
    case "htx":
      return asset.toLowerCase() + "usdt";
    default:
      return asset + "USDT";
  }
}
