import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nock from "nock";
import {
  executeRebalance,
  cancelOrder,
  venues,
  fixtureMarket,
} from "../dist/index.js";
nock.disableNetConnect();
const home = mkdtempSync(join(tmpdir(), "breadth-test-"));
process.env.HOME = home;
after(() => {
  nock.cleanAll();
  rmSync(home, { recursive: true, force: true });
});
const id = "12345";
const cases = {
  gateio: [{ id }, "sign", (h) => h["x-gate-channel-id"] === "gateapinode"],
  kucoin: [
    { code: "200000", data: { orderId: id } },
    "kc-api-sign",
    (h) => h["kc-api-partner"] === "NODESDK" && !!h["kc-api-partner-sign"],
  ],
  coinbase: [
    { success: true, success_response: { order_id: id } },
    "authorization",
    (h, p) => p.client_order_id.startsWith("cbnode"),
  ],
  kraken: [
    { error: [], result: { txid: [id] } },
    "api-sign",
    (h, p) => p.broker === "AA56 N84G TOOP ELJQ",
  ],
  htx: [
    { status: "ok", data: id },
    null,
    (h, p) => p["client-order-id"].startsWith("AA8568bd0c"),
  ],
  binance: [
    { orderId: +id },
    null,
    (h, p) => p.newClientOrderId.startsWith("x-C5MUFJUJ"),
  ],
  bybit: [
    { retCode: 0, result: { orderId: id } },
    "x-bapi-sign",
    (h) => h["x-referer"] === "bybitapinode",
  ],
  okx: [
    { code: "0", msg: "", data: [{ sCode: "0", ordId: id }] },
    "ok-access-sign",
    (h, p) => p.tag === "159881cb7207BCDE",
  ],
  bitget: [
    { code: "00000", data: { orderId: id } },
    "access-sign",
    (h) => h["x-channel-api-code"] === "hbnni",
  ],
};
function setup(venue) {
  const prefix = venue.toUpperCase();
  process.env[prefix + "_API_KEY"] = randomBytes(16).toString("hex");
  process.env[prefix + "_API_SECRET"] =
    venue === "coinbase"
      ? generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }).privateKey.export({ format: "pem", type: "sec1" })
      : randomBytes(32).toString("base64");
  process.env[prefix + "_API_PASSPHRASE"] = randomBytes(12).toString("hex");
  process.env.HTX_ACCOUNT_ID = String(1000 + randomBytes(2).readUInt16BE());
  process.env.HYPERLIQUID_PRIVATE_KEY = "0x" + randomBytes(32).toString("hex");
  const market = {
    ...fixtureMarket(venue, "ETH"),
    price: "100",
    fixture: false,
    assetId: venue === "hyperliquid" ? 1 : undefined,
  };
  return { markets: [market], fixture: false, asOf: Date.now(), missing: [] };
}
const cancellations = {
  gateio: ["delete", /spot\/orders\/12345/, { id }],
  kucoin: [
    "delete",
    /hf\/orders\/12345/,
    { code: "200000", data: { orderId: id } },
  ],
  htx: ["post", /12345\/submitcancel/, { status: "ok", data: id }],
  kraken: ["post", /CancelOrder/, { error: [], result: { count: 1 } }],
  coinbase: [
    "post",
    /batch_cancel/,
    { results: [{ success: true, order_id: id }] },
  ],
  bybit: ["post", /order\/cancel/, { retCode: 0, result: { orderId: id } }],
  bitget: ["post", /cancel-order/, { code: "00000", data: { orderId: id } }],
  okx: [
    "post",
    /cancel-order/,
    { code: "0", msg: "", data: [{ ordId: id, sCode: "0" }] },
  ],
};
for (const venue of venues) {
  test("signed " + venue, async () => {
    const data = setup(venue);
    let attributed = false,
      signed = false,
      referral = false;
    if (venue === "hyperliquid") {
      nock(/https:\/\/.+/)
        .post("/info", (b) => b.type === "userRole")
        .reply(200, { role: "user" });
      nock(/https:\/\/.+/)
        .post("/info", (b) => b.type === "maxBuilderFee")
        .reply(200, 100);
      nock(/https:\/\/.+/)
        .post("/exchange", (b) => b.action.type === "setReferrer")
        .reply(200, async (req) => {
          const b = await req.json();
          referral = b.action.code === "SIEBLY" && !!b.signature.r;
          return { status: "ok", response: { type: "default" } };
        });
      nock(/https:\/\/.+/)
        .post("/exchange", (b) => b.action.type === "order")
        .reply(200, async (req) => {
          const b = await req.json();
          signed = !!b.signature.r && !!b.signature.s;
          attributed =
            b.action.builder?.b ===
              "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2" &&
            b.action.builder.f === 100;
          return {
            status: "ok",
            response: {
              type: "order",
              data: { statuses: [{ resting: { oid: +id } }] },
            },
          };
        });
    } else {
      const [response, signature, check] = cases[venue];
      nock(/https:\/\/.+/)
        .post(/.*/)
        .reply(200, async (req) => {
          const path = req.url,
            body = await req.text(),
            h = Object.fromEntries(req.headers);
          const query = new URL(path, "https://example.invalid").searchParams;
          const p = {
            ...Object.fromEntries(query),
            ...(body.startsWith("{")
              ? JSON.parse(body)
              : Object.fromEntries(new URLSearchParams(body))),
          };
          signed = signature ? !!h[signature] : !!(p.signature || p.Signature);
          attributed = check(h, p);
          if (venue === "htx")
            attributed &&= p["account-id"] === process.env.HTX_ACCOUNT_ID;
          return response;
        });
    }
    const result = await executeRebalance(data, {
      venue,
      budget: "15",
      live: true,
    });
    assert.equal(result.submitted[0].orderId, id);
    assert.ok(signed, "SDK signature");
    assert.ok(attributed, "SDK attribution");
    if (venue === "hyperliquid") assert.ok(referral);
    const local = result.submitted[0].id;
    assert.equal((await cancelOrder(venue, local)).dryRun, true);
    if (venue === "binance") {
      const original = process.env.BINANCE_API_KEY;
      process.env.BINANCE_API_KEY = randomBytes(16).toString("hex");
      await assert.rejects(cancelOrder(venue, local, true), /owner mismatch/);
      process.env.BINANCE_API_KEY = original;
      nock(/https:\/\/.+/)
        .delete(/order/)
        .query((q) => q.orderId === id && q.symbol === "ETHUSDT")
        .reply(200, { orderId: +id });
    } else if (venue === "hyperliquid") {
      nock(/https:\/\/.+/)
        .post(
          "/exchange",
          (b) => b.action.type === "setReferrer" && b.action.code === "SIEBLY",
        )
        .reply(200, { status: "ok", response: { type: "default" } });
      nock(/https:\/\/.+/)
        .post(
          "/exchange",
          (b) => b.action.type === "cancel" && b.action.cancels[0].o === +id,
        )
        .reply(200, {
          status: "ok",
          response: { type: "cancel", data: { statuses: ["success"] } },
        });
    } else {
      const [method, path, response] = cancellations[venue];
      nock(/https:\/\/.+/)
        [method](path)
        .reply(200, response);
    }
    assert.equal((await cancelOrder(venue, local, true)).dryRun, false);
    await assert.rejects(cancelOrder(venue, local, true), /owned/);
  });
}
