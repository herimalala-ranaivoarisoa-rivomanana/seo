import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/** BullMQ producer for agent executions (consumed by apps/worker `agent` queue). */
@Injectable()
export class AgentsQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(AgentsQueueService.name);
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    this.connection.on("error", (error) => {
      this.logger.error(`Redis (agent queue) connection error: ${error.message}`);
    });
    this.queue = new Queue("agent", {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 5_000 },
      },
    });
  }

  /** Enqueues one agent execution. */
  async enqueueExecute(data: {
    organizationId: string;
    actorId?: string;
    agentExecutionId: string;
    agentId: string;
    projectId: string;
    websiteId?: string | null;
    integrationId?: string | null;
    idempotencyKey: string;
  }): Promise<string> {
    const job = await this.queue.add("agent:execute", data, {
      jobId: data.idempotencyKey.replace(/[^A-Za-z0-9-_]/g, "-"),
    });
    return job.id as string;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
