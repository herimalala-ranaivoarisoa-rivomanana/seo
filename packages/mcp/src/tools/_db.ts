/** Shared DB/queue helpers for MCP tool handlers (tenant-scoped Prisma). */

import { Queue } from "bullmq";
import { Redis } from "ioredis";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { McpContext } from "../types.js";

let prismaClient: TenantPrismaClient | undefined;

/** Process-wide tenant Prisma client (extended client enforces organizationId). */
export function tenantPrisma(): TenantPrismaClient {
  prismaClient ??= createTenantPrismaClient(createBasePrismaClient());
  return prismaClient;
}

/** Runs `fn` inside the MCP caller's tenant context. */
export function withToolDb<T>(
  context: Pick<McpContext, "organizationId" | "actorId">,
  fn: () => Promise<T>,
): Promise<T> {
  return runWithTenant({ organizationId: context.organizationId, actorId: context.actorId }, fn);
}

/** BullMQ payload consumed by the worker crawler (mirrors the API contract). */
export interface CrawlEnqueueData {
  organizationId: string;
  actorId: string;
  crawlSessionId: string;
  websiteId: string;
  projectId: string;
  config: {
    maxDepth?: number;
    maxPages?: number;
    renderJs?: boolean;
    rateLimitMs?: number;
    respectRobotsTxt?: boolean;
  };
  idempotencyKey: string;
}

let crawlQueue: Queue | undefined;
let crawlRedis: Redis | undefined;

/** Enqueues a real crawl session on the `crawl` queue (worker executes it). */
export async function enqueueCrawlSession(data: CrawlEnqueueData): Promise<string> {
  crawlRedis ??= new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });
  crawlQueue ??= new Queue("crawl", {
    connection: crawlRedis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    },
  });
  const jobId = `crawl-${data.crawlSessionId}`.replace(/[^A-Za-z0-9-_]/g, "-");
  const job = await crawlQueue.add("crawl:session", data, { jobId });
  return job.id as string;
}

/** Parses a YYYY-MM-DD day string into a UTC-midnight Date. */
export function parseDay(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date '${value}' (expected YYYY-MM-DD)`);
  }
  return date;
}

/** Exclusive end bound (next UTC midnight) for an inclusive day range. */
export function dayAfter(value: string): Date {
  const date = parseDay(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

/** YYYY-MM-DD for a Date (UTC). */
export function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
