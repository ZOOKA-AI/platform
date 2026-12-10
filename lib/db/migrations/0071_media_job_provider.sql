-- Video generation must remember which provider owns a job and what it cost, so a
-- later status poll or cancellation reaches the same provider request, and so spend
-- can be reconciled against the estimate the user approved.
ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "provider" varchar(32);
ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "providerRef" text;
ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "model" varchar(64);
ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "estimatedCostUsd" numeric(10, 4);
ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "costUsd" numeric(10, 4);
