import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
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
import { clearStripeStateCache } from "@/lib/saas/subscription-state";
import { taskUsageFixture } from "../helpers/task-usage-fixture";
import { requireTestFixture, requireTestMethod } from "./require-test-fixture";

// Actual route/tool implementations, SQL, RLS and commits. All providers/storage
// and the authenticated session are synthetic; no external request is allowed.
const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  caller: vi.fn(),
  entitlements: vi.fn(),
  fetch: vi.fn(),
  image: vi.fn(),
  blob: vi.fn(),
  studio: vi.fn(),
  persist: vi.fn(),
  submit: vi.fn(),
  poll: vi.fn(),
  cancel: vi.fn(),
  stripe: vi.fn(),
  conversation: vi.fn(),
  send: vi.fn(),
  realEntitlements: false,
  stripeScopes: [] as unknown[],
  stripeOpenTransactions: [] as number[],
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/agents/auth", async (original) => ({
  ...(await original<typeof import("@/lib/agents/auth")>()),
  resolveCaller: m.caller,
}));
vi.mock("@/lib/saas/entitlements", async (original) => {
  const actual = await original<typeof import("@/lib/saas/entitlements")>();
  return {
    ...actual,
    getWorkspaceEntitlements: (
      ...args: Parameters<typeof actual.getWorkspaceEntitlements>
    ) =>
      m.realEntitlements
        ? actual.getWorkspaceEntitlements(...args)
        : m.entitlements(...args),
  };
});
vi.mock("@/lib/saas/stripe", () => ({
  getStripe: () => ({ subscriptions: { retrieve: m.stripe } }),
}));
vi.mock("@/lib/export", () => ({
  renderExport: async () => ({
    buffer: Buffer.from("synthetic document"),
    filename: "fixture.docx",
    contentType: "application/docx",
  }),
}));
vi.mock("@/lib/base44/agent", async (original) => ({
  ...(await original<typeof import("@/lib/base44/agent")>()),
  isBase44AgentConfigured: () => true,
  createBase44Conversation: m.conversation,
  sendBase44Message: m.send,
}));
vi.mock("@/lib/platform/emergency-stop", () => ({
  isPlatformStopped: async () => ({ stopped: false }),
}));
vi.mock("@/lib/growth/referrals", () => ({
  awardFirstTask: async () => undefined,
}));
vi.mock("@/lib/saas/quota", () => ({
  checkQuota: async () => ({ allowed: true }),
  recordUsage: vi.fn(),
}));
vi.mock("@/lib/ai/tools/web-search", () => ({ searchTavily: vi.fn() }));
vi.mock("@/lib/policy/owner-registry", () => ({
  paidGenerationDecision: () => "approved",
}));
vi.mock("@/lib/media/free-image", async (original) => ({
  ...(await original<typeof import("@/lib/media/free-image")>()),
  anyFreeImageProvider: () => true,
  generateFreeImage: m.image,
}));
vi.mock("@vercel/blob", () => ({ put: m.blob }));
vi.mock("@/lib/app-origin", () => ({
  requestOrigin: async () => "https://preview.example",
}));
vi.mock("@/lib/studio/engine-policy", () => ({
  selectEngine: () => ({ chosen: "fixture" }),
}));
vi.mock("@/lib/studio/providers", () => ({
  providerStatuses: async () => [{ provider: "fixture", ready: true }],
  providerRegistry: () => [
    {
      id: "fixture",
      kind: "free_api",
      generative: true,
      capabilities: ["image"],
      generate: m.studio,
    },
  ],
}));
vi.mock("@/lib/studio/storage", async (original) => ({
  ...(await original<typeof import("@/lib/studio/storage")>()),
  assertDurableStorageConfigured: () => undefined,
  persistBytes: m.persist,
}));
vi.mock("@/lib/media/video-provider", async (original) => ({
  ...(await original<typeof import("@/lib/media/video-provider")>()),
  videoProviderReadiness: () => ({ ready: true }),
  submitVideoJob: m.submit,
  pollVideoJob: m.poll,
  cancelVideoJob: m.cancel,
}));

const ADMIN = process.env.ZOOKA_TEST_PG_ADMIN;
const RUNTIME = process.env.ZOOKA_TEST_PG_RUNTIME;
const ready = Boolean(ADMIN && RUNTIME);
const orgA = randomUUID(),
  orgB = randomUUID(),
  userA = randomUUID(),
  userB = randomUUID();
