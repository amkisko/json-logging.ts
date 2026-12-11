/** Opt-in encode-after UTF-8 byte budget for one JSON log line (RFC-0006). */

import { isPlainObject, plainObjectFrom } from "./objects.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const TRUNCATED_FLAG = "truncated";
export const TRUNCATED_JSON = `{"${TRUNCATED_FLAG}":true}`;
const ELLIPSIS = "...[truncated]";
const PROTECTED = new Set(["severity", "timestamp", "tags", "truncated", "logger_error"]);
const MAX_ROUNDS = 64;

/** UTF-8 byte length of `value`. */
export function utf8ByteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

/** Minimum allowed `maxLineBytes`: size of {@link TRUNCATED_JSON}. */
export const MIN_LINE_BYTES: number = utf8ByteLength(TRUNCATED_JSON);

/** Validate construct-time / sink limits; returns the same integer. */
export function validateMaxLineBytes(value: number): number {
  if (!Number.isInteger(value) || value < MIN_LINE_BYTES) {
    throw new RangeError(
      `maxLineBytes must be an integer of at least ${MIN_LINE_BYTES}, got: ${String(value)}`
    );
  }
  return value;
}

/** Encode a JSON-safe payload under a byte budget without mutating `payload`. */
export function encodeWithLineBudget(
  payload: Record<string, unknown>,
  maxLineBytes: number
): string {
  const limit = validateMaxLineBytes(maxLineBytes);
  const json = JSON.stringify(payload) ?? "{}";
  if (utf8ByteLength(json) <= limit) {
    return `${json}\n`;
  }
  const parsed: unknown = JSON.parse(json);
  if (!isPlainObject(parsed)) {
    return `${TRUNCATED_JSON}\n`;
  }
  return `${JSON.stringify(shrinkUntilWithin(plainObjectFrom(parsed), limit))}\n`;
}

/** Encode after the caller has already validated `maxLineBytes`. */
export function encodeChecked(payload: Record<string, unknown>, maxLineBytes: number): string {
  const json = JSON.stringify(payload) ?? "{}";
  if (utf8ByteLength(json) <= maxLineBytes) {
    return `${json}\n`;
  }
  // Mutates `payload` in place. Logger passes a disposable sanitized object;
  // `encodeWithLineBudget` clones first for public callers.
  return `${JSON.stringify(shrinkUntilWithin(payload, maxLineBytes))}\n`;
}

/** Cap a complete written line (JSON preferred; non-JSON is byte-truncated). */
export function capJsonLine(line: string, maxLineBytes: number): string {
  const limit = validateMaxLineBytes(maxLineBytes);
  const hasNewline = line.endsWith("\n");
  const content = hasNewline ? line.slice(0, -1) : line;
  if (utf8ByteLength(content) <= limit) {
    return line;
  }
  try {
    const parsed: unknown = JSON.parse(content);
    const out = isPlainObject(parsed)
      ? JSON.stringify(shrinkUntilWithin(plainObjectFrom(parsed), limit))
      : TRUNCATED_JSON;
    return hasNewline ? `${out}\n` : out;
  } catch {
    const truncated = truncateUtf8(content, limit);
    return hasNewline ? `${truncated}\n` : truncated;
  }
}

function shrinkUntilWithin(
  payload: Record<string, unknown>,
  maxBytes: number
): Record<string, unknown> {
  payload[TRUNCATED_FLAG] = true;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const json = JSON.stringify(payload) ?? "{}";
    const size = utf8ByteLength(json);
    if (size <= maxBytes) {
      return payload;
    }
    const leaf = longestStringLeaf(payload);
    if (leaf === undefined) {
      break;
    }
    // Slack covers JSON structural noise so one ASCII leaf often settles in a single round.
    setAtPath(payload, leaf.path, shorten(leaf.value, size - maxBytes + 8));
  }
  const size = utf8ByteLength(JSON.stringify(payload) ?? "{}");
  return size <= maxBytes ? payload : fallbackPayload(payload, maxBytes);
}

