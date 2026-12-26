import { Decimal } from "decimal.js";
import { regime } from "./analytics.js";
import { symbolFor, venues, type Venue, type Market } from "./market.js";
import type { Snapshot } from "./snapshot.js";

const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_DOWN });
export class InputError extends Error {}
type Side = "buy" | "sell";
export interface PlanOptions {
  venue: Venue;
  budget?: string;
  holdings?: Record<string, string>;
}

function request(m: Market, side: Side, price: string, quantity: string) {
  const { venue, symbol } = m,
    buy = side === "buy";
  const upper = buy ? ("BUY" as const) : ("SELL" as const);
  switch (venue) {
    case "gateio":
      return {
        venue,
        method: "submitSpotOrder",
        params: {
          currency_pair: symbol,
          account: "spot",
          side,
          type: "limit",
          amount: quantity,
          price,
        },
      } as const;
    case "kucoin":
      return {
        venue,
        method: "submitHFOrder",
        params: { symbol, side, type: "limit", size: quantity, price },
      } as const;
    case "coinbase":
      return {
        venue,
        method: "submitOrder",
        params: {
          product_id: symbol,
          side: upper,
          order_configuration: {
            limit_limit_gtc: {
              base_size: quantity,
              limit_price: price,
              post_only: false,
            },
          },
        },
      } as const;
    case "hyperliquid": {
      if (
        m.assetId === undefined ||
        !Number.isSafeInteger(m.assetId) ||
        m.assetId < 0
      )
        throw new InputError("Missing asset index");
      const orders = [
        {
          a: m.assetId,
          b: buy,
          p: price,
          s: quantity,
          r: !buy,
          t: { limit: { tif: "Gtc" as const } },
        },
      ];
      return { venue, method: "submitOrder", params: { orders } } as const;
    }
    case "kraken":
      return {
        venue,
        method: "submitOrder",
        params: {
          pair: symbol,
          type: side,
          ordertype: "limit",
          price,
          volume: quantity,
        },
      } as const;
    case "htx":
      return {
        venue,
        method: "submitOrder",
        params: {
          "account-id": "<HTX_ACCOUNT_ID>",
          symbol,
          type: buy ? "buy-limit" : "sell-limit",
          price,
          amount: quantity,
        },
      } as const;
    case "binance":
      return {
        venue,
        method: "submitNewOrder",
        params: {
          symbol,
          side: upper,
          type: "LIMIT",
          timeInForce: "GTC",
          price,
          quantity,
        },
      } as const;
    case "bybit":
      return {
        venue,
        method: "submitOrder",
        params: {
          category: "spot",
          symbol,
          side: buy ? "Buy" : "Sell",
          orderType: "Limit",
          price,
          qty: quantity,
        },
      } as const;
    case "okx":
      return {
        venue,
        method: "submitOrder",
        params: {
          instId: symbol,
          tdMode: "cash",
          side,
          ordType: "limit",
          px: price,
          sz: quantity,
        },
      } as const;
    case "bitget":
      return {
        venue,
        method: "spotSubmitOrder",
        params: {
          symbol,
          side,
          orderType: "limit",
          force: "gtc",
          price,
          size: quantity,
        },
      } as const;
  }
}
export type OrderRequest = ReturnType<typeof request>;
export interface PlannedOrder {
  asset: string;
  symbol: string;
  assetId?: number;
  side: Side;
  price: string;
  quantity: string;
  notional: string;
  request: OrderRequest;
}
function decimal(value: string) {
  if (typeof value !== "string" || !/^\d{1,20}(\.\d{1,20})?$/.test(value))
    throw new InputError("Expected unsigned decimal");
  return new D(value);
}
function floor(x: Decimal, unit: string) {
  const step = decimal(unit);
  if (step.isZero()) throw new InputError("Missing precision");
  return x.divToInt(step).mul(step);
}
export function planRebalance(
  snapshot: Snapshot,
  { venue, budget = "100", holdings = {} }: PlanOptions,
) {
  const markets = snapshot.markets.filter((m) => m.venue === venue);
  if (
    !venues.includes(venue) ||
    !markets.length ||
    snapshot.missing.some((x) => x.venue === venue) ||
    new Set(markets.map((m) => m.asset)).size !== markets.length
  )
    throw new InputError("Expected complete venue data");
  if (
    !holdings ||
    Array.isArray(holdings) ||
    typeof holdings !== "object" ||
    Object.keys(holdings).some(
      (asset) => !markets.some((m) => m.asset === asset),
    )
  )
    throw new InputError("Holdings must match the basket");
  const label = regime(markets.map((m) => m.returnPct));
  const allocation = {
    "broad-risk-on": 1,
    "broad-risk-off": 0,
    "choppy-dispersion": 0.25,
    "narrow-leadership": 0.5,
  }[label];
  const capital = decimal(budget);
  if (!capital.isPositive() || capital.isZero())
    throw new InputError("Expected positive budget");
  const dollars = capital.mul(allocation).div(markets.length);
  const targets = markets.map(({ asset }) => ({
    asset,
    weight: allocation / markets.length,
  }));
  const orders: PlannedOrder[] = markets
    .flatMap((m) => {
      if (m.symbol !== symbolFor(venue, m.asset))
        throw new InputError("Mismatched market");
      const price = floor(decimal(m.price), m.tick);
      if (price.isZero()) throw new InputError("Invalid limit price");
      const delta = dollars.div(price).minus(decimal(holdings[m.asset] ?? "0"));
      const side: Side = delta.isNegative() ? "sell" : "buy";
      const qty = floor(delta.abs(), m.step),
        value = price.mul(qty);
      if (
        qty.isZero() ||
        qty.lt(decimal(m.minQty)) ||
        value.lt(decimal(m.minValue))
      )
        return [];
      return [
        {
          asset: m.asset,
          symbol: m.symbol,
          assetId: m.assetId,
          side,
          price: price.toFixed(),
          quantity: qty.toFixed(),
          notional: value.toFixed(),
          request: request(m, side, price.toFixed(), qty.toFixed()),
        },
      ];
    })
    .sort((a, b) => Number(a.side === "buy") - Number(b.side === "buy"));
  return {
    venue,
    fixture: snapshot.fixture,
    regime: label,
    budget,
    targets,
    orders,
    estimatedNotional: orders
      .reduce((s, o) => s.plus(o.notional), new D(0))
      .toFixed(),
  };
}
export type Plan = ReturnType<typeof planRebalance>;
