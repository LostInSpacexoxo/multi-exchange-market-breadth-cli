import { createHash } from "node:crypto";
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
import { InputError, type OrderRequest } from "./planner.js";
import { venues, type Venue } from "./market.js";

export function credentials(venue: Venue) {
  if (!venues.includes(venue)) throw new InputError("Unknown venue");
  function need(name: string) {
    const key = venue.toUpperCase() + "_" + name;
    const value = process.env[key];
    if (!value?.trim()) throw new InputError("Missing " + key);
    return value;
  }
  const hl = venue === "hyperliquid";
  const apiKey = hl ? "" : need("API_KEY"),
    apiSecret = need(hl ? "PRIVATE_KEY" : "API_SECRET");
  const apiPass = ["kucoin", "okx", "bitget"].includes(venue)
    ? need("API_PASSPHRASE")
    : undefined;
  const account = venue === "htx" ? need("ACCOUNT_ID") : "";
  const owner = createHash("sha256")
    .update(JSON.stringify([venue, apiKey || apiSecret, account]))
    .digest("hex");
  return { apiKey, apiSecret, apiPass, owner };
}
type Auth = ReturnType<typeof credentials>;
function accepted(value: unknown, filled = false) {
  if (
    (typeof value === "number" && !Number.isSafeInteger(value)) ||
    !["number", "string"].includes(typeof value) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(String(value))
  )
    throw Error("Missing order ID");
  return { orderId: String(value), filled };
}
export async function submit(
  r: OrderRequest,
  { apiKey, apiSecret, apiPass }: Auth,
) {
  const auth = { apiKey, apiSecret };
  switch (r.venue) {
    case "gateio": {
      const x = await new Gate(auth).submitSpotOrder(r.params);
      return accepted(x.id, x.status === "closed");
    }
    case "kucoin": {
      const x = await new Kucoin({
        ...auth,
        apiPassphrase: apiPass,
      }).submitHFOrder(r.params);
      return accepted(x.code === "200000" && x.data.orderId);
    }
    case "coinbase": {
      const x = await new CBAdvancedTradeClient(auth).submitOrder(r.params);
      return accepted(x.success && x.success_response?.order_id);
    }
    case "hyperliquid": {
      const x = await new Hyperliquid({ privateKey: apiSecret }).submitOrder(
        r.params,
      );
      if (x.status === "ok") {
        const s = x.response.data.statuses[0];
        if ("resting" in s) return accepted(s.resting.oid);
        if ("filled" in s) return accepted(s.filled.oid, true);
      }
      throw Error("Order rejected");
    }
    case "kraken": {
      const x = await new Kraken(auth).submitOrder(r.params);
      return accepted(!x.error.length && x.result.txid?.[0]);
    }
    case "htx": {
      const x = await new Htx(auth).submitOrder(r.params);
      return accepted(x.status === "ok" && x.data);
    }
    case "binance": {
      const x = await new MainClient({
        api_key: apiKey,
        api_secret: apiSecret,
      }).submitNewOrder(r.params);
      return accepted(x.orderId, x.status === "FILLED");
    }
    case "bybit": {
      const x = await new RestClientV5({
        key: apiKey,
        secret: apiSecret,
      }).submitOrder(r.params);
      return accepted(x.retCode === 0 && x.result.orderId);
    }
    case "okx": {
      const [x] = await new Okx({ ...auth, apiPass }).submitOrder(r.params);
      return accepted(x.sCode === "0" && x.ordId);
    }
    case "bitget": {
      const x = await new RestClientV2({ ...auth, apiPass }).spotSubmitOrder(
        r.params,
      );
      return accepted(x.code === "00000" && x.data.orderId);
    }
  }
}
export interface Owned {
  venue: Venue;
  symbol: string;
  assetId: number | null;
  orderId: string;
}
export async function cancel(
  { venue, symbol, assetId, orderId }: Owned,
  { apiKey, apiSecret, apiPass }: Auth,
) {
  const auth = { apiKey, apiSecret };
  switch (venue) {
    case "gateio":
      return (
        (
          await new Gate(auth).cancelSpotOrder({
            order_id: orderId,
            currency_pair: symbol,
          })
        ).id === orderId
      );
    case "kucoin": {
      const x = await new Kucoin({
        ...auth,
        apiPassphrase: apiPass,
      }).cancelHFOrder({ orderId, symbol });
      return x.code === "200000" && x.data.orderId === orderId;
    }
    case "coinbase":
      return (
        await new CBAdvancedTradeClient(auth).cancelOrders({
          order_ids: [orderId],
        })
      ).results.some((r) => r.success && r.order_id === orderId);
    case "hyperliquid": {
      if (assetId === null || !Number.isSafeInteger(+orderId)) return false;
      const x = await new Hyperliquid({ privateKey: apiSecret }).cancelOrders({
        cancels: [{ a: assetId, o: +orderId }],
      });
      return x.status === "ok" && x.response.data.statuses[0] === "success";
    }
    case "kraken": {
      const x = await new Kraken(auth).cancelOrder({ txid: orderId });
      return !x.error.length && x.result.count === 1 && !x.result.pending;
    }
    case "htx": {
      const x = await new Htx(auth).cancelOrderById({ orderId, symbol });
      return x.status === "ok" && x.data === orderId;
    }
    case "binance": {
      if (!Number.isSafeInteger(+orderId)) return false;
      const x = await new MainClient({
        api_key: apiKey,
        api_secret: apiSecret,
      }).cancelOrder({ symbol, orderId: +orderId });
      return String(x.orderId) === orderId;
    }
    case "bybit": {
      const x = await new RestClientV5({
        key: apiKey,
        secret: apiSecret,
      }).cancelOrder({ category: "spot", symbol, orderId });
      return x.retCode === 0 && x.result.orderId === orderId;
    }
    case "okx": {
      const [x] = await new Okx({ ...auth, apiPass }).cancelOrder({
        instId: symbol,
        ordId: orderId,
      });
      return x.sCode === "0" && x.ordId === orderId;
    }
    case "bitget": {
      const x = await new RestClientV2({ ...auth, apiPass }).spotCancelOrder({
        symbol,
        orderId,
      });
      return x.code === "00000" && x.data.orderId === orderId;
    }
  }
}
