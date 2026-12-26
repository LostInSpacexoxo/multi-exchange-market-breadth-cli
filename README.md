# multi-exchange-market-breadth-cli

Compare 24-hour market breadth and return dispersion across ten venues, measure each asset’s sensitivity to BTC and preview a basket rebalance. Node.js 24+ with npm. MIT licensed.

```sh
npm install multi-exchange-market-breadth-cli
npx multi-exchange-market-breadth-cli breadth --fixture
```

> **Hyperliquid referral and 0.1% builder fee**
>
> Hyperliquid uses **perpetuals**. On a live order or cancellation the SDK can attempt to set the **SIEBLY** referral. With a main-wallet private key it may also submit a builder approval automatically in the background. Approved orders include the Siebly builder code at **0.1%**. An agent wallet cannot grant that approval. If the approval check fails, the SDK can warn and proceed without the builder. Review the [SDK behavior](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) before supplying a key.

To install from GitHub with the TypeScript build enabled, use

```sh
npm install github:LostInSpacexoxo/multi-exchange-market-breadth-cli
npx multi-exchange-market-breadth-cli --help
```

## Read markets

Public reads require no API keys. Add `--fixture` for deterministic, synthetic prices, rules and candles without network access. The default universe is BTC, ETH, SOL, XRP, DOGE, ADA, LINK, AVAX, SUI and LTC on all ten venues. Supply base symbols with `--assets`. Use `--venue` for one exchange or `--venues` for a comma-separated selection.

```sh
npx multi-exchange-market-breadth-cli breadth --fixture --venues binance,coinbase --assets BTC,ETH,AVAX --top 1
```

**Fixture output** from that command

```text
fixture · 2025-01-04T02:00:00.000Z
venue      up  down  flat  A/D  up%      net  score    mean%  med%  sd      iqr  regime
binance    2   1     0     2    66.6667  1    33.3333  0.9    1.9   2.1602  2.5  broad-risk-on
coinbase   2   1     0     2    66.6667  1    33.3333  1.1    2.1   2.1602  2.5  broad-risk-on
consensus  2   1     0     2    66.6667  1    33.3333  1      2     2.1602  2.5  broad-risk-on
venue      top        bottom
binance    ETH 2.90%  AVAX -2.10%
coinbase   ETH 3.10%  AVAX -1.90%
consensus  ETH 3.00%  AVAX -2.00%
```

For keyless network reads, omit `--fixture`.

```sh
npx multi-exchange-market-breadth-cli breadth --format json
npx multi-exchange-market-breadth-cli beta --assets ETH,SOL --window 48 --format ndjson
npx multi-exchange-market-breadth-cli breadth --venue coinbase --format csv > breadth.csv
```

The default format is `table`. JSON preserves nested results. NDJSON and CSV emit a row per venue, beta pair or target, with nested CSV values encoded as JSON. CSV quotes all cells and prefixes formula-like text with an apostrophe. Diagnostics go to stderr. Missing markets are reported and omitted from analytics. A completely empty snapshot fails. Regional restrictions and API limits can affect coverage.

### Interpreting the results

- **Breadth** counts positive, negative and zero 24-hour returns. A/D is advances divided by declines, undefined when declines are zero. Breadth is 100 × advances / total. Net is advances minus declines. The McClellan-style snapshot score is 100 × net / total. It has no historical EMA smoothing.
- **Consensus** counts one vote per asset by summing the signs of available venue returns. Ties count as unchanged. For consensus dispersion, ranking and regime, each asset contributes its mean venue return once.
- **Dispersion** uses percentage points, population standard deviation and linearly interpolated quartiles. IQR is the 75th minus the 25th percentile. The default ranking shows three movers at each end.
- **Beta** adds BTC to the CLI selection and aligns hourly closes per venue by UTC opening hour. Only adjacent, completed bars shared by both series contribute simple returns. The rolling window ends at the newest bar in either series and spans 2–72 hours (default 24). Check `samples` for gaps. Beta is covariance divided by BTC variance. Correlation is Pearson’s r. Fewer than two observations or zero denominator yield `null` (— in tables).
- Kraken anchors the ticker price to the hourly open 24 hours before the current UTC hour. Hyperliquid compares mid price (mark as fallback) to the previous day’s price. USD and USDT values are compared at par.

## Plan a rebalance

Use one venue per basket. The budget is the target portfolio value in quote units, including any cash reserve. Supply current **base quantities** as decimal strings. Omitted assets start at zero. The CLI does not fetch private balances, infer positions or check available margin.

```sh
npx multi-exchange-market-breadth-cli plan-rebalance --fixture --venue binance --assets BTC,ETH --budget 50
```

**Fixture output**

```text
fixture · 2025-01-04T02:00:00.000Z · DRY RUN · binance · broad-risk-on · gross 49.59
asset  weight  side  quantity  price  notional  id
BTC    0.5     buy   0.00041   60000  24.6      —
ETH    0.5     buy   0.00833   3000   24.99     —
submitNewOrder {"symbol":"BTCUSDT","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"60000","quantity":"0.00041"}
submitNewOrder {"symbol":"ETHUSDT","side":"BUY","type":"LIMIT","timeInForce":"GTC","price":"3000","quantity":"0.00833"}
```

