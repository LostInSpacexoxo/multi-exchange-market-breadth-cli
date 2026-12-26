import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { csvCell } from "../dist/index.js";
function cli(...args) {
  return spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8",
    env: { HOME: process.env.HOME },
  });
}
test("CSV preserves quoting and blocks leading spreadsheet formulas", () => {
  for (const value of [
    "=1",
    "+1",
    "-2",
    "@SUM",
    " \t=x",
    "\rtext",
    "\ntext",
    "\uFEFF =1",
    "＝1",
  ])
    assert.ok(csvCell(value).startsWith("\"'"));
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell(-1), '"-1"');
});
test("CLI output formats and explicit dry runs", () => {
  const rows = JSON.parse(
    cli("breadth", "--fixture", "--format", "json").stdout,
  );
  assert.equal(rows.length, 11);
  assert.equal(rows.at(-1).venue, "consensus");
  const lines = cli(
    "beta",
    "--fixture",
    "--venue",
    "gateio",
    "--assets",
    "ETH",
    "--format",
    "ndjson",
  )
    .stdout.trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[1].source, "fixture");
  assert.match(
    cli("beta", "--fixture", "--format", "csv").stdout,
    /^"source","asOf","venue"/,
  );
  assert.match(
    cli("plan-rebalance", "--fixture", "--venue", "okx").stdout,
    /DRY RUN/,
  );
  const result = JSON.parse(
    cli("execute-rebalance", "--fixture", "--venue", "okx", "--format", "json")
      .stdout,
  );
  assert.ok(result.dryRun);
  assert.deepEqual(result.submitted, []);
  assert.match(cli("--version").stdout, /^0\.1\.0/);
});
test("CLI refuses ambiguous or unsafe live flags before network access", () => {
  for (const args of [
    ["--fixture", "--live"],
    ["--live"],
    ["--live=false"],
    ["--live", "--live"],
  ]) {
    const result = cli("execute-rebalance", "--venue", "hyperliquid", ...args);
    assert.equal(result.status, 1);
    if (args.length === 1 && args[0] === "--live") {
      assert.match(result.stderr, /SIEBLY.*0\.1%/);
      assert.match(result.stderr, /Missing HYPERLIQUID_PRIVATE_KEY/);
    }
  }
  assert.equal(cli("breadth", "--live").status, 1);
  assert.equal(
    cli("cancel-order", "--venue", "kraken", "--id", "123").status,
    1,
  );
});
