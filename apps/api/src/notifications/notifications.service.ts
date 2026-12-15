import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { createEmailAdapter, type EmailNotificationAdapter } from "./email-adapter.js";

export interface EmitNotificationInput {
  userId?: string | null;
  type: string;
  title: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface NotificationsListFilters {
  type?: string;
  unreadOnly?: boolean;
}

/**
 * Notifications (Module 7): single creation point for in-app notifications
 * (personal `userId` or organization broadcasts with `userId = null`).
 * Email dispatch is best-effort via the pluggable adapter — failures never
 * roll back the persisted notification and never throw to callers that use
 * `emitQuietly`.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly emailAdapter: EmailNotificationAdapter;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    this.emailAdapter = createEmailAdapter();
  }

  /** Email channel status for the settings/UI surface (never exposes config secrets). */
  emailStatus(): { provider: string; configured: boolean } {
    return { provider: this.emailAdapter.id, configured: this.emailAdapter.isConfigured() };
  }

  /** Creates a notification row and best-effort dispatches email to a personal recipient. */
  async emit(organizationId: string, actorId: string, input: EmitNotificationInput) {
    const row = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.create({
        data: {
          organizationId,
          ...(input.userId ? { userId: input.userId } : {}),
          type: input.type,
          title: input.title,
          message: input.message,
          data: (input.data ?? {}) as never,
        },
      }),
    );
    if (input.userId) {
      await this.dispatchEmail(input.userId, input).catch((error: unknown) => {
        this.logger.warn(
          `email dispatch failed for notification ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
    return row;
  }

  /** Fire-and-forget variant for trigger sites that must never fail the main flow. */
  async emitQuietly(organizationId: string, actorId: string, input: EmitNotificationInput): Promise<void> {
    try {
      await this.emit(organizationId, actorId, input);
    } catch (error) {
      this.logger.warn(
        `notification emit failed (${input.type}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async dispatchEmail(userId: string, input: EmitNotificationInput): Promise<void> {
    if (!this.emailAdapter.isConfigured()) return;
    const user = await this.prisma.base.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!user?.email) return;
    const result = await this.emailAdapter.send({
      to: user.email,
      subject: input.title,
      text: input.message,
    });
    if (!result.delivered) {
      this.logger.warn(`email not delivered to user ${userId}: ${result.reason ?? "unknown reason"}`);
    }
  }

  async list(organizationId: string, actorId: string, filters: NotificationsListFilters, pagination: CursorPagination) {
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.findMany({
        where: {
          OR: [{ userId: actorId }, { userId: null }],
          ...(filters.type ? { type: filters.type } : {}),
          ...(filters.unreadOnly ? { readAt: null } : {}),
        },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async unreadCount(organizationId: string, actorId: string): Promise<{ unread: number }> {
    const unread = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.count({
        where: { OR: [{ userId: actorId }, { userId: null }], readAt: null },
      }),
    );
    return { unread };
  }

  async markRead(organizationId: string, actorId: string, notificationId: string) {
    const found = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.findFirst({
        where: { id: notificationId, OR: [{ userId: actorId }, { userId: null }] },
        select: { id: true },
      }),
    );
    if (!found) throw new NotFoundException("Notification not found");
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.update({
        where: { id: notificationId },
        data: { readAt: new Date() },
      }),
    );
  }

  async markAllRead(organizationId: string, actorId: string): Promise<{ updated: number }> {
    const result = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.notification.updateMany({
        where: { OR: [{ userId: actorId }, { userId: null }], readAt: null },
        data: { readAt: new Date() },
      }),
    );
    return { updated: result.count };
  }
}
