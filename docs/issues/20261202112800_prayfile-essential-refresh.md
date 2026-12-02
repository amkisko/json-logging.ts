# Prayfile essential refresh

## Participants

Andrei Makarov (@amkisko)

## Decisions

Bring this consumer up to the current amkisko/prayers essential set for an
executable library that ships byte-bearing artifacts.

Compose:

- bump always-on pins to current catalog minors (`working-rules` 2.8,
  `docs-conventions` 3.9, `dependency-issues` 3.2, `dependency-policy` 4.4,
  `minimal-implementation` 1.7, `preferred-stack` 1.7, `writing-prose` 3.8)
- add `efficiency-priorities` (ships executable code)
- keep `delivery-budgets` (already required for bundle and bench ceilings)

Tree:

- add `usr/templates` for `docs-conventions` note skeletons (required whenever
  that package is composed)
- tree `preferred-stack`, `infer-conventions`, `pressure-benchmarking`, and
  `security-audit` beside the existing skill set; bump `engineering-audit` to
  2.21 and `dependency-policy` to 4.4

Omit for this tree:

- language pack (no TypeScript pack in the distribution)
- `planned-release` (no ISO-week milestone collection)
- `keep-the-work`, `background-jobs`, `durable-cache` (no matching product
  surface)
- on-demand review skills (`session-review`, `ci-review`, `change-review`,
  agent packages) until an operator asks for those jobs

## Effects

- `Prayfile` updated; `pray update`, `pray plan`, `pray apply`, and
  `pray verify` completed with exit 0 against prayers revision
  `ec943695fde7927f9250fea0506c5b0974f46096` (v1.43.0 line).
- New skills under `.agents/skills/`: `infer-conventions`, `preferred-stack`,
  `pressure-benchmarking`, `security-audit`.
- New templates under `usr/templates/note/`.
- Composed `AGENTS.md` is 31928 bytes (house target 16 KiB). Same class of
  overrun as sibling consumers that compose the current essential set.

## Next

- Commit the Prayfile, lock, provisioned skills, templates, and this note when
  the operator asks.
- Later: trim always-on fragment size upstream, or drop optional fragments, if
  the 16 KiB compose budget becomes a hard consumer gate again.

## Source

- [amkisko/prayers README](https://github.com/amkisko/prayers) Package catalog
  and Compose budget
- Sibling consumer shape: `polyrun.rb` Prayfile
- Prior local lock was on prayers revision
  `f866133729ff796bfab04bc3da782a83e149ca21`
