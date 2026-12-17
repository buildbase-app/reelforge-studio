-- AlterTable
ALTER TABLE `Job` ADD COLUMN `storedRender` LONGTEXT NULL;

-- Backfill (#201): renders of succeeded render and preview jobs written before this migration are listed from their
-- result (the render summary); the retention sweep clears those whose files are no longer in storage.
UPDATE `Job` SET `storedRender` = `result` WHERE `type` IN ('render', 'preview') AND `status` = 'succeeded' AND `runId` IS NOT NULL AND `result` IS NOT NULL;

-- CreateIndex
CREATE INDEX `ApiKey_workspaceId_createdAt_id_idx` ON `ApiKey`(`workspaceId`, `createdAt`, `id`);
