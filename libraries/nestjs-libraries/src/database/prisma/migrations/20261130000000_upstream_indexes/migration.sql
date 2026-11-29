-- DropIndex
DROP INDEX "Media_name_idx";

-- DropIndex
DROP INDEX "Media_organizationId_idx";

-- DropIndex
DROP INDEX "Media_type_idx";

-- DropIndex
DROP INDEX "Post_deletedAt_idx";

-- DropIndex
DROP INDEX "Post_approvedSubmitForOrder_idx";

-- DropIndex
DROP INDEX "Post_creationMethod_idx";

-- DropIndex
DROP INDEX "Post_updatedAt_idx";

-- DropIndex
DROP INDEX "Post_releaseURL_idx";

-- DropIndex
DROP INDEX "Notifications_deletedAt_idx";

-- CreateIndex
CREATE INDEX "User_providerId_providerName_idx" ON "User"("providerId", "providerName");

-- CreateIndex
CREATE INDEX "Media_organizationId_createdAt_deletedAt_status_idx" ON "Media"("organizationId", "createdAt", "deletedAt", "status");

-- CreateIndex
CREATE INDEX "Post_publishDate_state_deletedAt_parentPostId_integrationId_idx" ON "Post"("publishDate", "state", "deletedAt", "parentPostId", "integrationId", "organizationId", "creationMethod");

-- CreateIndex
CREATE INDEX "Post_organizationId_publishDate_state_deletedAt_idx" ON "Post"("organizationId", "publishDate", "state", "deletedAt");

-- CreateIndex
CREATE INDEX "Post_organizationId_intervalInDays_idx" ON "Post"("organizationId", "intervalInDays");

-- CreateIndex
CREATE INDEX "Notifications_organizationId_createdAt_deletedAt_idx" ON "Notifications"("organizationId", "createdAt", "deletedAt");

-- CreateIndex
CREATE INDEX "Errors_createdAt_platform_idx" ON "Errors"("createdAt", "platform");

