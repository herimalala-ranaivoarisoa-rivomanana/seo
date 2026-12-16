import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config as loadEnvFile } from "dotenv";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AppModule } from "./app.module.js";
import { AppLoggerService } from "./common/logger/app-logger.service.js";
import { loadConfig } from "./config/configuration.js";

/**
 * Loads the repo-root `.env` for local development (cwd-independent).
 * Real environment variables (CI/production) always win — dotenv never
 * overrides already-set values, and a missing file is silently ignored.
 */
loadEnvFile({ path: join(dirname(fileURLToPath(import.meta.url)), "../../../.env"), quiet: true });

/**
 * API bootstrap: `/api/v1` versioning, CORS for the web app, correlation-id
 * middleware, structured Pino logging, and Swagger UI at `/api/docs`.
 */
async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = new AppLoggerService();
  const app = await NestFactory.create(AppModule, { logger });
  app.setGlobalPrefix("api/v1");
  app.enableCors({ origin: config.BACKEND_CORS_ORIGIN, credentials: true });

  // Correlation id propagation (ADR-008): honor inbound, else mint one.
  // Security headers (Phase 9 hardening): baseline browser protections on
  // every API response; x-powered-by fingerprint removed.
  const expressApp = app.getHttpAdapter().getInstance() as { disable: (name: string) => void };
  expressApp.disable("x-powered-by");
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "no-referrer");
    const inbound = req.header("x-request-id");
    const requestId = inbound && inbound.trim().length > 0 ? inbound.trim() : randomUUID();
    (req as Request & { requestId?: string }).requestId = requestId;
    res.setHeader("x-request-id", requestId);
    next();
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle("SEO Intelligence Platform API")
    .setDescription("Multi-tenant SEO intelligence API (Phase 1 foundations).")
    .setVersion("1.0.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("api/docs", app, document);

  await app.listen(config.BACKEND_PORT);
  logger.log(`SEO API listening on port ${config.BACKEND_PORT} (docs: /api/docs)`, "Bootstrap");
}

bootstrap().catch((error: unknown) => {
  console.error("[seo-api] bootstrap failed", error);
  process.exit(1);
});
