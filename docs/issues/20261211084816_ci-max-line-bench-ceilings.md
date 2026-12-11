# CI max-line bench ceilings

## Participants

Andrei Makarov (@amkisko)

## Decisions

- Raise continuous `max-line-fit` and `max-line-shrink` ceilings so `make ci` on `ubuntu-latest` matches sibling scenario headroom (~4-6x local median).
- Keep calibration numbers in `usr/budgets/bench.json`; do not change product code for this failure.

## Effects

- `max-line-fit` ceiling 2500 -> 6000 ns; `max-line-shrink` 12000 -> 50000 ns.
- Observed local `make bench` still green after the raise.
- Explains failed Actions runs for `54e17c4` (maxLineBytes) and `624256e` (0.3.0 prepare / JSR tag): quality gates call `make ci`, which includes `make bench`.

## Next

- Merge patch branch and confirm Actions `ci` green on `main`.
- Re-run or re-push `0.3.0` JSR publish after gates pass.

## Source

- `usr/budgets/bench.json`
- Actions: `ci` runs 48739825626 / 48740236216; `Publish JSR` run 48740839259
- Related: `docs/issues/20261211073706_max-line-bytes-hardening.md`
