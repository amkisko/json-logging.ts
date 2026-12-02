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

## Source

- [Timestamp tests](../../tests/serialize.test.ts)
- [Original timestamp experiment](../reviews/20261026073100_timestamp-and-sensitive-key-experiments.md)
- [Engineering changelog](../changelogs/20261202110120_timestamp-microsecond-carry.md)
- [Release 0.2.1 preparation](../changelogs/20261202112500_release-0-2-1.md)
