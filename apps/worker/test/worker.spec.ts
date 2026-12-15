import { afterAll, describe, expect, it } from "vitest";
import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import { parseBaseJob } from "../src/job.js";
import { DEFAULT_JOB_OPTIONS, WORKER_QUEUES } from "../src/queues.js";
import { checkWorkerHealth } from "../src/health.js";

describe("parseBaseJob", () => {
  it("accepts a valid tenant envelope", () => {
    const parsed = parseBaseJob({ organizationId: "org-1", idempotencyKey: "k-1" }, "crawl");
    expect(parsed.organizationId).toBe("org-1");
  });

  it("rejects payloads without organizationId/idempotencyKey", () => {
    expect(() => parseBaseJob({ organizationId: "org-1" }, "crawl")).toThrow("Invalid job payload");
    expect(() => parseBaseJob(null, "sync")).toThrow("Invalid job payload");
  });
});

describe("foundation queue configuration", () => {
  it("registers every @seo/types queue with retry/backoff defaults", () => {
    expect(WORKER_QUEUES).toContain("crawl");
    expect(WORKER_QUEUES).toContain("agent");
    expect(WORKER_QUEUES).toContain("workflow");
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(3);
    expect(DEFAULT_JOB_OPTIONS.backoff.type).toBe("exponential");
  });
});

const describeRedis = process.env.REDIS_URL ? describe : describe.skip;

describeRedis("BullMQ Redis integration", () => {
  // BullMQ needs a dedicated connection per Queue/Worker/QueueEvents.
  const makeConnection = () =>
    new Redis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
  // Isolated queue name per run: a developer's locally running
  // apps/worker consumes the production "crawl" queue and must not steal
  // this test's jobs (observed in practice during Phase 4 verification).
  const testQueueName = `crawl-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const queue = new Queue(testQueueName, { connection: makeConnection(), defaultJobOptions: DEFAULT_JOB_OPTIONS });
  const queueEvents = new QueueEvents(testQueueName, { connection: makeConnection() });
  const worker = new Worker(
    testQueueName,
    async (job) => ({ echoed: parseBaseJob(job.data, "crawl") }),
    { connection: makeConnection() },
  );
  const healthConnection = makeConnection();

  afterAll(async () => {
    await worker.close();
    await queueEvents.close();
    await queue.close();
    healthConnection.disconnect();
  });

  it("reports healthy when Redis answers PONG", async () => {
    const health = await checkWorkerHealth(healthConnection);
    expect(health.status).toBe("ok");
    expect(health.redis).toBe("up");
  });

  it("processes an enqueued job end to end", async () => {
    const job = await queue.add(
      "foundation:ping",
      { organizationId: "org-integration", idempotencyKey: `ping-${Date.now()}` },
      { jobId: `ping-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
    );
    await queueEvents.waitUntilReady();
    const completed = await job.waitUntilFinished(queueEvents, 45_000);
    expect(completed.echoed.organizationId).toBe("org-integration");
  });
});
