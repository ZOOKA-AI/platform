// SchedulerRun tracks queue passes. AgentExecution has its own status vocabulary.
// Global passes may be triggered by cron or by an authorized caller. Only the
// workspace "run now" path supplies an organization id. Running rows initially
// have no config, so an absent config cannot certify a global pass.
export const schedulerColumns = [
  "scope",
  "status",
  "runs",
  "empty_runs",
  "runs_with_success",
  "succeeded_items",
  "failed_items",
  "skipped_items",
  "materialise_errors",
  "minutes_since_last_run",
];

export const schedulerQuery = `
  with recent as (
    select case
             when json_typeof(detail->'config'->'organizationId') = 'string'
               and btrim(detail->'config'->>'organizationId') <> '' then 'workspace_manual'
             when json_typeof(detail->'config') = 'object'
               and detail->'config'->'organizationId' is null then 'global'
             else 'unknown'
           end as scope,
           case when status in ('finished', 'failed', 'idle', 'running')
                then status else 'unknown' end as status,
           "startedAt", "claimedCount", "succeededCount", "failedCount", "skippedCount",
           detail->>'materialiseError' is not null as materialise_error
    from "SchedulerRun"
    where "startedAt" > now() - interval '24 hours'
  )
  select scope, status, count(*) as runs,
         count(*) filter (where status = 'finished' and "claimedCount" = 0) as empty_runs,
         count(*) filter (where status = 'finished' and "succeededCount" > 0) as runs_with_success,
         sum("succeededCount") as succeeded_items,
         sum("failedCount") as failed_items,
         sum("skippedCount") as skipped_items,
         count(*) filter (where materialise_error) as materialise_errors,
         round(extract(epoch from (now() - max("startedAt"))) / 60)::int as minutes_since_last_run
  from recent
  group by scope, status
  order by scope, status`;
