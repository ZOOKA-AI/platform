import { afterEach, expect, it, vi } from "vitest";
import { requireTestMethod } from "./require-test-fixture";

vi.mock("@/lib/integrations/github/token-refresh", () => ({
  getFreshGitHubOAuthToken: async () => "synthetic-test-token",
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: async () => null,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: async () => null,
  getStoredOAuthTokenBundle: async () => null,
}));

import { createGitHubTools } from "@/lib/ai/tools/github";

const options = { toolCallId: "test-call", messages: [] };
afterEach(() => vi.unstubAllGlobals());
it("continues beyond 30 results with an explicit bounded page and metadata-only evidence", async () => {
  const fetcher = vi.fn(async (url: string) => {
    const page = Number(new URL(url).searchParams.get("page"));
    const data = Array.from({ length: page === 1 ? 30 : 5 }, (_, i) => ({
      number: (page - 1) * 30 + i + 1,
      title: "issue",
      html_url: "https://github.com/example/repo/issues/1",
    }));
    return new Response(JSON.stringify(data), {
      headers:
        page === 1
          ? {
              link: '<https://api.github.com/repos/example/repo/issues?page=2>; rel="next"',
            }
          : {},
    });
  });
  vi.stubGlobal("fetch", fetcher);
  const tool = createGitHubTools("org-a").listGitHubIssues;
  const first = await requireTestMethod(tool, "execute")(
    { owner: "example", repo: "repo", maxResults: 30 },
    options
  );
  expect(first).toMatchObject({
    returnedCount: 30,
    hasMore: true,
    nextPage: 2,
    completeRepository: false,
    inspectedChecks: false,
    inspectedLogs: false,
  });
  const second = await requireTestMethod(tool, "execute")(
    { owner: "example", repo: "repo", maxResults: 30, page: 2 },
    options
  );
  expect(second).toMatchObject({
    returnedCount: 5,
    hasMore: false,
    nextPage: null,
    completeRepository: false,
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("distinguishes PRs from issues without mistaking filtered emptiness for the end", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify([{ number: 1, title: "PR", pull_request: {} }]),
          {
            headers: {
              link: '<https://api.github.com/repos/example/repo/issues?page=2>; rel="next"',
            },
          }
        )
    )
  );
  const result = await requireTestMethod(
    createGitHubTools("org-a").listGitHubIssues,
    "execute"
  )({ owner: "example", repo: "repo", kind: "issue" }, options);
  expect(result).toMatchObject({
    returnedCount: 0,
    fetchedCount: 1,
    hasMore: true,
    nextPage: 2,
  });
});
it("does not call malformed provider data a completed list", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        { message: "unexpected" },
        { headers: { "Content-Type": "text/plain;charset=UTF-8" } }
      )
    )
  );
  expect(
    await requireTestMethod(
      createGitHubTools("org-a").listGitHubIssues,
      "execute"
    )({ owner: "example", repo: "repo" }, options)
  ).toMatchObject({ error: "github_invalid_page", state: "NOT_VERIFIED" });
});
it("100 isolated simple reads preserve bounded metadata and never claim code or log inspection", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify(
          Array.from({ length: 30 }, (_, i) => ({
            number: i + 1,
            title: "x".repeat(1000),
            body: "private large body".repeat(10_000),
            pull_request: i % 2 ? {} : undefined,
          }))
        ),
        {
          headers: {
            link: '<https://api.github.com/repos/example/repo/issues?page=2>; rel="next"',
          },
        }
      )
  );
  vi.stubGlobal("fetch", fetcher);
  for (let i = 0; i < 100; i++) {
    const result = await requireTestMethod(
      createGitHubTools(`isolated-org-${i}`).listGitHubIssues,
      "execute"
    )(
      { owner: "example", repo: "repo", maxResults: 30 },
      { toolCallId: `call-${i}`, messages: [] }
    );
    expect(result).toMatchObject({
      returnedCount: 30,
      completeRepository: false,
      inspectedFiles: false,
      inspectedLogs: false,
      inspectedChecks: false,
    });
    expect(JSON.stringify(result).length).toBeLessThan(14_000);
    expect(JSON.stringify(result)).not.toContain("private large body");
  }
  expect(fetcher).toHaveBeenCalledTimes(100);
});
