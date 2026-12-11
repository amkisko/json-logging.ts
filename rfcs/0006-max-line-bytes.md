# RFC 0006: Max line bytes

- Type: Standards Track
- Status: Experimental
- Created: 2026-12-11
- Author: maintainers
- Feature Name: max-line-bytes
- Relates: RFC-0002

## Summary

Add an opt-in UTF-8 byte budget for each emitted JSON log line, applied after `JSON.stringify`, so platform sinks that split or reject long lines receive valid JSON under a configured limit.

## Motivation

Field sanitization caps string length in characters (`MAX_STRING_LENGTH` and related). Multi-byte UTF-8 and multi-field payloads can still exceed platform line limits. Heroku Cedar Logplex splits dyno lines over 10_000 bytes into separate chunks, which breaks JSON consumers. Applications currently wrap sinks to shrink lines; this package should own that layer on the encode path.

## Guide-level explanation

Default stays off:

```ts
const logger = createLogger();
// no line-byte cap
```

Enable per logger:

```ts
const logger = createLogger({ maxLineBytes: 9_500 });
logger.info({ body: huge });
// when over budget, JSON includes "truncated": true
```

`JsonLogging.new({ maxLineBytes: 9_500 })` is the same option.

Optional sink wrapper for lines that bypass the logger encode path:

```ts
import { consoleSink, lineCappedSink } from "@amkisko/json-logging";

const sink = lineCappedSink(consoleSink(), 9_500);
```

Field sanitization stays unchanged and separate. `child` and sticky `tagged` inherit the parent's `maxLineBytes`.

## Reference-level explanation

### Setting

- `LoggerOptions.maxLineBytes` is `undefined` / omitted (disabled) or an integer of at least `MIN_LINE_BYTES` (UTF-8 size of `{"truncated":true}`).
- A value below `MIN_LINE_BYTES` or a non-integer at construct time MUST throw `RangeError`.
- `child` and sticky `tagged` MUST copy the parent's resolved `maxLineBytes`.
- This RFC does not add a process-wide mutable default.
- `toJsonLine(record, maxLineBytes?)` applies the same budget when the second argument is set.

### Measurement

The budget counts UTF-8 bytes of the JSON object string without the trailing newline. The written line is still JSON plus `\n`. Measure with `TextEncoder` (or equivalent) on the object string.

### Algorithm (logger encode path)

1. Build the record as today, then encode with `JSON.stringify` (same safety as `toJsonLine`).
2. If `maxLineBytes` is unset or `bytesize` is within budget, emit the line.
3. Otherwise deep-copy the payload, set root `"truncated"` to `true`, and repeatedly shorten the longest non-protected string leaf until the re-encoded JSON fits or no shrink remains.
4. Protected top-level keys MUST NOT be shortened: `severity`, `timestamp`, `tags`, `truncated`, `logger_error`. Root `message` is shrinkable.
5. String shortening is UTF-8 safe and appends `...[truncated]` when content remains.
6. If the payload still exceeds the budget, emit a minimal fallback object that includes `"truncated": true` and fits the budget (shrinking its `message` if required). Prefer keeping `severity` and `timestamp` when they fit.

Apply the budget on every logger emit exit that writes a JSON line when `maxLineBytes` is set, including the never-raise fallback path when that path still produces a JSON line.

### `lineCappedSink`

`lineCappedSink(sink, maxLineBytes)` returns a `Sink` that applies the same budget to each `write` of a complete JSON line (object + optional `\n`). Non-JSON writes that exceed the budget are UTF-8-safe byte-truncated and are not claimed to be JSON. A `maxLineBytes` below `MIN_LINE_BYTES` MUST throw `RangeError`.

### Non-goals

- Changing character-based field sanitization defaults.
- Enabling a 9_500 byte default for all sinks.
- A process-wide `JsonLogging.maxLineBytes` mutator (Ruby parity for that shape is deferred).

## Registrar

- `LoggerOptions.maxLineBytes`
- `lineCappedSink`

## Drawbacks

Over-budget lines pay parse or re-encode cost. Aggressive budgets discard payload detail. Encode-path capping and `lineCappedSink` can both run if misconfigured, paying shrink twice.

## Rationale and alternatives

Encode-after is required because JSON escaping changes byte length. Pre-encode character guesses are insufficient for UTF-8 and escaping. Sink-only capping misses nothing if encode already caps, but a sink helper covers custom writers that emit prebuilt lines. Reject a process-global default: TypeScript hosts often create several loggers with different sinks; construct-time options match `LoggerOptions` and `child` inheritance. Doing nothing leaves Logplex and syslog cutoffs as an application Device problem.

## Prior art

Ruby gem `activesupport-json_logging` RFC-0002 (max-line-bytes): process default, per-logger override, `JsonLogging.line_capped`, longest-leaf shrink, root `"truncated": true`. Platform docs: Heroku splits dyno log lines over 10_000 bytes. Cross-language survey pattern: optional total JSON size caps that keep the line valid after truncation (for example Log4perl `max_json_length_kb`).

## Unresolved questions

None for Proposed. Settled for this package: `toJsonLine` accepts optional `maxLineBytes`; root `message` is shrinkable (same as Ruby RFC-0002).

## Future possibilities

Metrics for how often the budget fires. Optional allowlists of shrinkable keys. Process-wide default if multi-logger hosts need Ruby-style inheritance without threading the option.
