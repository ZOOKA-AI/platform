import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as upload } from "@/app/(chat)/api/files/upload/route";
import {
  DELETE as deleteUpload,
  PUT as editUpload,
  GET as readUpload,
} from "@/app/api/workspace/knowledge/[id]/route";
import { GET as listUploads } from "@/app/api/workspace/knowledge/route";
import { createSearchKnowledgeBase } from "@/lib/ai/tools/knowledge-base-search";

const fixture = vi.hoisted(() => ({
  execute: vi.fn(),
  workspace: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: fixture.workspace,
}));
vi.mock("@vercel/blob", () => ({ put: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({
  db: fixture,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (_caller: unknown, work: () => Promise<unknown>) => work(),
}));

const db = new PGlite();
const org = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const teammate = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const historyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const call = async (organizationId: string, query: string, limit = 5) => {
  const search = createSearchKnowledgeBase({ organizationId, userId: user });
  if (!search.execute) {
    throw new Error("missing knowledge search executor");
  }
  const result = await search.execute(
    { query, limit },
    { toolCallId: "qa", messages: [] }
  );
  if (!("results" in result)) {
    throw new Error("expected a completed tool result");
  }
  return result;
};

beforeAll(async () => {
  const adapter = drizzle(db);
  fixture.execute.mockImplementation(
    async (query) => (await adapter.execute(query)).rows
  );
  fixture.workspace.mockReturnValue({
    organizationId: org,
    user: { id: user },
  });
  await db.exec(`
    CREATE ROLE zooka_runtime NOSUPERUSER NOBYPASSRLS;
    CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY ("organizationId", "userId"));
    CREATE TABLE "Document" (id uuid, title text, content text, "text" text, "organizationId" uuid, "createdAt" timestamp, "userId" uuid);
    CREATE TABLE "ProjectDocument" (id uuid DEFAULT gen_random_uuid(), title text, body text, "organizationId" varchar);
  `);
  const migration = readFileSync(
    "lib/db/migrations/pending/0087_private_knowledge_uploads.sql",
    "utf8"
  );
  await db.exec(migration);
  await db.exec(migration);
  await db.query('INSERT INTO "OrganizationMember" VALUES ($1,$2)', [
    org,
    teammate,
  ]);
  await db.query('INSERT INTO "OrganizationMember" VALUES ($1,$2)', [
    org,
    user,
  ]);
  await db.query(
    `INSERT INTO "Document" VALUES
    ($1, 'Guide.md', 'Superseded needle', 'text', $2, '2026-01-01', $3),
    ($1, 'Guide.md', 'Refund initiates reimbursement.', 'text', $2, '2026-03-01', $3),
    (gen_random_uuid(), 'Peer secret', 'Refund receipt', 'text', $2, '2026-03-01', $4)`,
    [historyId, org, user, teammate]
  );
  await db.query(
    `INSERT INTO "ProjectDocument" (title, body, "organizationId") VALUES
    ('Returns', 'Refund triggers reimbursement.', $1),
    ('Payments', 'Reimbursement takes three days.', $1),
    ('الضمان', 'مدة الضمان خمسة أعوام.', $1),
    ('Private', 'Refund details of another workspace.', $2)`,
    [org, other]
  );
}, 60_000);
afterAll(() => db.close());

describe("workspace knowledge retrieval", () => {
  it("retrieves a related passage via corpus co-occurrence and cites current in-scope sources", async () => {
    const result = await call(org, "refund");
    expect(result.results.map((row) => row.title).sort()).toEqual([
      "Guide.md",
      "Payments",
      "Returns",
    ]);
    const indirect = result.results.find((row) => row.title === "Payments");
    expect(indirect?.excerpt).toContain("three days");
    expect(indirect?.excerpt.toLowerCase()).not.toContain("refund");
    expect(indirect?.similarity).toBeGreaterThan(0);
    expect(indirect?.similarity).toBeLessThan(result.results[0].similarity);
    expect(result.method).toBe("workspace_term_context_cosine");
    expect(result.results.find((row) => row.title === "Guide.md")?.url).toBe(
      `/api/document?id=${historyId}`
    );
    expect(result.results[0].title).not.toBe("Payments");
    expect((await call(org, "refund", 1)).results).toHaveLength(1);
  });
  it("excludes past document versions, foreign sources and a caller without membership", async () => {
    expect((await call(org, "superseded")).results).toEqual([]);
    expect((await call(org, "another workspace")).results).toEqual([]);
    expect((await call(other, "refund")).results).toEqual([]);
  });
  it("retrieves an uploaded file through the normal upload and tool entry points", async () => {
    const data = new FormData();
    data.set(
      "file",
      new File(["عقد الصيانة مدته سنتان."], "عقد.md", { type: "text/markdown" })
    );
    const response = await upload(
      new Request("http://localhost/api/files/upload", {
        method: "POST",
        body: data,
      })
    );
    expect(response.status).toBe(200);
    const saved = await response.json();
    const found = await call(org, "الصيانة");
    expect(found.results[0]).toMatchObject({
      documentId: saved.documentId,
      url: saved.url,
      title: "عقد.md",
    });
    expect((await call(other, "الصيانة")).results).toEqual([]);
  });
  it("enforces owner-only list, view, edit and delete with two members of one workspace", async () => {
    const data = new FormData();
    data.set("file", new File(["confidential contract memo"], "contract.md"));
    const creation = await upload(
      new Request("http://localhost/api/files/upload", {
        method: "POST",
        body: data,
      })
    );
    const { documentId: id, url } = await creation.json();
    expect(url).toBe(`/api/workspace/knowledge/${id}`);
    const params = { params: Promise.resolve({ id }) };
    const request = (method: string) =>
      new Request(`http://localhost${url}`, {
        method,
        ...(method === "PUT"
          ? { headers: { "content-type": "text/plain" }, body: "updated memo" }
          : {}),
      });
    fixture.workspace.mockReturnValue({
      organizationId: org,
      user: { id: teammate },
    });
    try {
      expect(
        (
          await (
            await listUploads(
              new Request("http://localhost/api/workspace/knowledge")
            )
          ).json()
        ).uploads
      ).toEqual([]);
      expect((await readUpload(request("GET"), params)).status).toBe(404);
      expect((await editUpload(request("PUT"), params)).status).toBe(404);
      expect((await deleteUpload(request("DELETE"), params)).status).toBe(404);
    } finally {
      fixture.workspace.mockReturnValue({
        organizationId: org,
        user: { id: user },
      });
    }
    expect(
      (
        await (
          await listUploads(
            new Request("http://localhost/api/workspace/knowledge")
          )
        ).json()
      ).uploads.map((item: { id: string }) => item.id)
    ).toContain(id);
    const opened = await readUpload(request("GET"), params);
    expect(opened.headers.get("cache-control")).toContain("no-store");
    expect(await opened.text()).toBe("confidential contract memo");
    expect((await editUpload(request("PUT"), params)).status).toBe(204);
    expect(await (await readUpload(request("GET"), params)).text()).toBe(
      "updated memo"
    );
    const legacy = await db.query(
      'SELECT content FROM "Document" WHERE id = $1',
      [id]
    );
    expect(legacy.rows).toEqual([]);
    await db.exec("SET ROLE zooka_runtime");
    try {
      const identity = (uid: string) =>
        db.query(
          `select set_config('app.organization_id',$1,false),
        set_config('app.user_id',$2,false), set_config('request.jwt.claim.sub',$2,false)`,
          [org, uid]
        );
      await identity(teammate);
      expect(
        (
          await db.query(
            'SELECT id FROM "WorkspaceKnowledgeUpload" WHERE id=$1',
            [id]
          )
        ).rows
      ).toEqual([]);
      expect(
        (
          await db.query(
            'UPDATE "WorkspaceKnowledgeUpload" SET content=$1 WHERE id=$2 RETURNING id',
            ["blocked", id]
          )
        ).rows
      ).toEqual([]);
      expect(
        (
          await db.query(
            'DELETE FROM "WorkspaceKnowledgeUpload" WHERE id=$1 RETURNING id',
            [id]
          )
        ).rows
      ).toEqual([]);
      await identity(user);
      expect(
        (
          await db.query(
            'SELECT content FROM "WorkspaceKnowledgeUpload" WHERE id=$1',
            [id]
          )
        ).rows
      ).toEqual([{ content: "updated memo" }]);
    } finally {
      await db.exec("RESET ROLE");
    }
    expect((await deleteUpload(request("DELETE"), params)).status).toBe(204);
    expect((await readUpload(request("GET"), params)).status).toBe(404);
  });
  it("pages through all personal upload metadata without leaking foreign cursor existence", async () => {
    await db.query(
      `INSERT INTO "WorkspaceKnowledgeUpload" (id, "organizationId", "userId", title, "contentType", content)
      SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'Page fixture', 'text/plain', 'Synthetic' FROM generate_series(1,101)`,
      [org, user]
    );
    const fetchPage = async (query: string) =>
      (
        await listUploads(
          new Request(`http://localhost/api/workspace/knowledge${query}`)
        )
      ).json();
    const first = await fetchPage("");
    expect(first.uploads.length).toBe(100);
    const second = await fetchPage(`?before=${first.nextCursor}`);
    expect(second.uploads.length).toBeGreaterThan(0);
    expect(second.nextCursor).toBeNull();
    expect(second.uploads[0]).not.toHaveProperty("content");
    fixture.workspace.mockReturnValue({
      organizationId: org,
      user: { id: teammate },
    });
    try {
      expect((await fetchPage(`?before=${first.nextCursor}`)).uploads).toEqual(
        []
      );
    } finally {
      fixture.workspace.mockReturnValue({
        organizationId: org,
        user: { id: user },
      });
    }
  });
  it("redacts recognized provider credentials in titles and passages before returning model output", async () => {
    const marker = `ghp_${"x".repeat(38)}`;
    await db.query(
      'INSERT INTO "ProjectDocument" (title, body, "organizationId") VALUES ($1,$2,$3)',
      [marker, `Operating handbook. credential ${marker}.`, org]
    );
    const results = await call(org, "handbook");
    expect(results.results[0]).toMatchObject({ title: "[redacted]" });
    expect(results.results[0].excerpt).toContain("[redacted]");
    expect(JSON.stringify(results)).not.toContain(marker);
  });
  it("fails closed when the tenant database is unavailable", async () => {
    fixture.execute.mockRejectedValueOnce(new Error("private diagnostic"));
    expect(await call(org, "refund")).toEqual({
      method: "workspace_term_context_cosine",
      error: "knowledge_search_unavailable",
      results: [],
    });
  });
  it("supports matching Arabic, empty results, and forbids caller-supplied tenant ids", async () => {
    expect((await call(org, "الضمان")).results[0]).toMatchObject({
      title: "الضمان",
      source: "project_document",
    });
    expect((await call(org, "???")).results).toEqual([]);
    const search = createSearchKnowledgeBase({
      organizationId: org,
      userId: user,
    });
    const schema = search.inputSchema;
    if (!("safeParse" in schema)) {
      throw new Error("expected a Zod schema");
    }
    expect(
      schema.safeParse({ query: "refund", organizationId: other }).success
    ).toBe(false);
  });
});
