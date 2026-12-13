import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../common/decorators/public.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface HealthStatus {
  status: "ok" | "degraded";
  db: "up" | "down";
  timestamp: string;
  service: "seo-api";
}

/** Liveness/readiness probe used by Docker healthchecks and CI smoke tests. */
@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: "API health (includes database reachability)" })
  async check(): Promise<HealthStatus> {
    let db: HealthStatus["db"] = "up";
    try {
      await this.prisma.base.$queryRaw`SELECT 1`;
    } catch {
      db = "down";
    }
    return {
      status: db === "up" ? "ok" : "degraded",
      db,
      timestamp: new Date().toISOString(),
      service: "seo-api",
    };
  }
}