The planner applies the first matching rule to the selected venue. Each basket divides the invested fraction equally among its assets.

| Regime | Rule | Invested |
| --- | --- | ---: |
| broad-risk-on | At least two thirds advance and mean return is positive | 100% |
| broad-risk-off | At least two thirds decline and mean return is negative | 0% |
| narrow-leadership | At most half advance and mean return is positive | 50% |
| choppy-dispersion | All other cases | 25% |

Limit prices round down to ticks. Absolute differences from target quantities round down to lot steps. Orders below known minima are omitted. Sells come first and Hyperliquid sells are reduce-only. The estimated gross is the sum of absolute order notionals before fees. The preview shows SDK arguments before signing, SDK-generated IDs and attribution. HTX substitutes the account ID at submission. Fixture rules and asset indices are illustrative.

## Execution and cancellation

Both commands default to **dry run**. Execution takes a fresh snapshot each invocation, so review conditions and holdings again before enabling live orders. No fixture can be sent live.

```sh
npx multi-exchange-market-breadth-cli execute-rebalance --venue binance --assets BTC,ETH --budget 50 --holdings '{"BTC":"0.001"}' --format json
npx multi-exchange-market-breadth-cli cancel-order --venue binance --id "$LOCAL_JOURNAL_ID"
```

To submit real requests, append `--live` to the intended command and supply the matching variables through the process environment. Never pass credentials on the command line. Use trading-only permissions. Both actions print the Hyperliquid notice to stderr when live.

| Venue | Environment variables |
| --- | --- |
| gateio, kraken, binance, bybit | Uppercase venue prefix followed by `_API_KEY` and `_API_SECRET`, for example `BINANCE_API_KEY` and `BINANCE_API_SECRET` |
| kucoin, bitget, okx | Same convention plus `_API_PASSPHRASE` |
| coinbase | `COINBASE_API_KEY` (key name) and `COINBASE_API_SECRET` (PEM private key) |
| htx | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_ACCOUNT_ID` |
| hyperliquid | `HYPERLIQUID_PRIVATE_KEY` |

Hard limits are **100 per order**, **250 per process**, **500 per UTC day** in quote units and **10 open or pending orders** across the local journal. Each order rounds up to cents for cap checks. These limits cover this tool’s orders in one home directory. They cannot see other trading clients or machines.

The SQLite journal at `~/.market-breadth/orders.sqlite` reserves the entire basket before submission. Keep it private and persistent. Incomplete venue coverage, snapshots over two minutes old and missing credentials block execution. A live result pairs a local `id` with the venue `orderId` in `submitted`. Set `LOCAL_JOURNAL_ID` to the local UUID. Cancellation uses the stored symbol and exchange ID and requires the same credential identity for live calls.

The basket is sequential. A failure can leave earlier orders working. Uncertain requests stay pending and consume limits. There is no automatic retry or background fill reconciliation. Later fills can still count as open locally, and a cancellation acknowledgement can precede final settlement. Verify outstanding orders directly with the venue before retrying or reconciling the journal. Cancellation never restores turnover capacity.

## ESM library

```js
import {
  snapshot, analyze, betas, planRebalance, executeRebalance,
} from 'multi-exchange-market-breadth-cli'

const data = await snapshot({ fixture: true, venues: ['binance'], assets: ['BTC', 'ETH'] })
console.log(analyze(data), betas(data, 24))
const options = { venue: 'binance', budget: '50' }
console.log(planRebalance(data, options))
console.log(await executeRebalance(data, options)) // dry run
```

The package includes TypeScript declarations. Named adapters and `adapters[venue]` accept a base symbol and return a normalized market with millisecond OHLCV bars. Pure functions include `breadth`, `consensus`, `dispersion`, `regime` and `btcBeta`. Feed the executor trusted snapshots. The library equivalent of the live flag is `live: true` for execution or the third argument of `cancelOrder(venue, id, true)`.

## Exchange SDKs

We use the Siebly SDKs because their typed requests and responses make exchange integration easy, and their signing helpers handle each venue’s authentication. They also provide WebSocket reconnect handling for streaming applications. This CLI uses REST snapshots and keeps the SDKs’ broker, referral and builder behavior intact.

| Adapter | Market | npm | GitHub |
| --- | --- | --- | --- |
| gateio | USDT spot | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) |
| kucoin | USDT spot | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) |
| coinbase | USD spot | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | USD perpetuals | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) |
| kraken | USD spot | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) |
| htx | USDT spot | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) |
| binance | USDT spot | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) |
| bybit | USDT spot | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) |
| okx | USDT spot | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) |
| bitget | USDT spot | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests mock public and signed SDK transports with generated disposable keys. Package verification requires `tar` and npm registry access. It checks the archive contents, installs into a temporary directory and tests the installed CLI, ESM exports and TypeScript declarations.

`RUN_LIVE_TESTS=1 npm run test:live` explicitly enables public BTC and ETH ticker, instrument, candle and analytics checks for every venue, including Coinbase public Advanced Trade products and candles. It needs no credentials and never calls order methods. Without that opt-in or if a venue fails, the command exits nonzero.
