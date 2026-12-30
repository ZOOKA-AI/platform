import { describe, expect, test, vi } from "vitest";
import { vercelDeploymentInspect } from "@/lib/agents/worker-tools/vercel-inspect";
import type { WorkerToolContext } from "@/lib/agents/worker-types";

vi.mock("@/lib/agents/worker-actor", () => ({
  personalWorkerActor: () => ({ userId: "fixture" }),
}));
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: async () => ({ ok: true, token: "synthetic" }),
}));
const projects = [
  { id: "prj_a", name: "A" },
  { id: "prj_b", name: "B" },
];
async function run(
  payload: Record<string, unknown>,
  secondStatus = 200,
  body: unknown = { deployments: [] }
) {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    urls.push(String(input));
    return urls.length === 1
      ? new Response(JSON.stringify({ projects }), { status: 200 })
      : new Response(JSON.stringify(body), { status: secondStatus });
  };
  const context: WorkerToolContext = {
    organizationId: "fixture-org",
    agentId: "fixture-agent",
    payload,
    signal: new AbortController().signal,
    fetchImpl,
    runDb: (work) => work(),
  };
  return { result: await vercelDeploymentInspect.run(context), urls };
}
describe("Vercel inspector acceptance", () => {
  test.each([401, 403, 500])(
    "deployment HTTP %s cannot claim success",
    async (status) => {
      const { result } = await run({ projectId: "prj_a" }, status);
      expect(result).toMatchObject({ ok: false, error: `vercel_${status}` });
    }
  );
  test("rejects ambiguity before making a deployment call", async () => {
    const { result, urls } = await run({});
    expect(result).toMatchObject({
      ok: false,
      error: "project_selection_required",
    });
    expect(urls).toHaveLength(1);
  });
  test("requires both project name and ID to agree", async () => {
    const { result, urls } = await run({ project: "A", projectId: "prj_b" });
    expect(result).toMatchObject({
      ok: false,
      error: "project_not_authorized",
    });
    expect(urls).toHaveLength(1);
  });
  test("identifies the selected project and distinguishes a genuine empty list", async () => {
    const { result, urls } = await run({ projectId: "prj_b" });
    expect(result).toMatchObject({
      ok: true,
      evidence: { project: { id: "prj_b" }, deployments: [] },
    });
    expect(new URL(urls[1]).searchParams.get("projectId")).toBe("prj_b");
  });
  test("rejects deployment evidence from a different project", async () => {
    const { result } = await run({ projectId: "prj_a" }, 200, {
      deployments: [{ projectId: "prj_b" }],
    });
    expect(result).toMatchObject({
      ok: false,
      error: "vercel_project_mismatch",
    });
  });
  test("rejects a malformed deployments response", async () => {
    const { result } = await run({ projectId: "prj_a" }, 200, {});
    expect(result).toMatchObject({
      ok: false,
      error: "vercel_invalid_deployments",
    });
  });
});
