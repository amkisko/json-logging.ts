# Microsecond timestamp rollover

## Participants

Andrei Makarov (@amkisko)

## Decisions

Split epoch milliseconds at a whole second using Math.trunc. This keeps the remainder signed until rounding, preserving small negative fractions near the Unix epoch. Normalize both signs to a fraction between 0 and 999999 before formatting.

## Effects

- Before the fix, bun test tests/serialize.test.ts reported five failing regression cases. They reproduced both the seven-digit rollover and incorrect timestamps before the Unix epoch.
- After the fix, bun --config=/dev/null test tests/serialize.test.ts tests/coverage-edges.test.ts passed all 36 tests. The rollover sweep covers 17 adjacent floating-point values at each of five second boundaries. Each result has six fractional digits and parses within 1 ms of its input.
- make bench passed all eight scenarios before and after the fix. On the local Bun runner, the string-info median was 826 ns before and 777 ns after. The ceiling is 4000 ns per log call.
- npm_config_offline=true make check passed with local HTTP server access. All 168 tests passed with 100% function, line, and type coverage. The mutation checks detected all four mutants. The build occupied 62147 bytes against a 66000-byte ceiling. The dependency check verified the frozen lockfile. Bun 1.2.9 did not provide an advisory scan.

## Next

- Publish `0.2.1` with `make release` after the release-prep commit.

## Follow-up audit

Scope runs from host or injected clock through timestamp formatting, record assembly, JSON serialization, and delivery to an in-process sink. The host supplies the time reading. The sink receives the record and owns forwarding and retention. The captured fixture contains only the supplied message, severity, and timestamp. Event time can correlate observations at the configured sink. Application UI, service observability, learned systems, and lineage are outside this synchronous library path.

- Medium severity, observed, high confidence, `src/timestamp.ts` clock acquisition. A throwing host `performance` getter causes both record builds to fail. The sink receives zero records for one call. Move host clock resolution into the existing fallback boundary.
- Medium severity, observed, high confidence, `src/serialize.ts` fallback assembly. An injected clock that throws every time causes the original logging error and its fallback record to be discarded. Preserve the existing retry and use a `Date` timestamp if the second reading fails.
- Low severity, observed, high confidence, `src/timestamp.ts` formatting. The first millisecond above the positive `Date` limit emits `+275760-09-13T00:00:00.001000Z`, which parses to `NaN`. Check the combined epoch before formatting a whole second.
- Low severity, observed, high confidence, `tests/serialize.test.ts` rounding coverage. At `1767225600000 + 2 / 4096` ms, rounding the entire epoch after multiplying by 1,000 produces `1` us where the existing formatter correctly produces `0`. Keep the split and pin inputs on both sides of the half-microsecond threshold.

`bun --config=/dev/null test tests/serialize.test.ts tests/fallback.test.ts` reproduced the three defects with 24 passing and 3 failing tests. The synthetic sink fixture exercises identification and output. The timestamp format, failure behavior, and resource budgets are the public contract and performance surfaces for this episode. The pre-change `make bundle-size` measured 62,147 on-disk JS bytes against the 66,000-byte ceiling.

## Pressure experiments

Run on 2026-12-02 from 09:43:20 to 09:46:51 UTC on local Darwin arm64. The starting revision was `5c834f7`. Bun 1.2.9 ran the full candidate matrix. Node 22.14.0 repeated the finalist and final comparisons. Each observation used a new process, 30,000 warm-up calls, and 30 timed batches. The load axis was calls per process, from 30,000 to 600,000. Each candidate had three alternating control and candidate samples at high load. Final comparisons used three samples at low load and five at high load.

- `bun usr/reports/timestamp-pressure.ts --self-test` returned distinct p95 values of 19, 119, and 219 ns. At 30,000 local timestamp calls, timed batches summed to 6.856 ms and measured wall time was 6.948 ms. The harness asserts that the sum of batch times fits inside the wall measurement.
- `bun usr/reports/timestamp-pressure.ts timestamp-local 600000` samples offsets within one second, including rollover. Use `timestamp-spread` for offsets across consecutive seconds and `string-info` for the default clock, string message, JSON assembly, and in-process sink. Repeat with `30000` for low load. For Node, run `bun build --target=node --outfile probe.mjs usr/reports/timestamp-pressure.ts` in a scratch copy, then use `node probe.mjs` with the same arguments.
- The experiment used 5% below the corrected high-load p95 median as its local timing target. The targets were 228.6 ns for `timestamp-local`, 284.4 ns for `timestamp-spread`, and 725.6 ns for `string-info`. A candidate also had to improve its paired control median by 5% and pass contract checks. The permanent gates live in `usr/budgets/bench.json` and measure the median per-call time under `make bench`.
- CPU time and wall time are aggregate series. CPU time is the energy proxy. The in-process meter samples process RSS after each batch, and the final comparison records process-lifetime peak RSS from `wait4`. For resource comparisons, use the median of each series, with high-load control median times 1.15 as the local guardrail. Storage is the on-disk JS artifact in `usr/budgets/bundle.json`. Network is `not_in_scope` for these in-process fixtures.

