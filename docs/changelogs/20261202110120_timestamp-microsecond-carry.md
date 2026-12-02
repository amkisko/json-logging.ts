# Microsecond timestamp rollover

## Participants

Andrei Makarov (@amkisko)

## Decisions

Round the fractional second to microseconds and adjust the whole second before formatting the UTC timestamp.

## Effects

With timeOrigin 1767225600000 and now() returning 4999.9996, the performance clock now produces 2026-01-01T00:00:05.000000Z. Before the fix it produced 2026-01-01T00:00:04.1000000Z. Dates before the Unix epoch also use six unsigned fractional digits.

## Source

- [Timestamp formatter](../../src/timestamp.ts)
- [Rollover issue and validation](../issues/20261202110120_timestamp-microsecond-rollover.md)
- [0.2.1 product notes](../../CHANGELOG.md#021-2026-12-02)
