-- CreateEnum
CREATE TYPE "PageType" AS ENUM ('UNKNOWN', 'HOMEPAGE', 'CATEGORY', 'SUBCATEGORY', 'PRODUCT', 'BRAND', 'COLLECTION', 'FILTERED', 'FEATURE', 'SOLUTION', 'INDUSTRY', 'PRICING', 'COMPARISON', 'ALTERNATIVE', 'DOCUMENTATION', 'BLOG', 'USE_CASE', 'OTHER');

-- CreateEnum
CREATE TYPE "CatalogKind" AS ENUM ('PRODUCT', 'COLLECTION', 'PAGE', 'POST', 'ARTICLE');

-- CreateEnum
CREATE TYPE "CmsChangeStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'APPLIED', 'REJECTED', 'FAILED');

-- CreateEnum
CREATE TYPE "ContentBriefStatus" AS ENUM ('IDEA', 'RESEARCHING', 'BRIEF_READY', 'IN_PRODUCTION', 'PUBLISHED');

-- AlterTable
ALTER TABLE "website_pages" ADD COLUMN     "pageType" "PageType" NOT NULL DEFAULT 'UNKNOWN';

-- CreateTable
CREATE TABLE "catalog_items" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "kind" "CatalogKind" NOT NULL,
    "externalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "handle" TEXT,
    "description" TEXT,
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "price" DOUBLE PRECISION,
    "currency" TEXT,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "imageUrl" TEXT,
    "imageAlt" TEXT,
    "raw" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cms_metadata_changes" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "catalogItemId" TEXT,
    "targetType" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "url" TEXT,
    "beforeState" JSONB NOT NULL DEFAULT '{}',
    "afterState" JSONB NOT NULL DEFAULT '{}',
    "status" "CmsChangeStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requestedBy" TEXT NOT NULL,
    "approvedBy" TEXT,
    "decisionNote" TEXT,
    "error" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cms_metadata_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_clusters" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "pillarPageId" TEXT,
    "targetKeywordId" TEXT,
    "groupId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "content_clusters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_briefs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "clusterId" TEXT,
    "keywordId" TEXT,
    "title" TEXT NOT NULL,
    "searchIntent" "SearchIntent" NOT NULL DEFAULT 'INFORMATIONAL',
    "targetWordCount" INTEGER,
    "outline" JSONB NOT NULL DEFAULT '[]',
    "internalLinks" JSONB NOT NULL DEFAULT '[]',
    "status" "ContentBriefStatus" NOT NULL DEFAULT 'IDEA',
    "dueDate" DATE,
    "publishedUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "content_briefs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "catalog_items_organizationId_idx" ON "catalog_items"("organizationId");

-- CreateIndex
CREATE INDEX "catalog_items_integrationId_idx" ON "catalog_items"("integrationId");

-- CreateIndex
CREATE INDEX "catalog_items_kind_idx" ON "catalog_items"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "catalog_items_integrationId_kind_externalId_key" ON "catalog_items"("integrationId", "kind", "externalId");

-- CreateIndex
CREATE INDEX "cms_metadata_changes_organizationId_idx" ON "cms_metadata_changes"("organizationId");

-- CreateIndex
CREATE INDEX "cms_metadata_changes_integrationId_idx" ON "cms_metadata_changes"("integrationId");

-- CreateIndex
CREATE INDEX "cms_metadata_changes_status_idx" ON "cms_metadata_changes"("status");

-- CreateIndex
CREATE INDEX "content_clusters_organizationId_idx" ON "content_clusters"("organizationId");

-- CreateIndex
CREATE INDEX "content_clusters_projectId_idx" ON "content_clusters"("projectId");

-- CreateIndex
CREATE INDEX "content_clusters_deletedAt_idx" ON "content_clusters"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "content_clusters_organizationId_projectId_name_key" ON "content_clusters"("organizationId", "projectId", "name");

-- CreateIndex
CREATE INDEX "content_briefs_organizationId_idx" ON "content_briefs"("organizationId");

-- CreateIndex
CREATE INDEX "content_briefs_projectId_idx" ON "content_briefs"("projectId");

-- CreateIndex
CREATE INDEX "content_briefs_clusterId_idx" ON "content_briefs"("clusterId");

-- CreateIndex
CREATE INDEX "content_briefs_keywordId_idx" ON "content_briefs"("keywordId");

-- CreateIndex
CREATE INDEX "content_briefs_status_idx" ON "content_briefs"("status");

-- CreateIndex
CREATE INDEX "content_briefs_dueDate_idx" ON "content_briefs"("dueDate");

-- CreateIndex
CREATE INDEX "content_briefs_deletedAt_idx" ON "content_briefs"("deletedAt");

-- AddForeignKey
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "integrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cms_metadata_changes" ADD CONSTRAINT "cms_metadata_changes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cms_metadata_changes" ADD CONSTRAINT "cms_metadata_changes_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "integrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cms_metadata_changes" ADD CONSTRAINT "cms_metadata_changes_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "catalog_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_clusters" ADD CONSTRAINT "content_clusters_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_clusters" ADD CONSTRAINT "content_clusters_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_clusters" ADD CONSTRAINT "content_clusters_pillarPageId_fkey" FOREIGN KEY ("pillarPageId") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_clusters" ADD CONSTRAINT "content_clusters_targetKeywordId_fkey" FOREIGN KEY ("targetKeywordId") REFERENCES "keywords"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_clusters" ADD CONSTRAINT "content_clusters_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "keyword_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "content_clusters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "keywords"("id") ON DELETE SET NULL ON UPDATE CASCADE;
