import { z } from "zod";

/**
 * Base BullMQ job envelope (ADR-003): every job carries the tenant scope and
 * an idempotency key. Domain processors extend this shape per queue.
 */
export const baseJobSchema = z.object({
  organizationId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  actorId: z.string().min(1).optional(),
  requestId: z.string().min(1).optional(),
});

export type BaseJobData = z.infer<typeof baseJobSchema>;

/**
 * Validates the envelope; throws a descriptive error so BullMQ retry/DLQ
 * handling engages instead of silently dropping malformed jobs.
 */
export function parseBaseJob(data: unknown, queueName: string): BaseJobData {
  const result = baseJobSchema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid job payload for queue "${queueName}": ${details}`);
  }
  return result.data;
}
