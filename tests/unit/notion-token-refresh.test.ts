import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));

const {
  execute,
  fetchReads,
  guardedFetch,
  runInTenantTransaction,
  transaction,
} = vi.hoisted(() => ({
  execute: vi.fn(),
  fetchReads: vi.fn(),
  guardedFetch: vi.fn(),
  runInTenantTransaction: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => {
  const db = new Proxy(
    { execute, transaction },
    {
      get(target, property) {
        const active = commanderActiveDb();
        const handle = (active ?? target) as Record<PropertyKey, unknown>;
        return handle[property];
      },
    }
  );
  // Usage counters moved to the admin connection on main; this database is the same PGlite.
  return { db, adminDb: () => db };
});
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantTransaction }));
// Every connector request goes through the outbound guard since #538. The token exchange stays on
// `guardedFetch`; provider reads are handed to `fetchReads` so each path stays observable.
vi.mock("@/lib/studio/outbound-guard", () => ({
  guardedFetch: (url: string, init?: RequestInit, guard?: unknown) =>
    String(url) === "https://api.notion.com/v1/oauth/token"
      ? guardedFetch(url, init, guard)
      : fetchReads(url, init),
}));

import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";
import { connectorRead } from "@/lib/agents/worker-tools/connectors";
import {
  decryptTokens,
  encryptTokens,
  type IntegrationTokens,
} from "@/lib/integrations/catalog";
import {
  notionOAuthMetadata,
  readWithNotionRefresh,
} from "@/lib/integrations/notion/token-refresh";
import {
  runConnectorOperation,
  verifyConnectorConnection,
} from "@/lib/integrations/connectors/execute";
import { checkIntegrationReadiness } from "@/lib/integrations/readiness";
import { connectorActor } from "@/lib/integrations/actor";
import {
  bindIntegrationActor,
  inCurrentIntegrationScope,
} from "@/lib/integrations/db-phase";

// Grants are personal since #539: one row per (workspace, person, provider).
const workspace = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const workspaceB = "7a2d3b9f-4c5e-4f60-9bac-1d2e3f4a5b6c";
const person = "4b4d4942-a3c8-4552-8506-40ea62c11164";
const connectionScope = { workspaceId: workspace, userId: person };
/** The server-resolved identity a signed-in request or a stored task carries. */
const personPhase = (ws = workspace) =>
  bindIntegrationActor(connectorActor(ws, person)!, inCurrentIntegrationScope);
const workerScope = { workspaceId: workspace };
const original: IntegrationTokens = {
  accessToken: "fixture-access-a",
  connectedVia: "oauth",
  refreshToken: "fixture-refresh-a",
  expiresAt: null,
  notionType: "bot",
};
const rotated = {
  access_token: "fixture-access-b",
  refresh_token: "fixture-refresh-b",
};
const client = new PGlite();
const dialect = new PgDialect();

beforeAll(async () => {
  await client.exec(`
    create table personal_integration_connection (
      organization_id text not null, user_id text not null, provider_id text not null,
      connection_id uuid not null default gen_random_uuid(), source text not null default 'oauth',
      encrypted_tokens text not null, account_id text, account_email text, display_name text,
      avatar_url text, scopes jsonb not null default '[]'::jsonb,
      status text not null default 'connected', expires_at timestamptz, revoked_at timestamptz,
      last_error text, updated_at timestamptz, last_used_at timestamptz,
      created_at timestamptz not null default now(),
      primary key (organization_id, user_id, provider_id)
    );
    create table usage_counter (
      workspace_id text, metric text, period_start timestamptz, used integer, updated_at timestamptz,
      primary key (workspace_id, metric, period_start)
    );
    create table integration_audit (workspace_id text, provider text, user_id text, action text, detail jsonb);
  `);
});

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("NOTION_CLIENT_ID", "test-id");
  vi.stubEnv("NOTION_CLIENT_SECRET", "test-secret");
  vi.stubEnv("TENANT_RLS_ENABLED", "off");
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  await client.exec(
    "truncate personal_integration_connection, usage_counter, integration_audit"
  );
  vi.stubGlobal("fetch", fetchReads);
  execute.mockImplementation(async (query: SQL) => {
    const { sql, params } = dialect.sqlToQuery(query);
    return (await client.query(sql, params)).rows;
  });
  transaction.mockImplementation((work) =>
    client.transaction((tx) =>
      work({
        execute: async (query: SQL) => {
          const { sql, params } = dialect.sqlToQuery(query);
          return (await tx.query(sql, params)).rows;
        },
      })
    )
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => client.close());

