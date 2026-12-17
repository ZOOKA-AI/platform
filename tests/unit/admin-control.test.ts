import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * Every read the control surface makes is a chain of drizzle calls, so the fake is one chainable
 * proxy that resolves to an empty list. The point of these cases is not the SQL — it is what the
 * panel is told when a source cannot be read, which is the difference between "unavailable, here is
 * why" and an invented green light.
 */
const chain: unknown = new Proxy((() => undefined) as unknown as object, {
  get: (_target, property) => {
    if (property === "then") {
      return (resolve: (value: unknown) => void) => resolve([]);
    }
    return () => chain;
  },
  apply: () => chain,
});

vi.mock("@/lib/db/queries", () => ({
  adminDb: () => chain,
}));

const { getControlSurface } = await import("@/lib/admin/control");
const { getCommandCenter } = await import("@/lib/admin/command-center");

const savedEnv = { ...process.env };

function deployment(overrides: Record<string, unknown>) {
  return {
    uid: "dpl_test",
    name: "chatbot",
    url: "chatbot-test.vercel.app",
    state: "READY",
    target: "production",
    created: Date.parse("2026-12-02T15:29:00.000Z"),
    meta: {
      githubCommitSha: "86c44cd1d3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      githubCommitMessage: "Merge pull request #424",
    },
    ...overrides,
  };
}

beforeEach(() => {
  delete process.env.VERCEL_TOKEN;
  delete process.env.VERCEL_TEAM_ID;
  delete process.env.WORKER_GITHUB_TOKEN;
  // The sandbox itself carries a GITHUB_TOKEN that GitHub rejects; a probe test must not inherit it.
  delete process.env.GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
});

afterEach(() => {
  process.env = { ...savedEnv };
  vi.unstubAllGlobals();
});

/**
 * The infrastructure probes moved to the command center's `serviceProbes`, so there is one probe set
 * and one table instead of two. These cases hold the properties that mattered where they now live:
 * a source we cannot read says why, production and preview are separate measured rows, and a
 * provider that answers with an error does not throw the page away.
 */
describe("service probes (the one infrastructure source)", () => {
  it("says why Vercel, GitHub and n8n cannot be read instead of guessing a state", async () => {
    const { services } = await getCommandCenter("super_admin");

    const vercel = services.find(
      (service) => service.key === "vercel_production"
    );
    const github = services.find((service) => service.key === "github");
    const n8n = services.find((service) => service.key === "n8n");

    expect(vercel?.state).toBe("not_connected");
    expect(vercel?.detail).toContain("VERCEL_TOKEN");
    expect(github?.state).toBe("not_connected");
    expect(github?.detail).toContain("GITHUB_TOKEN");
    expect(n8n?.state).toBe("not_connected");
    expect(n8n?.detail).toContain("N8N_API_KEY");
  });

  it("reports production and preview as separate rows from the deployment list", async () => {
    process.env.VERCEL_TOKEN = "test-token";
    process.env.VERCEL_TEAM_ID = "team_test";
    process.env.WORKER_GITHUB_TOKEN = "github-token";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/v6/deployments")) {
          return new Response(
            JSON.stringify({
              deployments: [
                deployment({
                  target: "preview",
                  state: "ERROR",
                  uid: "dpl_prev",
                }),
                deployment({ target: "production", state: "READY" }),
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            sha: "86c44cd1d3bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            commit: {
              message: "Merge pull request #424\n\nbody",
              committer: { date: "2026-12-02T15:29:00.000Z" },
            },
          }),
          { status: 200 }
        );
      })
    );

    const { services } = await getCommandCenter("super_admin");
    const production = services.find(
      (service) => service.key === "vercel_production"
    );
    const preview = services.find(
      (service) => service.key === "vercel_preview"
    );
    const github = services.find((service) => service.key === "github");

    expect(production?.state).toBe("up");
    expect(production?.detail).toContain("86c44cd1d");
    expect(preview?.state).toBe("down");
    expect(github?.state).toBe("up");
    expect(github?.detail).toContain("main 86c44cd1d");
  });

  it("does not throw when a provider answers with an error", async () => {
    process.env.VERCEL_TOKEN = "test-token";
    process.env.VERCEL_TEAM_ID = "team_test";
    process.env.WORKER_GITHUB_TOKEN = "github-token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 500 }))
    );

    const { services } = await getCommandCenter("super_admin");
    const vercel = services.find(
      (service) => service.key === "vercel_production"
    );
    expect(vercel?.state).toBe("down");
    expect(vercel?.detail).toContain("500");
    expect(services.some((service) => service.key === "n8n")).toBe(true);
  });

  it("returns the read timestamp and the runtime environment with every surface", async () => {
    process.env.VERCEL_ENV = "preview";
    const surface = await getControlSurface();
    expect(surface.environment).toBe("preview");
    expect(Number.isNaN(Date.parse(surface.readAt))).toBe(false);
    expect(surface.approvals).toEqual([]);
    expect(surface.events).toEqual([]);
  });
});
