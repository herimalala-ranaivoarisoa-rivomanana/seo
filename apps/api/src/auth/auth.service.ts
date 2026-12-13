import { ConflictException, Inject, Injectable, InternalServerErrorException, UnauthorizedException } from "@nestjs/common";
import { hashPassword, verifyPassword } from "@seo/crypto";
import type { LoginInput, RegisterInput } from "@seo/validators";
import { slugify, uniqueSlug } from "../common/utils/slug.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { UsersService } from "../users/users.service.js";
import { TokenService, type TokenPair } from "./token.service.js";

export interface AuthResult extends TokenPair {
  user: { id: string; email: string; name: string | null };
  organization: { id: string; name: string; slug: string };
}

/**
 * Authentication flows: register (user + organization + OWNER membership in
 * one transaction), login, refresh rotation and logout. Passwords are
 * scrypt-hashed via `@seo/crypto`; credential comparison is constant-time.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {}

  async register(input: RegisterInput): Promise<AuthResult> {
    const existing = await this.users.findByEmail(input.email);
    if (existing) {
      throw new ConflictException("An account with this email already exists");
    }
    const ownerRole = await this.prisma.base.role.findUnique({ where: { name: "OWNER" } });
    if (!ownerRole) {
      throw new InternalServerErrorException("RBAC roles are not seeded (run pnpm db:seed)");
    }
    const slug = await uniqueSlug(slugify(input.organizationName), async (candidate) =>
      Boolean(await this.prisma.base.organization.findFirst({ where: { slug: candidate }, select: { id: true } })),
    );

    const passwordHash = await hashPassword(input.password);
    const { user, organization } = await this.prisma.base.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          ...(input.name ? { name: input.name } : {}),
        },
      });
      const createdOrg = await tx.organization.create({
        data: { name: input.organizationName, slug },
      });
      await tx.organizationMember.create({
        data: { organizationId: createdOrg.id, userId: createdUser.id, roleId: ownerRole.id },
      });
      return { user: createdUser, organization: createdOrg };
    });

    const tokens = await this.tokens.issueTokenPair(user.id);
    return {
      ...tokens,
      user: { id: user.id, email: user.email, name: user.name },
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
    };
  }

  async login(input: LoginInput): Promise<Omit<AuthResult, "organization"> & { organization: null }> {
    const user = await this.users.findByEmail(input.email);
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException("Invalid email or password");
    }
    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException("Invalid email or password");
    }
    const tokens = await this.tokens.issueTokenPair(user.id);
    return {
      ...tokens,
      user: { id: user.id, email: user.email, name: user.name },
      organization: null,
    };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    return this.tokens.rotateRefreshToken(refreshToken);
  }

  async logout(sessionId: string | undefined): Promise<void> {
    await this.tokens.revokeSession(sessionId);
  }
}
