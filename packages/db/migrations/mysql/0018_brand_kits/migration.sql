-- CreateTable
CREATE TABLE `BrandKit` (
    `workspaceId` VARCHAR(191) NOT NULL,
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `name` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BrandKit_workspaceId_createdAt_id_idx`(`workspaceId`, `createdAt`, `id`),
    PRIMARY KEY (`workspaceId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BrandKitVersion` (
    `workspaceId` VARCHAR(191) NOT NULL,
    `brandKitId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `content` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`workspaceId`, `brandKitId`, `version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BrandKit` ADD CONSTRAINT `BrandKit_workspaceId_fkey` FOREIGN KEY (`workspaceId`) REFERENCES `Workspace`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BrandKitVersion` ADD CONSTRAINT `BrandKitVersion_workspaceId_brandKitId_fkey` FOREIGN KEY (`workspaceId`, `brandKitId`) REFERENCES `BrandKit`(`workspaceId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;
