import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { verifyJwt } from "@seo/crypto";
import { APP_CONFIG, type AppConfig } from "../../config/configuration.js";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator.js";
import type { AuthenticatedUser } from "../types/authenticated-request.js";

/**
 * Global authentication guard: verifies the Bearer access token (HS256 via
 * `@seo/crypto`) and attaches `{ userId, sessionId }` to the request.
 * Routes marked `@Public()` skip verification.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: AuthenticatedUser;
    }>();
    const header = request.headers.authorization;
    const match = typeof header === "string" ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
    if (!match) {
      throw new UnauthorizedException("Missing or malformed Authorization header");
    }
    let claims;
    try {
      claims = verifyJwt(match[1] as string, this.config.JWT_SECRET, "access");
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }
    request.user = { userId: claims.sub, ...(claims.sid ? { sessionId: claims.sid } : {}) };
    return true;
  }
}
