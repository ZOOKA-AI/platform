import { tool } from "ai";
import { z } from "zod";
import {
  type ConnectorState,
  reauthorizationUrl,
} from "@/lib/agent/connector-status";
import { getIntegrationTokens } from "@/lib/integrations/catalog";
import {
  type IntegrationDbPhase,
  inCurrentIntegrationScope,
  integrationActor,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import { getFreshGitHubOAuthToken } from "@/lib/integrations/github/token-refresh";
import {
  getOAuthAccessToken,
  getStoredOAuthTokenBundle,
} from "@/lib/integrations/oauth/store";

/**
 * GitHub tools for the workspace agent. They reuse the workspace's stored
 * GitHub OAuth connection (scope: repo, read:user).
 *
 * Safety rules:
 *  - Read tools run without approval.
 *  - Every write tool sets `needsApproval: true`, so the user confirms each
 *    write in the chat before it executes.
 *  - Commits are never made to a repository's default branch. The agent works
 *    on a separate branch and opens a pull request; merging stays manual.
 */

const API = "https://api.github.com";
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;
const MAX_TEXT = 8000;

// Fetch normalizes dot segments in URL paths; reject ambiguous refs before
// constructing the request, rather than relying on GitHub to reject them.
function isSafeBranch(branch: string): boolean {
  return (
    BRANCH.test(branch) &&
    !branch.startsWith("refs/") &&
    branch
      .split("/")
      .every((part) => Boolean(part) && part !== "." && part !== "..")
  );
}
const branchSchema = z.string().regex(BRANCH).refine(isSafeBranch);

function isSafeFilePath(path: string): boolean {
  return (
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !Array.from(path).some((character) => character.charCodeAt(0) < 32) &&
    path
      .split("/")
      .every(
        (part) =>
          Boolean(part) &&
          part !== "." &&
          part !== ".." &&
          part.toLowerCase() !== ".git"
      )
  );
}

const repoSchema = {
  owner: z.string().regex(NAME).describe("Repository owner (user or org)."),
  repo: z.string().regex(NAME).describe("Repository name."),
};

const NOT_CONNECTED =
  "GitHub is not connected for this workspace. Connect it from Settings → Integrations first.";

/**
 * Every failure carries the real HTTP status (null when no request was sent), a stable code and
 * the connector state, so "GitHub failed" is never reported without the reason GitHub gave.
 */
interface GhFailure {
  ok: false;
  error: string;
  status: number | null;
  code:
    | "not_connected"
    | "auth_expired"
    | "permission_denied"
    | "not_found"
    | "network_error"
    | "provider_error";
  state: ConnectorState;
  /** Scopes GitHub says the token has, and the scopes the endpoint wanted (headers, not secrets). */
  scopes?: string;
  acceptedScopes?: string;
}

type GhResult =
  { ok: true; data: unknown; status: number; hasNextPage: boolean } | GhFailure;

/**
 * The credential the GitHub card shows: the OAuth App connection first, then a token pasted on
 * the workspace connection. The tools read only the OAuth store before, so a workspace that
 * pasted a token saw "connected" on the card and "not connected" here.
 */
async function githubToken(organizationId: string, runDb: IntegrationDbPhase) {
  // An expired OAuth token was preferred over a working one: production 2026-11-29, the OAuth row
  // expired on 2026-11-19 and every GitHub read answered "GitHub rejected the stored token" while
  // a valid token sat in integration_connection. The OAuth token is used only while it is current.
  // The OAuth token expires every 8 hours; it is refreshed with its stored refresh token first.
  const fresh = await getFreshGitHubOAuthToken(organizationId, runDb).catch(
    () => null
  );
  if (fresh) {
    return fresh;
  }
  const bundle = await runDb(() =>
    getStoredOAuthTokenBundle(
      organizationId,
      "github",
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  ).catch(() => null);
  const stored = await runDb(() =>
    getIntegrationTokens(
      organizationId,
      "github",
      integrationActor(runDb, organizationId)?.userId ?? null
    )
  ).catch(() => null);
  if (typeof stored?.accessToken === "string" && stored.accessToken) {
    return stored.accessToken;
  }
  // Nothing else stored: the expired token still yields an honest AUTH_EXPIRED from GitHub.
  return (
    (bundle?.tokens.accessToken as string | undefined) ??
    (await runDb(() =>
      getOAuthAccessToken(
        organizationId,
        "github",
        integrationActor(runDb, organizationId)?.userId ?? null
      )
    ))
  );
}

async function githubRequest(
  organizationId: string,
  path: string,
  init?: { method: string; body?: unknown },
  runDb: IntegrationDbPhase = inCurrentIntegrationScope
): Promise<GhResult> {
  const token = await githubToken(organizationId, runDb);
  if (!token) {
    return {
      ok: false,
      error: NOT_CONNECTED,
      status: null,
      code: "not_connected",
      state: "NOT_CONNECTED",
    };
  }
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "zooka-ai-agent",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      error: timedOut
        ? "GitHub did not answer within 15 seconds."
        : "GitHub could not be reached.",
      status: null,
      code: "network_error",
      state: "PROVIDER_UNAVAILABLE",
    };
  }
  const scopes = response.headers.get("x-oauth-scopes") ?? undefined;
  const acceptedScopes =
    response.headers.get("x-accepted-oauth-scopes") ?? undefined;
  if (response.status === 401) {
    return {
      ok: false,
      error:
        "GitHub returned 401: the stored token was rejected (expired or revoked). Reauthorize GitHub.",
      status: 401,
      code: "auth_expired",
      state: "AUTH_EXPIRED",
    };
  }
  if (response.status === 403) {
    const sso = response.headers.get("x-github-sso");
    const rateLimited = response.headers.get("x-ratelimit-remaining") === "0";
    return {
      ok: false,
      error: rateLimited
        ? "GitHub returned 403: API rate limit reached for this token."
        : sso
          ? "GitHub returned 403: the organization requires SSO authorization for this token."
          : "GitHub returned 403: the token lacks permission for this repository or action.",
      status: 403,
      code: rateLimited ? "provider_error" : "permission_denied",
      state: rateLimited ? "PROVIDER_UNAVAILABLE" : "PERMISSION_DENIED",
      scopes,
      acceptedScopes,
    };
  }
  if (response.status === 404) {
    return {
      ok: false,
      // GitHub answers 404, not 403, for a private repository the token cannot see.
      error:
        "GitHub returned 404: not found, or a private repository this token cannot access.",
      status: 404,
      code: "not_found",
      state: "TOOL_EXECUTION_FAILED",
      scopes,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      error: `GitHub returned ${response.status}.`,
      status: response.status,
      code: "provider_error",
      state:
        response.status >= 500
          ? "PROVIDER_UNAVAILABLE"
          : "TOOL_EXECUTION_FAILED",
    };
  }
  if (response.status === 204) {
    return { ok: true, data: null, status: 204, hasNextPage: false };
  }
  try {
    const data = await response.json();
    return {
      ok: true,
      data,
      status: response.status,
      hasNextPage: /rel="next"/.test(response.headers.get("link") ?? ""),
    };
  } catch {
    return {
      ok: false,
      status: response.status,
      code: "network_error",
      state: "PROVIDER_UNAVAILABLE",
      error:
        "GitHub returned unreadable response data. The operation could not be confirmed.",
    };
  }
}

