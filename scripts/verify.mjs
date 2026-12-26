import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
const dir = mkdtempSync(join(tmpdir(), "breadth-pack-"));
const run = (bin, args, cwd = dir) =>
  execFileSync(bin, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
try {
  run("npm", ["pack", "--pack-destination", dir, "--silent"], process.cwd());
  const file = join(dir, name + "-" + version + ".tgz");
  const files = run("tar", ["-tzf", file]).trim().split("\n");
  const expected = [
    "package.json",
    "LICENSE",
    "README.md",
    ...readdirSync("src").flatMap((f) => {
      assert.match(f, /^[a-z]+\.ts$/);
      assert.doesNotMatch(f, /test|spec|mock|fixture|coverage|bench/i);
      return [".js", ".d.ts"].map((ext) => "dist/" + f.slice(0, -3) + ext);
    }),
  ].map((f) => "package/" + f);
  assert.deepEqual(files.sort(), expected.sort());
  const suspect =
    /\/workspace\b|\/home\/box\b|-----BEGIN [^\n]*PRIVATE KEY-----|(?:npm_|ghp_|github_pat_)[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16}|(?:api[_-]?(?:key|secret)|private[_-]?key|passphrase|password|token)["']?\s*[:=]\s*["'][^"'\n]{8,}["']|\b[\da-f]{64}\b/i;
  for (const entry of files) {
    const contents = run("tar", ["-xOzf", file, entry]);
    assert(
      !suspect.test(contents),
      "Potential local path or secret in " + entry,
    );
  }
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", file]);
  const cli = join(dir, "node_modules", ".bin", name);
  assert.match(run(cli, ["--help"]), /execute-rebalance/);
  assert.equal(run(cli, ["--version"]).trim(), version);
  const examples = [
    ...readFileSync("README.md", "utf8").matchAll(/```text\n([\s\S]*?)```/g),
  ];
  assert.equal(examples.length, 2);
  assert.equal(
    run(cli, [
      "breadth",
      "--fixture",
      "--venues",
      "binance,coinbase",
      "--assets",
      "BTC,ETH,AVAX",
      "--top",
      "1",
    ]),
    examples[0][1],
  );
  assert.equal(
    run(cli, [
      "plan-rebalance",
      "--fixture",
      "--venue",
      "binance",
      "--assets",
      "BTC,ETH",
      "--budget",
      "50",
    ]),
    examples[1][1],
  );
  const consumer = `
 import {adapters,venues,analyze,snapshot,executeRebalance} from '${name}'
 const data=await snapshot({fixture:true,assets:['ETH','BTC']})
 if(venues.length!==10||Object.keys(adapters).length!==10||analyze(data).length!==11) throw Error()
 const result=await executeRebalance(data,{venue:'binance'})
 if(!result.dryRun||!result.plan.orders.length)throw Error()
 `;
  writeFileSync(join(dir, "consumer.mjs"), consumer);
  run(process.execPath, ["consumer.mjs"]);
  writeFileSync(
    join(dir, "consumer.mts"),
    consumer + "\nconst price: string=result.plan.orders[0].price\n",
  );
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2024",
    "consumer.mts",
  ]);
  console.log(
    "Verified " +
      files.length +
      " tarball files, clean install, CLI, ESM and declarations",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