const database = `streamphase_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const blockedRole = `${database}_unscoped`;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64"
);
const identity = (organizationId: string = orgA, userId: string = userA) => ({
  organizationId,
  userId,
});
const workspace = () => ({
  organizationId: orgA,
  user: { id: userA, organizationId: orgA },
  role: "owner",
});
const receipt = {
  requestId: "synthetic-request",
  statusUrl: "https://queue.fal.run/requests/synthetic/status",
  responseUrl: "https://queue.fal.run/requests/synthetic",
  cancelUrl: "https://queue.fal.run/requests/synthetic/cancel",
  queuePosition: 0,
};

let root: postgres.Sql, observer: postgres.Sql;
let tenant: typeof import("@/lib/db/tenant-client");
let scope: typeof import("@/lib/db/tenant-context");
let agentPost: typeof import("@/app/api/agent/route").POST;
let studioPost: typeof import("@/app/api/studio/generate/route").POST;
let base44Post: typeof import("@/app/api/base44/agent/route").POST;
let exports: typeof import("@/lib/ai/tools/export-document");
let images: typeof import("@/lib/ai/tools/generate-image");
let videos: typeof import("@/lib/ai/tools/generate-video");
let replay: typeof import("@/lib/db/agent-export-replay");
let createdAppRole = false;
let adminDatabaseUrl = "";

const agent = (message = "A synthetic request") =>
  agentPost(
    new Request("https://preview.example/api/agent", {
      method: "POST",
      body: JSON.stringify({ message, organizationId: orgB, userId: userB }),
    })
  );

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Reproduces the stream's inherited request context after actual COMMIT.
async function fromClosedRequest<T>(
  context: ReturnType<typeof identity>,
  work: () => Promise<T>
) {
  const resume = deferred();
  let result!: Promise<T>;
  await tenant.runInTenantTransaction(context, async () => {
    result = (async () => {
      await resume.promise;
      return work();
    })();
  });
  resume.resolve();
  return result;
}

async function committedJob(
  expect: ExpectStatic,
  actionType: string,
  organizationId: string = orgA
) {
  const rows =
    await observer`select id, status, "organizationId" from "MediaJob" where "organizationId" = ${organizationId} and "actionType" = ${actionType}`;
  expect(rows).toHaveLength(1);
  expect(scope.commanderActiveDb()).toBeNull();
  return rows[0];
}

describe.skipIf(!ready)(
  "streamed providers use committed authenticated DB phases",
  () => {
    beforeAll(async () => {
      const adminUrl = new URL(ADMIN as string),
        runtimeUrl = new URL(RUNTIME as string);
      for (const url of [adminUrl, runtimeUrl]) {
        if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
          throw new Error(
            "phase proof requires disposable localhost PostgreSQL"
          );
        }
      }
      if (decodeURIComponent(runtimeUrl.username) !== "zooka_runtime") {
        throw new Error(
          "fixture requires existing restricted zooka_runtime role"
        );
      }
      root = postgres(ADMIN as string, { max: 1, onnotice: () => undefined });
      const app =
        await root`select 1 from pg_roles where rolname = 'zooka_app'`;
      if (!app.length) {
        await root.unsafe(
          "CREATE ROLE zooka_app NOLOGIN NOSUPERUSER NOBYPASSRLS"
        );
        createdAppRole = true;
      }
      // The shared connection has only the old replay helper's narrowly scoped
      // grants. Other unscoped app queries cannot succeed through an administrator.
      const sharedPassword = randomUUID();
      await root.unsafe(
        `CREATE ROLE ${blockedRole} LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE zooka_app PASSWORD '${sharedPassword}'`
      );
      await root.unsafe(`CREATE DATABASE ${database}`);
      adminUrl.pathname = runtimeUrl.pathname = `/${database}`;
      adminDatabaseUrl = adminUrl.toString();
      observer = postgres(adminDatabaseUrl, {
        max: 2,
        onnotice: () => undefined,
      });
      await observer.unsafe(`
      CREATE TABLE "Organization" (id uuid PRIMARY KEY);
      CREATE TABLE "User" (id uuid PRIMARY KEY);
      CREATE TABLE "OrganizationMember" ("organizationId" uuid, "userId" uuid, PRIMARY KEY ("organizationId", "userId"));
      CREATE TABLE "Subscription" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" uuid NOT NULL UNIQUE REFERENCES "Organization",
        plan varchar NOT NULL DEFAULT 'free', status varchar NOT NULL DEFAULT 'active',
        "externalCustomerId" text, "externalSubscriptionId" text, "periodEnd" timestamp, "createdAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "MediaJob" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" uuid NOT NULL REFERENCES "Organization",
        "actionType" varchar(16) NOT NULL, prompt text NOT NULL, status varchar NOT NULL DEFAULT 'queued',
        "assetUrl" text, error text, "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now(),
        provider text, model text, "providerRef" text, "estimatedCostUsd" numeric, "costUsd" numeric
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
      CREATE TABLE "StudioAsset" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "organizationId" varchar(64) NOT NULL, "projectId" uuid,
        kind varchar(8) NOT NULL, source varchar(16) NOT NULL, "storagePath" text NOT NULL, "mimeType" varchar(64) NOT NULL,
        bytes integer NOT NULL, width integer, height integer, "durationSeconds" numeric, status varchar(16) DEFAULT 'ready',
        operation jsonb, "parentAssetId" uuid, label varchar(200), "createdBy" varchar(64),
        "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now()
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
      GRANT USAGE ON SCHEMA public TO zooka_runtime, zooka_app;
      GRANT EXECUTE ON FUNCTION fixture_authorized_org() TO zooka_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON "MediaJob", "UsageEvent", "AgentMessage", "StudioAsset", "Subscription", "Base44AgentSession" TO zooka_runtime;
      ${taskUsageFixture("zooka_runtime")}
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
        "StudioAsset",
        "Subscription",
        "Base44AgentSession",
      ]) {
        const owner =
          table === "StudioAsset"
            ? '"organizationId"::uuid'
            : '"organizationId"';
        const condition =
          `${owner} = fixture_authorized_org()` +
          (["UsageEvent", "AgentMessage", "Base44AgentSession"].includes(table)
            ? ` AND "userId" = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid`
            : "");
        await observer.unsafe(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
        CREATE POLICY fixture_tenant ON "${table}" FOR ALL TO zooka_runtime USING (${condition}) WITH CHECK (${condition});`);
      }
      await observer`insert into "Organization" (id) values (${orgA}), (${orgB})`;
      await observer`insert into "User" (id) values (${userA}), (${userB})`;
      await observer`insert into "OrganizationMember" values (${orgA}, ${userA}), (${orgB}, ${userB}), (${orgA}, ${userB})`;
      await observer.unsafe(
        readFileSync(
          "lib/db/migrations/pending/0079_agent_export_replay.sql",
          "utf8"
        )
      );
      const lifecycle = readFileSync(
        "lib/db/migrations/pending/0081_agent_export_replay_lifecycle_grants.sql",
        "utf8"
      );
      await observer.unsafe(lifecycle);
      await observer.unsafe(lifecycle);
      await observer.unsafe(`CREATE FUNCTION reject_fixture_replay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW."responseBody" LIKE '%rollback-finalization%' THEN RAISE EXCEPTION 'synthetic finalization rollback'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fixture_replay BEFORE UPDATE ON "AgentExportReplay" FOR EACH ROW EXECUTE FUNCTION reject_fixture_replay();`);
      const primaryUrl = new URL(adminUrl.toString());
      primaryUrl.username = blockedRole;
      primaryUrl.password = sharedPassword;
      vi.stubEnv("DATABASE_URL", primaryUrl.toString());
      vi.stubEnv("POSTGRES_URL", "");
      vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl.toString());
      vi.stubEnv("TENANT_RLS_ENABLED", "on");
      vi.stubEnv("VERCEL_ENV", "development");
      vi.stubEnv("VERCEL", "");
      vi.stubEnv("NEXT_PHASE", "");
      vi.stubEnv("AGENT_WEBHOOK_KEY", "synthetic-never-sent");
      vi.stubEnv("AGENT_WEBHOOK_KEY_PREVIEW", "synthetic-never-sent");
      vi.stubEnv("TAVILY_API_KEY", "");
      vi.stubEnv("PAID_GENERATION_ENABLED", "true");
      vi.stubEnv("BLOB_READ_WRITE_TOKEN", "synthetic-never-sent");
      vi.stubEnv("OWNER_TESTING_EMAILS", "");
      vi.stubEnv("LAUNCH_TESTING_PROGRAM", "");
      vi.stubEnv("BASE44_AGENT_ALLOW_ALL", "false");
      tenant = await import("@/lib/db/tenant-client");
      scope = await import("@/lib/db/tenant-context");
      agentPost = (await import("@/app/api/agent/route")).POST;
      studioPost = (await import("@/app/api/studio/generate/route")).POST;
      base44Post = (await import("@/app/api/base44/agent/route")).POST;
      exports = await import("@/lib/ai/tools/export-document");
      images = await import("@/lib/ai/tools/generate-image");
      videos = await import("@/lib/ai/tools/generate-video");
      replay = await import("@/lib/db/agent-export-replay");
    }, 30_000);

    beforeEach(async ({ expect }) => {
      vi.clearAllMocks();
      clearStripeStateCache();
      m.realEntitlements = false;
      m.stripeScopes.length = 0;
      m.stripeOpenTransactions.length = 0;
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      m.workspace.mockResolvedValue(workspace());
      m.caller.mockResolvedValue({
        kind: "owner",
        ...identity(),
        role: "owner",
      });
      m.entitlements.mockResolvedValue({ plan: "pro", canUseAgentMode: true });
      vi.stubGlobal("fetch", m.fetch);
      m.fetch.mockImplementation(async () => {
        const rows =
          await observer`select event from "UsageEvent" where "organizationId" = ${orgA}`;
        expect(rows).toEqual([{ event: "agent_run" }]);
        expect(scope.commanderActiveDb()).toBeNull();
        return Response.json({ reply: "A synthetic reply", steps: 1 });
      });
      const outcome = {
        ok: true,
        bytes: png,
        mimeType: "image/png",
        provider: "fixture",
        model: "fixture",
        seconds: 0,
      };
      m.image.mockImplementation(async () => {
        await committedJob(expect, "FREE_IMAGE");
        return outcome;
      });
      m.studio.mockImplementation(async () => {
        await committedJob(expect, "FREE_IMAGE");
        return outcome;
      });
      m.blob.mockImplementation(async (pathname: string) => {
        expect(scope.commanderActiveDb()).toBeNull();
        return { pathname };
      });
      m.persist.mockImplementation(
        async (input: { organizationId: string; assetId: string }) => {
          await committedJob(expect, "FREE_IMAGE", input.organizationId);
          return `blob:${input.organizationId}/studio-media/${input.assetId}.png`;
        }
      );
      m.submit.mockImplementation(async () => {
        await committedJob(expect, "video");
        return { model: "fixture", receipt };
      });
      m.poll.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        return {
          state: "COMPLETED",
          videoUrl: "https://media.example/synthetic.mp4",
        };
      });
      m.cancel.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        return { cancelled: true };
      });
      m.stripe.mockImplementation(async () => {
        m.stripeScopes.push(scope.commanderActiveDb());
        const [state] =
          await observer`select count(*)::int as n from pg_stat_activity where datname = ${database} and usename = 'zooka_runtime' and state like 'idle in transaction%'`;
        m.stripeOpenTransactions.push(state.n);
        return {
          status: "active",
          items: {
            data: [
              {
                current_period_end: Math.floor(Date.now() / 1000) + 86_400 * 20,
              },
            ],
          },
        };
      });
      m.conversation.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        expect(
          await observer`select event from "UsageEvent" where event in ('chat_message', 'agent_run') order by event`
        ).toEqual([{ event: "agent_run" }, { event: "chat_message" }]);
        return "synthetic-conversation";
      });
      m.send.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        return { content: "Synthetic reply", usage: { creditsCharged: 0.25 } };
      });
      await observer.unsafe(
        'DELETE FROM "Subscription"; DELETE FROM "Base44AgentSession"; DELETE FROM "AgentExportReplay"; DELETE FROM "StudioAsset"; DELETE FROM "AgentMessage"; DELETE FROM "MediaJob"; DELETE FROM "UsageEvent";'
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });
    afterAll(async () => {
      await tenant?.closeTenantClient();
      await observer?.end();
      if (root) {
        await root.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await root.unsafe(`DROP ROLE IF EXISTS ${blockedRole}`);
        if (createdAppRole) {
          await root.unsafe("DROP ROLE zooka_app");
        }
      }
      await root?.end();
      vi.unstubAllEnvs();
    });

    it("n8n commits its reservation and releases the admission lock before fetch", async () => {
      const response = await agent();
      expect(response.status).toBe(200);
      expect(m.fetch).toHaveBeenCalledOnce();
      expect(
        await observer`select "organizationId", "userId" from "UsageEvent"`
      ).toEqual([identity()]);
      expect(
        await observer`select role from "AgentMessage" order by role`
      ).toEqual([{ role: "assistant" }, { role: "user" }]);
    });

    it("preserves the tenant-enabled anonymous refusal before any admission or provider work", async () => {
      m.workspace.mockResolvedValue(null);
      const response = await agent();
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(m.fetch).not.toHaveBeenCalled();
      expect(await observer`select id from "UsageEvent"`).toHaveLength(0);
    });

    it.each(["n8n", "studio", "image", "base44", "document"])(
      "%s reconciles its actual expired entitlement after the DB read phase has committed",
      async (entry) => {
        m.realEntitlements = true;
        await observer`insert into "Subscription" ("organizationId", plan, status, "externalSubscriptionId", "periodEnd") values (${orgA}, 'pro', 'active', 'sub_synthetic_expired', now() - interval '10 days')`;
        if (entry === "n8n") {
          expect((await agent()).status).toBe(200);
        } else if (entry === "studio") {
          expect(
            (
              await studioPost(
                new Request("https://preview.example/api/studio/generate", {
                  method: "POST",
                  body: JSON.stringify({ prompt: "A synthetic city" }),
                })
              )
            ).status
          ).toBe(201);
        } else if (entry === "image") {
          const result = await fromClosedRequest(
            identity(),
            () =>
              requireTestMethod(
                images.createGenerateImage(identity()),
                "execute"
              )(
                { prompt: "A synthetic city" },
                { toolCallId: "fixture", messages: [] }
              ) as Promise<unknown>
          );
          expect(result).toHaveProperty("url");
        } else if (entry === "base44") {
          expect(
            (
              await base44Post(
                new Request("https://preview.example/api/base44/agent", {
                  method: "POST",
                  body: JSON.stringify({ message: "A synthetic message" }),
                })
              )
            ).status
          ).toBe(200);
          expect(m.conversation).toHaveBeenCalledOnce();
          expect(m.send).toHaveBeenCalledOnce();
        } else {
          const result = await fromClosedRequest(
            identity(),
            () =>
              requireTestMethod(
                exports.createExportDocument(identity()),
                "execute"
              )(
                {
                  title: "Synthetic report",
                  format: "docx",
                  blocks: [{ type: "paragraph", text: "Synthetic content" }],
                },
                { toolCallId: "fixture", messages: [] }
              ) as Promise<unknown>
          );
          expect(result).toHaveProperty("url");
        }
        expect(m.stripe).toHaveBeenCalledOnce();
        expect(m.stripeScopes).toEqual([null]);
        expect(m.stripeOpenTransactions).toEqual([0]);
      }
    );

    it("n8n voids a committed admission on a handled upstream failure", async () => {
      m.fetch.mockImplementation(async () => {
        expect(await observer`select id from "UsageEvent"`).toHaveLength(1);
        expect(scope.commanderActiveDb()).toBeNull();
        return new Response("synthetic refusal", { status: 502 });
      });
      expect((await agent()).status).toBe(502);
      expect(await observer`select id from "UsageEvent"`).toHaveLength(0);
    });

    it.each(["timeout", "export-failure"])(
      "an actual n8n %s keeps its export key pending after external work starts",
      async (failure) => {
        const key = randomUUID();
        const request = () =>
          new Request("https://preview.example/api/agent", {
            method: "POST",
            headers: { "idempotency-key": key },
            body: JSON.stringify({
              message: "A synthetic report",
              exportFormat: "pdf",
            }),
          });
        m.fetch.mockImplementation(async () => {
          expect(
            await observer`select "responseBody" from "AgentExportReplay"`
          ).toEqual([{ responseBody: "" }]);
          if (failure === "timeout") {
            throw new Error("synthetic timeout after upstream accepted");
          }
          return Response.json({
            reply: "synthetic answer that cannot be exported as JSON",
          });
        });
        expect((await agentPost(request())).status).toBe(502);
        const retry = await agentPost(request());
        expect(retry.status).toBe(409);
        expect(await retry.json()).toEqual({
          error: "agent_export_in_progress",
        });
        expect(m.fetch).toHaveBeenCalledOnce();
        expect(
          await observer`select "responseBody" from "AgentExportReplay"`
        ).toEqual([{ responseBody: "" }]);
      }
    );

    it("the actual n8n pre-provider quota refusal releases its unused export claim", async () => {
      await observer`insert into "UsageEvent" ("organizationId", "userId", event, quantity) values (${orgA}, ${userA}, 'agent_run', 500)`;
      const response = await agentPost(
        new Request("https://preview.example/api/agent", {
          method: "POST",
          headers: { "idempotency-key": randomUUID() },
          body: JSON.stringify({
            message: "A synthetic report",
            exportFormat: "pdf",
          }),
        })
      );
      expect(response.status).toBe(429);
      expect(m.fetch).not.toHaveBeenCalled();
      expect(
        await observer`select "responseBody" from "AgentExportReplay"`
      ).toHaveLength(0);
    });

    it("Studio commits free-image admission before generation and stores bytes outside its DB write", async () => {
      const response = await studioPost(
        new Request("https://preview.example/api/studio/generate", {
          method: "POST",
          body: JSON.stringify({ prompt: "A synthetic city" }),
        })
      );
      expect(response.status).toBe(201);
      expect(m.studio).toHaveBeenCalledOnce();
      expect(m.persist).toHaveBeenCalledOnce();
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "succeeded" },
      ]);
      expect(
        await observer`select "organizationId", "createdBy" from "StudioAsset"`
      ).toEqual([{ organizationId: orgA, createdBy: userA }]);
    });

    it("a streamed image reopens authenticated DB phases after its request has committed", async () => {
      const result = await fromClosedRequest(
        identity(),
        () =>
          requireTestMethod(images.createGenerateImage(identity()), "execute")(
            { prompt: "A synthetic city" },
            { toolCallId: "fixture", messages: [] }
          ) as Promise<unknown>
      );
      expect(result).toHaveProperty("url");
      expect(m.image).toHaveBeenCalledOnce();
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "succeeded" },
      ]);
    });

    it("a later image settlement rollback leaves the original counted attempt durable", async () => {
      const result = await fromClosedRequest(
        identity(),
        () =>
          requireTestMethod(images.createGenerateImage(identity()), "execute")(
            { prompt: "rollback-settlement" },
            { toolCallId: "fixture", messages: [] }
          ) as Promise<unknown>
      );
      expect(result).toHaveProperty("error");
      expect(m.image).toHaveBeenCalledOnce();
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "running" },
      ]);
    });

    it("does not return an image success after its tracking row disappears during storage", async () => {
      m.blob.mockImplementation(async (pathname: string) => {
        await observer`delete from "MediaJob" where "organizationId" = ${orgA}`;
        return { pathname };
      });
      const result = await fromClosedRequest(
        identity(),
        () =>
          requireTestMethod(images.createGenerateImage(identity()), "execute")(
            { prompt: "A synthetic city" },
            { toolCallId: "fixture", messages: [] }
          ) as Promise<unknown>
      );
      expect(result).toHaveProperty("error");
      expect(result).not.toHaveProperty("url");
    });

    it("Studio does not acknowledge success when its finalization rolls back after storage", async () => {
      const response = await studioPost(
        new Request("https://preview.example/api/studio/generate", {
          method: "POST",
          body: JSON.stringify({ prompt: "rollback-settlement" }),
        })
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "store_failed" });
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "running" },
      ]);
      expect(await observer`select id from "StudioAsset"`).toHaveLength(1);
    });

    it("a streamed video commits before submit, then reads/polls/settles in fresh scopes", async () => {
      const result = await fromClosedRequest(identity(), () =>
        videos.generateVideoForAgent({
          ...identity(),
          prompt: "A synthetic video",
        })
      );
      expect(result.state).toBe("QUEUED");
      if (result.state !== "QUEUED" || !result.jobId) {
        throw new Error("missing fixture video");
      }
      expect(
        (
          await fromClosedRequest(identity(orgB, userB), () =>
            videos.readMediaJobForAgent({
              ...identity(orgB, userB),
              jobId: requireTestFixture(result.jobId),
            })
          )
        ).state
      ).toBe("NOT_FOUND");
      const status = await fromClosedRequest(identity(), () =>
        videos.readMediaJobForAgent({
          ...identity(),
          jobId: requireTestFixture(result.jobId),
        })
      );
      expect(status.state).toBe("COMPLETED");
      expect(m.poll).toHaveBeenCalledOnce();
      expect(await observer`select status from "MediaJob"`).toEqual([
        { status: "succeeded" },
      ]);
    });

    it("video receipt rollback cannot erase an already-submitted job or its reserved budget", async () => {
      await expect(
        fromClosedRequest(identity(), () =>
          videos.generateVideoForAgent({
            ...identity(),
            prompt: "rollback-settlement",
          })
        )
      ).rejects.toThrow();
      expect(m.submit).toHaveBeenCalledOnce();
      expect(
        await observer`select status, "estimatedCostUsd"::float8 as estimate, "providerRef" from "MediaJob"`
      ).toEqual([{ status: "queued", estimate: 0.2, providerRef: null }]);
    });

    it("does not acknowledge a queued video if its receipt matched no tracking row", async () => {
      m.submit.mockImplementation(async () => {
        await committedJob(expect, "video");
        await observer`delete from "MediaJob" where "organizationId" = ${orgA}`;
        return { model: "fixture", receipt };
      });
      await expect(
        fromClosedRequest(identity(), () =>
          videos.generateVideoForAgent({
            ...identity(),
            prompt: "A synthetic video",
          })
        )
      ).rejects.toThrow("video_job_receipt_missing");
    });

    it("a poll returns the persisted cancellation when another request settles during provider I/O", async () => {
      const result = await videos.generateVideoForAgent({
        ...identity(),
        prompt: "A synthetic video",
      });
      if (result.state !== "QUEUED" || !result.jobId) {
        throw new Error("missing fixture video");
      }
      m.poll.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        await observer`update "MediaJob" set status = 'failed', error = ${videos.CANCELLED_ERROR} where id = ${requireTestFixture(result.jobId)}`;
        return {
          state: "COMPLETED",
          videoUrl: "https://media.example/late.mp4",
        };
      });
      const status = await fromClosedRequest(identity(), () =>
        videos.readMediaJobForAgent({
          ...identity(),
          jobId: requireTestFixture(result.jobId),
        })
      );
      expect(status.state).toBe("CANCELLED");
      expect(m.poll).toHaveBeenCalledOnce();
      expect(await observer`select status, error from "MediaJob"`).toEqual([
        { status: "failed", error: videos.CANCELLED_ERROR },
      ]);
    });

    it("video cancellation performs provider I/O outside its lookup and terminal write phases", async () => {
      const result = await videos.generateVideoForAgent({
        ...identity(),
        prompt: "A synthetic video",
      });
      if (result.state !== "QUEUED" || !result.jobId) {
        throw new Error("missing fixture video");
      }
      const cancelled = await fromClosedRequest(identity(), () =>
        videos.cancelMediaJobForAgent({
          ...identity(),
          jobId: requireTestFixture(result.jobId),
        })
      );
      expect(cancelled).toMatchObject({
        state: "CANCELLED",
        cancelled: true,
        providerCancelled: true,
      });
      expect(m.cancel).toHaveBeenCalledOnce();
    });

    it("cancellation returns the persisted completion when another request wins the terminal write", async () => {
      const result = await videos.generateVideoForAgent({
        ...identity(),
        prompt: "A synthetic video",
      });
      if (result.state !== "QUEUED" || !result.jobId) {
        throw new Error("missing fixture video");
      }
      m.cancel.mockImplementation(async () => {
        expect(scope.commanderActiveDb()).toBeNull();
        await observer`update "MediaJob" set status = 'succeeded', "assetUrl" = 'https://media.example/winner.mp4' where id = ${requireTestFixture(result.jobId)}`;
        return { cancelled: true };
      });
      const cancelled = await fromClosedRequest(identity(), () =>
        videos.cancelMediaJobForAgent({
          ...identity(),
          jobId: requireTestFixture(result.jobId),
        })
      );
      expect(cancelled).toMatchObject({
        state: "COMPLETED",
        cancelled: false,
        providerCancelled: true,
      });
      expect(m.cancel).toHaveBeenCalledOnce();
    });

    const exportInput = () => ({
      ...identity(),
      key: randomUUID(),
      message: "A synthetic report",
      format: "pdf" as const,
    });

    it("commits an export claim before work, rejects a concurrent duplicate and replays exact successful JSON", async () => {
      const input = exportInput(),
        entered = deferred(),
        release = deferred();
      const body = JSON.stringify({
        reply: "/api/files/synthetic.pdf",
        used: 1,
      });
      let visibleClaim: unknown;
      let providerContext: unknown;
      const work = vi.fn(async () => {
        providerContext = scope.commanderActiveDb();
        visibleClaim =
          await observer`select "responseBody" from "AgentExportReplay"`;
        entered.resolve();
        await release.promise;
        return new Response(body, {
          headers: { "content-type": "application/json" },
        });
      });
      const first = replay.withAgentExportReplay(input, work);
      await entered.promise;
      const duplicate = await replay.withAgentExportReplay(input, work);
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toEqual({
        error: "agent_export_in_progress",
      });
      release.resolve();
      expect(await (await first).text()).toBe(body);
      expect(providerContext).toBeNull();
      expect(visibleClaim).toEqual([{ responseBody: "" }]);
      expect(
        await (await replay.withAgentExportReplay(input, work)).text()
      ).toBe(body);
      expect(work).toHaveBeenCalledOnce();
    });

    it("keeps unknown or uncommittable export results pending without repeating the callback", async () => {
      for (const finalization of [false, true]) {
        const input = exportInput();
        const work = vi.fn(async () => {
          if (!finalization) {
            throw new Error("synthetic interruption");
          }
          return Response.json({ reply: "rollback-finalization" });
        });
        await expect(
          replay.withAgentExportReplay(input, work)
        ).rejects.toThrow();
        expect((await replay.withAgentExportReplay(input, work)).status).toBe(
          409
        );
        expect(work).toHaveBeenCalledOnce();
        const conflicting = await replay.withAgentExportReplay(
          { ...input, message: "different" },
          work
        );
        expect(conflicting.status).toBe(409);
        expect(await conflicting.json()).toEqual({
          error: "agent_export_key_conflict",
        });
      }
      expect(
        await observer`select "responseBody" from "AgentExportReplay"`
      ).toEqual([{ responseBody: "" }, { responseBody: "" }]);
    });

    it("deletes only a handled failed claim, allowing a later successful attempt", async () => {
      const input = exportInput();
      expect(
        (
          await replay.withAgentExportReplay(input, async () =>
            Response.json({ error: "failed" }, { status: 502 })
          )
        ).status
      ).toBe(502);
      expect(
        await observer`select "responseBody" from "AgentExportReplay"`
      ).toHaveLength(0);
      const success = await replay.withAgentExportReplay(input, async () =>
        Response.json({ reply: "done" })
      );
      expect(success.status).toBe(200);
    });

    it("scopes the same export key independently to authenticated workspace and user", async () => {
      const input = exportInput();
      for (const context of [
        identity(),
        identity(orgA, userB),
        identity(orgB, userB),
      ]) {
        expect(
          (
            await replay.withAgentExportReplay(
              { ...input, ...context },
              async () => Response.json(context)
            )
          ).status
        ).toBe(200);
      }
      expect(
        await observer`select "requestKey" from "AgentExportReplay"`
      ).toHaveLength(3);
    });

    it.each(["zooka_app", "zooka_runtime"])(
      "0081 allows only own response completion/delete for %s, after repeat application and rollback",
      async (role) => {
        const connection = postgres(adminDatabaseUrl, {
          max: 1,
          onnotice: () => undefined,
        });
        const key = randomUUID();
        try {
          await connection`insert into "AgentExportReplay" values (${orgA}, ${userA}, ${key}, ${"a".repeat(64)}, '')`;
          const scoped = async <T>(
            organizationId: string,
            userId: string,
            work: (tx: postgres.TransactionSql) => Promise<T>
          ) =>
            connection.begin(async (tx) => {
              await tx.unsafe(`SET LOCAL ROLE ${role}`);
              await tx`select set_config('app.organization_id', ${organizationId}, true), set_config('app.user_id', ${userId}, true)`;
              return work(tx);
            });
          for (const other of [identity(orgB, userA), identity(orgA, userB)]) {
            expect(
              await scoped(
                other.organizationId,
                other.userId,
                (tx) =>
                  tx`select * from "AgentExportReplay" where "requestKey" = ${key}`
              )
            ).toHaveLength(0);
            expect(
              await scoped(
                other.organizationId,
                other.userId,
                (tx) =>
                  tx`update "AgentExportReplay" set "responseBody" = 'foreign' where "requestKey" = ${key} returning "requestKey"`
              )
            ).toHaveLength(0);
            expect(
              await scoped(
                other.organizationId,
                other.userId,
                (tx) =>
                  tx`delete from "AgentExportReplay" where "requestKey" = ${key} returning "requestKey"`
              )
            ).toHaveLength(0);
          }
          for (const field of [
            "fingerprint",
            "requestKey",
            "organizationId",
            "userId",
          ]) {
            await expect(
              scoped(orgA, userA, (tx) =>
                tx.unsafe(
                  `UPDATE "AgentExportReplay" SET "${field}" = "${field}" WHERE "requestKey" = '${key}'`
                )
              )
            ).rejects.toMatchObject({ code: "42501" });
          }
          expect(
            await scoped(
              orgA,
              userA,
              (tx) =>
                tx`update "AgentExportReplay" set "responseBody" = '{}' where "requestKey" = ${key} returning "requestKey"`
            )
          ).toHaveLength(1);
          await connection.unsafe(
            readFileSync(
              "lib/db/migrations/pending/0081_agent_export_replay_lifecycle_grants.down.sql",
              "utf8"
            )
          );
          await expect(
            scoped(
              orgA,
              userA,
              (tx) =>
                tx`delete from "AgentExportReplay" where "requestKey" = ${key}`
            )
          ).rejects.toMatchObject({ code: "42501" });
          expect(
            await scoped(
              orgA,
              userA,
              (tx) =>
                tx`select "responseBody" from "AgentExportReplay" where "requestKey" = ${key}`
            )
          ).toEqual([{ responseBody: "{}" }]);
          const up = readFileSync(
            "lib/db/migrations/pending/0081_agent_export_replay_lifecycle_grants.sql",
            "utf8"
          );
          await connection.unsafe(up);
          await connection.unsafe(up);
          expect(
            await scoped(
              orgA,
              userA,
              (tx) =>
                tx`delete from "AgentExportReplay" where "requestKey" = ${key} returning "requestKey"`
            )
          ).toHaveLength(1);
        } finally {
          await connection.end();
        }
      }
    );
  }
);
