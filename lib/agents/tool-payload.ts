import "server-only";

import { z } from "zod";
import { namedGithubProbePayload } from "@/lib/agents/named-github-probe";
import { skillBundleNames } from "@/lib/workspace/skills/validation";

export const declaredTaskPayload = z.union([
  namedGithubProbePayload,
  z
    .object({
      tool: z.literal("github_repo_inspect"),
      repo: z
        .string()
        .max(200)
        .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
      paths: z.array(z.string().max(300)).max(5).optional(),
    })
    .strict(),
  z
    .object({
      tool: z.literal("vercel_deployment_inspect"),
      project: z.string().min(1).max(200).optional(),
      projectId: z
        .string()
        .max(200)
        .regex(/^prj_[A-Za-z0-9]+$/)
        .optional(),
    })
    .strict(),
  z.object({ tool: z.literal("connector_status") }).strict(),
  z
    .object({
      tool: z.literal("connector_read"),
      providerId: z.string().min(1).max(100),
      operationId: z.string().min(1).max(100),
    })
    .strict(),
  z.object({ tool: z.literal("load_skill"), names: skillBundleNames }).strict(),
]);

export type DeclaredTaskPayload = z.infer<typeof declaredTaskPayload>;

/**
 * The arguments a task's tool is called with, in one place.
 *
 * This exists because of a real failure: the scheduler passed `{ repo }` to
 * `github_repo_inspect` and the standalone worker passed nothing, so every task the worker
 * executed failed with `bad_repo_name` while the scheduler's own runs succeeded. Two
 * callers, two payloads, one of them wrong. A tool that needs an argument now gets it from
 * here, and a task that names nothing gets the same default both paths use.
 */

export type ToolPayload = Record<string, unknown>;

const DEFAULTS: Record<string, ToolPayload> = {
  // The authorised installation scope; the tool refuses anything outside it.
  github_repo_inspect: { repo: "zooka-ai/platform" },
  github_repo_probe: { repo: "zooka-ai/platform" },
  vercel_inspect: {},
};

export function defaultToolPayload(tool: string): ToolPayload {
  return { ...(DEFAULTS[tool] ?? {}) };
}

/**
 * The keys each tool reads out of its payload.
 *
 * A task stores what the action collected (`{ tool, label }`), and whoever executes it has to
 * hand those values through. Passing everything through would let a caller reach parameters a
 * tool never declared, so the merge is limited to this list: the defaults above plus the keys
 * each tool's own run() reads. Without it a label or a brief was silently dropped and the tool
 * failed with "invalid_label" while the value sat in the row.
 */
const ACCEPTED: Record<string, string[]> = {
  github_repo_inspect: ["repo", "paths"],
  github_repo_probe: ["repo", "secretName"],
  vercel_deployment_inspect: ["project", "projectId"],
  connector_read: ["providerId", "operationId"],
  workspace_readiness_inspect: ["label"],
  load_skill: ["name", "names"],
  project_document_create: ["title", "brief", "projectId"],
  daily_evolution_cycle: ["projectId", "date"],
  browser_task_run: ["startUrl", "steps"],
  // skill_run hands each step its own payload, filtered again per tool inside skill_run.
  skill_run: ["skillId", "mode", "toolPayloads"],
};

export function acceptedPayloadKeys(tool: string): string[] {
  return [
    ...new Set([
      ...Object.keys(DEFAULTS[tool] ?? {}),
      ...(ACCEPTED[tool] ?? []),
    ]),
  ];
}

/** An explicit payload wins, but only for keys the tool is known to accept. */
export function toolPayloadFor(
  tool: string,
  override?: ToolPayload | null
): ToolPayload {
  const base = defaultToolPayload(tool);
  if (!override) {
    return base;
  }
  const allowed = new Set(acceptedPayloadKeys(tool));
  const merged: ToolPayload = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (allowed.has(key)) {
      merged[key] = value;
    }
  }
  return merged;
}
