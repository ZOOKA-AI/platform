/**
 * MediaJob columns that real video generation needs.
 *
 * A video job outlives the request that started it: the status tool has to reach the
 * same provider request later, and the workspace has to see what it was quoted and
 * what it was charged. Those facts do not fit in the existing columns, so this
 * migration adds them. Every statement is idempotent: production runs these through
 * the admin migration endpoint, which may be re-run.
 *
 * One statement per array entry, matching the shape the endpoint expects.
 */
export const VIDEO_JOB_DDL: string[] = [
  'ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "provider" varchar(32)',
  'ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "providerRef" text',
  'ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "model" varchar(64)',
  'ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "estimatedCostUsd" numeric(10,4)',
  'ALTER TABLE "MediaJob" ADD COLUMN IF NOT EXISTS "costUsd" numeric(10,4)',
];
