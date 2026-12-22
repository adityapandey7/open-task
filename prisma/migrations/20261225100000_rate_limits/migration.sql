-- E01 S101: how often something was asked for in its current window. The key is a
-- hash, so no address or IP is stored; a row is deleted a day after its window ends.
CREATE TABLE "rate_limits" (
    "key" TEXT NOT NULL,
    "hits" INTEGER NOT NULL,
    "resets_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "rate_limits_resets_at_idx" ON "rate_limits"("resets_at");
