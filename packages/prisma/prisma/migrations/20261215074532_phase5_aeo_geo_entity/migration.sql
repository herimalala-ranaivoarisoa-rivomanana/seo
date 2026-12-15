-- CreateEnum
CREATE TYPE "EntityType" AS ENUM ('ORGANIZATION', 'BRAND', 'PRODUCT', 'PERSON', 'SOFTWARE', 'SERVICE', 'INDUSTRY', 'LOCATION');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "IntegrationType" ADD VALUE 'PERPLEXITY';
ALTER TYPE "IntegrationType" ADD VALUE 'GEMINI';
ALTER TYPE "IntegrationType" ADD VALUE 'OPENROUTER';
ALTER TYPE "IntegrationType" ADD VALUE 'OPENAI_CHAT';

-- AlterTable
ALTER TABLE "website_pages" ADD COLUMN     "contentSignals" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "ai_prompts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "label" TEXT,
    "engine" "AiEngine",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ai_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entities" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT,
    "name" TEXT NOT NULL,
    "type" "EntityType" NOT NULL,
    "description" TEXT,
    "canonicalUrl" TEXT,
    "identifiers" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "entities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_mentions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "projectId" TEXT,
    "pageId" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "mentionText" TEXT,
    "sentiment" "Sentiment",
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_relationships" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fromEntityId" TEXT NOT NULL,
    "toEntityId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "evidence" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "entity_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_prompts_organizationId_idx" ON "ai_prompts"("organizationId");

-- CreateIndex
CREATE INDEX "ai_prompts_projectId_idx" ON "ai_prompts"("projectId");

-- CreateIndex
CREATE INDEX "ai_prompts_isActive_idx" ON "ai_prompts"("isActive");

-- CreateIndex
CREATE INDEX "ai_prompts_deletedAt_idx" ON "ai_prompts"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_prompts_organizationId_projectId_prompt_key" ON "ai_prompts"("organizationId", "projectId", "prompt");

-- CreateIndex
CREATE INDEX "entities_organizationId_idx" ON "entities"("organizationId");

-- CreateIndex
CREATE INDEX "entities_projectId_idx" ON "entities"("projectId");

-- CreateIndex
CREATE INDEX "entities_type_idx" ON "entities"("type");

-- CreateIndex
CREATE INDEX "entities_deletedAt_idx" ON "entities"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "entities_organizationId_name_type_key" ON "entities"("organizationId", "name", "type");

-- CreateIndex
CREATE INDEX "entity_mentions_organizationId_idx" ON "entity_mentions"("organizationId");

-- CreateIndex
CREATE INDEX "entity_mentions_entityId_idx" ON "entity_mentions"("entityId");

-- CreateIndex
CREATE INDEX "entity_mentions_projectId_idx" ON "entity_mentions"("projectId");

-- CreateIndex
CREATE INDEX "entity_mentions_detectedAt_idx" ON "entity_mentions"("detectedAt");

-- CreateIndex
CREATE INDEX "entity_relationships_organizationId_idx" ON "entity_relationships"("organizationId");

-- CreateIndex
CREATE INDEX "entity_relationships_fromEntityId_idx" ON "entity_relationships"("fromEntityId");

-- CreateIndex
CREATE INDEX "entity_relationships_type_idx" ON "entity_relationships"("type");

-- CreateIndex
CREATE UNIQUE INDEX "entity_relationships_fromEntityId_toEntityId_type_key" ON "entity_relationships"("fromEntityId", "toEntityId", "type");

-- AddForeignKey
ALTER TABLE "ai_prompts" ADD CONSTRAINT "ai_prompts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_prompts" ADD CONSTRAINT "ai_prompts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entities" ADD CONSTRAINT "entities_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entities" ADD CONSTRAINT "entities_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_relationships" ADD CONSTRAINT "entity_relationships_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_relationships" ADD CONSTRAINT "entity_relationships_fromEntityId_fkey" FOREIGN KEY ("fromEntityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_relationships" ADD CONSTRAINT "entity_relationships_toEntityId_fkey" FOREIGN KEY ("toEntityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
