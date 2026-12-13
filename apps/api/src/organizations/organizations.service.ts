import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type {
  CreateOrganizationInput,
  InviteMemberInput,
  UpdateMemberRoleInput,
  UpdateOrganizationInput,
} from "@seo/validators";
import { slugify, uniqueSlug } from "../common/utils/slug.js";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * Organization and membership management.
 * Cross-organization lookups ("my organizations") use the base client scoped
 * by the authenticated user id; everything inside one organization runs
 * through `PrismaService.withOrganization(...)` so the `$extends` tenant
 * extension enforces isolation (ADR-002).
 */
@Injectable()
export class OrganizationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Lists every organization the user belongs to (with their role). */
  async listForUser(userId: string) {
    const memberships = await this.prisma.base.organizationMember.findMany({
      where: { userId },
      include: {
        organization: { select: { id: true, name: true, slug: true, plan: true, createdAt: true } },
        role: { select: { name: true } },
      },
      orderBy: { joinedAt: "asc" },
    });
    return memberships
      .filter((m) => m.organization !== null)
      .map((m) => ({ ...m.organization, role: m.role.name, joinedAt: m.joinedAt }));
  }

  /** Creates an organization and enrolls the creator as OWNER. */
  async create(userId: string, input: CreateOrganizationInput) {
    const ownerRole = await this.prisma.base.role.findUnique({ where: { name: "OWNER" } });
    if (!ownerRole) {
      throw new InternalServerErrorException("RBAC roles are not seeded (run pnpm db:seed)");
    }
    const slug = await uniqueSlug(slugify(input.name), async (candidate) =>
      Boolean(await this.prisma.base.organization.findFirst({ where: { slug: candidate }, select: { id: true } })),
    );
    return this.prisma.base.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: { name: input.name, slug } });
      await tx.organizationMember.create({
        data: { organizationId: organization.id, userId, roleId: ownerRole.id },
      });
      return organization;
    });
  }

  /** Fetches one organization inside the tenant scope (404 on cross-tenant). */
  async getById(organizationId: string, actorId: string) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.organization.findFirstOrThrow({ where: { id: organizationId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Organization not found");
      throw error;
    }
  }

  /** Updates organization name/logo inside the tenant scope. */
  async update(organizationId: string, actorId: string, input: UpdateOrganizationInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.organization.update({
          where: { id: organizationId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.logo !== undefined ? { logo: input.logo } : {}),
          },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Organization not found");
      throw error;
    }
  }

  /** Soft-deletes the organization (membership verified by OrganizationGuard). */
  async remove(organizationId: string, _actorId: string): Promise<void> {
    await this.prisma.base.organization.update({
      where: { id: organizationId },
      data: { deletedAt: new Date() },
    });
  }

  /** Lists members with user + role summaries, tenant-scoped. */
  async listMembers(organizationId: string, actorId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.organizationMember.findMany({
        include: {
          user: { select: { id: true, email: true, name: true } },
          role: { select: { id: true, name: true } },
        },
        orderBy: { joinedAt: "asc" },
      }),
    );
  }

  /**
   * Invites an existing user by email with a role.
   * Unknown emails fail explicitly (no silent placeholder accounts).
   */
  async inviteMember(organizationId: string, actorId: string, input: InviteMemberInput) {
    const role = await this.prisma.base.role.findUnique({ where: { name: input.roleName } });
    if (!role) {
      throw new InternalServerErrorException(`Role ${input.roleName} is not seeded`);
    }
    const user = await this.prisma.base.user.findFirst({
      where: { email: input.email, deletedAt: null },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException("No registered user with this email — invite requires an existing account");
    }
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const existing = await this.prisma.tenant.organizationMember.findFirst({
        where: { userId: user.id },
      });
      if (existing) {
        throw new ConflictException("User is already a member of this organization");
      }
      return this.prisma.tenant.organizationMember.create({
        data: { organizationId, userId: user.id, roleId: role.id },
        include: {
          user: { select: { id: true, email: true, name: true } },
          role: { select: { id: true, name: true } },
        },
      });
    });
  }

  /** Changes a member's role (tenant-scoped). */
  async updateMemberRole(
    organizationId: string,
    actorId: string,
    memberUserId: string,
    input: UpdateMemberRoleInput,
  ) {
    const role = await this.prisma.base.role.findUnique({ where: { name: input.roleName } });
    if (!role) {
      throw new InternalServerErrorException(`Role ${input.roleName} is not seeded`);
    }
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const member = await this.prisma.tenant.organizationMember.findFirst({
        where: { userId: memberUserId },
      });
      if (!member) throw new NotFoundException("Organization member not found");
      return this.prisma.tenant.organizationMember.update({
        where: { id: member.id },
        data: { roleId: role.id },
        include: {
          user: { select: { id: true, email: true, name: true } },
          role: { select: { id: true, name: true } },
        },
      });
    });
  }

  /** Removes a member; refuses to remove the last OWNER. */
  async removeMember(organizationId: string, actorId: string, memberUserId: string): Promise<void> {
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      const member = await this.prisma.tenant.organizationMember.findFirst({
        where: { userId: memberUserId },
        include: { role: { select: { name: true } } },
      });
      if (!member) throw new NotFoundException("Organization member not found");
      if (member.role.name === "OWNER") {
        const owners = await this.prisma.tenant.organizationMember.count({
          where: { role: { name: "OWNER" } },
        });
        if (owners <= 1) {
          throw new BadRequestException("Cannot remove the last organization owner");
        }
      }
      await this.prisma.tenant.organizationMember.delete({ where: { id: member.id } });
    });
  }

  /** Lists seeded roles with their permissions (reference data for the UI). */
  async listRoles() {
    return this.prisma.base.role.findMany({
      include: { permissions: { select: { name: true } } },
      orderBy: { name: "asc" },
    });
  }

  /** Tenant-scoped usage counters backing quota displays. */
  async usage(organizationId: string, actorId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const [projects, websites, pages, crawlSessions] = await Promise.all([
        this.prisma.tenant.project.count(),
        this.prisma.tenant.website.count(),
        this.prisma.tenant.websitePage.count(),
        this.prisma.tenant.crawlSession.count(),
      ]);
      return { organizationId, projects, websites, pages, crawlSessions };
    });
  }
}
