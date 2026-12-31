import { randomUUID } from "node:crypto";
import postgres from "postgres";
import type { ExpectStatic } from "vitest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { taskUsageFixture } from "../helpers/task-usage-fixture";

// Real HTTP handlers, tenant transactions, admission SQL and terminal writes.
// Only authenticated identity, entitlement lookup and external services are fixtures.
const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  policy: vi.fn(),
  generate: vi.fn(),
  entitlements: vi.fn(),
  billing: vi.fn(),
  conversation: vi.fn(),
  send: vi.fn(),
  beforeUsageReserve: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/policy/owner-registry", () => ({
  paidGenerationDecision: m.policy,
}));
vi.mock("@/lib/auth/platform-role", () => ({ requirePlatformRole: vi.fn() }));
vi.mock("@/lib/agents/auth", () => ({ resolveCaller: vi.fn() }));
vi.mock("@/lib/blog/store", () => ({ publishPost: vi.fn() }));
vi.mock("@/lib/agents/command-center", () => ({ createTask: vi.fn() }));
vi.mock("@/lib/agents/emergency", () => ({
  EMERGENCY_STOP: "EMERGENCY_STOP",
  EMERGENCY_RESUME: "EMERGENCY_RESUME",
  isEmergencyStopped: vi.fn(),
  recordEmergency: vi.fn(),
}));
vi.mock("@/lib/evolution/project", () => ({ ensureEvolutionProject: vi.fn() }));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: vi.fn(),
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: vi.fn(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlements,
}));
vi.mock("@/lib/db/queries", async (original) => {
  const actual = await original<typeof import("@/lib/db/queries")>();
  return {
    ...actual,
    getWorkspaceBilling: m.billing,
    reserveWorkspaceUsage: async (
      input: Parameters<typeof actual.reserveWorkspaceUsage>[0]
    ) => {
      await m.beforeUsageReserve(input);
      return actual.reserveWorkspaceUsage(input);
    },
  };
});
vi.mock("@/lib/media/gateway-image", async (original) => ({
  ...(await original<typeof import("@/lib/media/gateway-image")>()),
  generateStoredImage: m.generate,
}));
vi.mock("@/lib/base44/agent", async (original) => ({
  ...(await original<typeof import("@/lib/base44/agent")>()),
  isBase44AgentConfigured: () => true,
  createBase44Conversation: m.conversation,
  sendBase44Message: m.send,
}));

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);
const orgA = randomUUID();
const orgB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const database = `admission_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const blockedRole = `${database}_unscoped`;
const context = (organizationId = orgA, id = userA) => ({
  organizationId,
  role: "owner",
  user: { id, organizationId, type: "regular" },
});

interface ImageInput {
  organizationId: string;
  jobId: string;
  prompt: string;
  cartoon: boolean;
}
let root: postgres.Sql;
let observer: postgres.Sql;
let tenant: typeof import("@/lib/db/tenant-client");
let scope: typeof import("@/lib/db/tenant-context");
let nativePost: typeof import("@/app/api/agent/commands/route").POST;
let mediaPost: typeof import("@/app/api/media-engine/route").POST;
let base44Post: typeof import("@/app/api/base44/agent/route").POST;

const native = (prompt = "صورة مدينة تجريبية") =>
  nativePost(
    new Request("https://example.test/api/agent/commands", {
      method: "POST",
      body: JSON.stringify({
        command: `ارسم ${prompt}`,
        organizationId: orgB,
        userId: userB,
      }),
    })
  );
const media = (prompt = "A synthetic city") =>
  mediaPost(
    new Request("https://example.test/api/media-engine", {
      method: "POST",
      body: JSON.stringify({ actionType: "IMAGE", prompt }),
    })
  );
const base44 = () =>
  base44Post(
    new Request("https://example.test/api/base44/agent", {
      method: "POST",
      body: JSON.stringify({
        message: "A synthetic answer",
        organizationId: orgB,
      }),
    })
  );

async function imageIsCommitted(expect: ExpectStatic, input: ImageInput) {
  const rows =
    await observer`select id, "organizationId", status from "MediaJob" where id = ${input.jobId}`;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: input.jobId,
    organizationId: input.organizationId,
    status: "queued",
  });
  expect(scope.commanderActiveDb()).toBeNull();
  return `/api/files/${input.organizationId}/generated-media/${input.jobId}.png`;
}
async function sharedUnits() {
  return observer`select event from "UsageEvent" where "organizationId" = ${orgA} and event in ('chat_message', 'agent_run') order by event`;
}

// The existing Gate provides these two credentials for its disposable local
// server. This fixture creates its own database and refuses a remote endpoint.
describe.skipIf(!ready)(
  "provider admission is committed before external work",
  () => {
    beforeAll(async () => {
      const adminUrl = new URL(ADMIN as string);
      const runtimeUrl = new URL(RUNTIME as string);
      for (const url of [adminUrl, runtimeUrl]) {
        if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
          throw new Error(
            "admission proof requires a disposable localhost database"
          );
        }
      }
      const role = decodeURIComponent(runtimeUrl.username);
      if (!/^[a-z_][a-z0-9_]*$/i.test(role)) {
        throw new Error("invalid test role");
      }
      root = postgres(ADMIN as string, { max: 1, onnotice: () => undefined });
      await root.unsafe(
        `CREATE ROLE ${blockedRole} NOLOGIN NOSUPERUSER NOBYPASSRLS`
      );
      await root.unsafe(`CREATE DATABASE ${database}`);
      adminUrl.pathname = `/${database}`;
      runtimeUrl.pathname = `/${database}`;
      observer = postgres(adminUrl.toString(), {
        max: 1,
        onnotice: () => undefined,
      });
      await observer.unsafe(`
      CREATE TABLE "Organization" (id uuid PRIMARY KEY);
      CREATE TABLE "User" (id uuid PRIMARY KEY);
      CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY ("organizationId", "userId"));
      CREATE TABLE "MediaJob" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" uuid NOT NULL REFERENCES "Organization",
        "actionType" varchar(16) NOT NULL, prompt text NOT NULL, status varchar NOT NULL DEFAULT 'queued',
        "assetUrl" text, error text, "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "UsageEvent" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" uuid NOT NULL REFERENCES "Organization",
        "userId" uuid NOT NULL REFERENCES "User", event varchar(64) NOT NULL, quantity integer NOT NULL DEFAULT 1,
        "createdAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "AgentMessage" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" uuid NOT NULL REFERENCES "Organization",
        "userId" uuid NOT NULL, "conversationKey" varchar(128) NOT NULL, role varchar(16) NOT NULL, content text NOT NULL,
        "createdAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "Base44AgentSession" (
        "userId" uuid PRIMARY KEY REFERENCES "User", "organizationId" uuid NOT NULL REFERENCES "Organization",
        "conversationId" text NOT NULL, turns integer NOT NULL DEFAULT 0, credits integer NOT NULL DEFAULT 0,
        "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE FUNCTION fixture_authorized_org() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
        SELECT "organizationId" FROM "OrganizationMember"
        WHERE "organizationId" = nullif(current_setting('app.organization_id', true), '')::uuid
          AND "userId" = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      REVOKE ALL ON FUNCTION fixture_authorized_org() FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO "${role}";
      GRANT EXECUTE ON FUNCTION fixture_authorized_org() TO "${role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON "MediaJob", "UsageEvent", "AgentMessage", "Base44AgentSession" TO "${role}";
      ${taskUsageFixture(role)}
      CREATE FUNCTION reject_fixture_settlement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.prompt LIKE '%rollback-settlement%' THEN RAISE EXCEPTION 'synthetic settlement rollback'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fixture_settlement BEFORE UPDATE ON "MediaJob" FOR EACH ROW EXECUTE FUNCTION reject_fixture_settlement();
    `);
      for (const table of [
        "MediaJob",
        "UsageEvent",
        "AgentMessage",
        "Base44AgentSession",
      ]) {
        const condition =
          `"organizationId" = fixture_authorized_org()` +
          (table === "MediaJob"
            ? ""
            : ` AND "userId" = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid`);
        await observer.unsafe(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
        CREATE POLICY fixture_tenant ON "${table}" FOR ALL TO "${role}" USING (${condition}) WITH CHECK (${condition});`);
      }
      await observer`insert into "Organization" (id) values (${orgA}), (${orgB})`;
      await observer`insert into "User" (id) values (${userA}), (${userB})`;
      await observer`insert into "OrganizationMember" values (${orgA}, ${userA}), (${orgB}, ${userB})`;
      // The ordinary shared connection cannot log in. An escaped app query thus
      // fails instead of succeeding through the fixture's administrator.
      const primaryUrl = new URL(adminUrl.toString());
      primaryUrl.username = blockedRole;
      primaryUrl.password = "";
      vi.stubEnv("DATABASE_URL", primaryUrl.toString());
      vi.stubEnv("POSTGRES_URL", "");
      vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl.toString());
      vi.stubEnv("TENANT_RLS_ENABLED", "on");
      vi.stubEnv("VERCEL_ENV", "development");
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("NEXT_PHASE", "");
      vi.stubEnv("MEDIA_ENGINE_PROVIDER", "ai-gateway");
      vi.stubEnv("PAID_GENERATION_ENABLED", "true");
      vi.stubEnv("BLOB_READ_WRITE_TOKEN", "synthetic-no-provider-token");
      vi.stubEnv("BASE44_AGENT_ALLOW_ALL", "false");
      tenant = await import("@/lib/db/tenant-client");
      scope = await import("@/lib/db/tenant-context");
      nativePost = (await import("@/app/api/agent/commands/route")).POST;
      mediaPost = (await import("@/app/api/media-engine/route")).POST;
      base44Post = (await import("@/app/api/base44/agent/route")).POST;
    }, 30_000);

    beforeEach(async ({ expect }) => {
      vi.resetAllMocks();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      m.workspace.mockResolvedValue(context());
      m.policy.mockReturnValue("approved");
      m.entitlements.mockResolvedValue({
        plan: "pro",
        messagesLimit: 10,
        agentRunsRemaining: 10,
      });
      m.billing.mockResolvedValue({ usage: { messages: 1, agentRuns: 1 } });
      m.generate.mockImplementation((input: ImageInput) =>
        imageIsCommitted(expect, input)
      );
      m.conversation.mockImplementation(async () => {
        expect(await sharedUnits()).toEqual([
          { event: "agent_run" },
          { event: "chat_message" },
        ]);
        expect(scope.commanderActiveDb()).toBeNull();
        return "fixture-conversation";
      });
      m.send.mockImplementation(async () => {
        expect(await sharedUnits()).toHaveLength(2);
        expect(scope.commanderActiveDb()).toBeNull();
        const sessions =
          await observer`select "conversationId" from "Base44AgentSession" where "userId" = ${userA}`;
        expect(sessions).toEqual([{ conversationId: "fixture-conversation" }]);
        return {
          content: "A synthetic response",
          usage: { creditsCharged: 0.25 },
        };
      });
      await observer.unsafe(
        'DELETE FROM "MediaJob"; DELETE FROM "UsageEvent"; DELETE FROM "AgentMessage"; DELETE FROM "Base44AgentSession";'
      );
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      await tenant?.closeTenantClient();
      // The primary fixture role is NOLOGIN, so no shared app connection can exist.
      await observer?.end();
      if (root) {
        await root.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await root.unsafe(`DROP ROLE IF EXISTS ${blockedRole}`);
      }
      await root?.end();
      vi.unstubAllEnvs();
    });

    it.each(["native", "media"] as const)(
      "%s commits reservation and releases the admission lock before provider submission",
      async (entry) => {
        m.generate.mockImplementation(async (input: ImageInput) => {
          const url = await imageIsCommitted(expect, input);
          const [lock] =
            await observer`select pg_try_advisory_xact_lock(hashtext(${`gateway-image:${input.organizationId}`})) as available`;
          expect(lock.available).toBe(true);
          return url;
        });
        const response = await (entry === "native" ? native() : media());
        expect(response.status).toBe(200);
        expect(m.generate).toHaveBeenCalledTimes(1);
        const jobs =
          await observer`select "organizationId", status from "MediaJob"`;
        expect(jobs).toEqual([{ organizationId: orgA, status: "succeeded" }]);
      }
    );

    it.each(["native", "media"] as const)(
      "%s retains the counted attempt when later settlement transactions roll back",
      async (entry) => {
        const response = await (entry === "native"
          ? native("صورة rollback-settlement")
          : media("rollback-settlement"));
        expect(response.status).toBe(502);
        expect(m.generate).toHaveBeenCalledTimes(1);
        const jobs = await observer`select status from "MediaJob"`;
        expect(jobs).toEqual([{ status: "queued" }]);
        expect(JSON.stringify(await response.json())).not.toContain(
          "synthetic settlement rollback"
        );
      }
    );

    it("handled provider interruption keeps three failed attempts and refuses a fourth across both image entry paths", async () => {
      m.generate.mockImplementation(async (input: ImageInput) => {
        await imageIsCommitted(expect, input);
        throw new Error("synthetic provider interruption");
      });
      expect((await native()).status).toBe(502);
      expect((await media()).status).toBe(502);
      expect((await native()).status).toBe(502);
      expect((await media()).status).toBe(429);
      expect(m.generate).toHaveBeenCalledTimes(3);
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "failed" },
        { status: "failed" },
        { status: "failed" },
      ]);
    });

    it("concurrent image requests can enter the provider together while the fourth is refused", async () => {
      let release!: () => void;
      const providerGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let allEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        allEntered = resolve;
      });
      let count = 0;
      m.generate.mockImplementation(async (input: ImageInput) => {
        const url = await imageIsCommitted(expect, input);
        count++;
        if (count === 3) {
          allEntered();
        }
        await providerGate;
        return url;
      });
      const requests = Promise.all([native(), media(), native(), media()]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          entered,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    "provider work still holds the admission transaction"
                  )
                ),
              3000
            );
          }),
        ]);
        expect(await observer`select id from "MediaJob"`).toHaveLength(3);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        release();
      }
      expect(
        (await requests).map((response) => response.status).sort()
      ).toEqual([200, 200, 200, 429]);
    });

    it("authenticated actor and workspace cannot be replaced by request fields or a nonmember context", async () => {
      expect((await native()).status).toBe(200);
      m.workspace.mockResolvedValue(context(orgB, userA));
      expect((await native()).status).toBe(502);
      expect(m.generate).toHaveBeenCalledTimes(1);
      expect(
        await observer`select id from "MediaJob" where "organizationId" = ${orgB}`
      ).toHaveLength(0);
    });

    it("refuses to begin a provider phase inside an ambient tenant transaction", async () => {
      await tenant.runInTenantTransaction(
        { organizationId: orgA, userId: userA },
        async () => {
          const response = await native();
          expect(response.status).toBe(502);
        }
      );
      expect(m.generate).not.toHaveBeenCalled();
      expect(await observer`select id from "MediaJob"`).toHaveLength(0);
    });

    it("Base44 commits both shared units before conversation creation and sending the message", async () => {
      const response = await base44();
      expect(response.status).toBe(200);
      expect(m.conversation).toHaveBeenCalledTimes(1);
      expect(m.send).toHaveBeenCalledTimes(1);
      expect(await sharedUnits()).toEqual([
        { event: "agent_run" },
        { event: "chat_message" },
      ]);
      expect(
        await observer`select turns, credits from "Base44AgentSession"`
      ).toEqual([{ turns: 1, credits: 25 }]);
    });

    it("Base44 rolls back both counters if admission is interrupted before the second reservation", async () => {
      let visibleBeforeSecond = -1;
      m.beforeUsageReserve.mockImplementation(
        async (input: { event: string }) => {
          if (input.event !== "agent_run") {
            return;
          }
          visibleBeforeSecond = (await sharedUnits()).length;
          throw new Error("synthetic interruption between counters");
        }
      );
      expect((await base44()).status).toBe(502);
      expect(visibleBeforeSecond).toBe(0);
      expect(await sharedUnits()).toHaveLength(0);
      expect(m.conversation).not.toHaveBeenCalled();
      expect(m.send).not.toHaveBeenCalled();
    });

    it("Base44 voids both committed reservations after a provider failure", async () => {
      m.send.mockImplementation(async () => {
        expect(await sharedUnits()).toHaveLength(2);
        expect(scope.commanderActiveDb()).toBeNull();
        throw new Error("synthetic Base44 interruption");
      });
      const response = await base44();
      expect(response.status).toBe(502);
      expect(m.conversation).toHaveBeenCalledTimes(1);
      expect(m.send).toHaveBeenCalledTimes(1);
      expect(await sharedUnits()).toHaveLength(0);
    });
  }
);