/** The shape every GitHub tool returns on failure: status, code, state and a reconnect link. */
function failed(result: GhFailure, returnTo: string | null) {
  const reconnect =
    result.state === "NOT_CONNECTED" ||
    result.state === "AUTH_EXPIRED" ||
    result.state === "PERMISSION_DENIED";
  return {
    ok: false as const,
    error: result.error,
    status: result.status,
    code: result.code,
    state: result.state,
    ...(result.scopes === undefined ? {} : { scopes: result.scopes }),
    ...(result.acceptedScopes === undefined
      ? {}
      : { acceptedScopes: result.acceptedScopes }),
    ...(reconnect
      ? { reauthorizeUrl: reauthorizationUrl("github", returnTo) }
      : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function clip(text: string) {
  return text.length > MAX_TEXT
    ? `${text.slice(0, MAX_TEXT)}\n…[truncated]`
    : text;
}

function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function defaultBranch(
  organizationId: string,
  owner: string,
  repo: string,
  runDb: IntegrationDbPhase
): Promise<{ ok: true; name: string } | GhFailure> {
  const result = await githubRequest(
    organizationId,
    `/repos/${owner}/${repo}`,
    undefined,
    runDb
  );
  if (!result.ok) {
    return result;
  }
  const name = str(asRecord(result.data).default_branch);
  return name
    ? { ok: true, name }
    : {
        ok: false,
        error: "Could not determine the default branch.",
        status: result.status,
        code: "provider_error",
        state: "TOOL_EXECUTION_FAILED",
      };
}

/**
 * ZOOKA Proof: does this commit exist in this repository, seen with the workspace's own GitHub
 * connection? true / false / null (cannot tell: not connected, rate limited, network).
 */
export async function githubCommitExists(
  organizationId: string,
  owner: string,
  repo: string,
  sha: string,
  userId?: string | null
): Promise<{ exists: true; date?: string } | { exists: false } | null> {
  const runDb = userId
    ? integrationDbPhases({ organizationId, userId })
    : inCurrentIntegrationScope;
  const result = await githubRequest(
    organizationId,
    `/repos/${owner}/${repo}/commits/${encodeURIComponent(sha)}`,
    undefined,
    runDb
  );
  if (result.ok) {
    const date = str(
      asRecord(asRecord(asRecord(result.data).commit).committer).date
    );
    return { exists: true, ...(date ? { date } : {}) };
  }
  return result.status === 404 || result.status === 422
    ? { exists: false }
    : null;
}

export function createGitHubTools(
  organizationId: string,
  options: { chatId?: string; userId?: string | null } = {}
) {
  const runDb = options.userId
    ? integrationDbPhases({ organizationId, userId: options.userId })
    : inCurrentIntegrationScope;
  const gh = (
    org: string,
    path: string,
    init?: { method: string; body?: unknown }
  ) => githubRequest(org, path, init, runDb);
  const returnTo = options.chatId ? `/chat/${options.chatId}` : null;
  return {
    listGitHubRepos: tool({
      description:
        "List repositories the connected GitHub account can access, most recently updated first.",
      inputSchema: z.object({
        maxResults: z.number().int().min(1).max(30).optional(),
      }),
      execute: async ({ maxResults }) => {
        const result = await gh(
          organizationId,
          `/user/repos?sort=updated&per_page=${maxResults ?? 15}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const items = Array.isArray(result.data) ? result.data : [];
        return {
          repos: items.map((item) => {
            const r = asRecord(item);
            return {
              fullName: str(r.full_name),
              private: r.private === true,
              defaultBranch: str(r.default_branch),
              updatedAt: str(r.updated_at),
            };
          }),
        };
      },
    }),

    readGitHubFile: tool({
      description:
        "Read a text file, or list a directory, from a GitHub repository. Optionally pass a branch, tag or commit in `ref`.",
      inputSchema: z.object({
        ...repoSchema,
        path: z
          .string()
          .max(500)
          .describe("File or directory path; empty for the repo root."),
        ref: z.string().regex(BRANCH).optional(),
      }),
      execute: async ({ owner, repo, path, ref }) => {
        const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/contents/${encodePath(path)}${query}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        if (Array.isArray(result.data)) {
          return {
            type: "directory",
            entries: result.data.slice(0, 100).map((item) => {
              const r = asRecord(item);
              return { name: str(r.name), type: str(r.type), size: r.size };
            }),
          };
        }
        const file = asRecord(result.data);
        if (str(file.encoding) !== "base64" || !str(file.content)) {
          return { error: "This path is not a readable text file." };
        }
        const text = Buffer.from(str(file.content), "base64").toString("utf8");
        return {
          type: "file",
          path: str(file.path),
          sha: str(file.sha),
          content: clip(text),
        };
      },
    }),

    listGitHubIssues: tool({
      description:
        "Read one bounded page of repository issue/PR metadata, not file contents, CI checks or logs. Continue with nextPage while hasMore; never infer a full repository audit from a page.",
      inputSchema: z.object({
        ...repoSchema,
        state: z.enum(["open", "closed", "all"]).optional(),
        kind: z.enum(["issue", "pull_request", "all"]).optional(),
        page: z.number().int().min(1).max(1000).optional(),
        maxResults: z.number().int().min(1).max(100).optional(),
      }),
      execute: async ({ owner, repo, state, kind, page, maxResults }) => {
        const currentPage = page ?? 1;
        const pageSize = maxResults ?? 30;
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/issues?state=${state ?? "open"}&per_page=${pageSize}&page=${currentPage}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        if (!Array.isArray(result.data)) {
          return {
            error: "github_invalid_page",
            state: "NOT_VERIFIED",
            items: [],
          };
        }
        const fetched = result.data;
        const rows = fetched
          .map((item) => {
            const r = asRecord(item);
            const isPullRequest = r.pull_request !== undefined;
            return {
              number: r.number,
              title: str(r.title).slice(0, 200),
              state: str(r.state),
              kind: isPullRequest ? "pull_request" : "issue",
              isPullRequest,
              url: str(r.html_url),
              author: str(asRecord(r.user).login),
              updatedAt: str(r.updated_at),
            };
          })
          .filter((item) => !kind || kind === "all" || item.kind === kind);
        return {
          items: rows,
          page: currentPage,
          pageSize,
          returnedCount: rows.length,
          fetchedCount: fetched.length,
          hasMore: result.hasNextPage,
          nextPage: result.hasNextPage ? currentPage + 1 : null,
          completeRepository: currentPage === 1 && !result.hasNextPage,
          evidenceScope: "issue_and_pull_request_metadata_only",
          inspectedFiles: false,
          inspectedChecks: false,
          inspectedLogs: false,
        };
      },
    }),

    inspectGitHubBranch: tool({
      description:
        "Read an existing branch's exact head SHA before proposing an approved multi-file commit. Does not read files, checks or logs and never creates the branch.",
      inputSchema: z.object({
        ...repoSchema,
        branch: branchSchema,
      }),
      execute: async ({ owner, repo, branch }) => {
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/git/ref/heads/${encodePath(branch)}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const headSha = str(asRecord(asRecord(result.data).object).sha);
        if (!/^[a-f0-9]{40}$/.test(headSha)) {
          return { error: "github_invalid_branch", state: "NOT_VERIFIED" };
        }
        return {
          branch,
          headSha,
          evidenceScope: "branch_head_only",
          inspectedFiles: false,
          inspectedChecks: false,
          inspectedLogs: false,
        };
      },
    }),

    inspectGitHubPullRequest: tool({
      description:
        "Read a pull request's details and exact head SHA. Does not inspect files, checks or logs; use the dedicated tools with the returned head SHA.",
      inputSchema: z.object({
        ...repoSchema,
        number: z.number().int().positive(),
      }),
      execute: async ({ owner, repo, number }) => {
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/pulls/${number}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const r = asRecord(result.data);
        const head = asRecord(r.head);
        if (
          typeof r.number !== "number" ||
          !/^[a-f0-9]{40}$/.test(str(head.sha))
        ) {
          return {
            error: "github_invalid_pull_request",
            state: "NOT_VERIFIED",
          };
        }
        return {
          number: r.number,
          title: str(r.title).slice(0, 200),
          body: clip(str(r.body)),
          bodyTruncated: str(r.body).length > MAX_TEXT,
          state: str(r.state),
          draft: r.draft === true,
          merged: r.merged === true,
          url: str(r.html_url),
          headSha: str(head.sha),
          headBranch: str(head.ref),
          headRepository: str(asRecord(head.repo).full_name),
          baseBranch: str(asRecord(r.base).ref),
          changedFiles: r.changed_files,
          additions: r.additions,
          deletions: r.deletions,
          mergeable: typeof r.mergeable === "boolean" ? r.mergeable : null,
          evidenceScope: "pull_request_details_only",
          inspectedFiles: false,
          inspectedChecks: false,
          inspectedLogs: false,
        };
      },
    }),

    listGitHubPullRequestFiles: tool({
      description:
        "Read a bounded page of PR filenames and limited diff excerpts. PR files can change while paging; compare the PR head SHA before and after review. Missing or truncated patches are not full file review. GitHub caps this API at 3000 files. Never claims CI or log inspection.",
      inputSchema: z.object({
        ...repoSchema,
        number: z.number().int().positive(),
        page: z.number().int().min(1).max(100).optional(),
        maxResults: z.number().int().min(1).max(30).optional(),
      }),
      execute: async ({ owner, repo, number, page, maxResults }) => {
        const currentPage = page ?? 1;
        const pageSize = maxResults ?? 10;
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/pulls/${number}/files?per_page=${pageSize}&page=${currentPage}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        if (!Array.isArray(result.data)) {
          return { error: "github_invalid_files_page", state: "NOT_VERIFIED" };
        }
        const items = result.data.map((item) => {
          const r = asRecord(item);
          const patch = str(r.patch);
          return {
            path: str(r.filename),
            previousPath: str(r.previous_filename),
            status: str(r.status),
            sha: str(r.sha),
            additions: r.additions,
            deletions: r.deletions,
            patch: patch.slice(0, 1000),
            patchAvailable: typeof r.patch === "string",
            patchTruncated: patch.length > 1000,
          };
        });
        return {
          items,
          page: currentPage,
          pageSize,
          returnedCount: items.length,
          hasMore: result.hasNextPage,
          nextPage: result.hasNextPage ? currentPage + 1 : null,
          evidenceScope: "changed_file_metadata_and_patch_excerpts_only",
          inspectedChecks: false,
          inspectedLogs: false,
          fullFileContents: false,
          providerFileLimit: 3000,
          completeRepository: false,
        };
      },
    }),

    listGitHubCheckRuns: tool({
      description:
        "Read one page of CI check status for an exact commit SHA, not logs. Empty, pending, skipped and neutral checks do not prove success. Some integrations use commit statuses instead: also call listGitHubCommitStatuses. For fork PRs use the head repository returned by inspectGitHubPullRequest.",
      inputSchema: z.object({
        ...repoSchema,
        sha: z.string().regex(/^[a-f0-9]{40}$/),
        page: z.number().int().min(1).max(1000).optional(),
        maxResults: z.number().int().min(1).max(100).optional(),
      }),
      execute: async ({ owner, repo, sha, page, maxResults }) => {
        const currentPage = page ?? 1;
        const pageSize = maxResults ?? 30;
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=${pageSize}&page=${currentPage}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const r = asRecord(result.data);
        if (!Array.isArray(r.check_runs)) {
          return { error: "github_invalid_checks_page", state: "NOT_VERIFIED" };
        }
        const items = r.check_runs.map((item) => {
          const check = asRecord(item);
          return {
            id: check.id,
            name: str(check.name).slice(0, 200),
            status: str(check.status),
            conclusion:
              typeof check.conclusion === "string" ? check.conclusion : null,
            headSha: str(check.head_sha),
            url: str(check.details_url),
          };
        });
        return {
          sha,
          items,
          totalCount: r.total_count,
          returnedCount: items.length,
          page: currentPage,
          pageSize,
          hasMore: result.hasNextPage,
          nextPage: result.hasNextPage ? currentPage + 1 : null,
          evidenceScope: "check_run_status_only",
          inspectedLogs: false,
          repositoryMergeRequirementsVerified: false,
        };
      },
    }),

    listGitHubCommitStatuses: tool({
      description:
        "Read one bounded page of commit status contexts for an exact SHA. Complements listGitHubCheckRuns; neither tool reads job logs or proves all branch-protection requirements passed.",
      inputSchema: z.object({
        ...repoSchema,
        sha: z.string().regex(/^[a-f0-9]{40}$/),
        page: z.number().int().min(1).max(1000).optional(),
        maxResults: z.number().int().min(1).max(100).optional(),
      }),
      execute: async ({ owner, repo, sha, page, maxResults }) => {
        const currentPage = page ?? 1;
        const pageSize = maxResults ?? 30;
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/commits/${sha}/status?per_page=${pageSize}&page=${currentPage}`
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const r = asRecord(result.data);
        if (!Array.isArray(r.statuses)) {
          return {
            error: "github_invalid_statuses_page",
            state: "NOT_VERIFIED",
          };
        }
        const items = r.statuses.map((item) => {
          const status = asRecord(item);
          return {
            context: str(status.context).slice(0, 200),
            state: str(status.state),
            description: str(status.description).slice(0, 300),
            url: str(status.target_url),
          };
        });
        return {
          sha,
          combinedState: str(r.state),
          items,
          totalCount: r.total_count,
          returnedCount: items.length,
          page: currentPage,
          pageSize,
          hasMore: result.hasNextPage,
          nextPage: result.hasNextPage ? currentPage + 1 : null,
          evidenceScope: "commit_status_only",
          inspectedLogs: false,
          repositoryMergeRequirementsVerified: false,
        };
      },
    }),

    createGitHubIssue: tool({
      description:
        "Open a new issue in a repository. Requires the user's approval before it runs.",
      inputSchema: z.object({
        ...repoSchema,
        title: z.string().trim().min(3).max(200),
        body: z.string().trim().max(5000).optional(),
      }),
      needsApproval: true,
      execute: async ({ owner, repo, title, body }) => {
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/issues`,
          {
            method: "POST",
            body: { title, body },
          }
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const r = asRecord(result.data);
        return { created: true, number: r.number, url: str(r.html_url) };
      },
    }),

    commentOnGitHubIssue: tool({
      description:
        "Add a comment to an issue or pull request. Requires the user's approval before it runs.",
      inputSchema: z.object({
        ...repoSchema,
        number: z.number().int().positive(),
        body: z.string().trim().min(1).max(5000),
      }),
      needsApproval: true,
      execute: async ({ owner, repo, number, body }) => {
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/issues/${number}/comments`,
          { method: "POST", body: { body } }
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        return { created: true, url: str(asRecord(result.data).html_url) };
      },
    }),

    commitGitHubFile: tool({
      description:
        "Create or update one file by committing it to a NON-default branch (the branch is created from the default branch if missing). Committing to the default branch is refused; open a pull request afterwards. Requires the user's approval before it runs.",
      inputSchema: z.object({
        ...repoSchema,
        branch: branchSchema,
        path: z.string().min(1).max(500).refine(isSafeFilePath),
        content: z.string().max(100_000),
        message: z.string().trim().min(3).max(200),
      }),
      needsApproval: true,
      execute: async ({ owner, repo, branch, path, content, message }) => {
        if (!isSafeBranch(branch) || !isSafeFilePath(path)) {
          return { error: "Invalid branch or file path. No write attempted." };
        }
        const base = await defaultBranch(organizationId, owner, repo, runDb);
        if (!base.ok) {
          return failed(base, returnTo);
        }
        if (branch === base.name) {
          return {
            error: `Refusing to commit to the default branch "${base.name}". Use a separate branch and open a pull request.`,
          };
        }
        const ref = await gh(
          organizationId,
          `/repos/${owner}/${repo}/git/ref/heads/${encodePath(branch)}`
        );
        if (!ref.ok && ref.status !== 404) {
          return failed(ref, returnTo);
        }
        if (!ref.ok) {
          const baseRef = await gh(
            organizationId,
            `/repos/${owner}/${repo}/git/ref/heads/${encodePath(base.name)}`
          );
          if (!baseRef.ok) {
            return failed(baseRef, returnTo);
          }
          const sha = str(asRecord(asRecord(baseRef.data).object).sha);
          const created = await gh(
            organizationId,
            `/repos/${owner}/${repo}/git/refs`,
            {
              method: "POST",
              body: { ref: `refs/heads/${branch}`, sha },
            }
          );
          if (!created.ok) {
            return failed(created, returnTo);
          }
        }
        const existing = await gh(
          organizationId,
          `/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`
        );
        if (!existing.ok && existing.status !== 404) {
          return failed(existing, returnTo);
        }
        const existingSha = existing.ok ? str(asRecord(existing.data).sha) : "";
        const put = await gh(
          organizationId,
          `/repos/${owner}/${repo}/contents/${encodePath(path)}`,
          {
            method: "PUT",
            body: {
              message,
              branch,
              content: Buffer.from(content, "utf8").toString("base64"),
              ...(existingSha ? { sha: existingSha } : {}),
            },
          }
        );
        if (!put.ok) {
          return failed(put, returnTo);
        }
        const commit = asRecord(asRecord(put.data).commit);
        const sha = str(commit.sha);
        return {
          committed: true,
          branch,
          commitUrl: str(commit.html_url),
          // ZOOKA Proof: "owner/repo:sha", checked against GitHub after the call.
          ...(sha ? { commitRef: `${owner}/${repo}:${sha}` } : {}),
        };
      },
    }),

    commitGitHubFiles: tool({
      description:
        "Commit up to 20 text files together to an EXISTING non-default branch after approval. First call inspectGitHubBranch and provide its exact expectedHeadSha. Refuses stale heads and non-fast-forward updates; never force pushes, merges, deletes files, runs tests or deploys. A network failure during the final update has an unknown outcome: inspect the branch before another write. Existing executable/symlink modes are not inferred: explicit file mode is required.",
      inputSchema: z.object({
        ...repoSchema,
        branch: branchSchema,
        expectedHeadSha: z.string().regex(/^[a-f0-9]{40}$/),
        message: z.string().trim().min(3).max(200),
        files: z
          .array(
            z.object({
              path: z.string().min(1).max(500),
              content: z.string().max(100_000),
              mode: z.enum(["100644", "100755"]),
            })
          )
          .min(1)
          .max(20),
      }),
      needsApproval: true,
      execute: async ({
        owner,
        repo,
        branch,
        expectedHeadSha,
        message,
        files,
      }) => {
        if (!isSafeBranch(branch)) {
          return { error: "Invalid branch path. No write attempted." };
        }
        const paths = files.map((file) => file.path);
        if (
          new Set(paths).size !== paths.length ||
          paths.some((path) => !isSafeFilePath(path)) ||
          paths.some((path) =>
            paths.some((other) => other.startsWith(`${path}/`))
          )
        ) {
          return {
            error:
              "Invalid, duplicate or overlapping file paths. No write attempted.",
          };
        }
        if (
          files.reduce(
            (bytes, file) => bytes + Buffer.byteLength(file.content, "utf8"),
            0
          ) > 200_000
        ) {
          return {
            error:
              "Combined file content exceeds 200000 bytes. No write attempted.",
          };
        }
        const base = await defaultBranch(organizationId, owner, repo, runDb);
        if (!base.ok) {
          return failed(base, returnTo);
        }
        if (branch === base.name || branch.startsWith("refs/")) {
          return {
            error:
              "Refusing to commit to the default branch or a qualified ref.",
          };
        }
        const prefix = `/repos/${owner}/${repo}`;
        const ref = await gh(
          organizationId,
          `${prefix}/git/ref/heads/${encodePath(branch)}`
        );
        if (!ref.ok) {
          return failed(ref, returnTo);
        }
        const head = str(asRecord(asRecord(ref.data).object).sha);
        if (head !== expectedHeadSha) {
          return {
            error: "branch_head_changed",
            expectedHeadSha,
            actualHeadSha: head,
            committed: false,
          };
        }
        const parent = await gh(
          organizationId,
          `${prefix}/git/commits/${head}`
        );
        if (!parent.ok) {
          return failed(parent, returnTo);
        }
        const baseTree = str(asRecord(asRecord(parent.data).tree).sha);
        if (!/^[a-f0-9]{40}$/.test(baseTree)) {
          return { error: "github_invalid_base_tree", committed: false };
        }
        const tree = await gh(organizationId, `${prefix}/git/trees`, {
          method: "POST",
          body: {
            base_tree: baseTree,
            tree: files.map((file) => ({
              path: file.path,
              mode: file.mode,
              type: "blob",
              content: file.content,
            })),
          },
        });
        if (!tree.ok) {
          return failed(tree, returnTo);
        }
        const treeSha = str(asRecord(tree.data).sha);
        if (!/^[a-f0-9]{40}$/.test(treeSha)) {
          return { error: "github_invalid_tree", committed: false };
        }
        const commit = await gh(organizationId, `${prefix}/git/commits`, {
          method: "POST",
          body: { message, tree: treeSha, parents: [head] },
        });
        if (!commit.ok) {
          return failed(commit, returnTo);
        }
        const sha = str(asRecord(commit.data).sha);
        if (!/^[a-f0-9]{40}$/.test(sha)) {
          return { error: "github_invalid_commit", committed: false };
        }
        const updated = await gh(
          organizationId,
          `${prefix}/git/refs/heads/${encodePath(branch)}`,
          {
            method: "PATCH",
            body: { sha, force: false },
          }
        );
        if (!updated.ok) {
          return {
            ...failed(updated, returnTo),
            branchUpdate: "NOT_CONFIRMED",
            candidateCommitSha: sha,
            recovery:
              "Inspect the branch head before attempting any further write. Git objects may exist without being attached to the branch.",
          };
        }
        if (str(asRecord(asRecord(updated.data).object).sha) !== sha) {
          return {
            error: "github_unconfirmed_branch_update",
            branchUpdate: "NOT_CONFIRMED",
            candidateCommitSha: sha,
          };
        }
        return {
          committed: true,
          branch,
          sha,
          fileCount: files.length,
          commitUrl: `https://github.com/${owner}/${repo}/commit/${sha}`,
          commitRef: `${owner}/${repo}:${sha}`,
          testsRun: false,
          deployed: false,
        };
      },
    }),

    createGitHubPullRequest: tool({
      description:
        "Open a pull request from a branch into the repository's default branch. It never merges. Requires the user's approval before it runs.",
      inputSchema: z.object({
        ...repoSchema,
        head: branchSchema.describe("Branch that contains the changes."),
        title: z.string().trim().min(3).max(200),
        body: z.string().trim().max(5000).optional(),
      }),
      needsApproval: true,
      execute: async ({ owner, repo, head, title, body }) => {
        const base = await defaultBranch(organizationId, owner, repo, runDb);
        if (!base.ok) {
          return failed(base, returnTo);
        }
        if (head === base.name) {
          return {
            error: "The head branch must differ from the default branch.",
          };
        }
        const result = await gh(
          organizationId,
          `/repos/${owner}/${repo}/pulls`,
          {
            method: "POST",
            body: { title, body, head, base: base.name },
          }
        );
        if (!result.ok) {
          return failed(result, returnTo);
        }
        const r = asRecord(result.data);
        return { created: true, number: r.number, url: str(r.html_url) };
      },
    }),
  };
}
