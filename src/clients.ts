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

interface Keys {
  apiKey?: string;
  apiSecret?: string;
  apiPass?: string;
}
// Keep the SDK transport and attribution defaults. Bound request time and prevent redirects.
const network = { timeout: 15000, maxRedirects: 0 };
export function clients({ apiKey, apiSecret, apiPass }: Keys = {}) {
  const keys = { apiKey, apiSecret };
  return {
    gateio: () => new Gate(keys, { ...network }),
    htx: () => new Htx(keys, { ...network }),
    kraken: () => new Kraken(keys, { ...network }),
    kucoin: () =>
      new Kucoin({ ...keys, apiPassphrase: apiPass }, { ...network }),
    coinbase: () => new CBAdvancedTradeClient(keys, { ...network }),
    okx: () => new Okx({ ...keys, apiPass }, { ...network }),
    hyperliquid: () =>
      new Hyperliquid({ privateKey: apiSecret }, { ...network }),
    bybit: () =>
      new RestClientV5({ key: apiKey, secret: apiSecret }, { ...network }),
    binance: () =>
      new MainClient(
        { api_key: apiKey, api_secret: apiSecret },
        { ...network },
      ),
    bitget: () => new RestClientV2({ ...keys, apiPass }, { ...network }),
  };
}
