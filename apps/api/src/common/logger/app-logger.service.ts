import { Injectable, LoggerService } from "@nestjs/common";
import pino, { type Logger } from "pino";

/**
 * Structured JSON logger (Pino) implementing the Nest `LoggerService`
 * contract (ADR-008). Every record carries `service`, `level`, `time` and
 * an optional correlation `requestId` / tenant `organizationId`.
 * Debug output is silenced in production.
 */
@Injectable()
export class AppLoggerService implements LoggerService {
  private readonly logger: Logger;

  constructor() {
    this.logger = pino({
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
      base: { service: "seo-api" },
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }

  /** Child logger bound to a requestId / organizationId for this call chain. */
  childContext(requestId?: string, organizationId?: string): Logger {
    return this.logger.child({
      ...(requestId ? { requestId } : {}),
      ...(organizationId ? { organizationId } : {}),
    });
  }

  log(message: string, context?: string): void {
    this.logger.info({ context }, message);
  }

  error(message: string, stack?: string, context?: string): void {
    this.logger.error({ context, stack }, message);
  }

  warn(message: string, context?: string): void {
    this.logger.warn({ context }, message);
  }

  debug(message: string, context?: string): void {
    this.logger.debug({ context }, message);
  }

  verbose(message: string, context?: string): void {
    this.logger.trace({ context }, message);
  }
}
