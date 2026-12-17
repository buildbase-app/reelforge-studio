-- AlterTable
ALTER TABLE "Job" ADD COLUMN "batchId" TEXT;

-- CreateTable
CREATE TABLE "Batch" (
    "workspaceId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "projectVersion" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "jobIds" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "options" TEXT NOT NULL,
    "apiKeyId" TEXT,
    "createdAt" DATETIME NOT NULL,
    "cancelRequestedAt" DATETIME,
    "finishedAt" DATETIME,

    PRIMARY KEY ("workspaceId", "id"),
    CONSTRAINT "Batch_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Batch_workspaceId_createdAt_id_idx" ON "Batch"("workspaceId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Batch_workspaceId_projectId_createdAt_id_idx" ON "Batch"("workspaceId", "projectId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Job_workspaceId_batchId_status_idx" ON "Job"("workspaceId", "batchId", "status");
