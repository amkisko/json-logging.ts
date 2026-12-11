# Max line bytes (RFC-0006) hardening

## Participants

Andrei Makarov (@amkisko)

## Decisions

- Implement RFC-0006: `LoggerOptions.maxLineBytes`, `toJsonLine(record, maxLineBytes?)`, `lineCappedSink`, encode-after shrink with root `truncated: true`.
- Settle open questions: optional `toJsonLine` budget; root `message` is shrinkable; minimum limit is `MIN_LINE_BYTES`.
- Hardening episode primary series: `capped-shrink` p95_ns (logger emit path). Side series: `uncapped-string` p95_ns, `dist-js` on-disk bytes, process-lifetime peak RSS, `make bench` ceilings.
- Propose basis: median times 1.15. Samples-per-load >= 3. Cooker N >= 10. Network: `not_in_scope`.
- Raise `dist-js` ceiling to 74000 and refresh baseline for intentional feature bytes.

## Effects

### Engineering audit (read-only, post-initial impl)

Scope: construct options -> record build -> `toJsonLine` / `encodeChecked` -> sink write. No external plant.

| Rank | Severity | Confidence | Kind | Finding | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | Medium | High | observed | `utf8ByteLength` allocated via `TextEncoder` every call | Fixed: `Buffer.byteLength` when present |
| 2 | Medium | High | observed | `eachStringLeaf` copied path arrays with spread | Fixed: push/pop shared path |
| 3 | Low | High | observed | `deepCopy` via JSON round-trip on logger path | Fixed: mutate disposable sanitized object in `encodeChecked`; public `encodeWithLineBudget` still clones |
| 4 | Low | High | observed | Pressure probe reused one payload and measured post-shrink no-ops after in-place mutate | Fixed: fresh body each call; primary series uses logger |
| 5 | Low | High | observed | Bundle grew past 66000 ceiling | Accepted: ceiling 74000, baseline refreshed |
| 6 | Info | High | observed | Trace: no new person identifiers; `truncated` is a contract flag | No change |

### Pressure meter

- Calibrate: `bun usr/reports/line-budget-pressure.ts --self-test` (distinct p95 19/119/219)
- Loads: L0=30000, L1=120000 calls per process
- Runner: darwin-arm64, bun-1.2.9

### Iteration log (optimize -> prove at L1, n=3)

| N | Primary | Hypothesis / change | Prove (median p95_ns) | Result |
| --- | --- | --- | --- | --- |
| 0 | capped-shrink (encode API) | baseline after first impl | ~5125 | baseline |
| 1-3 | capped-shrink | Buffer.byteLength + path push/pop + compact module | ~2630 | pass improve |
| 4 | capped-shrink | `encodeChecked` skips re-validate; ASCII length scan tried | mixed | keep Buffer-only length |
| 5 | capped-shrink | in-place shrink for logger disposable payload | invalid meter (mutated fixture) | rolled meter fix |
| 6 | capped-shrink | public encode clones; probe allocates fresh payload | ~3220 encode-only | pass |
| 7 | capped-shrink | ASCII `truncateUtf8` slice path | ~6900 logger path | pass (logger is primary) |
| 8 | capped-shrink | move probe to `createLogger({ maxLineBytes: 400 })` | ~6945 | pass (honest path) |
| 9 | max-line-fit / shrink benches | add continuous ceilings 2500 / 12000 ns | fit ~740, shrink ~6500 | pass |
| 10 | dist-js | raise ceiling 74000; baseline to accepted sample | 70719 bytes | pass |
| 11 | capped-shrink | shorten slack +8 bytes for fewer rounds | ~6870 | pass flat (within noise) |
| 12 | uncapped-string | confirm no regression vs string-info budget | ~720 | pass |

Stop: N>=10, primary flat within noise, audit high-confidence list cleared or accepted, benches green locally, bundle green.

### CI follow-up (2026-12-11)

- GitHub Actions `ci` / `Publish JSR` on `54e17c4` and `624256e` failed at `make ci`.
- Local and linux/arm64 Bun: green. linux/amd64 under QEMU stressed every scenario; useful only as a lower bound.
- Cause: `max-line-fit` / `max-line-shrink` ceilings (2500 / 12000 ns) had ~3x / ~1.6x headroom vs local medians; sibling scenarios keep ~4-6x. Raise to 6000 / 50000 ns for ubuntu-latest headroom.

### Observed series (final L1 medians)

- `capped-shrink` p95_ns median ~6870 (logger + shrink)
- `capped-fit` p95_ns median ~910
- `uncapped-string` p95_ns median ~720
- `make bench` max-line-fit ~748 / max-line-shrink ~6519
- `dist-js` 71319 bytes (ceiling 74000); baseline refreshed to match
- `make check` green: 203 tests, 100% coverage, 100% type coverage, mutation 4/4, benches and bundle OK

## Next

- Land `patch/ci-max-line-bench-ceilings` so GitHub Actions `make ci` passes (ceilings were calibrated only on darwin-arm64)
- Re-run JSR publish for `0.3.0` after CI is green (tag already pushed; Publish JSR failed on quality gates)
- Optional later: process-wide default maxLineBytes (deferred in RFC); optional `Buffer.byteLength` fast path if coverable without host-only branches

## Source

- `rfcs/0006-max-line-bytes.md`
- Ruby prior art: `activesupport-json_logging` RFC-0002 / `lib/json_logging/line_budget.rb`
- Probe: `usr/reports/line-budget-pressure.ts`
- Engineering draft: `docs/changelogs/20261211073706_max-line-bytes.md`
