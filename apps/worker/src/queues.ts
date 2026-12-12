import { Queue, Worker, type Job } from "bullmq";
import IORedis, { type Redis } from "ioredis";
import type { Logger } from "pino";
import { QUEUE_NAMES, type QueueName } from "@seo/types";
import { parseBaseJob } from "./job";

/**
 * Creates a fresh Redis connection. BullMQ requires a dedicated connection
 * per Queue/Worker (workers issue blocking commands) — sharing one instance
 * across queues and workers starves job processing.
 */
export function createRedisConnection(redisUrl: string): Redis {
  return new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });
}

export type RedisConnectionFactory = () => Redis;

/** All foundation queues (ADR-003). Domain processors attach per phase. */
export const WORKER_QUEUES: readonly QueueName[] = Object.values(QUEUE_NAMES);

/** Default retry policy: 3 attempts, exponential backoff, then DLQ (failed set). */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
} as const;

/**
 * Foundation processor: validates the tenant envelope and logs structured
 * progress. Domain work (crawl/audit/sync/agent/workflow/report) is attached
 * by later phases replacing this handler per queue — the envelope contract
 * (organizationId + idempotencyKey) is already enforced here.
 */
async function processFoundationJob(job: Job, logger: Logger): Promise<Record<string, unknown>> {
  const payload = parseBaseJob(job.data, job.queueName);
  logger.info(
    {
      queue: job.queueName,
      jobId: job.id,
      jobName: job.name,
      organizationId: payload.organizationId,
      idempotencyKey: payload.idempotencyKey,
      attemptsMade: job.attemptsMade,
    },
    "job received (foundation processor)",
  );
  return { ok: true, queue: job.queueName, jobId: job.id, organizationId: payload.organizationId };
}

/** Creates a BullMQ `Queue` handle per foundation queue (producer side), each on its own connection. */
export function createQueues(makeConnection: RedisConnectionFactory): Record<QueueName, Queue> {
  const queues = {} as Record<QueueName, Queue>;
  for (const name of WORKER_QUEUES) {
    queues[name] = new Queue(name, { connection: makeConnection(), defaultJobOptions: DEFAULT_JOB_OPTIONS });
  }
  return queues;
}

/** Creates and starts a `Worker` per foundation queue (consumer side), each on its own connection. */
export function createWorkers(makeConnection: RedisConnectionFactory, logger: Logger): Worker[] {
  const workers: Worker[] = [];
  for (const name of WORKER_QUEUES) {
    const worker = new Worker(name, (job) => processFoundationJob(job, logger), {
      connection: makeConnection(),
      concurrency: name === "crawl" ? 2 : 5,
    });
    worker.on("completed", (job) => {
      logger.info({ queue: name, jobId: job?.id }, "job completed");
    });
    worker.on("failed", (job, error) => {
      logger.error(
        { queue: name, jobId: job?.id, attemptsMade: job?.attemptsMade },
        `job failed: ${error.message}`,
      );
    });
    worker.on("error", (error) => {
      logger.error({ queue: name }, `worker error: ${error.message}`);
    });
    workers.push(worker);
  }
  return workers;
}
