import { personalWorkerActor } from "../worker-actor";
import { resolveWorkspaceCredential } from "../worker-credentials";
import type { WorkerTool } from "../worker-types";
import { redact } from "../worker-types";

/**
 * Read-only inspection of Vercel projects and their recent deployments.
 *
 * Five GETs. No deployment, no rollback, no promotion, no environment variable,
 * no domain change, no billing. The credential belongs to the workspace whose task
 * this is, and the answer is redacted before it can be stored.
 */

interface Project {
  id?: string;
  name?: string;
  framework?: string | null;
  createdAt?: number;
}
interface Deployment {
  uid?: string;
  projectId?: string;
  name?: string;
  url?: string;
  state?: string;
  target?: string | null;
  createdAt?: number;
  meta?: Record<string, unknown>;
}

export const vercelDeploymentInspect: WorkerTool = {
  name: "vercel_deployment_inspect",
  readOnly: true,
  timeoutMs: 20_000,
  maxAttempts: 3,
  description:
    "Lists the workspace's Vercel projects and the recent deployments of one of them. Read-only.",
  async run(context) {
    const { organizationId, payload, signal, fetchImpl, runDb } = context;
    const actor = personalWorkerActor(context);
    if (!actor || !runDb) {
      return {
        ok: false,
        error: "task_actor_required",
        summary: "Recreate this task from your signed-in account.",
      };
    }
    const resolved = await runDb(() =>
      resolveWorkspaceCredential(organizationId, "vercel", actor.userId)
    );
    if (!resolved.ok) {
      return { ok: false, summary: resolved.detail, error: resolved.error };
    }

    const headers = {
      Authorization: `Bearer ${resolved.token}`,
      "User-Agent": "zooka-worker",
    };
    const base = "https://api.vercel.com";

    const projectsResponse = await fetchImpl(`${base}/v9/projects?limit=20`, {
      headers,
      signal,
    });
    if (!projectsResponse.ok) {
      return {
        ok: false,
        summary: `Vercel refused the project list (${projectsResponse.status}).`,
        error: `vercel_${projectsResponse.status}`,
      };
    }
    const projectsBody = (await projectsResponse.json().catch(() => null)) as {
      projects?: Project[];
    } | null;
    if (!Array.isArray(projectsBody?.projects)) {
      return {
        ok: false,
        error: "vercel_invalid_projects",
        summary: "Vercel returned an invalid project list.",
      };
    }
    const projects = projectsBody.projects;
    const wanted =
      typeof payload.project === "string"
        ? payload.project.trim().toLowerCase()
        : null;
    const wantedId =
      typeof payload.projectId === "string" ? payload.projectId.trim() : null;
    if (
      (payload.project !== undefined && !wanted) ||
      (payload.projectId !== undefined && !wantedId)
    ) {
      return {
        ok: false,
        error: "project_selector_invalid",
        summary: "Specify a valid Vercel project name or ID.",
      };
    }
    if (!wanted && !wantedId && projects.length > 1) {
      return {
        ok: false,
        error: "project_selection_required",
        summary: "Specify which authorized Vercel project to inspect.",
      };
    }
    const project = projects.find(
      (p) =>
        (!wanted || (p.name ?? "").toLowerCase() === wanted) &&
        (!wantedId || p.id === wantedId)
    );
    if (!project) {
      return {
        ok: false,
        error: wanted || wantedId ? "project_not_authorized" : "no_projects",
        summary: "The requested project is not visible to this credential.",
      };
    }
    if (!project.id) {
      return {
        ok: false,
        error: "vercel_invalid_project",
        summary: "Vercel did not return a project ID.",
      };
    }
    const deploymentsResponse = await fetchImpl(
      `${base}/v6/deployments?projectId=${encodeURIComponent(project.id)}&limit=5`,
      { headers, signal }
    );
    if (!deploymentsResponse.ok) {
      return {
        ok: false,
        error: `vercel_${deploymentsResponse.status}`,
        summary: `Vercel refused deployment inspection (${deploymentsResponse.status}).`,
      };
    }
    const body = (await deploymentsResponse.json().catch(() => null)) as {
      deployments?: Deployment[];
    } | null;
    if (!Array.isArray(body?.deployments)) {
      return {
        ok: false,
        error: "vercel_invalid_deployments",
        summary: "Vercel returned an invalid deployment list.",
      };
    }
    const deployments = body.deployments;
    if (
      deployments.some(
        (deployment) =>
          deployment.projectId !== undefined &&
          deployment.projectId !== project.id
      )
    ) {
      return {
        ok: false,
        error: "vercel_project_mismatch",
        summary: "Vercel returned deployments outside the selected project.",
      };
    }

    const summary = redact(
      `${project.name}: ${deployments.length} recent deployment(s), latest ` +
        `${deployments[0]?.state ?? "none"}${
          deployments[0]?.target ? ` (${deployments[0].target})` : ""
        }.`
    );

    return {
      ok: true,
      summary,
      evidence: {
        project: {
          id: project.id ?? null,
          name: project.name ?? null,
          framework: project.framework ?? null,
        },
        deployments: deployments.map((deployment) => ({
          id: deployment.uid ?? null,
          state: deployment.state ?? null,
          target: deployment.target ?? null,
          url: deployment.url ?? null,
          createdAt: deployment.createdAt ?? null,
          commit:
            (deployment.meta?.githubCommitSha as string | undefined) ?? null,
        })),
      },
    };
  },
};
