import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrganizationRole } from "@/app/(auth)/auth";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  workspace: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock("@/app/(auth)/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/db/queries", () => ({ getWorkspaceForUser: mocks.workspace }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mocks.cookie }),
}));

// Exercise the real authorization helper. Only identity and membership storage
// are isolated; a route-level mock of requireWorkspaceRole would hide this bug.
import { requireWorkspaceRole } from "@/lib/auth/workspace";

const malformedRoles: unknown[] = [
  undefined,
  null,
  "",
  "viewer",
  "toString",
  "__proto__",
  "constructor",
  "OWNER",
  " owner ",
  2,
  { toString: () => "owner" },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "qa-user", type: "regular" } });
  mocks.workspace.mockResolvedValue({
    id: "qa-workspace",
    name: "QA workspace",
    role: "owner",
  });
});

describe("actual workspace role boundary", () => {
  it.each(malformedRoles)(
    "rejects a malformed stored role: %s",
    async (role) => {
      mocks.workspace.mockResolvedValue({ id: "qa-workspace", role });
      expect(await requireWorkspaceRole("admin")).toBeNull();
    }
  );

  it.each(malformedRoles)(
    "rejects a malformed minimum role: %s",
    async (minimumRole) => {
      expect(
        await requireWorkspaceRole(minimumRole as OrganizationRole)
      ).toBeNull();
    }
  );

  it.each([
    ["member", "member", true],
    ["member", "admin", false],
    ["member", "owner", false],
    ["admin", "member", true],
    ["admin", "admin", true],
    ["admin", "owner", false],
    ["owner", "member", true],
    ["owner", "admin", true],
    ["owner", "owner", true],
  ] as const)(
    "preserves %s access to minimum %s: %s",
    async (role, minimumRole, allowed) => {
      mocks.workspace.mockResolvedValue({
        id: "qa-workspace",
        name: "QA workspace",
        role,
      });
      const result = await requireWorkspaceRole(minimumRole);
      if (allowed) {
        expect(result).toMatchObject({
          role,
          organizationId: "qa-workspace",
          user: {
            id: "qa-user",
            organizationId: "qa-workspace",
            organizationRole: role,
          },
        });
      } else {
        expect(result).toBeNull();
      }
    }
  );

  it.each([null, {}, { user: null }])(
    "preserves denial before membership reads without an authenticated user (%j)",
    async (session) => {
      mocks.auth.mockResolvedValue(session);
      expect(await requireWorkspaceRole("member")).toBeNull();
      expect(mocks.workspace).not.toHaveBeenCalled();
      expect(mocks.cookie).not.toHaveBeenCalled();
    }
  );

  it("preserves denial when the authenticated user has no workspace", async () => {
    mocks.workspace.mockResolvedValue(null);
    expect(await requireWorkspaceRole("member")).toBeNull();
  });
});
