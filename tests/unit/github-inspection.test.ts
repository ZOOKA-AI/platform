import { afterEach, expect, it, vi } from "vitest";
import type { z } from "zod";

vi.mock("@/lib/integrations/github/token-refresh", () => ({
  getFreshGitHubOAuthToken: vi.fn(async () => "synthetic-token"),
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: async () => null,
}));
vi.mock("@/lib/integrations/oauth/store", () => ({
  getOAuthAccessToken: async () => null,
  getStoredOAuthTokenBundle: async () => null,
}));

import { actionForTool, enforceApprovals } from "@/lib/agent/permissions";
import { focusToolNames } from "@/lib/ai/tools/focus";
import { createGitHubTools } from "@/lib/ai/tools/github";
import { getFreshGitHubOAuthToken } from "@/lib/integrations/github/token-refresh";

const sha = "a".repeat(40);
const options = { toolCallId: "read", messages: [] };
const repo = { owner: "example", repo: "project" };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function respond(data: unknown, headers: Record<string, string> = {}) {
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify(data), { headers })
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("reads PR details and exact head without claiming check or file inspection", async () => {
  const fetcher = respond({
    number: 523,
    title: "fix",
    body: "x".repeat(9000),
    draft: true,
    merged: false,
    head: { sha, ref: "branch", repo: { full_name: "fork/project" } },
    mergeable: null,
  });
  const result = await createGitHubTools(
    "workspace-a"
  ).inspectGitHubPullRequest.execute?.({ ...repo, number: 523 }, options);
  expect(result).toMatchObject({
    number: 523,
    headSha: sha,
    headRepository: "fork/project",
    bodyTruncated: true,
    draft: true,
    mergeable: null,
    inspectedFiles: false,
    inspectedChecks: false,
    inspectedLogs: false,
  });
  expect(fetcher.mock.calls[0]).toBeDefined();
  expect(getFreshGitHubOAuthToken).toHaveBeenCalledWith(
    "workspace-a",
    expect.any(Function)
  );
});

it("bounds file diff excerpts and distinguishes missing/binary patches", async () => {
  respond(
    [
      { filename: "large.ts", patch: "x".repeat(5000) },
      { filename: "binary.png" },
    ],
    {
      link: '<https://api.github.com/repos/example/project/pulls/523/files?page=2>; rel="next"',
    }
  );
  const result = await createGitHubTools(
    "workspace-b"
  ).listGitHubPullRequestFiles.execute?.({ ...repo, number: 523 }, options);
  expect(result).toMatchObject({
    returnedCount: 2,
    hasMore: true,
    nextPage: 2,
    fullFileContents: false,
    items: [
      { patchTruncated: true, patchAvailable: true },
      { patchTruncated: false, patchAvailable: false },
    ],
  });
  expect(JSON.stringify(result).length).toBeLessThan(2500);
  expect(getFreshGitHubOAuthToken).toHaveBeenCalledWith(
    "workspace-b",
    expect.any(Function)
  );
});

it("keeps CI states verbatim; neutral/skipped/pending are not promoted to success", async () => {
  respond({
    total_count: 4,
    check_runs: ["neutral", "skipped", null, "failure"].map((conclusion) => ({
      id: 1,
      name: "gate",
      status: conclusion ? "completed" : "in_progress",
      conclusion,
      head_sha: sha,
    })),
  });
  const result = await createGitHubTools(
    "workspace-a"
  ).listGitHubCheckRuns.execute?.({ ...repo, sha }, options);
  expect(result).toMatchObject({
    sha,
    totalCount: 4,
    returnedCount: 4,
    inspectedLogs: false,
    repositoryMergeRequirementsVerified: false,
    items: [
      { conclusion: "neutral" },
      { conclusion: "skipped" },
      { conclusion: null },
      { conclusion: "failure" },
    ],
  });
});

it("does not call empty checks a passing gate", async () => {
  respond({ total_count: 0, check_runs: [] });
  expect(
    await createGitHubTools("workspace-a").listGitHubCheckRuns.execute?.(
      { ...repo, sha },
      options
    )
  ).toMatchObject({
    returnedCount: 0,
    repositoryMergeRequirementsVerified: false,
  });
});

it("reads legacy statuses separately and preserves partial-page metadata", async () => {
  respond(
    {
      state: "pending",
      total_count: 40,
      statuses: [{ context: "Vercel", state: "pending" }],
    },
    {
      link: '<https://api.github.com/repos/example/project/commits/sha/status?page=2>; rel="next"',
    }
  );
  expect(
    await createGitHubTools("workspace-a").listGitHubCommitStatuses.execute?.(
      { ...repo, sha },
      options
    )
  ).toMatchObject({
    combinedState: "pending",
    hasMore: true,
    nextPage: 2,
    returnedCount: 1,
    totalCount: 40,
    inspectedLogs: false,
  });
});

