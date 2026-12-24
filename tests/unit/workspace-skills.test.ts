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
vi.mock("@/lib/agents/auth", () => ({
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => state.caller,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

vi.mock("@/lib/db/tenant-client", () => ({
  runAfterResponseInTenant: async (
    _context: unknown,
    work: () => Promise<unknown>
  ) => work(),
}));

import { POST as skillPacksPOST } from "@/app/api/workspace/skill-packs/[pack]/route";
import {
  DELETE as itemDELETE,
  GET as itemGET,
  PATCH as itemPATCH,
} from "@/app/api/workspace/skills/[name]/route";
import {
  GET as collectionGET,
  POST as collectionPOST,
} from "@/app/api/workspace/skills/route";
import { loadSkill } from "@/lib/agents/worker-tools/load-skill";
import {
  createLoadSkill,
  workspaceSkillsPrompt,
} from "@/lib/ai/tools/load-skill";
import {
  createWorkspaceSkill as storeCreateWorkspaceSkill,
  deleteWorkspaceSkill as storeDeleteWorkspaceSkill,
  getWorkspaceSkillByName as storeGetWorkspaceSkillByName,
  listWorkspaceSkills as storeListWorkspaceSkills,
  updateWorkspaceSkill as storeUpdateWorkspaceSkill,
} from "@/lib/db/skills";
import {
  SKILL_PACKS,
  skillPackDrafts,
} from "@/lib/skills/workspace-skill-packs";
import { createSkillBody } from "@/lib/workspace/skills/validation";

const migration = readFileSync(
  "lib/db/migrations/0028_workspace_skills.sql",
  "utf8"
);
const grants = readFileSync(
  "lib/db/migrations/pending/0068_workspace_skills_grants.sql",
  "utf8"
);
let pg: PGlite;

function request(method: string, body?: unknown) {
  return new Request("http://localhost/api/workspace/skills", {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        }),
  });
}
const context = (name: string) => ({ params: Promise.resolve({ name }) });
const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "10000000-0000-4000-8000-000000000002";
const USER = "20000000-0000-4000-8000-000000000001";
const owner = (organizationId: string, role = "owner") => ({
  user: { id: USER, organizationId },
  organizationId,
  role,
});
const valid = {
  name: "research",
  description: "Research",
  instructions: "Find sources.",
};

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("CREATE ROLE zooka_runtime");
  await pg.exec(`CREATE TABLE "Organization" (id uuid PRIMARY KEY); CREATE TABLE "User" (id uuid PRIMARY KEY);
    INSERT INTO "Organization" VALUES ('${ORG_A}'), ('${ORG_B}'); INSERT INTO "User" VALUES ('${USER}')`);
  await pg.exec(migration);
  state.db = drizzle(pg);
});
beforeEach(async () => {
  await pg.exec(`RESET ROLE; DELETE FROM "WorkspaceSkill"`);
  state.caller = owner(ORG_A);
});
afterAll(async () => {
  await pg.close();
});

