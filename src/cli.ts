#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import {
  analyze,
  betas,
  snapshot,
  venues,
  cancelOrder,
  executeRebalance,
  liveNotice,
  checkLive,
  InputError,
  table,
  csv,
  type Venue,
} from "./index.js";

const help = `multi-exchange-market-breadth-cli <command> [options]
  breadth             Venue statistics, consensus and movers [--top 3]
  beta                Rolling hourly returns versus BTC [--window 24]
  plan-rebalance      Preview regime weights and SDK limit order parameters
  execute-rebalance   Dry run unless --live is supplied
  cancel-order        Preview cancellation by local --id UUID, or use --live

  --assets BTC,ETH    Base symbols (default ten majors)
  --venues LIST       Comma-separated venues for breadth or beta
  --venue NAME        Single venue (required for planning, execution and cancellation)
  --budget 100        Target portfolio value in quote units
  --holdings JSON     Base quantities as decimal strings, e.g. '{"BTC":"0.001"}'
  --fixture           Deterministic offline market data, incompatible with --live
  --format FORMAT     table (default), json, ndjson or csv
  --help, --version

Venues: ${venues.join(", ")}
Hyperliquid uses perpetuals. Live SDK calls can set the SIEBLY referral
and approve a 0.1% builder fee on a main wallet. See README before trading.`;
const str = { type: "string" } as const,
  flag = { type: "boolean" } as const;