async function seed(
  tokens: IntegrationTokens,
  ws = workspace,
  provider = "notion",
  user = person
) {
  await client.query(
    "insert into personal_integration_connection (organization_id, user_id, provider_id, encrypted_tokens) values ($1,$2,$3,$4)",
    [ws, user, provider, encryptTokens(tokens)]
  );
}

async function readRow(ws = workspace, provider = "notion", user = person) {
  const { rows } = await client.query<{
    status: string;
    last_error: string | null;
    encrypted_tokens: string;
    expires_at: Date | null;
  }>(
    "select status, last_error, encrypted_tokens, expires_at from personal_integration_connection where organization_id = $1 and provider_id = $2 and user_id = $3",
    [ws, provider, user]
  );
  return { ...rows[0], tokens: decryptTokens(rows[0].encrypted_tokens) };
}

function sendOnceExpired() {
  return vi
    .fn()
    .mockResolvedValueOnce({ status: 401 })
    .mockResolvedValueOnce({ status: 200 });
}

test("keeps unknown lifetimes unknown and parses only valid explicit expiry", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  expect(notionOAuthMetadata({ refresh_token: "fixture" }, now)).toEqual({
    refreshToken: "fixture",
    expiresAt: null,
  });
  expect(notionOAuthMetadata({ expires_in: 60 }, now).expiresAt).toBe(
    "2026-01-01T00:01:00.000Z"
  );
  expect(notionOAuthMetadata({ expires_in: "60" }, now).expiresAt).toBeNull();
  expect(notionOAuthMetadata({ expires_in: 1e30 }, now).expiresAt).toBeNull();
});

test("rotates both tokens after one 401 and leaves other workspaces, people and providers unchanged", async () => {
  const otherPerson = "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
  await seed(original);
  await seed({ accessToken: "other-workspace" }, workspaceB);
  await seed({ accessToken: "other-provider" }, workspace, "shopify");
  await seed({ ...original, accessToken: "other-person" }, workspace, "notion", otherPerson);
  guardedFetch.mockResolvedValueOnce(Response.json(rotated));
  const send = sendOnceExpired();
  expect(await readWithNotionRefresh(connectionScope, original, send)).toEqual({
    status: 200,
  });
  expect(send.mock.calls).toEqual([[], [rotated.access_token]]);
  const [url, options, guard] = guardedFetch.mock.calls[0];
  expect(url).toBe("https://api.notion.com/v1/oauth/token");
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({
    grant_type: "refresh_token",
    refresh_token: original.refreshToken,
  });
  expect(guard).toEqual({ maxHops: 0 });
  const row = await readRow();
  expect(row.tokens).toEqual({
    ...original,
    accessToken: rotated.access_token,
    refreshToken: rotated.refresh_token,
  });
  expect(row.encrypted_tokens).toMatch(/^v1\./);
  expect(row.encrypted_tokens).not.toContain(rotated.refresh_token);
  expect(row.expires_at).toBeNull();
  expect((await readRow(workspaceB)).tokens.accessToken).toBe(
    "other-workspace"
  );
  expect((await readRow(workspace, "notion", otherPerson)).tokens).toEqual({
    ...original,
    accessToken: "other-person",
  });
  expect((await readRow(workspace, "shopify")).tokens.accessToken).toBe(
    "other-provider"
  );
});

test("refreshes a grant at its exact expiration without sending the expired token or retrying twice", async () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  const expired = { ...original, expiresAt: new Date(now).toISOString() };
  await seed(expired);
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    guardedFetch.mockResolvedValueOnce(
      Response.json({ ...rotated, expires_in: 60 })
    );
    const send = vi.fn().mockResolvedValue({ status: 401 });
    expect(await readWithNotionRefresh(connectionScope, expired, send)).toEqual(
      {
        status: 401,
      }
    );
    expect(send.mock.calls).toEqual([[rotated.access_token]]);
    expect(guardedFetch).toHaveBeenCalledTimes(1);
    expect((await readRow()).tokens.expiresAt).toBe("2026-01-01T00:01:00.000Z");
  } finally {
    clock.mockRestore();
  }
});

