import { test } from "node:test";
import assert from "node:assert/strict";
import { venues, snapshot, analyze, betas } from "../dist/index.js";
test("fixtures cover each venue deterministically", async () => {
  const s = await snapshot({ fixture: true });
  assert.deepEqual(s, await snapshot({ fixture: true }));
  assert.equal(s.markets.length, 100);
  assert.equal(analyze(s).length, venues.length + 1);
  assert.ok(betas(s).every((row) => row.samples === 24 && row.beta !== null));
});
