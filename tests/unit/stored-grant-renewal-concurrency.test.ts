// A renewed one-click credential must never overwrite a newer connection state.
//
// Runs only against a real PostgreSQL server (QUOTA_PG_URL), in a throwaway database of its
// own, because the claim is about concurrent writes. The provider exchange is a stub, so no
// network and no real credential is involved. Locally:
//   QUOTA_PG_URL=postgresql://postgres@127.0.0.1:55433/postgres pnpm vitest run tests/unit/stored-grant-renewal-concurrency.test.ts
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));

const URL_ = process.env.QUOTA_PG_URL;

describe.skipIf(!URL_)("stored grant renewal on real PostgreSQL", () => {
  let root: postgres.Sql;
  let admin: postgres.Sql;
  const dbName = `grant_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let catalog: typeof import("@/lib/integrations/catalog");
  let renewal: typeof import("@/lib/integrations/oauth/stored-grant-renewal");
  const runDb = <T>(work: () => Promise<T>) => work();

  beforeAll(async () => {
    root = postgres(URL_ as string, { max: 1, onnotice: () => undefined });
    await root.unsafe(`CREATE DATABASE ${dbName}`);
    const url = new URL(URL_ as string);
    url.pathname = `/${dbName}`;
    admin = postgres(url.toString(), { max: 1, onnotice: () => undefined });
    await admin.unsafe(`
      CREATE TABLE integration_connection (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id varchar(64) NOT NULL,
        provider varchar(64) NOT NULL,
        provider_id varchar(64),
        display_name varchar(200),
        account_email varchar(320),
        scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
        encrypted_tokens text NOT NULL,
        expires_at timestamp,
        status varchar(24) NOT NULL DEFAULT 'connected',
        connected_by varchar(64),
        revoked_at timestamp,
        last_error text,
        last_used_at timestamp,
        created_at timestamp NOT NULL DEFAULT now(),
        updated_at timestamp NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX ON integration_connection (workspace_id, provider);
      CREATE TABLE integration_audit (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id varchar(64), provider varchar(64), action varchar(64),
        user_id varchar(64), detail jsonb, created_at timestamp DEFAULT now()
      );`);
    process.env.DATABASE_URL = url.toString();
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    catalog = await import("@/lib/integrations/catalog");
    renewal = await import("@/lib/integrations/oauth/stored-grant-renewal");
  });

  afterAll(async () => {
    await admin?.end();
    const queries = (await import("@/lib/db/queries")) as unknown as {
      db?: { $client?: { end?: () => Promise<void> } };
    };
    await queries?.db?.$client?.end?.().catch(() => undefined);
    await root
      ?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
      .catch(() => undefined);
    await root?.end();
  });

  const WS = "org-a";
  const OTHER = "org-b";

  async function connect(
    workspace: string,
    accessToken: string,
    refreshToken: string
  ) {
    await admin`DELETE FROM integration_connection WHERE workspace_id = ${workspace}`;
    await admin`
      INSERT INTO integration_connection
        (workspace_id, provider, provider_id, scopes, encrypted_tokens, connected_by)
      VALUES (${workspace}, 'airtable', 'airtable', '["data.records:read"]'::jsonb,
        ${catalog.encryptTokens({ accessToken, refreshToken, connectedVia: "oauth" })}, 'owner-1')`;
  }

  async function row(workspace = WS) {
    const [found] = await admin<
      {
        encrypted_tokens: string;
        status: string;
        revoked_at: Date | null;
        scopes: unknown;
        connected_by: string | null;
      }[]
    >`
      SELECT encrypted_tokens, status, revoked_at, scopes, connected_by
      FROM integration_connection WHERE workspace_id = ${workspace} AND provider = 'airtable'`;
    return {
      ...found,
      tokens: found.encrypted_tokens
        ? catalog.decryptTokens(found.encrypted_tokens)
        : null,
    };
  }

  /** A provider exchange that waits until the test lets it answer. */
  function gatedExchange(answer: {
    accessToken: string;
    refreshToken: string;
  }) {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let started: () => void = () => undefined;
    const startedP = new Promise<void>((resolve) => {
      started = resolve;
    });
    const exchange = vi.fn(async () => {
      started();
      await gate;
      return { ...answer, expiresAt: null };
    });
    return {
      exchange,
      open: () => open(),
      waitForStart: (renewal: Promise<string | null>) =>
        Promise.race([
          startedP,
          renewal.then(() => {
            throw new Error("Renewal finished before reading the legacy grant");
          }),
        ]),
    };
  }

  beforeEach(async () => {
    await connect(WS, "a-1", "r-1");
    await connect(OTHER, "b-1", "rb-1");
  });

  it("a normal renewal stores the rotated pair and keeps scopes and who connected", async () => {
    const result = await renewal.renewStoredGrant({
      workspaceId: WS,
      providerId: "airtable",
      runDb,
      exchange: async (refresh) => {
        expect(refresh).toBe("r-1");
        return { accessToken: "a-2", refreshToken: "r-2", expiresAt: null };
      },
    });
    expect(result).toBe("a-2");
    const after = await row();
    expect(after.tokens).toMatchObject({
      accessToken: "a-2",
      refreshToken: "r-2",
    });
    expect(after.scopes).toEqual(["data.records:read"]);
    expect(after.connected_by).toBe("owner-1");
    expect((await row(OTHER)).tokens).toMatchObject({ accessToken: "b-1" });
  });

  it("a disconnect during the exchange stays disconnected", async () => {
    const provider = gatedExchange({ accessToken: "a-2", refreshToken: "r-2" });
    const pending = renewal.renewStoredGrant({
      workspaceId: WS,
      providerId: "airtable",
      runDb,
      exchange: provider.exchange,
    });
    try {
      await provider.waitForStart(pending);
      // This fixture covers the legacy workspace grant used by a plain DB
      // phase. The current disconnect API operates on a personal grant.
      await admin`UPDATE integration_connection
        SET status = 'revoked', revoked_at = now(), encrypted_tokens = ''
        WHERE workspace_id = ${WS} AND provider = 'airtable'`;
    } finally {
      provider.open();
    }
    expect(await pending).toBeNull();
    const after = await row();
    expect(after.status).toBe("revoked");
    expect(after.revoked_at).not.toBeNull();
    expect(after.encrypted_tokens).toBe("");
  });

  it("a reconnect during the exchange keeps the new connection", async () => {
    const provider = gatedExchange({ accessToken: "a-2", refreshToken: "r-2" });
    const pending = renewal.renewStoredGrant({
      workspaceId: WS,
      providerId: "airtable",
      runDb,
      exchange: provider.exchange,
    });
    try {
      await provider.waitForStart(pending);
      await connect(WS, "fresh", "r-fresh");
    } finally {
      provider.open();
    }
    expect(await pending).toBeNull();
    expect((await row()).tokens).toMatchObject({
      accessToken: "fresh",
      refreshToken: "r-fresh",
    });
  });

  it("of two renewals racing on separate servers, exactly one write lands", async () => {
    const one = gatedExchange({ accessToken: "a-x", refreshToken: "r-x" });
    // Different provider ids would not race, so the second server is modelled by reading the
    // same row through the catalog directly and writing with the same version it read.
    const first = renewal.renewStoredGrant({
      workspaceId: WS,
      providerId: "airtable",
      runDb,
      exchange: one.exchange,
    });
    let snapshot: Awaited<ReturnType<typeof catalog.readActiveTokenSnapshot>>;
    try {
      await one.waitForStart(first);
      snapshot = await catalog.readActiveTokenSnapshot(WS, "airtable");
    } finally {
      one.open();
    }
    expect(await first).toBe("a-x");
    const second = await catalog.replaceTokensIfUnchanged({
      workspaceId: WS,
      providerId: "airtable",
      previousEncrypted: snapshot?.encrypted ?? "",
      tokens: {
        accessToken: "a-y",
        refreshToken: "r-y",
        connectedVia: "oauth",
      },
      expiresAt: null,
    });
    expect(second).toBe(false);
    expect((await row()).tokens).toMatchObject({
      accessToken: "a-x",
      refreshToken: "r-x",
    });
  });

  it("a refused renewal changes nothing", async () => {
    const before = await row();
    expect(
      await renewal.renewStoredGrant({
        workspaceId: WS,
        providerId: "airtable",
        runDb,
        exchange: async () => null,
      })
    ).toBeNull();
    expect((await row()).encrypted_tokens).toBe(before.encrypted_tokens);
  });
});
