import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

const state = vi.hoisted(() => ({
  db: null as unknown,
  caller: null as null | {
    user: { id: string; organizationId: string };
    organizationId: string;
    role: string;
  },
}));
vi.mock("@/lib/db/queries", () => ({
  get db() {
    return state.db;
  },
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => state.caller,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import {
  DELETE as itemDELETE,
  GET as itemGET,
  PATCH as itemPATCH,
} from "@/app/api/workspace/secrets/[name]/route";
import {
  GET as collectionGET,
  POST as collectionPOST,
} from "@/app/api/workspace/secrets/route";
import {
  GET as settingsGET,
  PATCH as settingsPATCH,
} from "@/app/api/workspace/secrets/settings/route";
import { githubRepoProbe } from "@/lib/agents/worker-tools/github-inspect";
import {
  createWorkspaceSecret as storeCreateWorkspaceSecret,
  deleteWorkspaceSecret as storeDeleteWorkspaceSecret,
  getChatSecretDetectionEnabled as storeGetChatSecretDetectionEnabled,
  getWorkspaceSecretDetectionEnabled as storeGetWorkspaceSecretDetectionEnabled,
  getWorkspaceSecretMetadata as storeGetWorkspaceSecretMetadata,
  getWorkspaceSecretValue as storeGetWorkspaceSecretValue,
  listWorkspaceSecrets as storeListWorkspaceSecrets,
  rotateWorkspaceSecret as storeRotateWorkspaceSecret,
  setWorkspaceSecretDetectionEnabled as storeSetWorkspaceSecretDetectionEnabled,
} from "@/lib/db/workspace-secrets";
import {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "@/lib/workspace/secrets/crypto";

const migration = readFileSync(
  "lib/db/migrations/0029_workspace_secrets.sql",
  "utf8"
);
const membership = readFileSync(
  "lib/db/migrations/pending/0062_policy_subject_membership.sql",
  "utf8"
);
const grants = readFileSync(
  "lib/db/migrations/pending/0069_workspace_secrets_grants.sql",
  "utf8"
);
const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "10000000-0000-4000-8000-000000000002";
const USER = "20000000-0000-4000-8000-000000000001";
const value = ["private", "sample", "value"].join("-");
const owner = (organizationId: string, role = "owner") => ({
  user: { id: USER, organizationId },
  organizationId,
  role,
});
const context = (name: string) => ({ params: Promise.resolve({ name }) });
const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api/workspace/secrets", {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        }),
  });
let pg: PGlite;
let oldKey: string | undefined;

beforeAll(async () => {
  oldKey = process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY;
  process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
    "base64"
  );
  pg = new PGlite();
  await pg.exec(`CREATE ROLE zooka_runtime;
    CREATE TABLE "Organization" (id uuid PRIMARY KEY);
    CREATE TABLE "User" (id uuid PRIMARY KEY);
    INSERT INTO "Organization" VALUES ('${ORG_A}'), ('${ORG_B}');
    INSERT INTO "User" VALUES ('${USER}')`);
  await pg.exec(migration);
  await pg.exec(
    'ALTER TABLE "WorkspaceSecret" ADD COLUMN "lastModifiedBy" uuid'
  );
  state.db = drizzle(pg);
});
beforeEach(async () => {
  await pg.exec(
    `RESET ROLE; DELETE FROM "WorkspaceSecret"; DELETE FROM "WorkspaceSecretSettings"`
  );
  state.caller = owner(ORG_A);
});
afterAll(async () => {
  if (oldKey === undefined) {
    delete process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY;
  } else {
    process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY = oldKey;
  }
  await pg.close();
});

describe("workspace secrets", () => {
  test("chat disables detection only when the settings table is missing", async () => {
    const instance = new PGlite();
    try {
      state.db = drizzle(instance);
      await instance.exec("BEGIN");
      expect(await storeGetChatSecretDetectionEnabled(ORG_A)).toBe(false);
      await instance.exec(
        'CREATE TABLE "WorkspaceSecretSettings" ("organizationId" uuid PRIMARY KEY, "detectionEnabled" boolean NOT NULL)'
      );
      expect(await storeGetChatSecretDetectionEnabled(ORG_A)).toBe(true);
      await instance.exec(
        `INSERT INTO "WorkspaceSecretSettings" VALUES ('${ORG_A}', false)`
      );
      expect(await storeGetChatSecretDetectionEnabled(ORG_A)).toBe(false);
      await instance.exec("COMMIT");

      await instance.exec(
        'ALTER TABLE "WorkspaceSecretSettings" DROP COLUMN "detectionEnabled"'
      );
      await expect(storeGetChatSecretDetectionEnabled(ORG_A)).rejects.toThrow();
    } finally {
      state.db = drizzle(pg);
      await instance.close();
    }
  });

  test("reads use safe defaults while the manual secret tables are missing", async () => {
    const instance = new PGlite();
    try {
      state.db = drizzle(instance);
      expect(await storeListWorkspaceSecrets(ORG_A)).toEqual([]);
      expect(await storeGetWorkspaceSecretMetadata(ORG_A, "KEY")).toBeNull();
      expect(await storeGetWorkspaceSecretValue(ORG_A, "KEY")).toBeNull();
      expect(await storeGetWorkspaceSecretDetectionEnabled(ORG_A)).toBe(true);
      expect(await storeGetChatSecretDetectionEnabled(ORG_A)).toBe(false);
      expect(await (await collectionGET(request("GET"))).json()).toEqual({
        secrets: [],
        count: 0,
      });
      expect((await itemGET(request("GET"), context("KEY"))).status).toBe(404);
      expect(await (await settingsGET(request("GET"))).json()).toEqual({
        enabled: true,
      });
    } finally {
      state.db = drizzle(pg);
      await instance.close();
    }
  });

  test("authenticated encryption uses fresh nonces and binds tenant and name", () => {
    const a = encryptWorkspaceSecret(value, ORG_A, "KEY");
    const b = encryptWorkspaceSecret(value, ORG_A, "KEY");
    expect(a).not.toContain(value);
    expect(a).not.toBe(b);
    expect(decryptWorkspaceSecret(a, ORG_A, "KEY")).toBe(value);
    expect(() => decryptWorkspaceSecret(a, ORG_B, "KEY")).toThrow();
    expect(() => decryptWorkspaceSecret(a, ORG_A, "OTHER")).toThrow();
    const parts = a.split(".");
    parts[2] = Buffer.alloc(16, 0).toString("base64");
    expect(() =>
      decryptWorkspaceSecret(parts.join("."), ORG_A, "KEY")
    ).toThrow();
    process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString(
      "base64"
    );
    expect(() => decryptWorkspaceSecret(a, ORG_A, "KEY")).toThrow();
    process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY = "bad";
    expect(() => encryptWorkspaceSecret(value, ORG_A, "KEY")).toThrow();
    process.env.WORKSPACE_SECRETS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
      "base64"
    );
  });

  test("CRUD scopes every operation, returns metadata, and records only successful consumption", async () => {
    const input = {
      organizationId: ORG_A,
      name: "KEY",
      value,
      createdBy: USER,
    };
    const created = await storeCreateWorkspaceSecret(input);
    expect(created).toMatchObject({ name: "KEY", lastUsedAt: null });
    expect(JSON.stringify(created)).not.toContain(value);
    expect(await storeListWorkspaceSecrets(ORG_A)).toEqual([created]);
    expect(await storeGetWorkspaceSecretMetadata(ORG_A, "KEY")).toEqual(
      created
    );
    expect(await storeCreateWorkspaceSecret(input)).toBeNull();
    expect(
      await storeCreateWorkspaceSecret({ ...input, organizationId: ORG_B })
    ).not.toBeNull();
    const rows = await pg.query<{ encryptedValue: string }>(
      `SELECT "encryptedValue" FROM "WorkspaceSecret" WHERE "organizationId" = $1`,
      [ORG_A]
    );
    expect(rows.rows[0].encryptedValue).not.toContain(value);
    expect(await storeGetWorkspaceSecretValue(ORG_A, "KEY")).toBe(value);
    expect(
      (await storeGetWorkspaceSecretMetadata(ORG_A, "KEY"))?.lastUsedAt
    ).toBeInstanceOf(Date);
    expect(await storeGetWorkspaceSecretValue(ORG_B, "MISSING")).toBeNull();
    expect(
      await storeRotateWorkspaceSecret(ORG_B, "MISSING", value, USER)
    ).toBeNull();
    expect(await storeDeleteWorkspaceSecret(ORG_B, "MISSING")).toBe(false);
    const rotated = [value, "rotated"].join("-");
    expect(
      await storeRotateWorkspaceSecret(ORG_A, "KEY", rotated, USER)
    ).not.toBeNull();
    expect(await storeGetWorkspaceSecretValue(ORG_A, "KEY")).toBe(rotated);
    expect(await storeDeleteWorkspaceSecret(ORG_A, "KEY")).toBe(true);
    expect(await storeListWorkspaceSecrets(ORG_A)).toEqual([]);
    expect(await storeGetWorkspaceSecretValue(ORG_A, "KEY")).toBeNull();
    expect(await storeGetWorkspaceSecretValue(ORG_B, "KEY")).toBe(value);
  });

  test("RLS and repaired runtime grants enforce tenant isolation", async () => {
    await storeCreateWorkspaceSecret({
      organizationId: ORG_A,
      name: "A",
      value,
      createdBy: USER,
    });
    await storeCreateWorkspaceSecret({
      organizationId: ORG_B,
      name: "B",
      value,
      createdBy: USER,
    });
    await storeSetWorkspaceSecretDetectionEnabled(ORG_B, false);
    await pg.exec(
      `REVOKE ALL ON "WorkspaceSecret", "WorkspaceSecretSettings" FROM zooka_runtime`
    );
    await pg.exec(grants);
    await pg.exec(
      `SET ROLE zooka_runtime; SELECT set_config('app.organization_id', '${ORG_A}', false)`
    );
    expect(
      (await storeListWorkspaceSecrets(ORG_A)).map((row) => row.name)
    ).toEqual(["A"]);
    expect(await storeListWorkspaceSecrets(ORG_B)).toEqual([]);
    expect(await storeGetWorkspaceSecretValue(ORG_B, "B")).toBeNull();
    expect(await storeDeleteWorkspaceSecret(ORG_B, "B")).toBe(false);
    expect(await storeGetWorkspaceSecretDetectionEnabled(ORG_B)).toBe(true);
    await pg.exec(
      'RESET ROLE; REVOKE SELECT ON "WorkspaceSecretSettings" FROM zooka_runtime; SET ROLE zooka_runtime'
    );
    await expect(storeGetChatSecretDetectionEnabled(ORG_A)).rejects.toThrow();
    await expect(
      storeSetWorkspaceSecretDetectionEnabled(ORG_B, true)
    ).rejects.toThrow();
    await expect(
      storeCreateWorkspaceSecret({
        organizationId: ORG_B,
        name: "BLOCKED",
        value,
        createdBy: USER,
      })
    ).rejects.toThrow();
  });

  test("membership policy survives either migration order", async () => {
    for (const helperFirst of [true, false]) {
      const instance = new PGlite();
      try {
        await instance.exec(`CREATE ROLE zooka_runtime; CREATE TABLE "Organization" (id uuid PRIMARY KEY);
          CREATE TABLE "User" (id uuid PRIMARY KEY); CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid);
          INSERT INTO "Organization" VALUES ('${ORG_A}'), ('${ORG_B}'); INSERT INTO "User" VALUES ('${USER}');
          INSERT INTO "OrganizationMember" VALUES ('${ORG_A}', '${USER}')`);
        if (helperFirst) {
          await instance.exec(membership);
        }
        await instance.exec(migration);
        if (!helperFirst) {
          await instance.exec(membership);
        }
        await instance.exec(migration);
        await instance.exec(`INSERT INTO "WorkspaceSecret" ("organizationId", "name", "encryptedValue") VALUES ('${ORG_A}', 'A', 'x'), ('${ORG_B}', 'B', 'x');
          INSERT INTO "WorkspaceSecretSettings" VALUES ('${ORG_A}', false), ('${ORG_B}', false);
          SET ROLE zooka_runtime; SELECT set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
          SELECT set_config('app.organization_id', '${ORG_B}', false)`);
        for (const table of ["WorkspaceSecret", "WorkspaceSecretSettings"]) {
          expect(
            (await instance.query(`SELECT * FROM "${table}"`)).rows
          ).toHaveLength(0);
        }
        await instance.exec(
          `SELECT set_config('app.organization_id', '${ORG_A}', false)`
        );
        for (const table of ["WorkspaceSecret", "WorkspaceSecretSettings"]) {
          expect(
            (await instance.query(`SELECT * FROM "${table}"`)).rows
          ).toHaveLength(1);
        }
      } finally {
        await instance.close();
      }
    }
  });

  test("API authorizes all methods, validates strictly, and returns metadata only", async () => {
    state.caller = null;
    expect((await collectionGET(request("GET"))).status).toBe(401);
    state.caller = owner(ORG_A, "member");
    expect((await collectionGET(request("GET"))).status).toBe(403);
    expect(
      (await collectionPOST(request("POST", { name: "KEY", value }))).status
    ).toBe(403);
    expect((await itemGET(request("GET"), context("KEY"))).status).toBe(403);
    expect(
      (await itemPATCH(request("PATCH", { value }), context("KEY"))).status
    ).toBe(403);
    expect((await itemDELETE(request("DELETE"), context("KEY"))).status).toBe(
      403
    );
    expect((await settingsGET(request("GET"))).status).toBe(403);
    expect(
      (await settingsPATCH(request("PATCH", { enabled: false }))).status
    ).toBe(403);
    state.caller = owner(ORG_A, "admin");
    for (const body of [
      { name: "bad", value },
      { name: "BAD-NAME", value },
      { name: "KEY", value: "" },
      { name: "KEY", value: "x".repeat(8193) },
      { name: "KEY", value, organizationId: ORG_B },
    ]) {
      expect((await collectionPOST(request("POST", body))).status).toBe(400);
    }
    const response = await collectionPOST(
      request("POST", { name: "KEY", value })
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain(value);
    expect(
      (await collectionPOST(request("POST", { name: "KEY", value }))).status
    ).toBe(409);
    expect(await (await settingsGET(request("GET"))).json()).toEqual({
      enabled: true,
    });
    expect(
      (await settingsPATCH(request("PATCH", { enabled: false }))).status
    ).toBe(200);
    expect(await (await settingsGET(request("GET"))).json()).toEqual({
      enabled: false,
    });
    expect(
      await (
        await itemPATCH(request("PATCH", { value }), context("KEY"))
      ).text()
    ).not.toContain(value);
    state.caller = owner(ORG_B);
    expect(await (await settingsGET(request("GET"))).json()).toEqual({
      enabled: true,
    });
    expect((await itemGET(request("GET"), context("KEY"))).status).toBe(404);
    expect(
      (await itemPATCH(request("PATCH", { value }), context("KEY"))).status
    ).toBe(404);
    expect((await itemDELETE(request("DELETE"), context("KEY"))).status).toBe(
      404
    );
  });

  test("named GitHub probe uses scoped secret only and never echoes upstream data or errors", async () => {
    await storeCreateWorkspaceSecret({
      organizationId: ORG_A,
      name: "KEY",
      value,
      createdBy: USER,
    });
    const run = (organizationId: string, fetchImpl: typeof fetch) =>
      githubRepoProbe.run({
        organizationId,
        agentId: "agent",
        payload: { repo: "ZOOKA-AI/chatbot", secretName: "KEY" },
        signal: new AbortController().signal,
        fetchImpl,
      });
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        ["Bearer", value].join(" ")
      );
      expect(init?.redirect).toBe("error");
      return Response.json({ description: value });
    }) as unknown as typeof fetch;
    expect(JSON.stringify(await run(ORG_A, fetchImpl))).not.toContain(value);
    expect((await run(ORG_B, fetchImpl)).ok).toBe(false);
    const failure = (async () => {
      throw new Error(value);
    }) as typeof fetch;
    expect(JSON.stringify(await run(ORG_A, failure))).not.toContain(value);
  });
});
