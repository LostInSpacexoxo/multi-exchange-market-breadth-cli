import { venues, snapshot, analyze, betas } from "../dist/index.js";
if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Keyless network tests require RUN_LIVE_TESTS=1");
  process.exit(1);
}
let passed = 0;
for (const venue of venues) {
  try {
    const s = await snapshot({ venues: [venue], assets: ["BTC", "ETH"] });
    if (
      s.fixture ||
      s.missing.length ||
      analyze(s)[0].total !== 2 ||
      betas(s).some((b) => b.samples < 2 || b.beta === null)
    )
      throw Error();
    console.log(
      venue,
      "PASS",
      s.markets
        .map((m) => m.asset + " " + m.candles.length + " candles")
        .join(", "),
    );
    passed++;
  } catch {
    console.error(venue, "FAIL ticker, rules, candles or beta unavailable");
  }
}
console.log(passed + "/" + venues.length + " passed");
if (passed !== venues.length) process.exitCode = 1;