test("leaves successful undated, pasted and legacy grants alone, and never refreshes a 403", async () => {
  const cases: Array<[IntegrationTokens, number]> = [
    [original, 200],
    [original, 403],
    [{ accessToken: "fixture-pasted" }, 401],
    [{ accessToken: "fixture-legacy", connectedVia: "oauth" }, 401],
  ];
  for (const [tokens, status] of cases) {
    const send = vi.fn().mockResolvedValue({ status });
    expect(await readWithNotionRefresh(connectionScope, tokens, send)).toEqual({
      status,
    });
    expect(send.mock.calls).toEqual([[]]);
  }
  expect(guardedFetch).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
});

test("deduplicates parallel renewal and reuses a grant already rotated by another call", async () => {
  await seed(original);
  guardedFetch.mockResolvedValueOnce(Response.json(rotated));
  const sendA = sendOnceExpired();
  const sendB = sendOnceExpired();
  await expect(
    Promise.all([
      readWithNotionRefresh(connectionScope, original, sendA),
      readWithNotionRefresh(connectionScope, original, sendB),
    ])
  ).resolves.toEqual([{ status: 200 }, { status: 200 }]);
  await expect(
    readWithNotionRefresh(connectionScope, original, sendOnceExpired())
  ).resolves.toEqual({ status: 200 });
  expect(guardedFetch).toHaveBeenCalledTimes(1);
  expect(sendB.mock.calls).toEqual([[], [rotated.access_token]]);
});

test("marks only a definitive invalid refresh grant as expired and stops repeat use", async () => {
  const otherPerson = "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
  await seed(original);
  await seed(original, workspace, "notion", otherPerson);
  await expect(checkIntegrationReadiness(workspace, "notion", personPhase())).resolves.toMatchObject({
    connected: true,
    verified: false,
  });
  guardedFetch.mockResolvedValueOnce(
    Response.json({ error: "invalid_grant" }, { status: 400 })
  );
  await expect(
    readWithNotionRefresh(connectionScope, original, sendOnceExpired())
  ).rejects.toMatchObject({ kind: "reconnect" });
  const row = await readRow();
  expect(row.status).toBe("expired");
  expect(row.tokens.notionRefreshRejected).toBe(true);
  expect(row.tokens.refreshToken).toBeUndefined();
  // Another person's grant in the same workspace is untouched (#539).
  const other = await readRow(workspace, "notion", otherPerson);
  expect(other.status).toBe("connected");
  expect(other.tokens).toEqual(original);
  await expect(checkIntegrationReadiness(workspace, "notion", personPhase())).resolves.toMatchObject({
    connected: false,
    verified: false,
  });
  const send = vi.fn();
  await expect(
    readWithNotionRefresh(connectionScope, row.tokens, send)
  ).rejects.toMatchObject({ kind: "reconnect" });
  expect(send).not.toHaveBeenCalled();
});

test("does not persist partial token responses or transient failures, and can retry later", async () => {
  await seed(original);
  guardedFetch
    .mockResolvedValueOnce(
      Response.json({ error: "rate_limited" }, { status: 429 })
    )
    .mockResolvedValueOnce(
      Response.json({ access_token: rotated.access_token })
    )
    .mockResolvedValueOnce(Response.json(rotated));
  const before = await readRow();
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(
      readWithNotionRefresh(connectionScope, original, sendOnceExpired())
    ).rejects.toMatchObject({ kind: "unavailable" });
    expect(await readRow()).toEqual(before);
  }
  await expect(
    readWithNotionRefresh(connectionScope, original, sendOnceExpired())
  ).resolves.toEqual({ status: 200 });
});

test("does not refresh or revive a revoked connection", async () => {
  await seed(original);
  await client.exec(
    "update personal_integration_connection set status = 'revoked', revoked_at = now()"
  );
  const send = sendOnceExpired();
  await expect(
    readWithNotionRefresh(
      connectionScope,
      { ...original, expiresAt: "2000-01-01T00:00:00.000Z" },
      send
    )
  ).rejects.toMatchObject({ kind: "reconnect" });
  expect(send).not.toHaveBeenCalled();
  expect(guardedFetch).not.toHaveBeenCalled();
  expect((await readRow()).status).toBe("revoked");
});

