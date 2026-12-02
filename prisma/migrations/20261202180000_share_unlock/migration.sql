CREATE TABLE "ShareUnlock" (
    "id" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "translatorSlug" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "awaySeconds" INTEGER,

    CONSTRAINT "ShareUnlock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShareUnlock_nonce_key" ON "ShareUnlock"("nonce");
CREATE INDEX "ShareUnlock_startedAt_idx" ON "ShareUnlock"("startedAt");
CREATE INDEX "ShareUnlock_confirmedAt_idx" ON "ShareUnlock"("confirmedAt");
CREATE INDEX "ShareUnlock_translatorSlug_confirmedAt_idx" ON "ShareUnlock"("translatorSlug", "confirmedAt");
