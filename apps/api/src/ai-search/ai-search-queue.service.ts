import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/** BullMQ producer for AI visibility checks (consumed by apps/worker). */
@Injectable()
export class AiSearchQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(AiSearchQueueService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    this.connection.on("error", (error) => {
      this.logger.error(`Redis (ai-visibility queue) connection error: ${error.message}`);
    });
    this.queue = new Queue("ai-visibility", {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  /** Enqueues one visibility check job. */
  async enqueueCheck(data: {
    organizationId: string;
    actorId?: string;
    projectId: string;
    promptId?: string;
    prompt: string;
    providerId: string;
    brandTerms: string[];
    competitors: Array<{ id: string; name: string }>;
    idempotencyKey: string;
  }): Promise<string> {
    const job = await this.queue.add("ai-visibility:check", data, {
      jobId: data.idempotencyKey.replace(/[^A-Za-z0-9-_]/g, "-"),
    });
    return job.id as string;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
