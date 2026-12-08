CREATE TABLE "GrowthWinnerSwap" (
  "id" TEXT NOT NULL,
  "pinterestPinId" VARCHAR(191) NOT NULL,
  "accountId" TEXT NOT NULL,
  "conceptId" TEXT,
  "conceptKey" VARCHAR(160) NOT NULL,
  "sourceUrl" VARCHAR(512) NOT NULL,
  "title" VARCHAR(200),
  "impressions" INTEGER NOT NULL,
  "saves" INTEGER NOT NULL DEFAULT 0,
  "outboundClicks" INTEGER NOT NULL DEFAULT 0,
  "windowDays" INTEGER NOT NULL,
  "threshold" INTEGER NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'DETECTED',
  "conversionId" TEXT,
  "translatorId" TEXT,
  "translatorSlug" VARCHAR(120),
  "newDestinationUrl" VARCHAR(512),
  "linkSwappedAt" TIMESTAMP(3),
  "notifiedAt" TIMESTAMP(3),
  "lastErrorCode" VARCHAR(64),
  "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GrowthWinnerSwap_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GrowthWinnerSwap_pinterestPinId_key" ON "GrowthWinnerSwap"("pinterestPinId");
CREATE INDEX "GrowthWinnerSwap_status_updatedAt_idx" ON "GrowthWinnerSwap"("status", "updatedAt");
CREATE INDEX "GrowthWinnerSwap_conceptKey_idx" ON "GrowthWinnerSwap"("conceptKey");
