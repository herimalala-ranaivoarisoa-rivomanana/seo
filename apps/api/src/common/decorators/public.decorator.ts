import { SetMetadata } from "@nestjs/common";

/** Metadata key read by JwtAuthGuard to skip authentication on a route. */
export const IS_PUBLIC_KEY = "isPublic";

/** Marks a route as public (no Bearer token required), e.g. login/health. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
