-- CreateEnum
CREATE TYPE "AutomationRunStatus" AS ENUM ('QUEUED', 'SENT', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "reviewAskCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewAskedAt" TIMESTAMP(3),
ADD COLUMN     "reviewBannerClosedAt" TIMESTAMP(3),
ADD COLUMN     "reviewClickedAt" TIMESTAMP(3),
ADD COLUMN     "reviewOptOutAt" TIMESTAMP(3),
ADD COLUMN     "sendInfoEmails" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sessionsValidAfter" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Credits" ADD COLUMN     "mediaId" TEXT,
ADD COLUMN     "source" TEXT;

-- AlterTable
ALTER TABLE "Integration" ADD COLUMN     "scopes" TEXT;

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "automationId" TEXT,
ADD COLUMN     "publishedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Automation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "activated" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Automation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "postId" TEXT,
    "releaseId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderName" TEXT,
    "text" TEXT NOT NULL,
    "status" "AutomationRunStatus" NOT NULL DEFAULT 'QUEUED',
    "reason" TEXT,
    "replyId" TEXT,
    "messageId" TEXT,
    "recipientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationOptOut" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationOptOut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Automation_organizationId_idx" ON "Automation"("organizationId");

-- CreateIndex
CREATE INDEX "Automation_deletedAt_idx" ON "Automation"("deletedAt");

-- CreateIndex
CREATE INDEX "AutomationRun_organizationId_status_createdAt_idx" ON "AutomationRun"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRun_organizationId_senderId_createdAt_idx" ON "AutomationRun"("organizationId", "senderId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRun_integrationId_status_createdAt_idx" ON "AutomationRun"("integrationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRun_automationId_senderId_createdAt_idx" ON "AutomationRun"("automationId", "senderId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRun_platform_accountId_senderId_idx" ON "AutomationRun"("platform", "accountId", "senderId");

-- CreateIndex
CREATE INDEX "AutomationRun_platform_accountId_recipientId_idx" ON "AutomationRun"("platform", "accountId", "recipientId");

-- CreateIndex
CREATE INDEX "AutomationRun_postId_idx" ON "AutomationRun"("postId");

-- CreateIndex
CREATE INDEX "AutomationRun_createdAt_idx" ON "AutomationRun"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_integrationId_eventId_key" ON "AutomationRun"("integrationId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_automationId_releaseId_senderId_key" ON "AutomationRun"("automationId", "releaseId", "senderId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationOptOut_platform_accountId_senderId_key" ON "AutomationOptOut"("platform", "accountId", "senderId");

-- CreateIndex
CREATE INDEX "Integration_internalId_idx" ON "Integration"("internalId");

-- CreateIndex
CREATE INDEX "Post_releaseId_idx" ON "Post"("releaseId");

-- AddForeignKey
ALTER TABLE "Automation" ADD CONSTRAINT "Automation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

