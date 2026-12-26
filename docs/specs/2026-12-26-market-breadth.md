# Market breadth v0.1.0

## Goal
Ship a typed ESM library and CLI for keyless market breadth, BTC sensitivity and guarded basket rebalancing across ten Siebly SDKs.

## Decisions
- Use SDK public tickers, instrument precision and hourly candles. Normalize UTC timestamps and compare only returns over the same adjacent intervals. Use deterministic synthetic fixtures offline.
- Report per-venue breadth and a consensus vote per asset. Use cross-sectional population dispersion and a snapshot net advances score. Document thresholds and sparse data behavior.
- Plan limit orders for a selected venue using explicit holdings and quote budget. Round down with decimal arithmetic and preview the SDK arguments. Fail closed on missing rules or credentials.
- Require explicit live intent, enforce hard limits and track pending, submitted and cancelled orders durably in local SQLite. Reserve before submission and retain uncertain exposure. Never cancel an unowned order. Leave SDK attribution intact.

## Acceptance and tests
- All five commands support offline operation and safe output. Verify math, alignment, rounding, journal limits, ownership, CSV and CLI behavior offline.
- Inspect signed SDK requests in local mocks for all venues. Provide a keyless ten-venue smoke test gated by RUN_LIVE_TESTS=1. Verify the closed gate without accessing production.
- Run typecheck, build, lint, tests and a pack/install/import/CLI/declaration check. Document installation, measured fixture output, limitations, attribution and fees.