it.each([
  "inspectGitHubPullRequest",
  "listGitHubPullRequestFiles",
  "listGitHubCheckRuns",
  "listGitHubCommitStatuses",
] as const)(
  "%s rejects malformed provider data and retains authorization errors",
  async (name) => {
    const tool = createGitHubTools("workspace-a")[name];
    const input = { ...repo, number: 523, sha };
    respond({ unexpected: true });
    expect(await tool.execute?.(input, options)).toMatchObject({
      state: "NOT_VERIFIED",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("forbidden", { status: 403 }))
    );
    expect(await tool.execute?.(input, options)).toMatchObject({
      ok: false,
      status: 403,
      code: "permission_denied",
    });
  }
);

it("all added tools are read-only, remain discoverable and reject path injection and mutable refs", () => {
  const tools = createGitHubTools("workspace-a");
  const names = [
    "inspectGitHubPullRequest",
    "listGitHubPullRequestFiles",
    "listGitHubCheckRuns",
    "listGitHubCommitStatuses",
  ] as const;
  for (const name of names) {
    expect(actionForTool(name)).toBe("READ");
    const schema = tools[name].inputSchema as z.ZodType;
    expect(
      schema.safeParse({ owner: "../bad", repo: "project", number: 1, sha })
        .success
    ).toBe(false);
  }
  expect(
    enforceApprovals(
      Object.fromEntries(names.map((name) => [name, tools[name]]))
    ).tightened
  ).toEqual([]);
  expect(
    focusToolNames("GitHub and Vercel", [
      ...names,
      "listVercelProjects",
      "getGmailAccount",
    ])
  ).toEqual([...names, "listVercelProjects"]);
  expect(
    (tools.listGitHubCheckRuns.inputSchema as z.ZodType).safeParse({
      ...repo,
      sha: "main",
    }).success
  ).toBe(false);
});

