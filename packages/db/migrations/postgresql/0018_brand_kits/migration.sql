-- CreateTable
CREATE TABLE "BrandKit" (
    "workspaceId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandKit_pkey" PRIMARY KEY ("workspaceId","id")
);

-- CreateTable
CREATE TABLE "BrandKitVersion" (
    "workspaceId" TEXT NOT NULL,
    "brandKitId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandKitVersion_pkey" PRIMARY KEY ("workspaceId","brandKitId","version")
);

-- CreateIndex
CREATE INDEX "BrandKit_workspaceId_createdAt_id_idx" ON "BrandKit"("workspaceId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "BrandKit" ADD CONSTRAINT "BrandKit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandKitVersion" ADD CONSTRAINT "BrandKitVersion_workspaceId_brandKitId_fkey" FOREIGN KEY ("workspaceId", "brandKitId") REFERENCES "BrandKit"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
