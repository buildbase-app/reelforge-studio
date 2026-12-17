-- CreateTable
CREATE TABLE "BrandKit" (
    "workspaceId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("workspaceId", "id"),
    CONSTRAINT "BrandKit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BrandKitVersion" (
    "workspaceId" TEXT NOT NULL,
    "brandKitId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,

    PRIMARY KEY ("workspaceId", "brandKitId", "version"),
    CONSTRAINT "BrandKitVersion_workspaceId_brandKitId_fkey" FOREIGN KEY ("workspaceId", "brandKitId") REFERENCES "BrandKit" ("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BrandKit_workspaceId_createdAt_id_idx" ON "BrandKit"("workspaceId", "createdAt", "id");
