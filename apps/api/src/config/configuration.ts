import { z } from "zod";

/**
 * Runtime configuration with fail-fast env validation.
 * Secrets have explicit development/test-only defaults and are REQUIRED
 * (with no usable default) in production.
 */
const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(2_592_000),
  ENCRYPTION_MASTER_KEY: z.string().min(1),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  BACKEND_CORS_ORIGIN: z.string().default("http://localhost:3000"),
  /** Optional Google PageSpeed Insights API key; absent → CWV reports degrade gracefully (Phase 3). */
  PAGESPEED_API_KEY: z.string().min(1).optional(),
});

export type AppConfig = z.infer<typeof configSchema>;

const DEV_JWT_SECRET = "dev-only-change-me-at-least-32-characters-long";
const DEV_ENCRYPTION_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

/**
 * Parses and validates process environment into `AppConfig`.
 * In production, missing `JWT_SECRET` / `ENCRYPTION_MASTER_KEY` fail boot.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const isProduction = env.NODE_ENV === "production";
  return configSchema.parse({
    NODE_ENV: env.NODE_ENV ?? "development",
    DATABASE_URL: env.DATABASE_URL,
    REDIS_URL: env.REDIS_URL ?? "redis://localhost:6379",
    JWT_SECRET: env.JWT_SECRET ?? (isProduction ? undefined : DEV_JWT_SECRET),
    JWT_ACCESS_TTL_SECONDS: env.JWT_ACCESS_TTL_SECONDS ?? "900",
    JWT_REFRESH_TTL_SECONDS: env.JWT_REFRESH_TTL_SECONDS ?? "2592000",
    ENCRYPTION_MASTER_KEY: env.ENCRYPTION_MASTER_KEY ?? (isProduction ? undefined : DEV_ENCRYPTION_KEY),
    BACKEND_PORT: env.BACKEND_PORT ?? "4000",
    BACKEND_CORS_ORIGIN: env.BACKEND_CORS_ORIGIN ?? "http://localhost:3000",
    ...(env.PAGESPEED_API_KEY ? { PAGESPEED_API_KEY: env.PAGESPEED_API_KEY } : {}),
  });
}

/** DI token for the parsed application configuration. */
export const APP_CONFIG = "APP_CONFIG";
