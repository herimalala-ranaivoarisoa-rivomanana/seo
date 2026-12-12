import { BadRequestException, Injectable, Optional, PipeTransform } from "@nestjs/common";
import type { ZodTypeAny, z } from "zod";

/**
 * Zod validation pipe (global registration).
 *
 * Per-route usage binds a schema from `@seo/validators`:
 * `@Body(new ZodValidationPipe(registerSchema)) body: RegisterInput`.
 * Registered globally without a schema it passes values through untouched
 * (routes relying on it always pass their schema explicitly), and returns
 * RFC-7807-shaped field errors (`{ message, errors }`) on failure.
 */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  // `@Optional()` prevents Nest from trying to inject the (runtime-only) schema.
  constructor(@Optional() private readonly schema?: ZodTypeAny) {}

  transform(value: unknown): unknown {
    if (!this.schema) return value;
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const errors: Record<string, string[]> = {};
      for (const issue of result.error.issues) {
        const path = issue.path.join(".") || "body";
        (errors[path] ??= []).push(issue.message);
      }
      throw new BadRequestException({
        message: "Validation failed",
        errors,
      });
    }
    return result.data as z.infer<ZodTypeAny>;
  }
}

/** Convenience factory keeping call sites terse and fully typed. */
export function zodPipe<T extends ZodTypeAny>(schema: T): ZodValidationPipe {
  return new ZodValidationPipe(schema);
}
