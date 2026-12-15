import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/** BullMQ producer for CMS sync jobs (consumed by apps/worker sync processor). */
@Injectable()
export class IntegrationsQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(IntegrationsQueueService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    this.connection.on("error", (error) => {
      this.logger.error(`Redis (sync queue) connection error: ${error.message}`);
    });
    this.queue = new Queue("sync", {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  /** Enqueues a CMS sync job (`sync:shopify` / `sync:wordpress`). */
  async enqueueSync(data: {
    organizationId: string;
    actorId?: string;
    integrationId: string;
    idempotencyKey: string;
    type: string;
    websiteId?: string;
    backfill?: boolean;
    days?: number;
  }): Promise<string> {
    const jobName =
      data.type === "SHOPIFY"
        ? "sync:shopify"
        : data.type === "WORDPRESS"
          ? "sync:wordpress"
          : data.type === "GSC"
            ? "sync:gsc"
            : "sync:ga4";
    const jobId = data.idempotencyKey.replace(/[^A-Za-z0-9-_]/g, "-");
    const job = await this.queue.add(
      jobName,
      {
        organizationId: data.organizationId,
        ...(data.actorId ? { actorId: data.actorId } : {}),
        integrationId: data.integrationId,
        ...(data.websiteId ? { websiteId: data.websiteId } : {}),
        ...(data.backfill !== undefined ? { backfill: data.backfill } : {}),
        ...(data.days !== undefined ? { days: data.days } : {}),
        idempotencyKey: data.idempotencyKey,
      },
      { jobId },
    );
    return job.id as string;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
