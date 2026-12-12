import "server-only";

import {
  and,
  eq,
  inArray,
  isNull,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { agentSchedule, agentTask } from "@/lib/db/schema";

export const WORKSPACE_ONLY_TASKS = [
  "workspace_readiness_inspect",
  "load_skill",
  "project_document_create",
  "daily_evolution_cycle",
  "studio_asset_list",
  "studio_image_edit",
  "studio_background_remove",
  "studio_video_render",
  "studio_promo_video",
  "studio_ai_generate",
  "studio_narration",
  "studio_audio_edit",
];

export function scheduleViewerPredicate(
  viewerUserId: string | null | undefined
): SQL | undefined {
  if (viewerUserId === undefined) {
    return undefined;
  }
  const internal = and(
    isNull(agentSchedule.actorUserId),
    inArray(agentSchedule.tool, WORKSPACE_ONLY_TASKS)
  );
  return viewerUserId === null
    ? internal
    : or(eq(agentSchedule.actorUserId, viewerUserId), internal);
}

/** Undefined is an internal dispatcher; null is a service viewer without a human identity. */
export function taskViewerPredicate(
  viewerUserId: string | null | undefined
): SQL | undefined {
  if (viewerUserId === undefined) {
    return undefined;
  }
  const internal = and(
    isNull(agentTask.actorUserId),
    inArray(sql<string>`${agentTask.payload}->>'tool'`, WORKSPACE_ONLY_TASKS)
  );
  return viewerUserId === null
    ? internal
    : or(eq(agentTask.actorUserId, viewerUserId), internal);
}

/** Audit/approval records attached to a private task inherit that task's visibility. */
export function taskRecordViewerPredicate(
  taskId: SQLWrapper,
  viewerUserId: string | null | undefined
): SQL | undefined {
  if (viewerUserId === undefined) {
    return undefined;
  }
  return sql`(${taskId} is null or exists (
    select 1 from ${agentTask}
    where ${agentTask.id} = ${taskId} and ${taskViewerPredicate(viewerUserId)}
  ))`;
}
