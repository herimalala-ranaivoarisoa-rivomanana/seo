-- CreateEnum
CREATE TYPE "KeywordTargetRole" AS ENUM ('PRIMARY', 'SECONDARY');

-- AlterTable
ALTER TABLE "website_pages" ADD COLUMN     "inboundLinks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "isIndexable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "metaRobots" TEXT,
ADD COLUMN     "rawContentHash" TEXT,
ADD COLUMN     "rawTitle" TEXT,
ADD COLUMN     "renderedContentHash" TEXT,
ADD COLUMN     "renderedTitle" TEXT,
ADD COLUMN     "xRobotsTag" TEXT;

-- CreateTable
CREATE TABLE "page_links" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fromPageId" TEXT NOT NULL,
    "toPageId" TEXT NOT NULL,
    "crawlSessionId" TEXT,
    "anchorText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "keyword_targets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "role" "KeywordTargetRole" NOT NULL DEFAULT 'PRIMARY',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "keyword_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "page_links_organizationId_idx" ON "page_links"("organizationId");

-- CreateIndex
CREATE INDEX "page_links_fromPageId_idx" ON "page_links"("fromPageId");

-- CreateIndex
CREATE INDEX "page_links_toPageId_idx" ON "page_links"("toPageId");

-- CreateIndex
CREATE INDEX "page_links_crawlSessionId_idx" ON "page_links"("crawlSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "page_links_fromPageId_toPageId_key" ON "page_links"("fromPageId", "toPageId");

-- CreateIndex
CREATE INDEX "keyword_targets_organizationId_idx" ON "keyword_targets"("organizationId");

-- CreateIndex
CREATE INDEX "keyword_targets_keywordId_idx" ON "keyword_targets"("keywordId");

-- CreateIndex
CREATE INDEX "keyword_targets_pageId_idx" ON "keyword_targets"("pageId");

-- CreateIndex
CREATE INDEX "keyword_targets_role_idx" ON "keyword_targets"("role");

-- CreateIndex
CREATE UNIQUE INDEX "keyword_targets_keywordId_pageId_key" ON "keyword_targets"("keywordId", "pageId");

-- CreateIndex
CREATE INDEX "website_pages_isIndexable_idx" ON "website_pages"("isIndexable");

-- AddForeignKey
ALTER TABLE "page_links" ADD CONSTRAINT "page_links_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_links" ADD CONSTRAINT "page_links_fromPageId_fkey" FOREIGN KEY ("fromPageId") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_links" ADD CONSTRAINT "page_links_toPageId_fkey" FOREIGN KEY ("toPageId") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_links" ADD CONSTRAINT "page_links_crawlSessionId_fkey" FOREIGN KEY ("crawlSessionId") REFERENCES "crawl_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "keyword_targets" ADD CONSTRAINT "keyword_targets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "keyword_targets" ADD CONSTRAINT "keyword_targets_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "keywords"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "keyword_targets" ADD CONSTRAINT "keyword_targets_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "website_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