const commitInput = {
  ...repo,
  branch: "feature/work",
  expectedHeadSha: sha,
  message: "Update two files",
  files: [
    {
      path: "src/a.ts",
      content: "export const a = 1;",
      mode: "100644" as const,
    },
    { path: "scripts/test.sh", content: "echo ok", mode: "100755" as const },
  ],
};
function commitResponses(
  last: unknown = { object: { sha: "d".repeat(40) } },
  lastStatus = 200
) {
  const bodies = [
    { default_branch: "main" },
    { object: { sha } },
    { tree: { sha: "b".repeat(40) } },
    { sha: "c".repeat(40) },
    { sha: "d".repeat(40) },
    last,
  ];
  let index = 0;
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => {
    const current = index++;
    return new Response(JSON.stringify(bodies[current]), {
      status: current === 5 ? lastStatus : 200,
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("commits all text changes in one tree preserving unrelated files, then fast-forwards once", async () => {
  const fetcher = commitResponses();
  const tool = createGitHubTools("workspace-a").commitGitHubFiles;
  expect(tool.needsApproval).toBe(true);
  expect(actionForTool("commitGitHubFiles")).toBe("CREATE");
  expect(await tool.execute?.(commitInput, options)).toMatchObject({
    committed: true,
    fileCount: 2,
    testsRun: false,
    deployed: false,
  });
  const requests = fetcher.mock.calls.map(([url, init]) => ({
    url,
    method: init?.method,
    body: init?.body ? JSON.parse(String(init.body)) : null,
  }));
  expect(requests[3].body).toMatchObject({
    base_tree: "b".repeat(40),
    tree: [
      { path: "src/a.ts", mode: "100644", type: "blob" },
      { path: "scripts/test.sh", mode: "100755", type: "blob" },
    ],
  });
  expect(requests[4].body).toMatchObject({
    parents: [sha],
    tree: "c".repeat(40),
  });
  expect(requests[5].body).toEqual({ sha: "d".repeat(40), force: false });
  expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
});

it("refuses a stale branch head before creating any git object", async () => {
  const fetcher = commitResponses();
  expect(
    await createGitHubTools("workspace-a").commitGitHubFiles.execute?.(
      { ...commitInput, expectedHeadSha: "e".repeat(40) },
      options
    )
  ).toMatchObject({ error: "branch_head_changed", committed: false });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("refuses the default branch before any write", async () => {
  const fetcher = commitResponses();
  expect(
    await createGitHubTools("workspace-a").commitGitHubFiles.execute?.(
      { ...commitInput, branch: "main" },
      options
    )
  ).toHaveProperty("error");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  "../outside",
  "/absolute",
  ".git/config",
  "src//a.ts",
  "src/./a",
  "src\\a",
  "src/../a",
])("refuses unsafe path %s without a network request", async (path) => {
  const fetcher = commitResponses();
  expect(
    await createGitHubTools("workspace-a").commitGitHubFiles.execute?.(
      { ...commitInput, files: [{ ...commitInput.files[0], path }] },
      options
    )
  ).toHaveProperty("error");
  expect(fetcher).not.toHaveBeenCalled();
});

it("refuses duplicate/overlapping paths and oversized UTF-8 batches", async () => {
  const fetcher = commitResponses();
  const tool = createGitHubTools("workspace-a").commitGitHubFiles;
  for (const files of [
    [commitInput.files[0], commitInput.files[0]],
    [{ ...commitInput.files[0], path: "src" }, commitInput.files[0]],
    ["a", "b", "c"].map((path) => ({
      path,
      content: "أ".repeat(40_000),
      mode: "100644" as const,
    })),
  ]) {
    expect(
      await tool.execute?.({ ...commitInput, files }, options)
    ).toHaveProperty("error");
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([409, 422, 503])(
  "never retries a rejected final branch update (%s) or claims a commit was published",
  async (status) => {
    const fetcher = commitResponses({ message: "update rejected" }, status);
    expect(
      await createGitHubTools("workspace-a").commitGitHubFiles.execute?.(
        commitInput,
        options
      )
    ).toMatchObject({
      ok: false,
      branchUpdate: "NOT_CONFIRMED",
      candidateCommitSha: "d".repeat(40),
    });
    expect(fetcher).toHaveBeenCalledTimes(6);
  }
);

it("reports unknown outcome on a dropped final-update connection without retry", async () => {
  const original = commitResponses();
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      throw new Error("connection lost");
    }
    return original(url, init);
  });
  vi.stubGlobal("fetch", fetcher);
  const result = await createGitHubTools(
    "workspace-a"
  ).commitGitHubFiles.execute?.(commitInput, options);
  expect(result).toMatchObject({
    ok: false,
    branchUpdate: "NOT_CONFIRMED",
    code: "network_error",
  });
  expect(result).not.toHaveProperty("committed", true);
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it("preserves the reconciliation SHA when the final response body is incomplete", async () => {
  const original = commitResponses();
  const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === "PATCH"
      ? new Response("{", { status: 200 })
      : original(url, init)
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await createGitHubTools(
    "workspace-a"
  ).commitGitHubFiles.execute?.(commitInput, options);
  expect(result).toMatchObject({
    ok: false,
    status: 200,
    code: "network_error",
    branchUpdate: "NOT_CONFIRMED",
    candidateCommitSha: "d".repeat(40),
    recovery: expect.stringContaining("Inspect the branch head"),
  });
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it("reads an existing branch head without creating or changing it", async () => {
  respond({ object: { sha } });
  expect(
    await createGitHubTools("workspace-a").inspectGitHubBranch.execute?.(
      { ...repo, branch: "feature/work" },
      options
    )
  ).toMatchObject({
    headSha: sha,
    branch: "feature/work",
    inspectedFiles: false,
  });
  respond([]);
  expect(
    await createGitHubTools("workspace-a").inspectGitHubBranch.execute?.(
      { ...repo, branch: "feature/work" },
      options
    )
  ).toMatchObject({ error: "github_invalid_branch" });
});

it.each(["feature/../main", "./main", "feature//main", "refs/heads/main"])(
  "rejects ambiguous branch %s before writing",
  async (branch) => {
    const fetcher = commitResponses();
    const tools = createGitHubTools("workspace-a");
    expect(
      (tools.commitGitHubFiles.inputSchema as z.ZodType).safeParse({
        ...commitInput,
        branch,
      }).success
    ).toBe(false);
    expect(
      (tools.commitGitHubFile.inputSchema as z.ZodType).safeParse({
        ...repo,
        branch,
        path: "file.ts",
        content: "text",
        message: "test",
      }).success
    ).toBe(false);
    expect(
      await tools.commitGitHubFiles.execute?.(
        { ...commitInput, branch },
        options
      )
    ).toHaveProperty("error");
    expect(
      await tools.commitGitHubFile.execute?.(
        { ...repo, branch, path: "file.ts", content: "text", message: "test" },
        options
      )
    ).toHaveProperty("error");
    expect(fetcher).not.toHaveBeenCalled();
  }
);

it.each([
  "../outside",
  "/absolute",
  ".git/config",
  "src//a.ts",
  "src/./a",
  "src\\a",
  "src/../a",
])(
  "single-file writes also refuse unsafe path %s before network access",
  async (path) => {
    const fetcher = commitResponses();
    const tool = createGitHubTools("workspace-a").commitGitHubFile;
    expect(
      await tool.execute?.(
        {
          ...repo,
          branch: "feature/work",
          path,
          content: "text",
          message: "test",
        },
        options
      )
    ).toHaveProperty("error");
    expect(fetcher).not.toHaveBeenCalled();
  }
);
