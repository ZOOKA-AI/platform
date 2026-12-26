import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

const f = vi.hoisted(() => ({
  execute: vi.fn(),
  mail: vi.fn(),
  phase: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => ({
  db: { execute: f.execute },
  adminDb: () => ({ execute: f.execute }),
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: f.phase }));
vi.mock("@/lib/email/send", () => ({
  sendMail: f.mail,
  renderShell: (_subject: string, body: string) => body,
}));

import {
  acceptInvitation,
  dispatchInvitation,
  reviewInvitation,
} from "@/lib/workspace/invitation-mail";

const database = new PGlite();
const dialect = new PgDialect();
const organizationId = randomUUID(),
  userId = randomUUID(),
  invitationId = randomUUID(),
  recipient = randomUUID();
const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
const request = {
  organizationId,
  userId,
  invitationId,
  role: "member",
  expiresAt,
  lang: "ar",
} as const;
beforeAll(async () => {
  await database.exec(`
 CREATE TABLE "Organization" (id uuid primary key,name text);
 CREATE TABLE "User" (id uuid primary key,email text,"emailVerifiedAt" timestamp);
 CREATE TABLE "OrganizationMember" ("organizationId" uuid,"userId" uuid,role text,PRIMARY KEY ("organizationId","userId"));
 CREATE TABLE "Invitation" (id uuid primary key,"organizationId" uuid,email text,role text,"expiresAt" timestamp,"acceptedAt" timestamp);
 CREATE TABLE "MailAudit" (id uuid primary key default gen_random_uuid(),"organizationId" uuid,"userId" uuid,action text,"targetId" uuid,metadata jsonb,"createdAt" timestamptz default now());
 `);
}, 60_000);
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("WORKSPACE_INVITATION_EMAIL_ENABLED", "true");
  vi.stubEnv("ZOOKA_MAIL_KEY", "test-only");
  vi.stubEnv("EMAIL_PUBLIC_BASE_URL", "https://zooka-ai.com");
  f.mail.mockResolvedValue(true);
  f.phase.mockImplementation(async (_actor, work) => await work());
  f.execute.mockImplementation(async (query: SQL) => {
    const built = dialect.sqlToQuery(query);
    return (await database.query(built.sql, built.params)).rows;
  });
  await database.exec(`
 TRUNCATE "Organization","User","OrganizationMember","Invitation","MailAudit";
 INSERT INTO "Organization" VALUES ('${organizationId}','Test workspace');
 INSERT INTO "OrganizationMember" VALUES ('${organizationId}','${userId}','owner');
 INSERT INTO "User" VALUES ('${recipient}','member@example.test',now());
 INSERT INTO "Invitation" VALUES ('${invitationId}','${organizationId}','member@example.test','member','${expiresAt}',null);
 `);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => await database.close());
async function receipt() {
  const rows = await database.query<{ id: string }>(
    'SELECT id FROM "MailAudit"'
  );
  return rows.rows[0].id;
}
it("keeps external delivery off on previews and when disabled", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await dispatchInvitation(request)).toBe("disabled");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("WORKSPACE_INVITATION_EMAIL_ENABLED", "");
  expect(await dispatchInvitation(request)).toBe("disabled");
  expect(f.execute).not.toHaveBeenCalled();
  expect(f.mail).not.toHaveBeenCalled();
});
it("requires the original workspace, an owner, and the role they viewed", async () => {
  for (const overrides of [
    { organizationId: randomUUID() },
    { userId: recipient },
    { role: "admin" as const },
    { expiresAt: new Date(0).toISOString() },
  ]) {
    expect(await dispatchInvitation({ ...request, ...overrides })).toBe(
      "unchanged"
    );
  }
  expect(f.mail).not.toHaveBeenCalled();
});
it("keeps a claim even on an ambiguous relay failure", async () => {
  f.mail.mockResolvedValue(false);
  expect(await dispatchInvitation(request)).toBe("unconfirmed");
  expect(await dispatchInvitation(request)).toBe("unchanged");
  expect(f.mail).toHaveBeenCalledTimes(1);
});
it("requires the invited verified identity and atomically consumes approval once", async () => {
  expect(await dispatchInvitation(request)).toBe("submitted");
  const id = await receipt();
  expect(f.mail.mock.calls[0][2]).toContain(`/workspace?invite=${id}`);
  expect(await reviewInvitation(userId, id)).toBeNull();
  expect(await acceptInvitation(userId, id)).toBe(false);
  await database.exec('UPDATE "User" SET "emailVerifiedAt"=null');
  expect(await acceptInvitation(recipient, id)).toBe(false);
  await database.exec('UPDATE "User" SET "emailVerifiedAt"=now()');
  expect(await reviewInvitation(recipient, id)).toEqual({
    name: "Test workspace",
    role: "member",
  });
  expect(await acceptInvitation(recipient, id)).toBe(true);
  expect(await acceptInvitation(recipient, id)).toBe(false);
  expect(
    (
      await database.query(
        "SELECT count(*)::int AS n FROM \"OrganizationMember\" WHERE role='member'"
      )
    ).rows
  ).toEqual([{ n: 1 }]);
});
it.each([
  "UPDATE \"OrganizationMember\" SET role='member'",
  "UPDATE \"Invitation\" SET role='admin'",
  'UPDATE "Invitation" SET "expiresAt"=now()',
])("invalidates changed approvals (%s)", async (change) => {
  await dispatchInvitation(request);
  const id = await receipt();
  await database.exec(change);
  expect(await acceptInvitation(recipient, id)).toBe(false);
});
