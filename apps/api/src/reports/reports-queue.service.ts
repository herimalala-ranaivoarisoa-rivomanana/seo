import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

export interface ReportJobData {
  organizationId: string;
  actorId?: string;
  reportId?: string;
  scheduleId?: string;
  websiteId: string;
  projectId: string;
  from: string;
  to: string;
  formats: string[];
  name?: string;
  frequency?: string;
}

export type ReportJobHandler = (data: ReportJobData) => Promise<unknown>;

/**
 * Report queue producer + in-API processor (Module 5).
 * On-demand jobs and BullMQ repeatable (scheduled) jobs land on the same
 * `report` queue; this service both enqueues them and consumes them with a
 * dedicated Worker connection, delegating generation to ReportsService
 * (registered via `setProcessor` to avoid a circular dependency).
 */
@Injectable()
export class ReportsQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportsQueueService.name);
  private readonly producerConnection: Redis;
  private readonly consumerConnection: Redis;
  private readonly queue: Queue;
  private worker: Worker | null = null;
  private processor: ReportJobHandler | null = null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const redisUrl = config.REDIS_URL;
    this.producerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.consumerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    for (const connection of [this.producerConnection, this.consumerConnection]) {
      connection.on("error", (error) => {
        this.logger.error(`Redis (report queue) connection error: ${error.message}`);
      });
    }
    this.queue = new Queue("report", {
      connection: this.producerConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  /** Registers the generation handler (ReportsService, on module init). */
  setProcessor(handler: ReportJobHandler): void {
    this.processor = handler;
  }

  onModuleInit(): void {
    this.worker = new Worker(
      "report",
      async (job: Job) => {
        if (!this.processor) {
          throw new Error("Report processor is not registered yet");
        }
        return this.processor(job.data as ReportJobData);
      },
      { connection: this.consumerConnection, concurrency: 2 },
    );
    this.worker.on("completed", (job) => {
      this.logger.log(`report job ${job?.id} completed`);
    });
    this.worker.on("failed", (job, error) => {
      this.logger.error(`report job ${job?.id} failed: ${error.message}`);
    });
  }

  async enqueue(data: ReportJobData & { idempotencyKey: string }): Promise<string> {
    const job = await this.queue.add("report:generate", data, {
      jobId: data.idempotencyKey.replace(/[^A-Za-z0-9-_]/g, "-"),
    });
    return job.id as string;
  }

  /** Registers (or replaces) a scheduled job via BullMQ job schedulers; returns the scheduler id. */
  async enqueueRepeating(scheduleId: string, pattern: string, data: Omit<ReportJobData, "organizationId"> & { organizationId: string }): Promise<string> {
    const schedulerId = `schedule-${scheduleId}`;
    await this.queue.upsertJobScheduler(schedulerId, { pattern }, { name: "report:generate", data });
    return schedulerId;
  }

  async removeRepeating(schedulerId: string): Promise<void> {
    await this.queue.removeJobScheduler(schedulerId).catch(() => undefined);
  }

  /** Lists job schedulers (used by tests to prove scheduling is wired). */
  async getRepeatableJobs(): Promise<Array<{ key: string; name: string }>> {
    const jobs = await this.queue.getJobSchedulers();
    return jobs.map((j) => {
      const record = j as unknown as { id?: string; key?: string; name?: string };
      return { key: record.key ?? record.id ?? "", name: record.name ?? "" };
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.queue.close().catch(() => undefined);
    this.producerConnection.disconnect();
    this.consumerConnection.disconnect();
  }
}
