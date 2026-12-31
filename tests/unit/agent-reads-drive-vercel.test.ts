import { afterEach, describe, expect, it, vi } from "vitest";
import { bindIntegrationActor } from "@/lib/integrations/db-phase";

const actor = { organizationId: "org-1", userId: "user-a" };
const runDb = bindIntegrationActor(actor, (work) => work());

const resolveWorkspaceCredential = vi.fn();
vi.mock("@/lib/agents/worker-credentials", () => ({
  resolveWorkspaceCredential: (...args: unknown[]) =>
    resolveWorkspaceCredential(...args),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveAccessToken: vi.fn(async () => "drive-token"),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  resolveWorkspaceCredential.mockReset();
});

describe("searchGoogleDrive lists recent files without a search term", () => {
  it("builds a name filter only for a usable query", async () => {
    const { driveSearchQuery } = await import("@/lib/ai/tools/google-drive");
    expect(driveSearchQuery(undefined)).toBe("trashed = false");
    expect(driveSearchQuery(" ")).toBe("trashed = false");
    expect(driveSearchQuery("a")).toBe("trashed = false");
    expect(driveSearchQuery("report")).toBe(
      "name contains 'report' and trashed = false"
    );
    expect(driveSearchQuery("it's")).toBe(
      "name contains 'it\\'s' and trashed = false"
    );
  });

  it("accepts no query and a limit, and asks Drive for metadata only", async () => {
    const { createGoogleDriveTools } = await import(
      "@/lib/ai/tools/google-drive"
    );
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            files: [
              { id: "f1", name: "Plan", mimeType: "x", modifiedTime: "t" },
            ],
          }),
          { status: 200 }
        )
    );
    vi.stubGlobal("fetch", fetchMock);
    const tools = createGoogleDriveTools("org") as unknown as {
      searchGoogleDrive: {
        inputSchema: { parse: (v: unknown) => unknown };
        execute: (i: unknown, o: unknown) => Promise<{ files?: unknown[] }>;
      };
    };
    expect(() =>
      tools.searchGoogleDrive.inputSchema.parse({ limit: 3 })
    ).not.toThrow();
    const result = await tools.searchGoogleDrive.execute({ limit: 3 }, {});
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("q")).toBe("trashed = false");
    expect(url.searchParams.get("pageSize")).toBe("3");
    expect(url.searchParams.get("fields")).not.toContain("content");
    expect(result.files).toHaveLength(1);
  });
});

describe("listVercelProjects", () => {
  it("uses the workspace credential and returns names and production state", async () => {
    resolveWorkspaceCredential.mockResolvedValue({
      ok: true,
      token: "ws-token",
    });
    const { listVercelProjectsFor } = await import("@/lib/ai/tools/connectors");
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            projects: [
              {
                name: "chatbot",
                framework: "nextjs",
                targets: {
                  production: { readyState: "READY", url: "x.vercel.app" },
                },
              },
            ],
          }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    const result = await listVercelProjectsFor("org-1", 5, fetchImpl, runDb);
    expect(resolveWorkspaceCredential).toHaveBeenCalledWith(
      "org-1",
      "vercel",
      "user-a"
    );
    expect(result).toMatchObject({
      ok: true,
      projects: [
        {
          name: "chatbot",
          production: { state: "READY", url: "https://x.vercel.app" },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("ws-token");
  });

  it("refuses without a workspace credential (no platform fallback)", async () => {
    resolveWorkspaceCredential.mockResolvedValue({
      ok: false,
      error: "not_connected",
      detail: "no vercel connection",
    });
    const { listVercelProjectsFor } = await import("@/lib/ai/tools/connectors");
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await listVercelProjectsFor("org-1", 5, fetchImpl, runDb);
    expect(result).toMatchObject({ ok: false, code: "not_connected" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    "{}",
    "null",
    "<html>Service unavailable</html>",
    '{"projects":[{}]}',
    '{"projects":[null]}',
    '{"projects":[{"name":"test","updatedAt":9000000000000000}]}',
  ])(
    "rejects a successful HTTP response without a valid project list: %s",
    async (body) => {
      resolveWorkspaceCredential.mockResolvedValue({
        ok: true,
        token: "ws-token",
      });
      const { listVercelProjectsFor } = await import(
        "@/lib/ai/tools/connectors"
      );
      const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));
      expect(
        await listVercelProjectsFor("org-1", 5, fetchImpl, runDb)
      ).toMatchObject({
        ok: false,
        providerId: "vercel",
        code: "provider_error",
        httpStatus: 200,
      });
    }
  );

  it("accepts a genuine empty project list", async () => {
    resolveWorkspaceCredential.mockResolvedValue({
      ok: true,
      token: "ws-token",
    });
    const { listVercelProjectsFor } = await import("@/lib/ai/tools/connectors");
    const fetchImpl = vi.fn(async () => Response.json({ projects: [] }));
    expect(
      await listVercelProjectsFor("org-1", 5, fetchImpl, runDb)
    ).toMatchObject({
      ok: true,
      projects: [],
    });
  });

  it("a refused token is unauthorized with the status", async () => {
    resolveWorkspaceCredential.mockResolvedValue({ ok: true, token: "dead" });
    const { listVercelProjectsFor } = await import("@/lib/ai/tools/connectors");
    const fetchImpl = vi.fn(
      async () => new Response("{}", { status: 403 })
    ) as unknown as typeof fetch;
    expect(
      await listVercelProjectsFor("org-1", 5, fetchImpl, runDb)
    ).toMatchObject({
      ok: false,
      code: "unauthorized",
      httpStatus: 403,
    });
  });
});
