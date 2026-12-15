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
  /** Optional Google OAuth client (GSC/GA4 connections, Phase 6); absent → explicit unconfigured state. */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_OAUTH_REDIRECT_URI: z.string().default("http://localhost:3000/integrations"),
  /** S3-compatible storage (MinIO locally) for generated reports (Phase 6). */
  S3_ENDPOINT: z.string().default("http://localhost:9000"),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("seo-intelligence"),
  S3_ACCESS_KEY: z.string().default("minioadmin"),
  S3_SECRET_KEY: z.string().default("minioadmin"),
  S3_FORCE_PATH_STYLE: z.string().default("true"),
  /** Optional LLM provider keys (Phase 7): env fallbacks when an organization has no stored credential. */
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_COMPATIBLE_API_KEY: z.string().min(1).optional(),
  OPENAI_COMPATIBLE_BASE_URL: z.string().default("https://api.openai.com/v1"),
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
    ...(env.GOOGLE_CLIENT_ID ? { GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID } : {}),
    ...(env.GOOGLE_CLIENT_SECRET ? { GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET } : {}),
    GOOGLE_OAUTH_REDIRECT_URI: env.GOOGLE_OAUTH_REDIRECT_URI ?? "http://localhost:3000/integrations",
    S3_ENDPOINT: env.S3_ENDPOINT ?? "http://localhost:9000",
    S3_REGION: env.S3_REGION ?? "us-east-1",
    S3_BUCKET: env.S3_BUCKET ?? "seo-intelligence",
    S3_ACCESS_KEY: env.S3_ACCESS_KEY ?? "minioadmin",
    S3_SECRET_KEY: env.S3_SECRET_KEY ?? "minioadmin",
    S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE ?? "true",
    ...(env.OPENROUTER_API_KEY ? { OPENROUTER_API_KEY: env.OPENROUTER_API_KEY } : {}),
    ...(env.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_COMPATIBLE_API_KEY ? { OPENAI_COMPATIBLE_API_KEY: env.OPENAI_COMPATIBLE_API_KEY } : {}),
    OPENAI_COMPATIBLE_BASE_URL: env.OPENAI_COMPATIBLE_BASE_URL ?? "https://api.openai.com/v1",
  });
}

/** DI token for the parsed application configuration. */
export const APP_CONFIG = "APP_CONFIG";
