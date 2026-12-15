import { Module } from "@nestjs/common";
import { AnalyticsModule } from "../analytics/analytics.module.js";
import { ReportsController } from "./reports.controller.js";
import { ReportsQueueService } from "./reports-queue.service.js";
import { ReportsService } from "./reports.service.js";
import { StorageService } from "./storage.service.js";

/** Reports module (Module 5): PDF/CSV/XLSX exporters, MinIO storage, scheduled + on-demand generation. */
@Module({
  imports: [AnalyticsModule],
  controllers: [ReportsController],
  providers: [ReportsService, StorageService, ReportsQueueService],
  exports: [ReportsService],
})
export class ReportsModule {}
