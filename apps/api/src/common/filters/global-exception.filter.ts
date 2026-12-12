import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { ApiProblem } from "@seo/types";
import { TenantContextMissingError, TenantRecordNotFoundError } from "@seo/prisma";
import type { Response } from "express";

/**
 * Global exception filter — renders every error as RFC 7807 Problem Details
 * (`{ type, title, status, detail, instance, errors? }`, ADR-008).
 * Unknown errors are logged with a stack and never leak internals.
 */
@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("GlobalExceptionFilter");

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<{ url?: string; requestId?: string }>();
    const problem = this.toProblem(exception);
    if (problem.status >= 500) {
      this.logger.error(
        `${problem.detail ?? problem.title} [${request.requestId ?? "-"}] ${request.url ?? ""}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }
    response.status(problem.status).json(problem satisfies ApiProblem);
  }

  private toProblem(exception: unknown): ApiProblem {
    if (exception instanceof TenantRecordNotFoundError) {
      return { type: "about:blank", title: "Not Found", status: HttpStatus.NOT_FOUND, detail: exception.message };
    }
    if (exception instanceof TenantContextMissingError) {
      return {
        type: "about:blank",
        title: "Internal Server Error",
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        detail: "Tenant context missing for scoped operation",
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === "P2002") {
        return { type: "about:blank", title: "Conflict", status: HttpStatus.CONFLICT, detail: "Resource already exists" };
      }
      if (exception.code === "P2025") {
        return { type: "about:blank", title: "Not Found", status: HttpStatus.NOT_FOUND, detail: "Record not found" };
      }
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === "object" && body !== null && "errors" in body) {
        const record = body as { message?: string; errors?: Record<string, string[]> };
        const problem: ApiProblem = {
          type: "about:blank",
          title: exception.message || "Bad Request",
          status,
        };
        if (record.message) problem.detail = record.message;
        if (record.errors) problem.errors = record.errors;
        return problem;
      }
      const message = typeof body === "string" ? body : exception.message;
      return { type: "about:blank", title: message, status, detail: message };
    }
    return {
      type: "about:blank",
      title: "Internal Server Error",
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      detail: process.env.NODE_ENV === "production" ? "Unexpected server error" : "Unexpected server error",
    };
  }
}
