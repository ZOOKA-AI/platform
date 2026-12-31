import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "@/app/(chat)/api/workspace/route";

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  update: vi.fn(),
  selected: undefined as string | undefined,
}));

vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.role,
}));
vi.mock("@/lib/db/queries", () => ({
  updateWorkspaceName: mocks.update,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () =>
      mocks.selected === undefined ? undefined : { value: mocks.selected },
  }),
}));

const a = "10000000-0000-4000-8000-000000000001";
const b = "20000000-0000-4000-8000-000000000002";

function rename(body: Record<string, unknown>) {
  return PATCH(
    new Request("http://localhost/api/workspace", {
      method: "PATCH",
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue({ organizationId: a });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.selected = a;
});

describe("workspace rename scope", () => {
  it.each([undefined, b])(
    "refuses missing or stale rendered scope (%s)",
    async (displayedOrganizationId) => {
      const result = await rename({
        name: "Synthetic rename",
        displayedOrganizationId,
      });
      expect(result.status).toBe(409);
      expect(await result.json()).toEqual({
        error: "workspace_selection_changed",
      });
      expect(mocks.update).not.toHaveBeenCalled();
    }
  );

  it("refuses fallback when the active-workspace cookie itself is stale", async () => {
    mocks.selected = b;
    const result = await rename({
      name: "Synthetic rename",
      displayedOrganizationId: a,
    });
    expect(result.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([undefined, a])(
    "updates only the matching authorized workspace (%s)",
    async (selected) => {
      mocks.selected = selected;
      const result = await rename({
        name: "  Synthetic rename  ",
        displayedOrganizationId: a,
      });
      expect(result.status).toBe(200);
      expect(mocks.update.mock.calls).toEqual([
        [{ organizationId: a, name: "Synthetic rename" }],
      ]);
    }
  );

  it("denies a caller without the workspace admin role", async () => {
    mocks.role.mockResolvedValue(null);
    const result = await rename({
      name: "Synthetic rename",
      displayedOrganizationId: a,
    });
    expect(result.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("keeps invalid names rejected before mutation", async () => {
    const result = await rename({ name: " ", displayedOrganizationId: a });
    expect(result.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("keeps the dialog draft bound to its original workspace and handles stale scope", () => {
    const source = readFileSync(
      "components/rename-workspace-dialog.tsx",
      "utf8"
    );
    expect(source).toContain("draft.organizationId === organizationId");
    expect(source).toContain("displayedOrganizationId: draft.organizationId");
    expect(source).toContain("if (!open)");
    expect(source).toContain("response.status === 409");
  });
});
