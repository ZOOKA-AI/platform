import { beforeEach, expect, test, vi } from "vitest";
import { maxDuration, POST } from "@/app/api/agents/queue/run/route";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  runScheduler: vi.fn(),
  schedulerConfig: vi.fn(),
}));

vi.mock("@/lib/agents/command-center", () => ({
  authenticateAgent: async () => null,
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/agents/scheduler", () => ({
  runScheduler: mocks.runScheduler,
  schedulerConfig: mocks.schedulerConfig,
}));

const owner = {
  user: { id: "owner" },
  organizationId: "workspace-a",
  role: "owner",
};
const limits = {
  batchSize: 4,
  globalLimit: 4,
  perOrganizationLimit: 2,
  dispatchTimeoutMs: 270_000,
};

function run(body: object) {
  return POST(
    new Request("https://example.test/api/agents/queue/run", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue(owner);
  mocks.schedulerConfig.mockReturnValue(limits);
  mocks.runScheduler.mockResolvedValue({ ran: true, attempted: 0 });
});

test.each(["batchSize", "perOrganizationLimit", "globalLimit"])(
  "the requested batch never raises the server's %s",
  async (key) => {
    mocks.schedulerConfig.mockReturnValue({ ...limits, [key]: 1 });
    const response = await run({
      limit: 3,
      displayedOrganizationId: owner.organizationId,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      organizationId: owner.organizationId,
      limit: 1,
    });
    expect(mocks.runScheduler).toHaveBeenCalledWith(
      {
        organizationId: owner.organizationId,
        viewerUserId: owner.user.id,
        batchSize: 1,
        dispatchTimeoutMs: expect.any(Number),
      },
      owner.user.id
    );
  }
);

test("a small batch keeps the configured admission limits and shorter deadline", async () => {
  mocks.schedulerConfig.mockReturnValue({ ...limits, dispatchTimeoutMs: 500 });
  await run({ displayedOrganizationId: owner.organizationId });
  expect(mocks.runScheduler).toHaveBeenCalledWith(
    {
      organizationId: owner.organizationId,
      viewerUserId: owner.user.id,
      batchSize: 1,
      dispatchTimeoutMs: 500,
    },
    owner.user.id
  );
});

test.each([270_000, 0, -1, Number.NaN])(
  "dispatch timeout %s leaves time to report before route expiry",
  async (dispatchTimeoutMs) => {
    mocks.schedulerConfig.mockReturnValue({ ...limits, dispatchTimeoutMs });
    await run({ limit: 3, displayedOrganizationId: owner.organizationId });
    const [options] = mocks.runScheduler.mock.calls[0];
    expect(options.dispatchTimeoutMs).toBeGreaterThan(0);
    expect(options.dispatchTimeoutMs).toBeLessThan(maxDuration * 1000);
  }
);

test("a disabled workspace cannot start a manual pass", async () => {
  mocks.schedulerConfig.mockReturnValue({ ...limits, perOrganizationLimit: 0 });
  expect(
    (await run({ limit: 3, displayedOrganizationId: owner.organizationId }))
      .status
  ).toBe(503);
  expect(mocks.runScheduler).not.toHaveBeenCalled();
});

test("the request cannot override the authenticated workspace", async () => {
  expect((await run({ organizationId: "workspace-b" })).status).toBe(400);
  expect(mocks.runScheduler).not.toHaveBeenCalled();
});

test("a missing workspace never becomes a global run", async () => {
  mocks.workspace.mockResolvedValue({ ...owner, organizationId: "" });
  expect(
    (await run({ displayedOrganizationId: owner.organizationId })).status
  ).toBe(403);
  expect(mocks.runScheduler).not.toHaveBeenCalled();
});

test("a member cannot start a manual pass", async () => {
  mocks.workspace.mockResolvedValue({ ...owner, role: "member" });
  expect(
    (await run({ displayedOrganizationId: owner.organizationId })).status
  ).toBe(403);
  expect(mocks.runScheduler).not.toHaveBeenCalled();
});

test("a manual run refuses missing or outdated workspace selection before scheduling", async () => {
  mocks.workspace.mockResolvedValue({
    ...owner,
    organizationId: "workspace-b",
  });
  for (const displayedOrganizationId of [undefined, owner.organizationId]) {
    const response = await run({ limit: 1, displayedOrganizationId });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      reason: "workspace_selection_changed",
    });
  }
  expect(mocks.schedulerConfig).not.toHaveBeenCalled();
  expect(mocks.runScheduler).not.toHaveBeenCalled();
});
