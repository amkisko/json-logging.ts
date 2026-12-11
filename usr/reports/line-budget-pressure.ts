import { strict as assert } from "node:assert";
import { arch, platform } from "node:os";
import { createLogger } from "../../src/json-logging.js";
import { utf8ByteLength } from "../../src/line-budget.js";

const batches = 30;
const warmUp = 5_000;

type Scenario = "uncapped-string" | "capped-fit" | "capped-shrink";

function p95(samples: number[]): number {
  return samples.toSorted((left, right) => left - right)[Math.ceil(samples.length * 0.95) - 1]!;
}

function series(scenario: Scenario, samples: number[]): { scenario: Scenario; p95_ns: number } {
  return { scenario, p95_ns: p95(samples) };
}

function selfTest(): void {
  const stages = ["uncapped-string", "capped-fit", "capped-shrink"] as const;
  const calibrated = stages.map((stage, index) => {
    const samples = Array.from({ length: 20 }, (_, rank) => index * 100 + 20 - rank);
    return series(stage, samples);
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calibrated)), [
    { scenario: "uncapped-string", p95_ns: 19 },
    { scenario: "capped-fit", p95_ns: 119 },
    { scenario: "capped-shrink", p95_ns: 219 },
  ]);
  console.log(JSON.stringify({ calibration: calibrated }));
}

function probe(scenario: Scenario): () => number {
  let written = 0;
  if (scenario === "uncapped-string") {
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

  if (scenario === "capped-fit") {
    const logger = createLogger({
      maxLineBytes: 9_500,
      sink: {
        write(line) {
          written += line.length;
        },
      },
    });
    return () => {
      const before = written;
      logger.info({ body: "short" });
      return written - before;
    };
  }

  const body = "x".repeat(2_000);
  const logger = createLogger({
    maxLineBytes: 400,
    sink: {
      write(line) {
        written += utf8ByteLength(line);
      },
    },
  });
  return () => {
    const before = written;
    logger.info({ body });
    return written - before;
  };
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
  assert(wallNs >= measuredBatchNs * 0.5);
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
      wall_ms: wallNs / 1e6,
      cpu_ms: (cpu.user + cpu.system) / 1000,
      peak_rss_bytes: peakRss,
      memory_probe: "process_lifetime",
    })
  );
}

const mode = process.argv[2] ?? "self-test";
if (mode === "--self-test" || mode === "self-test") {
  selfTest();
} else {
  const scenario = mode as Scenario;
  const calls = Number(process.argv[3] ?? "30000");
  assert(["uncapped-string", "capped-fit", "capped-shrink"].includes(scenario));
  assert(Number.isInteger(calls) && calls > 0 && calls % batches === 0);
  measure(scenario, calls);
}
