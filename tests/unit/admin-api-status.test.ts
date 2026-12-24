import type { ExpectStatic } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  platform: vi.fn(),
  workspace: vi.fn(),
  overview: vi.fn(),
  activity: vi.fn(),
  users: vi.fn(),
}));

vi.mock("@/app/(auth)/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: mocks.platform,
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.workspace,
}));
vi.mock("@/lib/db/queries", () => ({
  getAdminOverview: mocks.overview,
  getAdminRecentActivity: mocks.activity,
  getAdminUsers: mocks.users,
}));

import { GET as getOverview } from "@/app/api/admin/overview/route";
import { GET as getUsers } from "@/app/api/admin/users/route";

const user = { id: "user-a" };
const admin = { userId: user.id, role: "admin" };
const context = { user, organizationId: "workspace-a" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user });
  mocks.platform.mockResolvedValue(admin);
  mocks.workspace.mockResolvedValue(context);
  mocks.overview.mockResolvedValue({});
  mocks.activity.mockResolvedValue([]);
  mocks.users.mockResolvedValue([]);
});

const routes = [
  { name: "overview", run: () => getOverview() },
  {
    name: "users",
    run: () => getUsers(new Request("https://example.invalid/api/admin/users")),
  },
];

function expectNoReads(expect: ExpectStatic) {
  expect(mocks.overview).not.toHaveBeenCalled();
  expect(mocks.activity).not.toHaveBeenCalled();
  expect(mocks.users).not.toHaveBeenCalled();
}

describe.each(routes)("$name: admin API authorization status", ({ run }) => {
  it.each([null, { user: {} }])(
    "returns 401 without an authenticated identity",
    async (session) => {
      mocks.auth.mockResolvedValue(session);
      const response = await run();
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthenticated" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.platform).not.toHaveBeenCalled();
      expect(mocks.workspace).not.toHaveBeenCalled();
      expectNoReads(expect);
    }
  );

  it("returns 403 to a workspace owner without a platform grant", async () => {
    mocks.auth.mockResolvedValue({
      user: { ...user, organizationRole: "owner" },
    });
    mocks.platform.mockResolvedValue(null);
    const response = await run();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.workspace).not.toHaveBeenCalled();
    expectNoReads(expect);
  });

  it("rejects a different platform identity", async () => {
    mocks.platform.mockResolvedValue({ ...admin, userId: "user-b" });
    expect((await run()).status).toBe(403);
    expect(mocks.workspace).not.toHaveBeenCalled();
    expectNoReads(expect);
  });

  it("rejects missing workspace membership", async () => {
    mocks.workspace.mockResolvedValue(null);
    expect((await run()).status).toBe(403);
    expectNoReads(expect);
  });

  it("rejects a different workspace identity", async () => {
    mocks.workspace.mockResolvedValue({
      user: { id: "user-b" },
      organizationId: "workspace-b",
    });
    expect((await run()).status).toBe(403);
    expectNoReads(expect);
  });

  it.each(["admin", "super_admin"])(
    "allows an authorized %s in its workspace",
    async (role) => {
      mocks.platform.mockResolvedValue({ ...admin, role });
      expect((await run()).status).toBe(200);
      expect(mocks.platform).toHaveBeenCalledWith("admin", expect.any(String));
      expect(mocks.workspace).toHaveBeenCalledWith("member");
      const reads = [
        ...mocks.overview.mock.calls.map(([id]) => id),
        ...mocks.activity.mock.calls.map(([input]) => input.organizationId),
        ...mocks.users.mock.calls.map(([input]) => input.organizationId),
      ];
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.every((id) => id === context.organizationId)).toBe(true);
    }
  );
});
