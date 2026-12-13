import { createServer, type Server } from "node:http";
import type { Redis } from "ioredis";
import type { Logger } from "pino";
import { WORKER_QUEUES } from "./queues.js";

export interface WorkerHealthStatus {
  status: "ok" | "degraded";
  redis: "up" | "down";
  queues: readonly string[];
  timestamp: string;
}

/** Pings Redis and reports foundation-queue readiness. */
export async function checkWorkerHealth(redis: Redis): Promise<WorkerHealthStatus> {
  let redisStatus: WorkerHealthStatus["redis"] = "up";
  try {
    const reply = await redis.ping();
    if (reply !== "PONG") redisStatus = "down";
  } catch {
    redisStatus = "down";
  }
  return {
    status: redisStatus === "up" ? "ok" : "degraded",
    redis: redisStatus,
    queues: WORKER_QUEUES,
    timestamp: new Date().toISOString(),
  };
}

/** Starts a tiny HTTP health server (`GET /health`) on `port`. */
export function startHealthServer(redis: Redis, port: number, logger: Logger): Server {
  const server = createServer((req, res) => {
    void (async () => {
      if (req.url === "/health" || req.url === "/") {
        const health = await checkWorkerHealth(redis);
        res.writeHead(health.status === "ok" ? 200 : 503, { "content-type": "application/json" });
        res.end(JSON.stringify(health));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    })();
  });
  server.listen(port, () => {
    logger.info({ port }, "worker health server listening");
  });
  server.on("error", (error) => {
    logger.error(`worker health server error: ${error.message}`);
  });
  return server;
}
