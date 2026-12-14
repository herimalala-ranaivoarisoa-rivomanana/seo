import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";
import type { CrawlSessionJobData } from "./crawling.service.js";

/** BullMQ producer for crawl sessions (ADR-003). One dedicated Redis connection. */
@Injectable()
export class CrawlingQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(CrawlingQueueService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    this.connection.on("error", (error) => {
      this.logger.error(`Redis (crawl queue) connection error: ${error.message}`);
    });
    this.queue = new Queue("crawl", {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  /** Enqueues a crawl session; BullMQ job ids cannot contain ":" — sanitized. */
  async enqueueSession(data: CrawlSessionJobData, suffix = ""): Promise<string> {
    const rawId = `crawl-${data.crawlSessionId}${suffix ? `-${suffix}` : ""}`.replace(/[^A-Za-z0-9-_]/g, "-");
    const job = await this.queue.add("crawl:session", data, { jobId: rawId });
    this.logger.log(`Enqueued crawl session ${data.crawlSessionId} as job ${job.id}`);
    return job.id as string;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
