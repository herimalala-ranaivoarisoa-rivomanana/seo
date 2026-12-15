import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "./auth/auth.module.js";
import { GlobalExceptionFilter } from "./common/filters/global-exception.filter.js";
import { JwtAuthGuard } from "./common/guards/jwt-auth.guard.js";
import { OrganizationContextInterceptor } from "./common/interceptors/organization-context.interceptor.js";
import { AppLoggerService } from "./common/logger/app-logger.service.js";
import { ZodValidationPipe } from "./common/pipes/zod-validation.pipe.js";
import { ConfigModule } from "./config/config.module.js";
import { HealthModule } from "./health/health.module.js";
import { IndexabilityModule } from "./indexability/indexability.module.js";
import { KeywordResearchModule } from "./keywords/keyword-research.module.js";
import { AeoModule } from "./aeo/aeo.module.js";
import { BillingModule } from "./billing/billing.module.js";
import { QuotaGuard } from "./billing/quota.guard.js";
import { DashboardModule } from "./dashboard/dashboard.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { RecommendationsModule } from "./recommendations/recommendations.module.js";
import { AgentsModule } from "./agents/agents.module.js";
import { AiModule } from "./ai/ai.module.js";
import { AnalyticsModule } from "./analytics/analytics.module.js";
import { AiSearchModule } from "./ai-search/ai-search.module.js";
import { BacklinksModule } from "./backlinks/backlinks.module.js";
import { CompetitorsModule } from "./competitors/competitors.module.js";
import { ContentModule } from "./content/content.module.js";
import { CrawlingModule } from "./crawling/crawling.module.js";
import { EcommerceModule } from "./ecommerce/ecommerce.module.js";
import { EntitiesModule } from "./entities/entities.module.js";
import { IntegrationsModule } from "./integrations/integrations.module.js";
import { OrganizationsModule } from "./organizations/organizations.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { ReportsModule } from "./reports/reports.module.js";
import { SaasModule } from "./saas/saas.module.js";
import { StructuredDataModule } from "./structured-data/structured-data.module.js";
import { TechnicalSeoModule } from "./technical-seo/technical-seo.module.js";
import { WorkflowsModule } from "./workflows/workflows.module.js";
import { ProjectsModule } from "./projects/projects.module.js";
import { UsersModule } from "./users/users.module.js";
import { WebsitesModule } from "./websites/websites.module.js";

/**
 * Root module. Global cross-cutting concerns (ADR-007/008):
 * - APP_CONFIG factory with fail-fast env validation
 * - JwtAuthGuard on every route (opt-out via `@Public()`)
 * - ZodValidationPipe globally (schemas bound per-route)
 * - RFC 7807 GlobalExceptionFilter
 * - OrganizationContextInterceptor (tenant ALS context)
 */
@Module({
  imports: [
    ConfigModule,
    // Rate limiting (global 300 req/min/IP; auth endpoints override stricter
    // via @Throttle in AuthController). Skipped under NODE_ENV=test so the
    // integration suites (hundreds of local requests) stay deterministic.
    ThrottlerModule.forRoot([
      {
        name: "default",
        ttl: 60_000,
        limit: 300,
        skipIf: () => process.env.NODE_ENV === "test",
      },
    ]),
    PrismaModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    HealthModule,
    ProjectsModule,
    WebsitesModule,
    IndexabilityModule,
    KeywordResearchModule,
    CrawlingModule,
    TechnicalSeoModule,
    StructuredDataModule,
    IntegrationsModule,
    EcommerceModule,
    SaasModule,
    CompetitorsModule,
    BacklinksModule,
    ContentModule,
    AeoModule,
    AiSearchModule,
    EntitiesModule,
    AnalyticsModule,
    ReportsModule,
    AiModule,
    AgentsModule,
    WorkflowsModule,
    BillingModule,
    NotificationsModule,
    RecommendationsModule,
    DashboardModule,
  ],
  providers: [
    AppLoggerService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: QuotaGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: OrganizationContextInterceptor },
  ],
})
export class AppModule {}
