import { config as loadEnvFile } from "dotenv";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { createQueues, createRedisConnection, createWorkers } from "./queues.js";
import { startHealthServer } from "./health.js";

/**
 * Loads the repo-root `.env` for local development (cwd-independent).
 * Already-set environment variables always win; a missing file is ignored.
 */
loadEnvFile({ path: join(dirname(fileURLToPath(import.meta.url)), "../../../.env"), quiet: true });

/**
 * Worker bootstrap: BullMQ queues/workers each get a dedicated Redis
 * connection (blocking commands must not share a connection), a tiny HTTP
 * health endpoint on its own connection, and graceful shutdown on
 * SIGTERM/SIGINT (close workers → close queues → close health server).
 */
async function main(): Promise<void> {
  const logger = pino({
    level: process.env.NODE_ENV === "production" ? "info" : "debug",
    base: { service: "seo-worker" },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
  const healthPort = Number(process.env.WORKER_HEALTH_PORT ?? "4100");
  const makeConnection = (): ReturnType<typeof createRedisConnection> => {
    const connection = createRedisConnection(redisUrl);
    connection.on("error", (error) => {
      logger.error(`redis connection error: ${error.message}`);
    });
    return connection;
  };

  const queues = createQueues(makeConnection);
  const workers = createWorkers(makeConnection, logger);
  const healthConnection = makeConnection();
  const healthServer = startHealthServer(healthConnection, healthPort, logger);
  logger.info({ queues: Object.keys(queues), healthPort }, "seo-worker started (foundation queues)");

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "graceful shutdown started");
    try {
      await Promise.allSettled(workers.map((worker) => worker.close()));
      await Promise.allSettled(Object.values(queues).map((queue) => queue.close()));
      await new Promise<void>((resolve) => healthServer.close(() => resolve()));
      healthConnection.disconnect();
      logger.info("graceful shutdown complete");
      process.exit(0);
    } catch (error) {
      logger.error(`graceful shutdown failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error("[seo-worker] bootstrap failed", error);
  process.exit(1);
});
