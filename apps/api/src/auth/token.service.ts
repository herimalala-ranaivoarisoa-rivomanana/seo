import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { signJwt, verifyJwt } from "@seo/crypto";
import { randomUUID } from "node:crypto";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

/**
 * Issues and rotates token pairs.
 * Access tokens are short-lived HS256 JWTs bound to a `Session` row (`sid`);
 * refresh tokens rotate on every use (old session row is deleted), so a
 * stolen refresh token is single-use. Session ids are random UUIDs; the
 * refresh JWT itself is the bearer secret presented by the client.
 */
@Injectable()
export class TokenService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Creates a new session and its token pair for `userId`. */
  async issueTokenPair(userId: string): Promise<TokenPair> {
    const sessionId = randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const accessToken = signJwt(
      { sub: userId, type: "access", sid: sessionId },
      this.config.JWT_SECRET,
      this.config.JWT_ACCESS_TTL_SECONDS,
      now,
    );
    const refreshToken = signJwt(
      { sub: userId, type: "refresh", sid: sessionId },
      this.config.JWT_SECRET,
      this.config.JWT_REFRESH_TTL_SECONDS,
      now,
    );
    await this.prisma.base.session.create({
      data: {
        id: sessionId,
        sessionToken: refreshToken,
        userId,
        expires: new Date((now + this.config.JWT_REFRESH_TTL_SECONDS) * 1000),
      },
    });
    return {
      accessToken,
      refreshToken,
      tokenType: "Bearer",
      expiresIn: this.config.JWT_ACCESS_TTL_SECONDS,
    };
  }

  /**
   * Validates a refresh token against its live session row and rotates it.
   * @throws UnauthorizedException on bad signature, expiry or revoked session.
   */
  async rotateRefreshToken(refreshToken: string): Promise<TokenPair> {
    let claims;
    try {
      claims = verifyJwt(refreshToken, this.config.JWT_SECRET, "refresh");
    } catch {
      throw new UnauthorizedException("Invalid or expired refresh token");
    }
    if (!claims.sid) {
      throw new UnauthorizedException("Refresh token is not bound to a session");
    }
    const session = await this.prisma.base.session.findFirst({
      where: { id: claims.sid, userId: claims.sub, sessionToken: refreshToken },
    });
    if (!session || session.expires <= new Date()) {
      throw new UnauthorizedException("Refresh session revoked or expired");
    }
    await this.prisma.base.session.delete({ where: { id: session.id } });
    return this.issueTokenPair(claims.sub);
  }

  /** Revokes the session bound to an access token (logout). Idempotent. */
  async revokeSession(sessionId: string | undefined): Promise<void> {
    if (!sessionId) return;
    await this.prisma.base.session.deleteMany({ where: { id: sessionId } });
  }
}