function shorten(value: string, overflow: number): string {
  const ellipsisBytes = ELLIPSIS.length;
  const valueBytes = utf8ByteLength(value);
  if (valueBytes <= ellipsisBytes + 1) {
    return truncateUtf8(value, Math.max((valueBytes / 2) | 0, 0));
  }
  const cut = Math.max(valueBytes - Math.max(overflow, 1) - ellipsisBytes, 0);
  return `${truncateUtf8(value, cut)}${ELLIPSIS}`;
}

function fallbackPayload(
  original: Record<string, unknown>,
  maxBytes: number
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    [TRUNCATED_FLAG]: true,
    message: "log line exceeded maxLineBytes",
  };
  for (const key of ["severity", "timestamp"] as const) {
    if (key in original) {
      payload[key] = original[key];
    }
  }
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const json = JSON.stringify(payload) ?? "{}";
    const size = utf8ByteLength(json);
    if (size <= maxBytes) {
      return payload;
    }
    const message = String(payload.message ?? "");
    if (message.length === 0) {
      break;
    }
    payload.message = shorten(message, size - maxBytes);
  }
  delete payload.message;
  return utf8ByteLength(JSON.stringify(payload) ?? "{}") <= maxBytes
    ? payload
    : { [TRUNCATED_FLAG]: true };
}

type Leaf = { path: Array<string | number>; value: string };

function longestStringLeaf(payload: Record<string, unknown>): Leaf | undefined {
  let best: Leaf | undefined;
  let bestBytes = -1;
  const path: Array<string | number> = [];
  const visit = (object: unknown): void => {
    if (typeof object === "string") {
      const bytes = utf8ByteLength(object);
      if (bytes > bestBytes) {
        bestBytes = bytes;
        best = { path: path.slice(), value: object };
      }
      return;
    }
    if (Array.isArray(object)) {
      const items: unknown[] = object;
      for (let index = 0; index < items.length; index += 1) {
        path.push(index);
        visit(items[index]);
        path.pop();
      }
      return;
    }
    if (isPlainObject(object)) {
      for (const [key, value] of Object.entries(object)) {
        if (path.length === 0 && PROTECTED.has(key)) {
          continue;
        }
        path.push(key);
        visit(value);
        path.pop();
      }
    }
  };
  visit(payload);
  return best;
}

function setAtPath(
  object: Record<string, unknown>,
  path: Array<string | number>,
  value: string
): void {
  const head = path[0] ?? "";
  if (path.length === 1) {
    if (typeof head === "string") {
      object[head] = value;
    }
    return;
  }
  const rest = path.slice(1);
  if (typeof head === "string") {
    const next = object[head];
    if (isPlainObject(next)) {
      setAtPath(next, rest, value);
    } else if (Array.isArray(next)) {
      setAtArrayPath(next, rest, value);
    }
  }
}

function setAtArrayPath(items: unknown[], path: Array<string | number>, value: string): void {
  const head = path[0];
  if (typeof head === "number") {
    if (path.length === 1) {
      items[head] = value;
    } else {
      const next = items[head];
      const rest = path.slice(1);
      if (isPlainObject(next)) {
        setAtPath(next, rest, value);
      } else if (Array.isArray(next)) {
        setAtArrayPath(next, rest, value);
      }
    }
  }
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return "";
  }
  let ascii = true;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) {
      ascii = false;
      break;
    }
  }
  if (ascii) {
    return value.length <= maxBytes ? value : value.slice(0, maxBytes);
  }
  const encoded = encoder.encode(value);
  let end = maxBytes < encoded.byteLength ? maxBytes : encoded.byteLength;
  while (end > 0) {
    const byte = encoded[end];
    if (byte === undefined || (byte & 0xc0) !== 0x80) {
      break;
    }
    end -= 1;
  }
  return decoder.decode(encoded.subarray(0, end));
}
