import { describe, expect, test } from "bun:test";
import { createLogger } from "../src/json-logging.js";
import {
  capJsonLine,
  encodeWithLineBudget,
  MIN_LINE_BYTES,
  utf8ByteLength,
  validateMaxLineBytes,
} from "../src/line-budget.js";
import { toJsonLine } from "../src/serialize.js";
import { lineCappedSink } from "../src/sinks.js";
import { capturingSink, fixedClock, parseLine } from "./helpers.js";

describe("validateMaxLineBytes", () => {
  test("accepts integers at or above MIN_LINE_BYTES", () => {
    expect(validateMaxLineBytes(MIN_LINE_BYTES)).toBe(MIN_LINE_BYTES);
    expect(validateMaxLineBytes(9_500)).toBe(9_500);
  });

  test("rejects values below MIN_LINE_BYTES", () => {
    expect(() => validateMaxLineBytes(MIN_LINE_BYTES - 1)).toThrow(RangeError);
    expect(() => validateMaxLineBytes(0)).toThrow(RangeError);
  });

  test("rejects non-integers", () => {
    expect(() => validateMaxLineBytes(100.5)).toThrow(RangeError);
    expect(() => validateMaxLineBytes(Number.NaN)).toThrow(RangeError);
  });
});

describe("encodeWithLineBudget", () => {
  test("passes through when within budget", () => {
    const line = encodeWithLineBudget({ message: "ok", severity: "INFO" }, 9_500);
    expect(line.endsWith("\n")).toBe(true);
    expect(parseLine(line).truncated).toBeUndefined();
  });

  test("shrinks the longest string and sets truncated", () => {
    const body = "a".repeat(400);
    const input = { message: "short", body, severity: "INFO" };
    const line = encodeWithLineBudget(input, 120);
    expect(input.body).toBe(body);
    const payload = parseLine(line);
    expect(payload.truncated).toBe(true);
    expect(typeof payload.body).toBe("string");
    expect(String(payload.body)).toContain("...[truncated]");
    expect(utf8ByteLength(line.endsWith("\n") ? line.slice(0, -1) : line)).toBeLessThanOrEqual(120);
  });

  test("does not shorten protected top-level keys", () => {
    const line = encodeWithLineBudget(
      {
        severity: "INFO",
        timestamp: "2026-12-11T00:00:00.000000Z",
        tags: ["tag-one"],
        truncated: false,
        logger_error: { name: "Error", message: "boom" },
        body: "b".repeat(400),
      },
      180
    );
    const payload = parseLine(line);
    expect(payload.severity).toBe("INFO");
    expect(payload.timestamp).toBe("2026-12-11T00:00:00.000000Z");
    expect(payload.tags).toEqual(["tag-one"]);
    expect(payload.truncated).toBe(true);
    expect(payload.logger_error).toEqual({ name: "Error", message: "boom" });
    expect(String(payload.body)).toContain("...[truncated]");
  });

  test("shortens root message when it is the longest leaf", () => {
    const line = encodeWithLineBudget({ message: "m".repeat(500), severity: "INFO" }, 80);
    const payload = parseLine(line);
    expect(payload.truncated).toBe(true);
    expect(String(payload.message)).toContain("...[truncated]");
  });

  test("UTF-8 multi-byte characters stay valid after shrink", () => {
    const line = encodeWithLineBudget({ message: "ä".repeat(200), severity: "INFO" }, 100);
    const payload = parseLine(line);
    expect(payload.truncated).toBe(true);
    expect(() => JSON.parse(line)).not.toThrow();
    expect(utf8ByteLength(line.slice(0, -1))).toBeLessThanOrEqual(100);
  });

  test("falls back to minimal truncated object when required", () => {
    const line = encodeWithLineBudget(
      {
        severity: "INFO",
        timestamp: "2026-12-11T00:00:00.000000Z",
        a: "x".repeat(50),
        b: "y".repeat(50),
      },
      MIN_LINE_BYTES
    );
    expect(line).toBe(`{"truncated":true}\n`);
  });
});

describe("capJsonLine", () => {
  test("caps JSON object lines and preserves newline", () => {
    const raw = `${JSON.stringify({ body: "z".repeat(300) })}\n`;
    const capped = capJsonLine(raw, 100);
    expect(capped.endsWith("\n")).toBe(true);
    expect(parseLine(capped).truncated).toBe(true);
    expect(utf8ByteLength(capped.slice(0, -1))).toBeLessThanOrEqual(100);
  });

  test("byte-truncates non-JSON over budget", () => {
    const raw = `not-json-${"q".repeat(200)}`;
    const capped = capJsonLine(raw, 40);
    expect(utf8ByteLength(capped)).toBeLessThanOrEqual(40);
    expect(() => JSON.parse(capped)).toThrow();
  });

  test("replaces non-object JSON with truncated flag object", () => {
    const capped = capJsonLine(JSON.stringify(Array.from({ length: 40 }, (_, i) => i)), 40);
    expect(capped).toBe(`{"truncated":true}`);
  });
});

