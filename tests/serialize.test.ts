import { describe, expect, test } from "bun:test";
import {
  buildFallbackRecord,
  buildRecord,
  currentTimestamp,
  formatTimestamp,
  parseMessage,
  toJsonLine,
} from "../src/serialize.js";

describe("timestamps", () => {
  const microsecondTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

  test("formatTimestamp uses ISO8601 with Z", () => {
    const stamp = formatTimestamp(new Date("2026-01-01T00:00:00.123Z"));
    expect(stamp).toBe("2026-01-01T00:00:00.123Z");
    expect(stamp.endsWith("Z")).toBe(true);
  });

  test("currentTimestamp with clock uses milliseconds and Z", () => {
    const stamp = currentTimestamp(() => new Date("2026-01-01T00:00:00.000Z"));
    expect(stamp).toBe("2026-01-01T00:00:00.000Z");
    expect(stamp.endsWith("Z")).toBe(true);
  });

  test("currentTimestamp without clock prefers microseconds and Z", () => {
    const stamp = currentTimestamp();
    expect(stamp).toMatch(microsecondTimestampPattern);
  });

  test("currentTimestamp carries rounded microseconds into the next second", () => {
    const stamp = currentTimestamp(undefined, {
      timeOrigin: 1_767_225_600_000,
      now: () => 4_999.9996,
    });
    expect(stamp).toBe("2026-01-01T00:00:05.000000Z");
    expect(stamp).toMatch(microsecondTimestampPattern);
  });

  test.each([
    [2 / 4096, "2026-01-01T00:00:00.000000Z"],
    [3 / 4096, "2026-01-01T00:00:00.000001Z"],
  ])("currentTimestamp rounds both sides of a half microsecond (%f ms)", (now, expected) => {
    expect(currentTimestamp(undefined, { timeOrigin: 1_767_225_600_000, now: () => now })).toBe(
      expected
    );
  });

  test.each([
    [-1_000.0006, "1969-12-31T23:59:58.999999Z"],
    [-1_000.0004, "1969-12-31T23:59:59.000000Z"],
    [-0.0006, "1969-12-31T23:59:59.999999Z"],
    [-0.0004, "1970-01-01T00:00:00.000000Z"],
  ])("currentTimestamp formats %f ms relative to the Unix epoch", (timeOrigin, expected) => {
    expect(currentTimestamp(undefined, { timeOrigin, now: () => 0 })).toBe(expected);
  });

  test.each([
    [-8_640_000_000_000_000, "-271821-04-20T00:00:00.000000Z"],
    [8_640_000_000_000_000, "+275760-09-13T00:00:00.000000Z"],
  ])("currentTimestamp preserves the Date limit %f ms", (timeOrigin, expected) => {
    expect(currentTimestamp(undefined, { timeOrigin, now: () => 0 })).toBe(expected);
  });

  test.each([
    -8_640_000_000_000_001, 8_640_000_000_000_001,
  ])("currentTimestamp falls back beyond the Date limit (%f ms)", (timeOrigin) => {
    const stamp = currentTimestamp(undefined, { timeOrigin, now: () => 0 });
    expect(stamp).toBe(new Date(stamp).toISOString());
  });

  test("currentTimestamp stays within one millisecond around second boundaries", () => {
    const timeOrigin = 1_767_225_600_000;
    const floatStepMs = 1 / 4096;
    for (const second of [0, 1, 5, 59, 60]) {
      for (let step = -8; step <= 8; step += 1) {
        const now = second * 1000 + step * floatStepMs;
        const stamp = currentTimestamp(undefined, { timeOrigin, now: () => now });
        expect(stamp).toMatch(microsecondTimestampPattern);
        expect(Math.abs(Date.parse(stamp) - (timeOrigin + now))).toBeLessThanOrEqual(1);
      }
    }
  });

  test("currentTimestamp preserves fractions when the clock crosses a second in either direction", () => {
    let elapsed = 0;
    const perf = { timeOrigin: 1_767_225_600_000, now: () => elapsed };
    const readings = [
      [999.9996, "2026-01-01T00:00:01.000000Z"],
      [1000.0007, "2026-01-01T00:00:01.000001Z"],
      [999.9992, "2026-01-01T00:00:00.999999Z"],
      [999.9996, "2026-01-01T00:00:01.000000Z"],
    ] as const;
    for (const [reading, expected] of readings) {
      elapsed = reading;
      expect(currentTimestamp(undefined, perf)).toBe(expected);
    }
  });
});

describe("parseMessage", () => {
  test("parses string object and error", () => {
    expect(parseMessage("hi")).toEqual({ message: "hi" });
    expect(parseMessage({ a: 1 }).a).toBe(1);
    expect(parseMessage(new Error("e")).error).toBeTruthy();
  });
});

describe("buildRecord and fallback", () => {
  test("toJsonLine ends with newline", () => {
    const line = toJsonLine({ a: 1 });
    expect(line.endsWith("\n")).toBe(true);
    expect(JSON.parse(line)).toEqual({ a: 1 });
  });

  test("buildFallbackRecord shapes logger_error", () => {
    const record = buildFallbackRecord(
      "error",
      "msg",
      new Error("fail"),
      () => new Date("2026-01-01T00:00:00.000Z")
    );
    expect(record.severity).toBe("ERROR");
    expect(record.message).toBe("msg");
    expect(record.logger_error).toEqual({
      name: "Error",
      message: "fail",
    });
  });

  test("buildFallbackRecord handles non-error and Error message", () => {
    const fromErrorMessage = buildFallbackRecord(
      "info",
      new Error("orig"),
      "string-fail",
      () => new Date("2026-01-01T00:00:00.000Z")
    );
    expect(fromErrorMessage.message).toBe("orig");
    expect((fromErrorMessage.logger_error as { message: string }).message).toBe("string-fail");

    const fromObject = buildFallbackRecord(
      "info",
      { weird: true },
      123,
      () => new Date("2026-01-01T00:00:00.000Z")
    );
    expect(fromObject.message).toBe("<unprintable>");
  });

  test("buildRecord merges base and message", () => {
    const record = buildRecord({
      message: { event: "x", severity: "NO" },
      level: "info",
      stickyTags: ["t"],
      base: { service: "api", tags: "bad" },
      clock: () => new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(record.service).toBe("api");
    expect(record.event).toBe("x");
    expect(record.severity).toBe("INFO");
    expect(record.tags).toEqual(["t"]);
    expect((record.context as Record<string, unknown>).severity).toBe("NO");
    expect((record.context as Record<string, unknown>).tags).toBe("bad");
  });

  test("reserved system keys from message overflow under context", () => {
    const record = buildRecord({
      message: {
        timestamp: "fake",
        message: "user-msg",
        tags: "bad-tag",
        ok: true,
      },
      level: "warn",
      stickyTags: [],
      clock: () => new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(record.severity).toBe("WARN");
    expect(record.timestamp).toBe("2026-01-01T00:00:00.000Z");
    expect(String(record.timestamp).endsWith("Z")).toBe(true);
    expect(record.ok).toBe(true);
    const context = record.context as Record<string, unknown>;
    expect(context.timestamp).toBe("fake");
    expect(context.message).toBe("user-msg");
    expect(context.tags).toBe("bad-tag");
  });
});