test("the live-verification and read paths send the stored rotated token", async () => {
  await seed(original);
  guardedFetch.mockResolvedValueOnce(Response.json(rotated));
  fetchReads
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json({ id: "bot-id", name: "Fixture bot", type: "bot" })
    )
    .mockResolvedValueOnce(Response.json({ results: [] }));
  const verify = await verifyConnectorConnection({
    ...connectionScope,
    providerId: "notion",
    runDb: personPhase(),
  });
  expect(verify.ok).toBe(true);
  const operation = await runConnectorOperation({
    ...connectionScope,
    providerId: "notion",
    operationId: "search",
    runDb: personPhase(),
  });
  expect(operation).toMatchObject({ ok: true, count: 0 });
  expect(
    fetchReads.mock.calls.map(([url, request]) => [
      url,
      new Headers(request.headers).get("authorization"),
    ])
  ).toEqual([
    ["https://api.notion.com/v1/users/me", `Bearer ${original.accessToken}`],
    ["https://api.notion.com/v1/users/me", `Bearer ${rotated.access_token}`],
    ["https://api.notion.com/v1/search", `Bearer ${rotated.access_token}`],
  ]);
  expect(guardedFetch).toHaveBeenCalledTimes(1);
});

test("records a rejected read even if refresh fails temporarily", async () => {
  await seed(original);
  fetchReads.mockResolvedValueOnce(new Response(null, { status: 401 }));
  guardedFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const read = await runConnectorOperation({
    ...connectionScope,
    providerId: "notion",
    operationId: "search",
    runDb: personPhase(),
  });
  expect(read).toMatchObject({ ok: false, code: "network_error" });
  expect(
    (await client.query<{ used: number }>("select used from usage_counter"))
      .rows
  ).toEqual([{ used: 1 }]);
  expect((await readRow()).status).toBe("connected");
});

test.each(["on", "off"])(
  "keeps the rotated pair when an ambient request rolls back with tenant RLS %s",
  async (flag) => {
    vi.stubEnv("TENANT_RLS_ENABLED", flag);
    const context = {
      workspaceId: "1762d33a-ee2b-45d7-b027-be42aeb994a3",
      userId: "4b4d4942-a3c8-4552-8506-40ea62c11164",
    };
    await seed(original, context.workspaceId);
    runInTenantTransaction.mockImplementation((_tenant, work) =>
      transaction((tx: unknown) => runWithCommanderDb(tx, work))
    );
    const ambient = { execute: vi.fn(), transaction: vi.fn() };
    guardedFetch.mockResolvedValueOnce(Response.json(rotated));
    await expect(
      runWithCommanderDb(ambient, async () => {
        await expect(
          readWithNotionRefresh(context, original, sendOnceExpired())
        ).resolves.toEqual({ status: 200 });
        throw new Error("request audit failed");
      })
    ).rejects.toThrow("request audit failed");
    expect(ambient.transaction).not.toHaveBeenCalled();
    expect(ambient.execute).not.toHaveBeenCalled();
    expect((await readRow(context.workspaceId)).tokens.refreshToken).toBe(
      rotated.refresh_token
    );
    if (flag === "on") {
      expect(runInTenantTransaction).toHaveBeenCalledWith(
        { organizationId: context.workspaceId, userId: context.userId },
        expect.any(Function),
        { independent: true }
      );
    } else {
      expect(runInTenantTransaction).not.toHaveBeenCalled();
    }
  }
);

test.each(["on", "off"])(
  "refuses renewal without a signed-in actor when tenant RLS is %s",
  async (flag) => {
    vi.stubEnv("TENANT_RLS_ENABLED", flag);
    await seed(original);
    await expect(
      readWithNotionRefresh(workerScope, original, sendOnceExpired())
    ).rejects.toMatchObject({ kind: "actor_required" });
    expect(runInTenantTransaction).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(guardedFetch).not.toHaveBeenCalled();
    expect((await readRow()).tokens).toEqual(original);
  }
);

