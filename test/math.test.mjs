import { test } from "node:test";
import assert from "node:assert/strict";
import {
  breadth,
  dispersion,
  consensus,
  btcBeta,
  regime,
} from "../dist/index.js";

test("advance, decline, ties, undefined ratios and snapshot net breadth", () => {
  assert.deepEqual(breadth([1, 2, -2, 0]), {
    total: 4,
    advancing: 2,
    declining: 1,
    unchanged: 1,
    ratio: 2,
    breadthPct: 50,
    net: 1,
    netScore: 25,
  });
  assert.equal(breadth([1]).ratio, null);
  assert.throws(() => breadth([]));
  assert.throws(() => breadth([NaN]));
});
test("population statistics and interpolated quartiles", () => {
  const rows = [3, 0, 1, 2].map((returnPct) => ({
    asset: String(returnPct),
    returnPct,
  }));
  const d = dispersion(rows, 1);
  assert.equal(d.mean, 1.5);
  assert.equal(d.median, 1.5);
  assert.equal(d.stdDev, Math.sqrt(1.25));
  assert.equal(d.iqr, 1.5);
  assert.equal(d.top[0].asset, "3");
  assert.equal(d.bottom[0].asset, "0");
});
test("regimes and votes", () => {
  for (const [returns, label] of [
    [[1, 2, 3], "broad-risk-on"],
    [[-1, -1, 0], "broad-risk-off"],
    [[6, -1, -1, 0], "narrow-leadership"],
    [[1, -2], "choppy-dispersion"],
  ])
    assert.equal(regime(returns), label);
  const votes = consensus(
    [
      ["BTC", 1],
      ["BTC", -5],
      ["ETH", 1],
    ].map(([asset, returnPct]) => ({ asset, returnPct })),
  );
  assert.equal(votes.unchanged, 1);
  assert.equal(votes.advancing, 1);
});
test("align UTC intervals, discard gaps, order bars and bound the rolling window", () => {
  const candles = (xs) =>
    xs.flatMap((close, i) => (close ? [{ time: i * 3600000, close }] : []));
  const btc = candles([100, 110, 99, 100, 100, 120]);
  const other = candles([100, 120, 96, null, 200, 280])
    .reverse()
    .map((c) => ({ ...c, time: c.time + 12 }));
  const result = btcBeta(other, btc, 5);
  assert.equal(result.samples, 3);
  assert.ok(Math.abs(result.beta - 2) < 1e-10);
  assert.ok(Math.abs(result.correlation - 1) < 1e-10);
  assert.equal(btcBeta(other, btc, 2).samples, 1);
  assert.equal(btcBeta(btc, candles([1, 1, 1])).beta, null);
});
