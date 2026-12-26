import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import nock from "nock";
import { cancelOrder, executeRebalance, snapshot } from "../dist/index.js";
nock.disableNetConnect();
const home = mkdtempSync(join(tmpdir(), "breadth-guards-"));
process.env.HOME = home;
after(() => {
  nock.cleanAll();
  rmSync(home, { recursive: true, force: true });
});
test("dry default, explicit intent, hard limits and uncertain exposure", async () => {
  const options = { venue: "binance", budget: "20", live: true };
  const s = await snapshot({
    venues: ["binance"],
    assets: ["ETH"],
    fixture: true,
  });
  delete process.env.BINANCE_API_KEY;
  assert.ok((await executeRebalance(s, { venue: "binance" })).dryRun);
  assert.ok((await executeRebalance(s, { ...options, live: "true" })).dryRun);
  await assert.rejects(executeRebalance(s, options), /Fixture/);
  s.fixture = false;
  await assert.rejects(executeRebalance(s, options), /Fixture/);
  s.markets[0].fixture = false;
  await assert.rejects(executeRebalance(s, options), /BINANCE_API_KEY/);
  process.env.BINANCE_API_KEY = randomBytes(16).toString("hex");
  process.env.BINANCE_API_SECRET = randomBytes(32).toString("hex");
  await assert.rejects(executeRebalance(s, options), /Stale/);
  s.asOf = Date.now();
  await assert.rejects(cancelOrder("binance", randomUUID(), true), /owned/);
  await assert.rejects(
    executeRebalance(s, { ...options, budget: "101" }),
    /Per-order/,
  );
  const tinyLot = {
    ...s.markets[0],
    price: "1",
    step: "0.00000000000000000001",
  };
  await assert.rejects(
    executeRebalance(
      { ...s, markets: [tinyLot] },
      { ...options, budget: "100.00000000000000000001" },
    ),
    /Per-order/,
  );
  const basket = (n) => ({
    ...s,
    markets: Array.from({ length: n }, (_, i) => ({
      ...s.markets[0],
      asset: "A" + i,
      symbol: "A" + i + "USDT",
    })),
  });
  await assert.rejects(
    executeRebalance(basket(3), { ...options, budget: "270" }),
    /Session/,
  );
  await assert.rejects(
    executeRebalance(basket(11), { ...options, budget: "110" }),
    /Open order/,
  );
  nock(/https:\/\/.+/)
    .post(/.*/)
    .reply(500, { message: process.env.BINANCE_API_SECRET });
  await assert.rejects(
    executeRebalance(basket(2), options),
    (e) =>
      e.message.startsWith("Execution stopped") &&
      !e.message.includes(process.env.BINANCE_API_SECRET),
  );
  const db = new DatabaseSync(join(home, ".market-breadth", "orders.sqlite"));
  try {
    const rows = db.prepare("select * from orders").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "pending");
    await assert.rejects(cancelOrder("binance", rows[0].id, true), /owned/);
    db.exec(
      "update orders set cents=49900,session='previous',status='cancelled'",
    );
    await assert.rejects(executeRebalance(s, options), /Daily/);
  } finally {
    db.close();
  }
});
