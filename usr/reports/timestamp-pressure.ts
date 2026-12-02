import { strict as assert } from "node:assert";
import { arch, platform } from "node:os";
import { createLogger } from "../../src/json-logging.js";
import { currentTimestamp } from "../../src/timestamp.js";

const batches = 30;
const warmUp = 30_000;

type Scenario = "timestamp-local" | "timestamp-spread" | "string-info";

function p95(samples: number[]): number {
  return samples.toSorted((left, right) => left - right)[Math.ceil(samples.length * 0.95) - 1]!;
}

function series(scenario: Scenario, samples: number[]): { scenario: Scenario; p95_ns: number } {
  return { scenario, p95_ns: p95(samples) };
}

function selfTest(): void {
  const stages = ["timestamp-local", "timestamp-spread", "string-info"] as const;
  const calibrated = stages.map((stage, index) => {
    const samples = Array.from({ length: 20 }, (_, rank) => index * 100 + 20 - rank);
    return series(stage, samples);
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calibrated)), [
    { scenario: "timestamp-local", p95_ns: 19 },
    { scenario: "timestamp-spread", p95_ns: 119 },
    { scenario: "string-info", p95_ns: 219 },
  ]);
  console.log(JSON.stringify({ calibration: calibrated }));
}

function probe(scenario: Scenario): () => number {
  if (scenario === "string-info") {
    let written = 0;
    const logger = createLogger({
      sink: {
        write(line) {
          written += line.length;
        },
      },
    });
    return () => {
      const before = written;
      logger.info("pressure fixture");
      return written - before;
    };
  }

  const offsets = [0.00048828125, 0.000732421875, 123.456, 999.9994, 999.9996];
  let call = 0;
  const perf = {
    timeOrigin: 1_767_225_600_000,
    now() {
      const second = scenario === "timestamp-spread" ? call * 1_000 : 0;
      const offset = offsets[call % offsets.length]!;
      call += 1;
      return second + offset;
    },
  };
  return () => currentTimestamp(undefined, perf).charCodeAt(25);
}

function measure(scenario: Scenario, calls: number): void {
  const run = probe(scenario);
  let checksum = 0;
  for (let call = 0; call < warmUp; call += 1) {
    checksum += run();
  }
  const started = new Date().toISOString();
  const samples: number[] = [];
  const callsPerBatch = calls / batches;
  let peakRss = process.memoryUsage.rss();
  const cpuStart = process.cpuUsage();
  const wallStart = process.hrtime.bigint();
  for (let batch = 0; batch < batches; batch += 1) {
    const batchStart = process.hrtime.bigint();
    for (let call = 0; call < callsPerBatch; call += 1) {
      checksum += run();
    }
    samples.push(Number(process.hrtime.bigint() - batchStart) / callsPerBatch);
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }
  const wallNs = Number(process.hrtime.bigint() - wallStart);
  const cpu = process.cpuUsage(cpuStart);
  const measuredBatchNs = samples.reduce((sum, sample) => sum + sample, 0) * callsPerBatch;
  assert(wallNs >= measuredBatchNs);
  assert(checksum > 0);
  console.log(
    JSON.stringify({
      ...series(scenario, samples),
      started,
      finished: new Date().toISOString(),
      runner: `${platform()}-${arch()}`,
      runtime: process.versions.bun
        ? `bun-${process.versions.bun}`
        : `node-${process.versions.node}`,
      calls,
      warm_up: warmUp,
      batches,
      cpu_ms: (cpu.user + cpu.system) / 1_000,
      wall_ms: wallNs / 1_000_000,
      batch_total_ms: measuredBatchNs / 1_000_000,
      sampled_process_peak_rss_bytes: peakRss,
      checksum,
    })
  );
}

const [scenario, count] = process.argv.slice(2);
if (scenario === "--self-test") {
  selfTest();
} else {
  if (
    scenario !== "timestamp-local" &&
    scenario !== "timestamp-spread" &&
    scenario !== "string-info"
  ) {
    throw new Error("Use --self-test or one of timestamp-local, timestamp-spread, string-info.");
  }
  const calls = Number(count);
  assert(
    Number.isSafeInteger(calls) && calls > 0 && calls % batches === 0,
    "Use a positive multiple of 30 calls."
  );
  measure(scenario, calls);
}