describe("workspace skills", () => {
  test("store scopes every operation, with unique names per workspace", async () => {
    expect(
      await storeCreateWorkspaceSkill({
        organizationId: ORG_A,
        createdBy: USER,
        ...valid,
      })
    ).not.toBeNull();
    expect(
      await storeCreateWorkspaceSkill({
        organizationId: ORG_A,
        createdBy: USER,
        ...valid,
      })
    ).toBeNull();
    expect(
      await storeCreateWorkspaceSkill({
        organizationId: ORG_B,
        createdBy: USER,
        ...valid,
      })
    ).not.toBeNull();
    expect(
      await storeCreateWorkspaceSkill({
        organizationId: ORG_A,
        createdBy: USER,
        ...valid,
        name: "private",
      })
    ).not.toBeNull();
    expect((await storeListWorkspaceSkills(ORG_B)).map((s) => s.name)).toEqual([
      "research",
    ]);
    expect(await storeGetWorkspaceSkillByName(ORG_B, "private")).toBeNull();
    expect(
      await storeUpdateWorkspaceSkill(ORG_B, "private", { enabled: false })
    ).toBeNull();
    expect(await storeDeleteWorkspaceSkill(ORG_B, "private")).toBe(false);
    expect(
      (await storeGetWorkspaceSkillByName(ORG_A, "private"))?.enabled
    ).toBe(true);
  });

  test("runtime role is granted DML but RLS blocks cross-workspace access", async () => {
    await storeCreateWorkspaceSkill({
      organizationId: ORG_A,
      createdBy: USER,
      ...valid,
    });
    await storeCreateWorkspaceSkill({
      organizationId: ORG_B,
      createdBy: USER,
      ...valid,
      name: "other",
    });
    await pg.exec(`REVOKE ALL ON "WorkspaceSkill" FROM zooka_runtime`);
    await pg.exec(grants);
    await pg.exec(
      `SET ROLE zooka_runtime; SELECT set_config('app.organization_id', '${ORG_A}', false)`
    );
    expect((await storeListWorkspaceSkills(ORG_A)).map((s) => s.name)).toEqual([
      "research",
    ]);
    expect(await storeListWorkspaceSkills(ORG_B)).toEqual([]);
    expect(
      await storeUpdateWorkspaceSkill(ORG_B, "other", { enabled: false })
    ).toBeNull();
    await expect(
      storeCreateWorkspaceSkill({
        organizationId: ORG_B,
        createdBy: USER,
        ...valid,
        name: "blocked",
      })
    ).rejects.toThrow();
    expect(
      await storeCreateWorkspaceSkill({
        organizationId: ORG_A,
        createdBy: USER,
        ...valid,
        name: "allowed",
      })
    ).not.toBeNull();
  });

  test("membership policy works when 0062 runs before or after the Drizzle migration", async () => {
    for (const helperFirst of [true, false]) {
      const instance = new PGlite();
      try {
        await instance.exec(`CREATE ROLE zooka_runtime;
          CREATE TABLE "Organization" (id uuid PRIMARY KEY);
          CREATE TABLE "User" (id uuid PRIMARY KEY);
          CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid);
          INSERT INTO "Organization" VALUES ('${ORG_A}'), ('${ORG_B}');
          INSERT INTO "User" VALUES ('${USER}');
          INSERT INTO "OrganizationMember" VALUES ('${ORG_A}', '${USER}')`);
        const membership = readFileSync(
          "lib/db/migrations/pending/0062_policy_subject_membership.sql",
          "utf8"
        );
        if (helperFirst) {
          await instance.exec(membership);
        }
        await instance.exec(migration);
        if (!helperFirst) {
          await instance.exec(membership);
        }
        await instance.exec(migration);
        await instance.exec(`INSERT INTO "WorkspaceSkill" ("organizationId", "name", "description", "instructions")
          VALUES ('${ORG_A}', 'a', 'a', 'a'), ('${ORG_B}', 'b', 'b', 'b');
          SET ROLE zooka_runtime;
          SELECT set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
          SELECT set_config('app.organization_id', '${ORG_B}', false)`);
        expect(
          (await instance.query(`SELECT * FROM "WorkspaceSkill"`)).rows
        ).toHaveLength(0);
        await instance.exec(
          `SELECT set_config('app.organization_id', '${ORG_A}', false)`
        );
        expect(
          (await instance.query(`SELECT * FROM "WorkspaceSkill"`)).rows
        ).toHaveLength(1);
      } finally {
        await instance.close();
      }
    }
  });

  test("routes enforce authorization, strict validation, and isolation", async () => {
    state.caller = null;
    expect((await collectionGET(request("GET"))).status).toBe(401);
    state.caller = owner(ORG_A, "member");
    expect((await collectionPOST(request("POST", valid))).status).toBe(403);
    state.caller = owner(ORG_A);
    for (const body of [
      { ...valid, name: "../bad" },
      { ...valid, name: "Upper" },
      { ...valid, name: "bad--slug" },
      { ...valid, name: "bad_" },
      { ...valid, description: " " },
      { ...valid, instructions: "x".repeat(16_001) },
      { ...valid, organizationId: ORG_B },
      { ...valid, enabled: "true" },
    ]) {
      expect((await collectionPOST(request("POST", body))).status).toBe(400);
    }
    expect((await collectionPOST(request("POST", valid))).status).toBe(201);
    expect((await collectionPOST(request("POST", valid))).status).toBe(409);
    expect(
      (await collectionPOST(request("POST", { ...valid, name: "other" })))
        .status
    ).toBe(201);
    expect(
      (
        await itemPATCH(
          request("PATCH", { name: "other" }),
          context("research")
        )
      ).status
    ).toBe(409);
    expect(
      (await itemPATCH(request("PATCH", { name: "renamed" }), context("other")))
        .status
    ).toBe(200);
    expect((await itemGET(request("GET"), context("renamed"))).status).toBe(
      200
    );
    expect(
      (await itemPATCH(request("PATCH", {}), context("research"))).status
    ).toBe(400);
    expect(
      (
        await itemPATCH(
          request("PATCH", { enabled: false }),
          context("research")
        )
      ).status
    ).toBe(200);
    expect((await itemGET(request("GET"), context("../bad"))).status).toBe(400);
    state.caller = owner(ORG_A, "member");
    expect((await collectionGET(request("GET"))).status).toBe(200);
    expect((await itemGET(request("GET"), context("research"))).status).toBe(
      200
    );
    expect(
      (
        await itemPATCH(
          request("PATCH", { enabled: true }),
          context("research")
        )
      ).status
    ).toBe(403);
    expect(
      (await itemDELETE(request("DELETE"), context("research"))).status
    ).toBe(403);
    state.caller = owner(ORG_B, "member");
    expect(await (await collectionGET(request("GET"))).json()).toEqual({
      skills: [],
      count: 0,
    });
    expect((await itemGET(request("GET"), context("research"))).status).toBe(
      404
    );
    expect(
      (
        await itemPATCH(
          request("PATCH", { enabled: true }),
          context("research")
        )
      ).status
    ).toBe(403);
    expect(
      (await itemDELETE(request("DELETE"), context("research"))).status
    ).toBe(403);
    state.caller = owner(ORG_B);
    expect(await (await collectionGET(request("GET"))).json()).toEqual({
      skills: [],
      count: 0,
    });
    expect((await itemGET(request("GET"), context("research"))).status).toBe(
      404
    );
    expect(
      (
        await itemPATCH(
          request("PATCH", { enabled: true }),
          context("research")
        )
      ).status
    ).toBe(404);
    expect(
      (await itemDELETE(request("DELETE"), context("research"))).status
    ).toBe(404);
    state.caller = owner(ORG_A);
    expect(
      (await itemDELETE(request("DELETE"), context("research"))).status
    ).toBe(200);
  });

  test("imports both versioned packs as disabled drafts, keeps existing skills, and scopes to the caller", async () => {
    const global = { params: Promise.resolve({ pack: "global-master" }) };
    const advanced = {
      params: Promise.resolve({ pack: "advanced-intelligence" }),
    };
    const drafts = Object.values(SKILL_PACKS).flatMap(skillPackDrafts);
    expect(drafts).toHaveLength(78);
    expect(new Set(drafts.map(({ name }) => name)).size).toBe(drafts.length);
    expect(
      drafts.every((draft) => createSkillBody.safeParse(draft).success)
    ).toBe(true);

    state.caller = null;
    expect(
      (await skillPacksPOST(request("POST", { version: "1.0.0" }), global))
        .status
    ).toBe(401);
    state.caller = owner(ORG_A, "member");
    expect(
      (await skillPacksPOST(request("POST", { version: "1.0.0" }), global))
        .status
    ).toBe(403);
    state.caller = owner(ORG_A, "admin");
    expect((await skillPacksPOST(request("POST"), global)).status).toBe(415);
    expect(
      (await skillPacksPOST(request("POST", { version: "2.0.0" }), global))
        .status
    ).toBe(409);
    expect(
      (
        await skillPacksPOST(
          request("POST", { version: "1.0.0", organizationId: ORG_B }),
          global
        )
      ).status
    ).toBe(400);
    expect(
      (
        await skillPacksPOST(request("POST", { version: "1.0.0" }), {
          params: Promise.resolve({ pack: "constructor" }),
        })
      ).status
    ).toBe(404);

    const existing = {
      ...valid,
      name: "global-research",
      instructions: "Existing research guidance",
    };
    await storeCreateWorkspaceSkill({
      ...existing,
      organizationId: ORG_A,
      createdBy: USER,
    });
    const first = await skillPacksPOST(
      request("POST", { version: "1.0.0" }),
      global
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      version: "1.0.0",
      skipped: [existing.name],
    });
    const [a, b] = await Promise.all([
      skillPacksPOST(request("POST", { version: "2.0.0" }), advanced),
      skillPacksPOST(request("POST", { version: "2.0.0" }), advanced),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const results = await Promise.all([a.json(), b.json()]);
    expect(
      results.map(({ imported }) => imported.length).sort((x, y) => x - y)
    ).toEqual([0, 31]);
    const installed = await storeListWorkspaceSkills(ORG_A);
    expect(installed).toHaveLength(78);
    expect(installed.filter(({ enabled }) => enabled)).toEqual([
      expect.objectContaining(existing),
    ]);
    expect(await storeListWorkspaceSkills(ORG_B)).toEqual([]);
    expect(await workspaceSkillsPrompt(ORG_A)).not.toContain(
      "deep-intent-understanding"
    );

    const selection = {
      names: ["deep-intent-understanding", "arabic-excellence"],
    };
    const options = { toolCallId: "pack-import-check", messages: [] };
    const chat = createLoadSkill(ORG_A, USER);
    expect(await chat.execute?.(selection, options)).toEqual({
      error: "skill_not_found",
    });
    for (const name of selection.names) {
      await itemPATCH(request("PATCH", { enabled: true }), context(name));
    }
    const outcome = await chat.execute?.(selection, options);
    expect(outcome).toMatchObject({
      skills: [
        {
          name: "deep-intent-understanding",
          instructions: expect.stringContaining("@2.0.0/"),
        },
        {
          name: "arabic-excellence",
          instructions: expect.stringContaining("@1.0.0/"),
        },
      ],
    });
    expect(
      await createLoadSkill(ORG_B, USER).execute?.(selection, options)
    ).toEqual({ error: "skill_not_found" });
    expect(
      await loadSkill.run({
        organizationId: ORG_A,
        taskId: "pack-check",
        agentId: "agent-check",
        payload: selection,
        signal: new AbortController().signal,
        fetchImpl: fetch,
      })
    ).toMatchObject({ ok: true, evidence: outcome });
  });

  test("reads return empty results while the manual table migration is pending", async () => {
    const instance = new PGlite();
    try {
      state.db = drizzle(instance);
      expect(await storeListWorkspaceSkills(ORG_A)).toEqual([]);
      expect(await storeGetWorkspaceSkillByName(ORG_A, "research")).toBeNull();
      expect(await (await collectionGET(request("GET"))).json()).toEqual({
        skills: [],
        count: 0,
      });
      expect((await itemGET(request("GET"), context("research"))).status).toBe(
        404
      );
    } finally {
      state.db = drizzle(pg);
      await instance.close();
    }
  });
});
