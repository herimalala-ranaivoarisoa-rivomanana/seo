import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/** BullMQ producer for workflow executions (consumed by apps/worker `workflow` queue). */
@Injectable()
export class WorkflowsQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(WorkflowsQueueService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    this.connection.on("error", (error) => {
      this.logger.error(`Redis (workflow queue) connection error: ${error.message}`);
    });
    this.queue = new Queue("workflow", {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  private async enqueue(name: string, data: Record<string, unknown>, idempotencyKey: string): Promise<string> {
    const job = await this.queue.add(name, data, {
      jobId: idempotencyKey.replace(/[^A-Za-z0-9-_]/g, "-"),
    });
    return job.id as string;
  }

  async enqueueExecute(data: Record<string, unknown> & { idempotencyKey: string }): Promise<string> {
    return this.enqueue("workflow:execute", data, data.idempotencyKey);
  }

  async enqueueResume(data: Record<string, unknown> & { idempotencyKey: string }): Promise<string> {
    return this.enqueue("workflow:resume", data, data.idempotencyKey);
  }

  async enqueueRollback(data: Record<string, unknown> & { idempotencyKey: string }): Promise<string> {
    return this.enqueue("workflow:rollback", data, data.idempotencyKey);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
