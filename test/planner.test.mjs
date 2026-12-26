import { test } from "node:test";
import assert from "node:assert/strict";
import { planRebalance, snapshot, venues } from "../dist/index.js";

test("round to non-power-of-ten ticks and lots, handle sells and dust", async () => {
  const s = await snapshot({
    venues: ["binance"],
    fixture: true,
    assets: ["BTC"],
  });
  Object.assign(s.markets[0], { price: "10.039", tick: "0.05", step: "0.25" });
  const plan = planRebalance(s, { venue: "binance", budget: "24.99" });
  assert.equal(plan.orders[0].price, "10");
  assert.equal(plan.orders[0].quantity, "2.25");
  assert.equal(plan.orders[0].notional, "22.5");
  assert.equal(plan.orders[0].request.params.quantity, "2.25");
  assert.equal(
    planRebalance(s, { venue: "binance", budget: "10", holdings: { BTC: "2" } })
      .orders[0].side,
    "sell",
  );
  assert.equal(
    planRebalance(s, { venue: "binance", budget: "1" }).orders.length,
    0,
  );
});
test("risk-off targets cash, incomplete data fails closed", async () => {
  const s = await snapshot({ venues: ["okx"], fixture: true, assets: ["BTC"] });
  s.markets[0].returnPct = -1;
  assert.equal(planRebalance(s, { venue: "okx" }).targets[0].weight, 0);
  s.missing.push({ venue: "okx", asset: "SOL" });
  assert.throws(() => planRebalance(s, { venue: "okx" }));
});
test("all venues preview limit requests", async () => {
  const s = await snapshot({ fixture: true, assets: ["BTC", "ETH"] });
  for (const venue of venues) {
    const p = planRebalance(s, { venue });
    assert.equal(p.orders.length, 2);
    assert.equal(p.orders[0].request.venue, venue);
    assert.equal(p.targets[0].weight, 0.5);
  }
});
