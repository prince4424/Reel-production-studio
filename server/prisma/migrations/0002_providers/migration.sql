-- Scene: richer breakdown fields + per-scene media choice
ALTER TABLE "Scene" ADD COLUMN "videoPrompt" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "negativePrompt" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "lighting" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "location" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "mood" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "onScreenText" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Scene" ADD COLUMN "mediaType" TEXT NOT NULL DEFAULT 'image';
ALTER TABLE "Scene" ADD COLUMN "motion" TEXT NOT NULL DEFAULT 'zoom_in';
ALTER TABLE "Scene" ADD COLUMN "videoAssetId" TEXT;
ALTER TABLE "Scene" ADD COLUMN "videoStatus" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "Scene" ADD COLUMN "videoError" TEXT;

-- Asset: which scene an asset was made for (alternatives comparison)
ALTER TABLE "Asset" ADD COLUMN "sceneId" TEXT;
CREATE INDEX "Asset_sceneId_idx" ON "Asset"("sceneId");

-- Every provider call (and every blocked attempt) is recorded here
CREATE TABLE "UsageEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "provider" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "model" TEXT NOT NULL DEFAULT '',
    "projectId" TEXT,
    "units" REAL NOT NULL DEFAULT 0,
    "unitLabel" TEXT NOT NULL DEFAULT '',
    "estCostUsd" REAL NOT NULL DEFAULT 0,
    "free" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "UsageEntry_provider_createdAt_idx" ON "UsageEntry"("provider", "createdAt");

-- Snapshots of a project's editable state (scenes, timeline, settings)
CREATE TABLE "ProjectVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProjectVersion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ProjectVersion_projectId_createdAt_idx" ON "ProjectVersion"("projectId", "createdAt");
