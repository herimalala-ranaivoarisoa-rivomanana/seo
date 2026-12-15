import { Inject, Injectable } from "@nestjs/common";
import { hashPassword } from "@seo/crypto";
import type { User } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service.js";

/** User persistence via the base client (User is a global, non-tenant model). */
@Injectable()
export class UsersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Finds a live user by email, or `null`. Email must already be normalized. */
  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.base.user.findFirst({ where: { email, deletedAt: null } });
  }

  /** Finds a live user by id, or `null`. */
  async findById(id: string): Promise<User | null> {
    return this.prisma.base.user.findFirst({ where: { id, deletedAt: null } });
  }

  /** Creates a user with a scrypt-hashed password (never stores plaintext). */
  async createWithPassword(input: {
    email: string;
    password: string;
    name?: string;
  }): Promise<User> {
    const passwordHash = await hashPassword(input.password);
    return this.prisma.base.user.create({
      data: {
        email: input.email,
        passwordHash,
        ...(input.name ? { name: input.name } : {}),
      },
    });
  }

  /**
   * Current-user profile with every organization membership (org + role +
   * permissions). Scoped by the authenticated user id from the JWT — never
   * by client-supplied input.
   */
  async getProfile(userId: string): Promise<{
    id: string;
    email: string;
    name: string | null;
    image: string | null;
    emailVerified: Date | null;
    organizations: Array<{
      id: string;
      name: string;
      slug: string;
      plan: string;
      role: string;
      permissions: string[];
    }>;
  } | null> {
    const user = await this.prisma.base.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        memberships: {
          include: {
            organization: { select: { id: true, name: true, slug: true, plan: true, deletedAt: true } },
            role: { include: { permissions: true } },
          },
          orderBy: { joinedAt: "asc" },
        },
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      emailVerified: user.emailVerified,
      organizations: user.memberships
        .filter((m) => m.organization.deletedAt === null)
        .map((m) => ({
          id: m.organization.id,
          name: m.organization.name,
          slug: m.organization.slug,
          plan: m.organization.plan,
          role: m.role.name,
          permissions: m.role.permissions.map((p) => p.name),
        })),
    };
  }
  /** Updates the signed-in user's display name (Settings -> Profile). */
  async updateProfile(userId: string, input: { name: string }) {
    return this.prisma.base.user.update({
      where: { id: userId },
      data: { name: input.name },
      select: { id: true, email: true, name: true, image: true, emailVerified: true },
    });
  }

}
