import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import type { Logger } from "pino";
import { QUEUE_NAMES, type QueueName } from "@seo/types";
import { AiVisibilityService } from "./ai-visibility/ai-visibility.service.js";
import { AgentService } from "./agent/agent.service.js";
import { WorkflowService } from "./workflow/workflow.service.js";
import { CrawlerService } from "./crawler/crawler.service.js";
import { CmsSyncService } from "./sync/cms-sync.service.js";
import { GoogleSyncService } from "./sync/google-sync.service.js";
import { parseBaseJob } from "./job.js";

/**
 * Creates a fresh Redis connection. BullMQ requires a dedicated connection
 * per Queue/Worker (workers issue blocking commands) — sharing one instance
 * across queues and workers starves job processing.
 */
export function createRedisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, {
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

/** Creates and starts a `Worker` per queue (consumer side), each on its own connection. */
export function createWorkers(
  makeConnection: RedisConnectionFactory,
  logger: Logger,
  crawler: CrawlerService = new CrawlerService(logger.child({ queue: "crawl" })),
  cmsSync: CmsSyncService = new CmsSyncService(logger.child({ queue: "sync" })),
  aiVisibility: AiVisibilityService = new AiVisibilityService(logger.child({ queue: "ai-visibility" })),
  googleSync: GoogleSyncService = new GoogleSyncService(logger.child({ queue: "sync" })),
  agentService: AgentService = new AgentService(logger.child({ queue: "agent" })),
  workflowService: WorkflowService = new WorkflowService(logger.child({ queue: "workflow" }), agentService),
): Worker[] {
  const workers: Worker[] = [];
  for (const name of WORKER_QUEUES) {
    const worker = new Worker(
      name,
      (job) => {
        // Module 2: the crawl queue runs real BFS crawl sessions.
        // Module 3: the sync queue runs real CMS imports (Shopify/WordPress).
        // Every other queue (and unknown job names) uses the foundation processor.
        if (name === "crawl" && job.name === "crawl:session") {
          return crawler.runSession(job.data);
        }
        if (name === "sync" && (job.name === "sync:shopify" || job.name === "sync:wordpress")) {
          return cmsSync.runSync(job.data);
        }
        if (name === "sync" && job.name === "sync:gsc") {
          return googleSync.runGscSync(job.data);
        }
        if (name === "sync" && job.name === "sync:ga4") {
          return googleSync.runGa4Sync(job.data);
        }
        if (name === "ai-visibility" && job.name === "ai-visibility:check") {
          return aiVisibility.runCheck(job.data);
        }
        // Module 6: the agent queue runs specialized SEO agents (LLM + MCP tools).
        if (name === "agent" && job.name === "agent:execute") {
          return agentService.runExecution(job.data);
        }
        // Module 6: the workflow queue runs the DAG engine (execute/resume/rollback).
        if (name === "workflow" && job.name === "workflow:execute") {
          return workflowService.runExecution(job.data);
        }
        if (name === "workflow" && job.name === "workflow:resume") {
          return workflowService.resumeExecution(job.data);
        }
        if (name === "workflow" && job.name === "workflow:rollback") {
          return workflowService.rollbackExecution(job.data);
        }
        return processFoundationJob(job, logger);
      },
      {
        connection: makeConnection(),
        concurrency: name === "crawl" ? 2 : 5,
      },
    );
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
