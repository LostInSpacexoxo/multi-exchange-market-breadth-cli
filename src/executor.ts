import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Decimal } from "decimal.js";
import {
  planRebalance,
  InputError,
  type PlanOptions,
  type Plan,
} from "./planner.js";
import type { Snapshot } from "./snapshot.js";
import type { Venue } from "./market.js";
import { credentials, submit, cancel, type Owned } from "./trading.js";

export const caps = Object.freeze({
  order: 100,
  session: 250,
  daily: 500,
  open: 10,
});
const session = randomUUID();
const day = () => new Date().toISOString().slice(0, 10);
function journal() {
  const dir = join(homedir(), ".market-breadth");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "orders.sqlite"), { timeout: 5000 });
  db.exec(`CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, session TEXT NOT NULL, day TEXT NOT NULL,
 owner TEXT NOT NULL, venue TEXT NOT NULL, symbol TEXT NOT NULL, assetId INTEGER,
 cents INTEGER NOT NULL CHECK(cents>0), status TEXT NOT NULL, orderId TEXT
 ) STRICT`);
  return db;
}
function reserve(db: DatabaseSync, plan: Plan, owner: string) {
  // Charge each order up to the next cent. Include cancelled and uncertain orders in turnover.
  const amounts = plan.orders.map((o) =>
    new Decimal(o.notional)
      .toDecimalPlaces(2, Decimal.ROUND_CEIL)
      .mul(100)
      .toNumber(),
  );
  if (
    amounts.some(
      (n) => !Number.isSafeInteger(n) || n <= 0 || n > caps.order * 100,
    )
  )
    throw new InputError("Per-order cap exceeded");
  const total = amounts.reduce((x, y) => x + y, 0);
  const today = day();
  db.exec("BEGIN IMMEDIATE");
  try {
    const used = db
      .prepare(
        `SELECT
 COALESCE(SUM(cents) FILTER (WHERE day=?),0) AS daily,
 COALESCE(SUM(cents) FILTER (WHERE session=?),0) AS session,
 COUNT(*) FILTER (WHERE status IN ('pending','open')) AS active FROM orders`,
      )
      .get(today, session)!;
    if (Number(used.session) + total > caps.session * 100)
      throw new InputError("Session cap exceeded");
    if (Number(used.daily) + total > caps.daily * 100)
      throw new InputError("Daily cap exceeded");
    if (Number(used.active) + amounts.length > caps.open)
      throw new InputError("Open order cap exceeded");
    const add = db.prepare(
      "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,'pending',NULL)",
    );
    const ids = plan.orders.map((o, i) => {
      const id = randomUUID();
      add.run(
        id,
        session,
        today,
        owner,
        plan.venue,
        o.symbol,
        o.assetId ?? null,
        amounts[i],
      );
      return id;
    });
    db.exec("COMMIT");
    return { ids, today };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export const liveNotice =
  "LIVE orders enabled. Hyperliquid perpetuals: SDK attempts SIEBLY referral and may automatically approve a 0.1% builder fee with a main wallet. Approved orders include the builder fee.";
export function checkLive(venue: Venue) {
  credentials(venue);
}

export async function executeRebalance(
  data: Snapshot,
  options: PlanOptions & { live?: boolean },
) {
  // Only send newly derived SDK arguments, never user-supplied payload previews or notional totals.
  const plan = planRebalance(data, options);
  const submitted: { id: string; orderId: string; filled: boolean }[] = [];
  if (options.live !== true) return { dryRun: true, plan, submitted };
  if (data.fixture !== false || data.markets.some((m) => m.fixture !== false))
    throw new InputError("Fixture execution forbidden");
  const auth = credentials(plan.venue);
  const asOf = data.asOf;
  function fresh() {
    const age = Date.now() - asOf;
    if (!Number.isSafeInteger(age) || age < 0 || age > 120000)
      throw new InputError("Stale snapshot");
  }
  fresh();
  const db = journal();
  try {
    const { ids, today } = reserve(db, plan, auth.owner);
    for (const [i, order] of plan.orders.entries()) {
      let attempted = false;
      try {
        fresh();
        if (day() !== today) throw new InputError("UTC day changed");
        attempted = true;
        const result = await submit(structuredClone(order.request), auth);
        db.prepare("UPDATE orders SET status=?,orderId=? WHERE id=?").run(
          result.filled ? "filled" : "open",
          result.orderId,
          ids[i],
        );
        submitted.push({ id: ids[i], ...result });
      } catch {
        // Never retry or release a request that could have reached the venue.
        for (const id of ids.slice(i + Number(attempted)))
          db.prepare("DELETE FROM orders WHERE status='pending' AND id=?").run(
            id,
          );
        throw new InputError(
          "Execution stopped. Reconcile journal IDs before retrying: " +
            ids.slice(0, i + Number(attempted)).join(", "),
        );
      }
    }
    return { dryRun: false, plan, submitted };
  } finally {
    db.close();
  }
}
export async function cancelOrder(venue: Venue, id: string, live = false) {
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw new InputError("Expected local journal ID");
  const db = journal();
  try {
    const row = db
      .prepare("SELECT * FROM orders WHERE id=? AND venue=? AND status='open'")
      .get(id, venue) as (Owned & { owner: string }) | undefined;
    if (!row) throw new InputError("No matching owned open order");
    const preview = { venue, id, symbol: row.symbol, orderId: row.orderId };
    if (live !== true) return { ...preview, dryRun: true };
    const auth = credentials(venue);
    if (auth.owner !== row.owner) throw new InputError("Order owner mismatch");
    const confirmed = await cancel(row, auth).catch(() => false);
    if (!confirmed)
      throw new InputError(
        "Cancellation unconfirmed. Check venue before retrying",
      );
    db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(id);
    return { ...preview, dryRun: false };
  } finally {
    db.close();
  }
}
