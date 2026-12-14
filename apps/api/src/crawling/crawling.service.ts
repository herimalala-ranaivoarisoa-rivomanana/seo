import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { StartCrawlInput } from "@seo/validators";
import { PrismaService } from "../prisma/prisma.service.js";
import { CrawlingQueueService } from "./crawling-queue.service.js";

/** BullMQ job payload consumed by the worker crawler (mirrors worker schema). */
export interface CrawlSessionJobData {
  organizationId: string;
  actorId?: string;
  crawlSessionId: string;
  websiteId: string;
  projectId: string;
  config: {
    maxDepth?: number;
    maxPages?: number;
    renderJs?: boolean;
    rateLimitMs?: number;
    respectRobotsTxt?: boolean;
  };
  idempotencyKey: string;
}

const DEFAULT_CONFIG = {
  maxDepth: 3,
  maxPages: 1_000,
  renderJs: false,
  rateLimitMs: 250,
  respectRobotsTxt: true,
} as const;

/**
 * Crawl session orchestration (API side): creates the CrawlSession row,
 * enqueues the BullMQ job, and exposes pause/resume/cancel controls.
 * Pause/resume/cancel flip the persisted session status — the worker
 * polls it between pages, so controls apply to the running job directly.
 */
@Injectable()
export class CrawlingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CrawlingQueueService) private readonly queue: CrawlingQueueService,
  ) {}

  /** Starts a crawl: persists a PENDING session and enqueues the worker job. */
  async start(organizationId: string, actorId: string, websiteId: string, input: StartCrawlInput = {}) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({
        where: { id: websiteId },
        select: { id: true, projectId: true },
      }),
    );
    if (!website) throw new NotFoundException("Website not found");

    const config = {
      maxDepth: input.maxDepth ?? DEFAULT_CONFIG.maxDepth,
      maxPages: input.maxPages ?? DEFAULT_CONFIG.maxPages,
      renderJs: input.renderJs ?? DEFAULT_CONFIG.renderJs,
      rateLimitMs: input.rateLimitMs ?? DEFAULT_CONFIG.rateLimitMs,
      respectRobotsTxt: input.respectRobotsTxt ?? DEFAULT_CONFIG.respectRobotsTxt,
    };

    const session = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.create({
        data: {
          organizationId,
          websiteId,
          projectId: website.projectId,
          status: "PENDING",
          config,
        },
      }),
    );

    await this.queue.enqueueSession({
      organizationId,
      actorId,
      crawlSessionId: session.id,
      websiteId,
      projectId: website.projectId,
      config,
      idempotencyKey: `crawl-${session.id}`,
    });
    return session;
  }

  private async getSessionOr404(organizationId: string, actorId: string, sessionId: string) {
    const session = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.findFirst({ where: { id: sessionId } }),
    );
    if (!session) throw new NotFoundException("Crawl session not found");
    return session;
  }

  /** RUNNING (or PENDING before pickup) → PAUSED. The worker polls and waits. */
  async pause(organizationId: string, actorId: string, sessionId: string) {
    const session = await this.getSessionOr404(organizationId, actorId, sessionId);
    if (session.status !== "RUNNING" && session.status !== "PENDING") {
      throw new ConflictException(`Cannot pause a session in status ${session.status}`);
    }
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.update({ where: { id: sessionId }, data: { status: "PAUSED" } }),
    );
  }

  /**
   * PAUSED → RUNNING (the waiting worker picks it up immediately).
   * FAILED → RUNNING + re-enqueue (the previous job exhausted retries or
   * timed out while paused; page-level dedupe makes the restart safe).
   */
  async resume(organizationId: string, actorId: string, sessionId: string) {
    const session = await this.getSessionOr404(organizationId, actorId, sessionId);
    if (session.status === "PAUSED") {
      return this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.crawlSession.update({ where: { id: sessionId }, data: { status: "RUNNING" } }),
      );
    }
    if (session.status === "FAILED") {
      const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.crawlSession.update({
          where: { id: sessionId },
          data: { status: "RUNNING", error: null },
        }),
      );
      const jobConfig = (session.config ?? {}) as CrawlSessionJobData["config"];
      await this.queue.enqueueSession(
        {
          organizationId,
          actorId,
          crawlSessionId: sessionId,
          websiteId: session.websiteId,
          projectId: session.projectId,
          config: jobConfig,
          idempotencyKey: `crawl-${sessionId}-resume-${Date.now()}`,
        },
        `resume-${Date.now()}`,
      );
      return updated;
    }
    throw new ConflictException(`Cannot resume a session in status ${session.status}`);
  }

  /** Any non-terminal session → CANCELLED. The worker aborts at the next page boundary. */
  async cancel(organizationId: string, actorId: string, sessionId: string) {
    const session = await this.getSessionOr404(organizationId, actorId, sessionId);
    if (session.status === "COMPLETED" || session.status === "FAILED" || session.status === "CANCELLED") {
      throw new BadRequestException(`Session already finished with status ${session.status}`);
    }
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.crawlSession.update({
        where: { id: sessionId },
        data: { status: "CANCELLED", completedAt: new Date() },
      }),
    );
  }
}