describe("createLogger maxLineBytes", () => {
  test("does not cap when unset", () => {
    const sink = capturingSink();
    const logger = createLogger({ sink, clock: fixedClock });
    logger.info({ body: "a".repeat(400) });
    expect(parseLine(sink.entries[0]!.line).truncated).toBeUndefined();
  });

  test("caps over-budget lines and inherits on child and sticky tagged", () => {
    const sink = capturingSink();
    const logger = createLogger({ sink, clock: fixedClock, maxLineBytes: 220 });
    logger.info({ body: "a".repeat(400) });
    expect(parseLine(sink.entries[0]!.line).truncated).toBe(true);
    expect(utf8ByteLength(sink.entries[0]!.line.slice(0, -1))).toBeLessThanOrEqual(220);

    const childSink = capturingSink();
    createLogger({ sink: childSink, clock: fixedClock, maxLineBytes: 220 })
      .child({ role: "worker" })
      .info({ body: "b".repeat(400) });
    expect(parseLine(childSink.entries[0]!.line).truncated).toBe(true);

    const taggedSink = capturingSink();
    createLogger({ sink: taggedSink, clock: fixedClock, maxLineBytes: 240 })
      .tagged("api")
      .info({ body: "c".repeat(400) });
    expect(parseLine(taggedSink.entries[0]!.line).truncated).toBe(true);
  });

  test("rejects invalid maxLineBytes at construct time", () => {
    expect(() => createLogger({ maxLineBytes: 1 })).toThrow(RangeError);
  });
});

describe("toJsonLine maxLineBytes", () => {
  test("applies optional budget", () => {
    const line = toJsonLine({ severity: "INFO", message: "m".repeat(300) }, 90);
    expect(parseLine(line).truncated).toBe(true);
    expect(utf8ByteLength(line.slice(0, -1))).toBeLessThanOrEqual(90);
  });
});

describe("lineCappedSink", () => {
  test("caps lines before forwarding", () => {
    const inner = capturingSink();
    const sink = lineCappedSink(inner, 90);
    sink.write(`${JSON.stringify({ body: "d".repeat(300) })}\n`, { severity: "INFO" });
    expect(parseLine(inner.entries[0]!.line).truncated).toBe(true);
    expect(utf8ByteLength(inner.entries[0]!.line.slice(0, -1))).toBeLessThanOrEqual(90);
  });

  test("rejects invalid limits", () => {
    expect(() => lineCappedSink(capturingSink(), 2)).toThrow(RangeError);
  });
});

describe("line budget coverage edges", () => {
  test("encodeWithLineBudget handles toJSON that yields a non-object", () => {
    const payload = {
      toJSON() {
        return "x".repeat(100);
      },
    };
    expect(encodeWithLineBudget(payload, 40)).toBe(`${'{"truncated":true}'}\n`);
  });

  test("encodeChecked under-budget path via toJsonLine", () => {
    const line = toJsonLine({ severity: "INFO", message: "ok" }, 9_500);
    expect(parseLine(line).truncated).toBeUndefined();
  });

  test("capJsonLine passes through short lines", () => {
    const raw = `${JSON.stringify({ ok: true })}\n`;
    expect(capJsonLine(raw, 9_500)).toBe(raw);
  });

  test("shrinks nested object and array string leaves", () => {
    const objectNest = encodeWithLineBudget(
      { severity: "INFO", nest: { deep: "n".repeat(400) } },
      120
    );
    expect(parseLine(objectNest).truncated).toBe(true);
    expect(utf8ByteLength(objectNest.slice(0, -1))).toBeLessThanOrEqual(120);

    const nested = encodeWithLineBudget(
      { severity: "INFO", list: [{ body: "a".repeat(400) }] },
      120
    );
    expect(parseLine(nested).truncated).toBe(true);
    expect(utf8ByteLength(nested.slice(0, -1))).toBeLessThanOrEqual(120);

    const indexed = encodeWithLineBudget({ severity: "INFO", list: ["b".repeat(400)] }, 120);
    expect(parseLine(indexed).truncated).toBe(true);
    expect(utf8ByteLength(indexed.slice(0, -1))).toBeLessThanOrEqual(120);

    const nestedArray = encodeWithLineBudget({ severity: "INFO", list: [["c".repeat(400)]] }, 120);
    expect(parseLine(nestedArray).truncated).toBe(true);
    expect(utf8ByteLength(nestedArray.slice(0, -1))).toBeLessThanOrEqual(120);
  });

  test("toJsonLine tolerates non-object sanitize results", () => {
    const line = toJsonLine([] as unknown as Record<string, unknown>);
    expect(line.endsWith("\n")).toBe(true);
  });

  test("fallback emits truncated when only protected fields remain", () => {
    const line = encodeWithLineBudget(
      {
        severity: "INFO",
        timestamp: "2026-12-11T00:00:00.000000Z",
        tags: ["t"],
      },
      MIN_LINE_BYTES
    );
    expect(parseLine(line).truncated).toBe(true);
  });

  test("shorten half-path for tiny multi-byte strings", () => {
    const line = encodeWithLineBudget({ message: "ä", extra: "ö".repeat(80) }, 40);
    expect(parseLine(line).truncated).toBe(true);
    expect(utf8ByteLength(line.slice(0, -1))).toBeLessThanOrEqual(40);
  });

  test("truncateUtf8 respects continuation bytes", () => {
    const line = encodeWithLineBudget({ message: "😀".repeat(40) }, 50);
    expect(() => JSON.parse(line)).not.toThrow();
    expect(parseLine(line).truncated).toBe(true);
  });
});
