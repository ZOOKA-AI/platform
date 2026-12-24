import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/workspace/skills/fusion/preflight/route";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  skills: vi.fn(),
}));
vi.mock("@/lib/agents/auth", () => ({
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: mocks.context }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/skills", () => ({ listWorkspaceSkills: mocks.skills }));

const request = (skills: string[]) =>
  new Request("https://example.test/api/workspace/skills/fusion/preflight", {
    method: "POST",
    body: JSON.stringify({ skills }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ organizationId: "workspace-a" });
  mocks.skills.mockResolvedValue([
    { name: "design", enabled: true },
    { name: "research", enabled: true },
    { name: "paused", enabled: false },
  ]);
});

describe("workspace skill fusion validation", () => {
  it("validates ordered enabled skills only in the caller workspace", async () => {
    const response = await POST(request(["research", "design"]));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      skills: ["research", "design"],
      status: "validated",
    });
    expect(mocks.skills).toHaveBeenCalledExactlyOnceWith("workspace-a");
  });

  it("treats disabled and unknown skills as unavailable", async () => {
    const response = await POST(request(["paused", "other-workspace-skill"]));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "skills_unavailable",
      unavailable: ["paused", "other-workspace-skill"],
    });
  });

  it("rejects duplicate skills before loading the catalog", async () => {
    expect((await POST(request(["design", "design"]))).status).toBe(400);
    expect(mocks.skills).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated access without reading workspace skills", async () => {
    mocks.context.mockResolvedValue(null);
    expect((await POST(request(["design", "research"]))).status).toBe(401);
    expect(mocks.skills).not.toHaveBeenCalled();
  });
});
