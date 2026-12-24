import { createHash } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  db: { execute },
}));

vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_: unknown, work: () => unknown) => work(),
}));

import { withAgentExportReplay } from "@/lib/db/agent-export-replay";

const request = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  userId: "00000000-0000-0000-0000-000000000002",
  key: "00000000-0000-0000-0000-000000000003",
  message: "Create my report",
  format: "pdf" as const,
};

beforeEach(() => execute.mockReset());

test("replays the original exported file without starting or billing another run", async () => {
  const responseBody = JSON.stringify({
    reply: "/api/files/exports/report.pdf",
    used: 1,
  });
  const work = vi.fn(async () => new Response(responseBody));
  execute
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ acquired: true }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ requestKey: request.key }]);
  expect(await (await withAgentExportReplay(request, work)).text()).toBe(
    responseBody
  );
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([request.format, request.message]))
    .digest("hex");
  execute
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ acquired: true }])
    .mockResolvedValueOnce([{ fingerprint, responseBody }]);
  expect(await (await withAgentExportReplay(request, work)).text()).toBe(
    responseBody
  );
  expect(work).toHaveBeenCalledOnce();
});

test("does not invoke the agent while the same operation holds the lock", async () => {
  const work = vi.fn();
  execute
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ acquired: false }]);
  const response = await withAgentExportReplay(request, work);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "agent_export_in_progress" });
  expect(work).not.toHaveBeenCalled();
});

test("a committed pending claim is a conflict, never an empty successful replay", async () => {
  const work = vi.fn();
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([request.format, request.message]))
    .digest("hex");
  execute
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ acquired: true }])
    .mockResolvedValueOnce([{ fingerprint, responseBody: "" }]);
  const response = await withAgentExportReplay(request, work);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "agent_export_in_progress" });
  expect(work).not.toHaveBeenCalled();
});
