-- CreateTable
CREATE TABLE "ga4_traffic_daily" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "users" INTEGER NOT NULL DEFAULT 0,
    "newUsers" INTEGER,
    "engagedSessions" INTEGER,
    "engagementRate" DOUBLE PRECISION,
    "conversions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ga4_traffic_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ga4_landing_pages" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "landingPage" TEXT NOT NULL,
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "conversions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "engagementRate" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ga4_landing_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_schedules" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "ReportType" NOT NULL,
    "formats" "ReportFormat"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ga4_traffic_daily_organizationId_idx" ON "ga4_traffic_daily"("organizationId");

-- CreateIndex
CREATE INDEX "ga4_traffic_daily_websiteId_idx" ON "ga4_traffic_daily"("websiteId");

-- CreateIndex
CREATE INDEX "ga4_traffic_daily_date_idx" ON "ga4_traffic_daily"("date");

-- CreateIndex
CREATE UNIQUE INDEX "ga4_traffic_daily_organizationId_websiteId_date_key" ON "ga4_traffic_daily"("organizationId", "websiteId", "date");

-- CreateIndex
CREATE INDEX "ga4_landing_pages_organizationId_idx" ON "ga4_landing_pages"("organizationId");

-- CreateIndex
CREATE INDEX "ga4_landing_pages_websiteId_idx" ON "ga4_landing_pages"("websiteId");

-- CreateIndex
CREATE INDEX "ga4_landing_pages_date_idx" ON "ga4_landing_pages"("date");

-- CreateIndex
CREATE UNIQUE INDEX "ga4_landing_pages_organizationId_websiteId_date_landingPage_key" ON "ga4_landing_pages"("organizationId", "websiteId", "date", "landingPage");

-- CreateIndex
CREATE INDEX "report_schedules_organizationId_idx" ON "report_schedules"("organizationId");

-- CreateIndex
CREATE INDEX "report_schedules_projectId_idx" ON "report_schedules"("projectId");

-- CreateIndex
CREATE INDEX "report_schedules_websiteId_idx" ON "report_schedules"("websiteId");

-- CreateIndex
CREATE INDEX "report_schedules_isActive_idx" ON "report_schedules"("isActive");

-- CreateIndex
CREATE INDEX "report_schedules_deletedAt_idx" ON "report_schedules"("deletedAt");

-- AddForeignKey
ALTER TABLE "ga4_traffic_daily" ADD CONSTRAINT "ga4_traffic_daily_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ga4_traffic_daily" ADD CONSTRAINT "ga4_traffic_daily_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ga4_landing_pages" ADD CONSTRAINT "ga4_landing_pages_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ga4_landing_pages" ADD CONSTRAINT "ga4_landing_pages_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