Each line gives the primary series and the three high-load p95 samples per side, in ns/call. The contract check compared 32,914 accepted clock readings and ran the focused regression tests.

1. Fixed suffix slice, `timestamp-local`. Control [243, 237, 248], candidate [214, 210, 212]. Passed both timing targets and the contract check.
2. Suffix `substring`, `timestamp-local`. Control [252, 233, 244], candidate [209, 211, 192]. Passed both timing targets and the contract check.
3. Signed remainder, `timestamp-local`. Control [240, 246, 269], candidate [248, 272, 266]. Failed both timing targets.
4. Numeric padding, `timestamp-local`. Control [240, 235, 260], candidate [225, 228, 236]. Failed both timing targets.
5. Flooring seconds before rounding, `timestamp-local`. Control [254, 253, 250], candidate [264, 254, 243]. Failed both timing targets and changed six timestamps.
6. Rounding the full epoch in microseconds, `timestamp-local`. Control [254, 265, 247], candidate [258, 263, 250]. Failed both timing targets and changed 5,277 timestamps, including the modern half-microsecond regression fixture.
7. Cache one ISO prefix by carried second, `timestamp-local`. Control [234, 234, 239], candidate [122, 123, 124]. Passed both timing targets and the contract check. This was the fastest finalist in all three high-load scenarios on Bun and Node.
8. Format the rounded millisecond through `Date`, `timestamp-spread`. Control [293, 304, 292], candidate [257, 250, 248]. Passed both timing targets and the contract check.
9. Split at the whole millisecond before rounding, `timestamp-spread`. Control [311, 339, 296], candidate [268, 268, 248]. Changed five timestamps near half-microsecond boundaries.
10. Read global `performance` once, `string-info`. Control [784, 787, 716], candidate [797, 799, 751]. Failed the primary timing target.
11. Combine origin and elapsed fractions before rounding, `timestamp-spread`. Control [301, 290, 302], candidate [292, 290, 280]. Changed 5,095 timestamps and failed the paired timing target.

## Follow-up results

- The formatter retains one ISO prefix and updates it when the normalized second changes, including when a clock moves backwards. It recomputes the signed, rounded fraction from the current reading on every call. The time reading remains authoritative, and the cache can rebuild from it on the next call. The final implementation matched all 32,914 supported readings in the comparison.
- The host clock failure produces an ordinary log line with a millisecond timestamp. A persistently failing injected clock produces a `logger_error` record with a millisecond timestamp. Out-of-range performance readings use the same wall clock fallback.
- At 600,000 `string-info` calls, Bun p95 changed from 794 to 582 ns/call, CPU from 452 to 339 ms, wall time from 443 to 329 ms, and process-lifetime peak RSS from 114.55 to 107.83 MiB. Node p95 changed from 1,318 to 819 ns/call, CPU from 769 to 458 ms, wall time from 765 to 455 ms, and peak RSS from 92.25 to 92.19 MiB. Values are medians of five process samples per revision.
- At the same load, Bun p95 moved from 254 to 129 ns/call for `timestamp-local` and from 323 to 225 for `timestamp-spread`. Node moved from 582 to 284 and from 608 to 466, respectively. All three final Bun p95 medians passed the local targets. The final resource medians passed the local guardrails in all three scenarios on both runtimes.
- Three alternating `bun run build` runs per revision measured wall times of [0.639, 0.598, 0.588] s before and [1.024, 0.614, 0.583] s after. On-disk JS grew from 62,147 to 62,541 bytes, within the 66,000-byte ceiling.
- `bun --config=/dev/null test tests/serialize.test.ts tests/fallback.test.ts tests/coverage-edges.test.ts` passed 49 tests. `biome ci .` passed with the local Biome 2.3.8 binary. `npm_config_offline=true make -o lint-biome ci` passed with local HTTP server access. All 177 tests passed with 100% function, line, and type coverage. The mutation gate killed 4 of 4 mutants. All eight `make bench` scenarios passed. Bun 1.2.9 verified the frozen lockfile and lacks the advisory scan used by the dependency gate.

## Source

- [Timestamp tests](../../tests/serialize.test.ts)
- [Clock failure tests](../../tests/fallback.test.ts)
- [Pressure probe](../../usr/reports/timestamp-pressure.ts)
- [Original timestamp experiment](../reviews/20261026073100_timestamp-and-sensitive-key-experiments.md)
- [Engineering changelog](../changelogs/20261202110120_timestamp-microsecond-carry.md)
- [Release 0.2.1 preparation](../changelogs/20261202112500_release-0-2-1.md)
