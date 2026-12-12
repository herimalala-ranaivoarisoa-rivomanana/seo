import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { AuthModule } from "./auth/auth.module";
import { GlobalExceptionFilter } from "./common/filters/global-exception.filter";
import { JwtAuthGuard } from "./common/guards/jwt-auth.guard";
import { OrganizationContextInterceptor } from "./common/interceptors/organization-context.interceptor";
import { AppLoggerService } from "./common/logger/app-logger.service";
import { ZodValidationPipe } from "./common/pipes/zod-validation.pipe";
import { ConfigModule } from "./config/config.module";
import { HealthModule } from "./health/health.module";
import { OrganizationsModule } from "./organizations/organizations.module";
import { PrismaModule } from "./prisma/prisma.module";

/**
 * Root module. Global cross-cutting concerns (ADR-007/008):
 * - APP_CONFIG factory with fail-fast env validation
 * - JwtAuthGuard on every route (opt-out via `@Public()`)
 * - ZodValidationPipe globally (schemas bound per-route)
 * - RFC 7807 GlobalExceptionFilter
 * - OrganizationContextInterceptor (tenant ALS context)
 */
@Module({
  imports: [ConfigModule, PrismaModule, AuthModule, OrganizationsModule, HealthModule],
  providers: [
    AppLoggerService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: OrganizationContextInterceptor },
  ],
})
export class AppModule {}