test.each([
  ["pasted", { accessToken: "fixture-pasted" }],
  ["legacy", { accessToken: "fixture-legacy", connectedVia: "oauth" }],
  ["valid refreshable", { ...original, expiresAt: "2099-01-01T00:00:00.000Z" }],
])(
  "a scheduled worker reads its stored person's %s grant in that person's own committed phase",
  async (_, tokens) => {
    // #539: a queued task always runs as the person who requested it, never as the workspace.
    vi.stubEnv("TENANT_RLS_ENABLED", "on");
    await seed(tokens);
    runInTenantTransaction.mockImplementation((_tenant, work) =>
      transaction((tx: unknown) => runWithCommanderDb(tx, work))
    );
    fetchReads.mockResolvedValueOnce(Response.json({ results: [] }));
    const result = await runWithCommanderDb({ execute }, () =>
      connectorRead.run({
        organizationId: workspace,
        agentId: "fixture-worker",
        actor: { organizationId: workspace, userId: person },
        runDb: personPhase(),
        payload: { providerId: "notion", operationId: "search" },
        signal: new AbortController().signal,
        fetchImpl: fetchReads,
      } as never)
    );
    expect(result).toMatchObject({ ok: true, evidence: { count: 0 } });
    expect(runInTenantTransaction).toHaveBeenCalledWith(
      { organizationId: workspace, userId: person },
      expect.any(Function),
      { independent: true }
    );
    // A valid grant is read, never renewed, and its stored pair is unchanged.
    expect(guardedFetch).not.toHaveBeenCalled();
    expect((await readRow()).tokens).toEqual(tokens);
  }
);

test("a scheduled worker without a stored person is refused before any credential read", async () => {
  await seed(original);
  const result = await connectorRead.run({
    organizationId: workspace,
    agentId: "fixture-worker",
    payload: { providerId: "notion", operationId: "search" },
    signal: new AbortController().signal,
    fetchImpl: fetchReads,
  } as never);
  expect(result).toMatchObject({ ok: false, error: "task_actor_required" });
  expect(execute).not.toHaveBeenCalled();
  expect(fetchReads).not.toHaveBeenCalled();
});

test("a request whose person differs from the bound identity is refused before any token read", async () => {
  await seed(original);
  const result = await runConnectorOperation({
    workspaceId: workspace,
    userId: "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
    providerId: "notion",
    operationId: "search",
    runDb: personPhase(),
  });
  expect(result).toMatchObject({ ok: false, code: "not_connected" });
  expect(execute).not.toHaveBeenCalled();
  expect(fetchReads).not.toHaveBeenCalled();
  expect(guardedFetch).not.toHaveBeenCalled();
});

test("connection lookup failure is a structured result with no provider call", async () => {
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  runInTenantTransaction.mockRejectedValue(
    new Error("local fixture database unavailable")
  );
  const expected = {
    ok: false,
    code: "network_error",
    error: "Could not load the connection",
  };
  await expect(
    runConnectorOperation({
      ...connectionScope,
      providerId: "notion",
      operationId: "search",
      runDb: personPhase(),
    })
  ).resolves.toMatchObject(expected);
  await expect(
    verifyConnectorConnection({ ...connectionScope, providerId: "notion", runDb: personPhase() })
  ).resolves.toMatchObject(expected);
  expect(guardedFetch).not.toHaveBeenCalled();
  expect(fetchReads).not.toHaveBeenCalled();
});

test.each(["", "not-a-date"])("refreshes malformed explicit expiry before sending a read: %s", async (expiresAt) => {
  const grant = { ...original, expiresAt };
  await seed(grant);
  guardedFetch.mockResolvedValueOnce(Response.json(rotated));
  const send = vi.fn().mockResolvedValue({ status: 200 });
  expect(await readWithNotionRefresh(connectionScope, grant, send)).toEqual({ status: 200 });
  expect(send.mock.calls).toEqual([[rotated.access_token]]);
  expect(guardedFetch).toHaveBeenCalledTimes(1);
});

test("malformed explicit expiry without a refresh grant requires reconnection before a read", async () => {
  const grant: IntegrationTokens = {
    accessToken: "fixture-expired",
    connectedVia: "oauth",
    expiresAt: "not-a-date",
  };
  const send = vi.fn();
  await expect(readWithNotionRefresh(connectionScope, grant, send)).rejects.toMatchObject({ kind: "reconnect" });
  expect(send).not.toHaveBeenCalled();
  expect(guardedFetch).not.toHaveBeenCalled();
});
