import { SetMetadata } from "@nestjs/common";
import type { QuotaResource } from "./plans.js";

export const REQUIRE_QUOTA_KEY = "requireQuota";

/** Declares that an endpoint is gated by a plan quota resource (see QuotaGuard). */
export const RequireQuota = (resource: QuotaResource) => SetMetadata(REQUIRE_QUOTA_KEY, resource);
