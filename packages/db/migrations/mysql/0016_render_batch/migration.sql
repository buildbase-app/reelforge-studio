-- AlterTable
ALTER TABLE `Job` ADD COLUMN `batchId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `Batch` (
    `workspaceId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `projectVersion` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `rowCount` INTEGER NOT NULL,
    `jobIds` LONGTEXT NOT NULL,
    `source` TEXT NOT NULL,
    `options` TEXT NOT NULL,
    `apiKeyId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL,
    `cancelRequestedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,

    INDEX `Batch_workspaceId_createdAt_id_idx`(`workspaceId`, `createdAt`, `id`),
    INDEX `Batch_workspaceId_projectId_createdAt_id_idx`(`workspaceId`, `projectId`, `createdAt`, `id`),
    PRIMARY KEY (`workspaceId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Job_workspaceId_batchId_status_idx` ON `Job`(`workspaceId`, `batchId`, `status`);

-- AddForeignKey
ALTER TABLE `Batch` ADD CONSTRAINT `Batch_workspaceId_fkey` FOREIGN KEY (`workspaceId`) REFERENCES `Workspace`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
