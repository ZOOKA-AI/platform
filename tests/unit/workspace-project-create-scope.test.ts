import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/workspace/projects/route";

const mocks = vi.hoisted(() => ({
  caller: vi.fn(),
  manage: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  selected: undefined as string | undefined,
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: mocks.caller,
  canManage: mocks.manage,
  callerOrganizationId: (caller: { organizationId: string }) =>
    caller.organizationId,
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/projects/store", () => ({
  createProject: mocks.create,
  listProjects: mocks.list,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () =>
      mocks.selected === undefined ? undefined : { value: mocks.selected },
  }),
}));

const a = "10000000-0000-4000-8000-000000000001";
const b = "20000000-0000-4000-8000-000000000002";

function create(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/workspace/projects", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    })
  );
}
function list(displayed?: string) {
  return GET(
    new Request("http://localhost/api/workspace/projects", {
      headers: displayed ? { "x-zooka-workspace-id": displayed } : {},
    })
  );
}
beforeEach(() => {
  mocks.caller.mockReset().mockResolvedValue({
    kind: "owner",
    organizationId: a,
    userId: "qa-owner",
  });
  mocks.manage.mockReset().mockReturnValue(true);
  mocks.selected = a;
  mocks.create
    .mockReset()
    .mockResolvedValue({ ok: true, project: { id: "project-a" } });
  mocks.list.mockReset().mockResolvedValue([]);
});

describe("workspace project scope", () => {
  it.each([undefined, b])(
    "denies project creation without the matching rendered workspace (%s)",
    async (displayedOrganizationId) => {
      const result = await create({
        name: "Synthetic project",
        displayedOrganizationId,
      });
      expect(result.status).toBe(409);
      expect(mocks.create).not.toHaveBeenCalled();
    }
  );
  it("denies stale explicit selection even if resolution falls back", async () => {
    mocks.selected = b;
    expect(
      (await create({ name: "Synthetic project", displayedOrganizationId: a }))
        .status
    ).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([undefined, a])(
    "creates only in validated server workspace (%s)",
    async (selected) => {
      mocks.selected = selected;
      expect(
        (
          await create({
            name: "Synthetic project",
            displayedOrganizationId: a,
          })
        ).status
      ).toBe(201);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: a,
          name: "Synthetic project",
        })
      );
    }
  );
  it("does not permit an arbitrary project creation by non-manager", async () => {
    mocks.manage.mockReturnValue(false);
    expect(
      (await create({ name: "Synthetic project", displayedOrganizationId: a }))
        .status
    ).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("rejects a stale project list before loading data", async () => {
    expect((await list(b)).status).toBe(409);
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.selected = b;
    expect((await list(a)).status).toBe(409);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("lists only the authorized current workspace", async () => {
    expect((await list(a)).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(a, undefined);
  });
  it("passes the rendered workspace to project console and creation", () => {
    expect(
      readFileSync("app/(chat)/workspace/projects/page.tsx", "utf8")
    ).toContain("displayedOrganizationId={context.organizationId}");
    const source = readFileSync("components/project-console.tsx", "utf8");
    expect(source).toContain('"x-zooka-workspace-id": displayedOrganizationId');
    expect(source).toContain("displayedOrganizationId,");
  });
});
