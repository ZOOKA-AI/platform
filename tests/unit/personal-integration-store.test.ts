import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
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

const m = vi.hoisted(() => ({ query: vi.fn(), phase: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({ db: { execute: m.query } }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: m.phase }));

import { connectorActor } from "@/lib/integrations/actor";
import {
  integrationActor,
  integrationDbPhases,
} from "@/lib/integrations/db-phase";
import {
  getPersonalIntegrationConnection,
  listPersonalIntegrationConnections,
  markPersonalIntegrationError,
  replacePersonalIntegrationTokens,
  revokePersonalIntegrationConnection,
  savePersonalIntegrationConnection,
  touchPersonalIntegrationConnection,
} from "@/lib/integrations/personal-store";

const migration = readFileSync(
  "lib/db/migrations/pending/0082_personal_integration_connections.sql",
  "utf8"
);
const rollback = readFileSync(
  "lib/db/migrations/pending/0082_personal_integration_connections.down.sql",
  "utf8"
);
const orgA = "10000000-0000-4000-8000-000000000001";
const orgB = "10000000-0000-4000-8000-000000000002";
const alice = {
  organizationId: orgA,
  userId: "20000000-0000-4000-8000-000000000001",
};
const bob = {
  organizationId: orgA,
  userId: "20000000-0000-4000-8000-000000000002",
};
const elsewhere = { ...alice, organizationId: orgB };
const providerId = "synthetic-provider";
const nativeUrl = process.env.ZOOKA_TEST_PERSONAL_PG_URL;
let embedded: PGlite | undefined;
let initialBrowserGrants: Record<string, unknown>[] = [];
let native: ReturnType<typeof postgres> | undefined;
let run: (
  statement: string,
  params?: unknown[]
) => Promise<Record<string, unknown>[]>;
let exec: (statement: string) => Promise<unknown>;

beforeAll(async () => {
  if (nativeUrl) {
    const url = new URL(nativeUrl);
    if (
      url.hostname !== "127.0.0.1" ||
      !url.pathname.startsWith("/zooka_personal_fixture_")
    ) {
      throw new Error(
        "Personal migration proof requires its dedicated disposable local database"
      );
    }
    const client = postgres(nativeUrl, { max: 1 });
    native = client;
    run = async (statement, params = []) => [
      ...(await client.unsafe(statement, params as never[])),
    ];
    exec = (statement) => client.unsafe(statement);
  } else {
    const client = new PGlite();
    embedded = client;
    run = async (statement, params = []) =>
      (await client.query<Record<string, unknown>>(statement, params)).rows;
    exec = (statement) => client.exec(statement);
  }
  await exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zooka_app') THEN CREATE ROLE zooka_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='zooka_runtime') THEN CREATE ROLE zooka_runtime NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    END $$;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid,
      PRIMARY KEY ("organizationId", "userId"));
    INSERT INTO "Organization" VALUES ('${orgA}'), ('${orgB}');
    INSERT INTO "User" VALUES ('${alice.userId}'), ('${bob.userId}');
    INSERT INTO "OrganizationMember" VALUES ('${orgA}','${alice.userId}'), ('${orgA}','${bob.userId}'), ('${orgB}','${alice.userId}');
    CREATE FUNCTION public.app_is_org_member(org text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=public AS $$ SELECT EXISTS(SELECT 1 FROM "OrganizationMember"
        WHERE "organizationId"::text=org AND "userId"::text=current_setting('app.user_id',true)) $$;
    CREATE TABLE integration_connection (workspace_id uuid, provider text, encrypted_tokens text, connected_by text);
    INSERT INTO integration_connection VALUES ('${orgA}', '${providerId}', 'legacy-synthetic-ciphertext', '${alice.userId}');
  `);
  await exec(migration);
  initialBrowserGrants = await run(
    "SELECT rolname, has_table_privilege(rolname, 'personal_integration_connection', 'SELECT,INSERT,UPDATE,DELETE') AS allowed FROM pg_roles WHERE rolname IN ('anon','authenticated') ORDER BY rolname"
  );
  await exec(migration);
  const dialect = new PgDialect();
  m.query.mockImplementation((query) => {
    const compiled = dialect.sqlToQuery(query);
    return run(compiled.sql, compiled.params);
  });
});
beforeEach(async () => {
  await exec("RESET ROLE; DELETE FROM personal_integration_connection;");
  m.query.mockClear();
  m.phase.mockImplementation(async (_context, work) => work());
});
afterAll(async () => {
  await embedded?.close();
  await native?.end({ timeout: 5 });
});

const save = (actor = alice, encryptedTokens = "synthetic-ciphertext-a") =>
  savePersonalIntegrationConnection({
    actor,
    providerId,
    source: "token",
    encryptedTokens,
    displayName: actor.userId === alice.userId ? "Alice" : "Bob",
  });

describe("personal connector ownership in actual PostgreSQL", () => {
  it("applies twice without adopting or changing a legacy credential", async () => {
    expect(await listPersonalIntegrationConnections(alice)).toEqual([]);
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).toBeNull();
    expect(
      await run(
        "SELECT encrypted_tokens, connected_by FROM integration_connection"
      )
    ).toEqual([
      {
        encrypted_tokens: "legacy-synthetic-ciphertext",
        connected_by: alice.userId,
      },
    ]);
  });

  it("removes inherited browser-role defaults and direct grants on reapplication", async () => {
    const denied = [
      { rolname: "anon", allowed: false },
      { rolname: "authenticated", allowed: false },
    ];
    expect(initialBrowserGrants).toEqual(denied);
    await exec(
      "GRANT ALL ON personal_integration_connection TO anon, authenticated"
    );
    await exec(migration);
    expect(
      await run(
        "SELECT rolname, has_table_privilege(rolname, 'personal_integration_connection', 'SELECT,INSERT,UPDATE,DELETE') AS allowed FROM pg_roles WHERE rolname IN ('anon','authenticated') ORDER BY rolname"
      )
    ).toEqual(denied);
  });

  it("isolates two users of one workspace and another workspace even with RLS bypassed", async () => {
    await save(alice);
    expect(await getPersonalIntegrationConnection(bob, providerId)).toBeNull();
    expect(
      await getPersonalIntegrationConnection(elsewhere, providerId)
    ).toBeNull();
    await save(bob, "synthetic-ciphertext-b");
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).toMatchObject({
      displayName: "Alice",
      encryptedTokens: "synthetic-ciphertext-a",
    });
    expect(
      await getPersonalIntegrationConnection(bob, providerId)
    ).toMatchObject({
      displayName: "Bob",
      encryptedTokens: "synthetic-ciphertext-b",
    });
    expect(await listPersonalIntegrationConnections(bob)).toEqual([
      expect.objectContaining({ displayName: "Bob" }),
    ]);
    expect(
      JSON.stringify(await listPersonalIntegrationConnections(bob))
    ).not.toContain("synthetic-ciphertext");
  });

  it("does not query credentials for an absent actor", async () => {
    expect(await getPersonalIntegrationConnection(null, providerId)).toBeNull();
    expect(await listPersonalIntegrationConnections(undefined)).toEqual([]);
    expect(m.query).not.toHaveBeenCalled();
  });

  it("cannot save an account for a user outside that workspace", async () => {
    await expect(save({ ...bob, organizationId: orgB })).rejects.toThrow();
    expect(
      await listPersonalIntegrationConnections({ ...bob, organizationId: orgB })
    ).toEqual([]);
  });

  it("updates usage/error/revocation only for the actor and verifies revocation", async () => {
    await save(alice);
    await save(bob, "synthetic-ciphertext-b");
    const version = await getPersonalIntegrationConnection(bob, providerId);
    if (!version) {
      throw new Error("Missing synthetic credential snapshot");
    }
    await touchPersonalIntegrationConnection(bob, providerId, version);
    await markPersonalIntegrationError(
      bob,
      providerId,
      "synthetic provider refusal",
      version
    );
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).toMatchObject({ status: "connected", lastError: null, lastUsedAt: null });
    expect(
      await getPersonalIntegrationConnection(bob, providerId)
    ).toMatchObject({
      status: "error",
      lastError: "synthetic provider refusal",
      lastUsedAt: expect.any(Date),
    });
    expect(await revokePersonalIntegrationConnection(bob, providerId)).toBe(
      true
    );
    expect(await getPersonalIntegrationConnection(bob, providerId)).toBeNull();
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).not.toBeNull();
  });

  it("ignores delayed status and usage updates after reconnecting the same provider", async () => {
    await save();
    const old = await getPersonalIntegrationConnection(alice, providerId);
    if (!old) {
      throw new Error("Missing synthetic credential snapshot");
    }
    await save(alice, "synthetic-new-consent");
    await touchPersonalIntegrationConnection(alice, providerId, old);
    await markPersonalIntegrationError(
      alice,
      providerId,
      "old provider rejection",
      old
    );
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).toMatchObject({
      status: "connected",
      lastError: null,
      lastUsedAt: null,
      encryptedTokens: "synthetic-new-consent",
    });
  });

  it("binds refresh to actor, original ciphertext and connection identity", async () => {
    await save();
    const current = await getPersonalIntegrationConnection(alice, providerId);
    expect(current).not.toBeNull();
    const update = {
      actor: alice,
      providerId,
      previousEncryptedTokens: "synthetic-ciphertext-a",
      encryptedTokens: "synthetic-renewed-ciphertext",
      expiresAt: new Date(Date.now() + 60_000),
      connectionId: current?.connectionId,
    };
    expect(
      await replacePersonalIntegrationTokens({ ...update, actor: bob })
    ).toBe(false);
    expect(
      await replacePersonalIntegrationTokens({ ...update, actor: elsewhere })
    ).toBe(false);
    expect(
      await replacePersonalIntegrationTokens({
        ...update,
        previousEncryptedTokens: "wrong-version",
      })
    ).toBe(false);
    expect(await replacePersonalIntegrationTokens(update)).toBe(true);
    await save(alice, "synthetic-reconnected-ciphertext");
    expect(
      await replacePersonalIntegrationTokens({
        ...update,
        previousEncryptedTokens: "synthetic-reconnected-ciphertext",
      })
    ).toBe(false);
    expect(
      await revokePersonalIntegrationConnection(
        alice,
        providerId,
        current?.connectionId
      )
    ).toBe(false);
    expect(await revokePersonalIntegrationConnection(alice, providerId)).toBe(
      true
    );
    expect(
      await replacePersonalIntegrationTokens({
        ...update,
        connectionId: undefined,
        previousEncryptedTokens: "",
      })
    ).toBe(false);
  });

  it("refuses rollback once new personal data exists and preserves legacy rows", async () => {
    await save();
    await expect(exec(rollback)).rejects.toThrow("connection data exists");
    expect(
      await getPersonalIntegrationConnection(alice, providerId)
    ).not.toBeNull();
    expect(
      (
        await run("SELECT count(*)::int AS total FROM integration_connection")
      )[0]
    ).toEqual({ total: 1 });
  });

  it("enforces the same actor under the unprivileged RLS role", async () => {
    await save(alice);
    await save(bob, "synthetic-ciphertext-b");
    await exec(
      `SET ROLE zooka_runtime; SELECT set_config('app.organization_id','${orgA}',false); SELECT set_config('app.user_id','${alice.userId}',false);`
    );
    expect(
      (await run("SELECT user_id FROM personal_integration_connection")).map(
        (row) => row.user_id
      )
    ).toEqual([alice.userId]);
    expect(await getPersonalIntegrationConnection(bob, providerId)).toBeNull();
    await expect(
      savePersonalIntegrationConnection({
        actor: bob,
        providerId: "other",
        source: "token",
        encryptedTokens: "synthetic",
      })
    ).rejects.toThrow();
    await exec("RESET ROLE");
  });

  it("binds an immutable actor to phases and refuses a workspace mismatch", async () => {
    const context = { ...alice };
    const phase = integrationDbPhases(context);
    context.userId = bob.userId;
    expect(integrationActor(phase, orgA)).toEqual(alice);
    expect(integrationActor(phase, orgB)).toBeNull();
    expect(integrationActor(async (work) => work(), orgA)).toBeNull();
    expect(connectorActor(orgA, null)).toBeNull();
    await phase(async () => "synthetic-work");
    expect(m.phase).toHaveBeenCalledWith(alice, expect.any(Function));
  });
});
