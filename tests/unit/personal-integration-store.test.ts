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

const membership = readFileSync(
  "lib/db/migrations/pending/0062_policy_subject_membership.sql",
  "utf8"
);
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
let initialRestrictedGrants: Record<string, unknown>[] = [];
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
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='engineer_ro') THEN CREATE ROLE engineer_ro NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $$;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, engineer_ro, service_role;
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid,
      PRIMARY KEY ("organizationId", "userId"));
    INSERT INTO "Organization" VALUES ('${orgA}'), ('${orgB}');
    INSERT INTO "User" VALUES ('${alice.userId}'), ('${bob.userId}');
    INSERT INTO "OrganizationMember" VALUES ('${orgA}','${alice.userId}'), ('${orgA}','${bob.userId}'), ('${orgB}','${alice.userId}');
    CREATE TABLE integration_connection (workspace_id uuid, provider text, encrypted_tokens text, connected_by text);
    INSERT INTO integration_connection VALUES ('${orgA}', '${providerId}', 'legacy-synthetic-ciphertext', '${alice.userId}');
  `);
  await exec(membership);
  await exec(migration);
  initialRestrictedGrants = await run(
    "SELECT rolname, has_table_privilege(rolname, 'personal_integration_connection', 'SELECT,INSERT,UPDATE,DELETE') AS allowed FROM pg_roles WHERE rolname IN ('anon','authenticated','engineer_ro','service_role') ORDER BY rolname"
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

async function asRuntime(userId: string, subject: string | null) {
  await exec("SET ROLE zooka_runtime");
  await run(
    `SELECT set_config('app.organization_id',$1,false),
            set_config('app.user_id',$2,false),
            set_config('request.jwt.claims',$3,false),
            set_config('request.jwt.claim.sub',$4,false)`,
    [
      orgA,
      userId,
      subject ? JSON.stringify({ sub: subject, role: "authenticated" }) : "",
      subject ?? "",
    ]
  );
}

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

  it("removes browser, service and engineer grants at creation and on replay", async () => {
    const denied = [
      { rolname: "anon", allowed: false },
      { rolname: "authenticated", allowed: false },
      { rolname: "engineer_ro", allowed: false },
      { rolname: "service_role", allowed: false },
    ];
    expect(initialRestrictedGrants).toEqual(denied);
    await exec(
      "GRANT ALL ON personal_integration_connection TO anon, authenticated, engineer_ro, service_role"
    );
    await exec(migration);
    expect(
      await run(
        "SELECT rolname, has_table_privilege(rolname, 'personal_integration_connection', 'SELECT,INSERT,UPDATE,DELETE') AS allowed FROM pg_roles WHERE rolname IN ('anon','authenticated','engineer_ro','service_role') ORDER BY rolname"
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
      lastError: "provider_error",
      lastUsedAt: expect.any(Date),
    });
    expect(
      await run(
        "SELECT last_error FROM personal_integration_connection WHERE user_id=$1",
        [bob.userId]
      )
    ).toEqual([{ last_error: "provider_error" }]);
    expect(await revokePersonalIntegrationConnection(bob, providerId)).toBe(
      true
    );
    expect(await revokePersonalIntegrationConnection(bob, providerId)).toBe(
      false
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

  it("clears stale usage and errors on a fresh consent", async () => {
    await save();
    const original = await getPersonalIntegrationConnection(alice, providerId);
    if (!original) {
      throw new Error("Missing synthetic credential snapshot");
    }
    await touchPersonalIntegrationConnection(alice, providerId, original);
    await markPersonalIntegrationError(alice, providerId, "expired", original);
    await save(alice, "synthetic-new-consent");
    const renewed = await getPersonalIntegrationConnection(alice, providerId);
    expect(renewed).toMatchObject({
      status: "connected",
      lastError: null,
      lastUsedAt: null,
    });
    expect(renewed?.connectionId).not.toBe(original.connectionId);
  });

  it("drops only the departing member's grants in that workspace", async () => {
    await save();
    await save(elsewhere, "synthetic-other-workspace");
    await save(bob, "synthetic-other-member");
    await exec("BEGIN");
    try {
      await run(
        'DELETE FROM "OrganizationMember" WHERE "organizationId"=$1 AND "userId"=$2',
        [orgA, alice.userId]
      );
      expect(await listPersonalIntegrationConnections(alice)).toEqual([]);
      const otherOrg = await listPersonalIntegrationConnections(elsewhere);
      expect(otherOrg).toHaveLength(1);
      expect(await listPersonalIntegrationConnections(bob)).toHaveLength(1);
    } finally {
      await exec("ROLLBACK");
    }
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
    expect(
      await replacePersonalIntegrationTokens({
        ...update,
        connectionId: undefined,
      })
    ).toBe(false);
    expect(
      await replacePersonalIntegrationTokens({ ...update, encryptedTokens: "" })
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

  it("refuses rollback if another member's records are hidden", async () => {
    await save(bob);
    await asRuntime(alice.userId, alice.userId);
    try {
      const rows = await run("SELECT 1 FROM personal_integration_connection");
      expect(rows).toEqual([]);
      await expect(exec(rollback)).rejects.toThrow("full row visibility");
    } finally {
      await exec("RESET ROLE");
    }
    expect(
      await getPersonalIntegrationConnection(bob, providerId)
    ).not.toBeNull();
  });

  it("rejects mismatched or missing subjects in a shared workspace", async () => {
    await save(bob);
    for (const subject of [alice.userId, null]) {
      await asRuntime(bob.userId, subject);
      try {
        expect(await listPersonalIntegrationConnections(bob)).toEqual([]);
        await expect(save(bob, "synthetic-wrong-subject")).rejects.toThrow();
      } finally {
        await exec("RESET ROLE");
      }
    }
    const kept = await getPersonalIntegrationConnection(bob, providerId);
    expect(kept?.encryptedTokens).toBe("synthetic-ciphertext-a");
  });

  it("restores an empty store after a guarded rollback", async () => {
    await exec("BEGIN");
    try {
      await exec(rollback);
      await exec(rollback);
      await exec(migration);
      await exec(migration);
      await save(alice);
      expect(await listPersonalIntegrationConnections(alice)).toHaveLength(1);
    } finally {
      await exec("ROLLBACK");
    }
  });

  it("enforces the same actor under the unprivileged RLS role", async () => {
    await save(alice);
    await save(bob, "synthetic-ciphertext-b");
    await asRuntime(alice.userId, alice.userId);
    expect(
      (await run("SELECT user_id FROM personal_integration_connection")).map(
        (row) => row.user_id
      )
    ).toEqual([alice.userId]);
    expect(await getPersonalIntegrationConnection(bob, providerId)).toBeNull();
    expect(await revokePersonalIntegrationConnection(bob, providerId)).toBe(
      false
    );
    await expect(
      savePersonalIntegrationConnection({
        actor: bob,
        providerId: "other",
        source: "token",
        encryptedTokens: "synthetic",
      })
    ).rejects.toThrow();
    await exec("RESET ROLE");
    expect(
      await getPersonalIntegrationConnection(bob, providerId)
    ).toMatchObject({ status: "connected" });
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