function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      tokens: true,
      options: {
        help: { ...flag, short: "h" },
        version: { ...flag, short: "v" },
        fixture: flag,
        live: flag,
        venue: str,
        venues: str,
        assets: str,
        budget: str,
        holdings: str,
        window: str,
        top: str,
        id: str,
        format: str,
      },
    });
  } catch {
    throw new InputError("Invalid arguments. See --help");
  }
}
function holdings(text?: string) {
  try {
    return JSON.parse(text ?? "{}") as Record<string, string>;
  } catch {
    throw new InputError("Invalid holdings JSON");
  }
}
async function main() {
  const { values: v, positionals, tokens } = parse();
  if (v.version)
    return console.log(
      JSON.parse(
        readFileSync(new URL("../package.json", import.meta.url), "utf8"),
      ).version,
    );
  if (v.help || !tokens.length) return console.log(help);
  const [cmd] = positionals;
  const analytics = cmd === "breadth" || cmd === "beta";
  const trading = cmd === "execute-rebalance" || cmd === "cancel-order";
  if (
    positionals.length !== 1 ||
    (!analytics && !trading && cmd !== "plan-rebalance")
  )
    throw new InputError("Expected one command. See --help");
  const allowed = [
    "venue",
    "format",
    ...(cmd === "cancel-order" ? ["id"] : ["fixture", "assets"]),
    ...(analytics
      ? ["venues", cmd === "beta" ? "window" : "top"]
      : cmd === "cancel-order"
        ? []
        : ["budget", "holdings"]),
    ...(trading ? ["live"] : []),
  ];
  if (
    Object.keys(v).some((k) => !allowed.includes(k)) ||
    tokens.filter((t) => t.kind === "option").length !== Object.keys(v).length
  )
    throw new InputError("Duplicate or unsupported option. See --help");
  const format = v.format ?? "table";
  if (!["json", "ndjson", "csv", "table"].includes(format))
    throw new InputError("Invalid format");
  function output(
    rows: Record<string, unknown>[],
    render: () => string,
    json: unknown = rows,
  ) {
    if (format === "table") console.log(render());
    if (format === "json") console.log(JSON.stringify(json, null, 2));
    if (format === "ndjson")
      console.log(rows.map((r) => JSON.stringify(r)).join("\n"));
    if (format === "csv") console.log(csv(rows));
  }
  const venue = v.venue as Venue;
  if ((!analytics || v.venue !== undefined) && !venues.includes(venue))
    throw new InputError("Expected --venue NAME");
  if (v.venue && v.venues !== undefined)
    throw new InputError("Choose --venues or --venue");
  if (v.live) {
    console.error(liveNotice);
    if (v.fixture) throw new InputError("Cannot combine --fixture and --live");
    checkLive(venue);
  }
  if (cmd === "cancel-order") {
    const result = await cancelOrder(venue, v.id ?? "", v.live);
    return output([result], () => table([result]), result);
  }
  const window = Number(v.window ?? 24),
    count = Number(v.top ?? 3);
  if (
    !Number.isInteger(window) ||
    window < 2 ||
    window > 72 ||
    !Number.isInteger(count) ||
    count < 1
  )
    throw new InputError("Expected window 2–72 and positive mover count");
  const selected = venue
    ? [venue]
    : (v.venues?.split(",") as Venue[] | undefined);
  const assets = v.assets?.toUpperCase().split(",");
  if (cmd === "beta" && assets && !assets.includes("BTC"))
    assets.unshift("BTC");
  const data = await snapshot({ venues: selected, assets, fixture: v.fixture });
  if (data.missing.length)
    console.error(
      "Missing markets: " +
        data.missing.map((m) => m.venue + "/" + m.asset).join(", "),
    );
  const source = data.fixture ? "fixture" : "public";
  const stamp = { source, asOf: new Date(data.asOf).toISOString() };
  const title = source + " · " + stamp.asOf;
  if (cmd === "beta") {
    const rows = betas(data, window);
    return output(
      rows.map((r) => ({ ...stamp, ...r })),
      () => title + "\n" + table(rows),
    );
  }
  if (cmd === "breadth") {
    const rows = analyze(data, count);
    const stats = rows.map((r) => ({
      venue: r.venue,
      up: r.advancing,
      down: r.declining,
      flat: r.unchanged,
      "A/D": r.ratio,
      "up%": r.breadthPct,
      net: r.net,
      score: r.netScore,
      "mean%": r.mean,
      "med%": r.median,
      sd: r.stdDev,
      iqr: r.iqr,
      regime: r.regime,
    }));
    const list = (items: (typeof rows)[number]["top"]) =>
      items.map((m) => m.asset + " " + m.returnPct.toFixed(2) + "%").join(", ");
    const movers = rows.map((r) => ({
      venue: r.venue,
      top: list(r.top),
      bottom: list(r.bottom),
    }));
    return output(
      rows.map((r) => ({ ...stamp, ...r })),
      () => [title, table(stats), table(movers)].join("\n"),
    );
  }
  const result = await executeRebalance(data, {
    venue,
    budget: v.budget,
    holdings: holdings(v.holdings),
    live: v.live,
  });
  const { plan, dryRun, submitted } = result;
  const rows = plan.targets.map((t) => {
    const i = plan.orders.findIndex((o) => o.asset === t.asset);
    return {
      ...stamp,
      dryRun,
      venue,
      regime: plan.regime,
      ...t,
      ...plan.orders[i],
      ...submitted[i],
    };
  });
  output(
    rows,
    () =>
      [
        title +
          " · " +
          (dryRun ? "DRY RUN" : "LIVE") +
          " · " +
          venue +
          " · " +
          plan.regime +
          " · gross " +
          plan.estimatedNotional,
        table(
          rows.map((r) => ({
            asset: r.asset,
            weight: r.weight,
            side: r.side,
            quantity: r.quantity,
            price: r.price,
            notional: r.notional,
            id: r.id,
          })),
        ),
        ...plan.orders.map(
          (o) => o.request.method + " " + JSON.stringify(o.request.params),
        ),
      ].join("\n"),
    { ...stamp, ...result },
  );
}
main().catch((error) => {
  console.error(
    error instanceof InputError
      ? error.message
      : "Command failed. Check input, market availability and journal access.",
  );
  process.exitCode = 1;
});
