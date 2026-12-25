import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  entitlement: vi.fn(),
  phase: vi.fn(),
  active: false,
  access: vi.fn(),
  record: vi.fn(),
  update: vi.fn(),
  init: vi.fn(),
  put: vi.fn(),
  status: vi.fn(),
  enqueue: vi.fn(),
  jobs: vi.fn(),
  tenants: vi.fn(),
  due: vi.fn(),
  reconcile: vi.fn(),
  finish: vi.fn(),
  event: vi.fn(),
  media: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: m.phase,
  runInTenantTransaction: m.phase,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: m.entitlement,
}));
vi.mock("@/lib/integrations/tiktok/api", () => ({
  initInboxUpload: m.init,
  putChunk: m.put,
  fetchPublishStatus: m.status,
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  getTiktokAccess: m.access,
  recordUpload: m.record,
  updateUploadStatus: m.update,
}));
vi.mock("@/lib/integrations/tiktok/queue", () => ({
  enqueueJob: m.enqueue,
  listJobs: m.jobs,
  listTenantsWithDueWork: m.tenants,
  claimDueJobs: m.due,
  claimReconcileJobs: m.reconcile,
  finishJob: m.finish,
  recordEvent: m.event,
  applyReconciliation: vi.fn(),
  releaseForRateLimit: vi.fn(),
  rateLimitDelayMs: () => 1000,
  MAX_ATTEMPTS: 5,
  RECONCILE_STATUS: "NEEDS_RECONCILIATION",
}));
vi.mock("@/lib/integrations/tiktok/media", async (original) => ({
  ...(await original<object>()),
  fetchMedia: m.media,
}));

import { POST as run } from "@/app/api/integrations/n8n/tiktok/run/route";
import {
  GET as listQueue,
  POST as queue,
} from "@/app/api/integrations/tiktok/queue/route";
import { POST as upload } from "@/app/api/integrations/tiktok/upload/route";

const organizationId = "7c102812-bdac-4a4b-95f8-00ffde9a480b";
const otherOrg = "bcd8bffc-e466-41b2-8ee7-f16c2b639f98";
const userId = "6f88de20-7c16-486c-bb5e-11557f4557b0";
const workspace = {
  organizationId,
  role: "owner",
  user: { id: userId, type: "regular" },
};
const secret = "synthetic-scheduler-authentication";
const payload = {
  mediaUrl: "https://assets.example.test/synthetic.mp4",
  caption: "اختبار",
  jobKey: "synthetic-job",
  organizationId: otherOrg,
  userId: "forged-user",
  isPaid: true,
  agentMode: true,
};
const req = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
) =>
  new Request(`https://preview.example/api/integrations/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

function verifyPhase(expected: boolean) {
  if (m.active !== expected) {
    throw new Error(`DB phase state ${m.active}; expected ${expected}`);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("N8N_WEBHOOK_SECRET", secret);
  m.active = false;
  m.workspace.mockResolvedValue(workspace);
  m.phase.mockImplementation(async (_identity, work) => {
    verifyPhase(false);
    m.active = true;
    try {
      return await work();
    } finally {
      m.active = false;
    }
  });
  m.entitlement.mockImplementation(async (_org, phase) => {
    await phase(async () => {
      verifyPhase(true);
    });
    verifyPhase(false); // A Stripe reconcile, if needed, happens here.
    return {
      isPaid: false,
      canConnectIntegrations: true,
      canUseAgentMode: false,
    };
  });
  m.access.mockImplementation(async (_org, _user, phase) => {
    await phase(async () => {
      verifyPhase(true);
    });
    return { accessToken: "synthetic-tiktok-credential" };
  });
  m.init.mockImplementation(async () => {
    verifyPhase(false);
    return {
      ok: true,
      value: {
        publishId: "synthetic-publish",
        uploadUrl: "https://uploads.example.test/synthetic",
      },
    };
  });
  m.put.mockImplementation(async () => {
    verifyPhase(false);
    return { ok: true };
  });
  m.record.mockImplementation(async () => {
    verifyPhase(true);
  });
  m.update.mockImplementation(async () => {
    verifyPhase(true);
  });
  m.enqueue.mockImplementation(async (job) => {
    verifyPhase(true);
    return { id: "synthetic-job", status: "PENDING", attempts: 0, ...job };
  });
  m.jobs.mockResolvedValue([]);
  m.tenants.mockResolvedValue([organizationId]);
  m.reconcile.mockResolvedValue([]);
  m.due.mockResolvedValue([]);
  m.finish.mockResolvedValue("UPLOADED");
  m.media.mockImplementation(async () => {
    verifyPhase(false);
    return {
      ok: true,
      value: { bytes: Buffer.from("synthetic video"), mime: "video/mp4" },
    };
  });
});
afterEach(() => vi.unstubAllEnvs());

function allowPaid() {
  m.entitlement.mockImplementation(async (_org, phase) => {
    await phase(async () => {
      verifyPhase(true);
    });
    verifyPhase(false);
    return { isPaid: true, canUseAgentMode: false }; // Human actions do not consume Agent allowance.
  });
}

describe("TikTok explicit human actions remain paid while Free can connect/read", () => {
  it.each([upload, queue])(
    "refuses Free before request parsing, token read, provider call or enqueue",
    async (handler) => {
      const response = await handler(req("tiktok/action", payload));
      expect(response.status).toBe(402);
      expect(await response.json()).toEqual({ error: "paid_plan_required" });
      expect(m.entitlement).toHaveBeenCalledWith(
        organizationId,
        expect.any(Function)
      );
      for (const effect of [
        m.access,
        m.init,
        m.put,
        m.record,
        m.enqueue,
        m.update,
      ]) {
        expect(effect).not.toHaveBeenCalled();
      }
    }
  );

  it.each([
    { context: null, status: 401 },
    {
      context: { ...workspace, user: { id: userId, type: "guest" } },
      status: 401,
    },
    { context: { ...workspace, role: "member" }, status: 403 },
  ])(
    "retains session and admin refusal before even checking the plan",
    async ({ context, status }) => {
      m.workspace.mockResolvedValue(context);
      expect((await upload(req("tiktok/upload", payload))).status).toBe(status);
      expect((await queue(req("tiktok/queue", payload))).status).toBe(status);
      expect(m.entitlement).not.toHaveBeenCalled();
      expect(m.access).not.toHaveBeenCalled();
      expect(m.enqueue).not.toHaveBeenCalled();
    }
  );

  it("paid human upload commits its phases and uploads under the authenticated owner", async () => {
    allowPaid();
    const form = new FormData();
    form.set(
      "file",
      new File(["synthetic video"], "fixture.mp4", { type: "video/mp4" })
    );
    form.set("organizationId", otherOrg);
    const response = await upload(
      new Request("https://preview.example/api/integrations/tiktok/upload", {
        method: "POST",
        body: form,
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      publishId: "synthetic-publish",
      status: "UPLOADED",
    });
    expect(m.access).toHaveBeenCalledWith(
      organizationId,
      userId,
      expect.any(Function)
    );
    expect(m.record).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId, userId })
    );
    for (const [identity] of m.phase.mock.calls) {
      expect(identity).toEqual({ organizationId, userId });
    }
    expect(m.put).toHaveBeenCalledTimes(1);
  });

  it("paid admin may enqueue only in the authenticated workspace, including after Agent allowance is exhausted", async () => {
    allowPaid();
    m.workspace.mockResolvedValue({ ...workspace, role: "admin" });
    const response = await queue(req("tiktok/queue", payload));
    expect(response.status).toBe(200);
    expect(m.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        userId,
        jobKey: "synthetic-job",
      })
    );
    expect(m.init).not.toHaveBeenCalled();
  });

  it("Free may still read its own queue without invoking a paid action", async () => {
    const response = await listQueue();
    expect(response.status).toBe(200);
    expect(m.jobs).toHaveBeenCalledWith(organizationId, userId, 20);
    expect(m.entitlement).not.toHaveBeenCalled();
  });

  it("a failed entitlement read cannot reach the provider", async () => {
    m.entitlement.mockRejectedValue(new Error("synthetic billing unavailable"));
    await expect(upload(req("tiktok/upload", payload))).rejects.toThrow(
      "synthetic billing unavailable"
    );
    expect(m.access).not.toHaveBeenCalled();
    expect(m.init).not.toHaveBeenCalled();
  });
});

describe("TikTok scheduler rechecks paid plan before claiming or uploading", () => {
  it("cannot bypass the plan with a valid service secret after a downgrade", async () => {
    const response = await run(
      req(
        "n8n/tiktok/run",
        { organizationId, plan: "pro", agentMode: true },
        { "x-n8n-secret": secret }
      )
    );
    expect(response.status).toBe(402);
    expect(m.due).not.toHaveBeenCalled();
    expect(m.reconcile).not.toHaveBeenCalled();
    expect(m.access).not.toHaveBeenCalled();
    expect(m.init).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated service before any entitlement or queue access", async () => {
    expect((await run(req("n8n/tiktok/run", { organizationId }))).status).toBe(
      401
    );
    expect(m.entitlement).not.toHaveBeenCalled();
    expect(m.tenants).not.toHaveBeenCalled();
  });

  it("reports blocked Free workspaces and runs only paid workspace jobs", async () => {
    m.tenants.mockResolvedValue([otherOrg, organizationId]);
    m.entitlement.mockImplementation(async (org, phase) => {
      await phase(async () => {
        verifyPhase(true);
      });
      return { isPaid: org === organizationId };
    });
    m.due.mockResolvedValue([
      {
        id: "synthetic-job",
        organizationId,
        userId,
        attempts: 1,
        jobKey: "synthetic-job",
        mediaUrl: payload.mediaUrl,
        publishId: null,
      },
    ]);
    const response = await run(
      req("n8n/tiktok/run", { limit: 1 }, { "x-n8n-secret": secret })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      claimed: 1,
      blocked: [{ organizationId: otherOrg, code: "paid_plan_required" }],
      results: [{ status: "UPLOADED" }],
    });
    expect(m.due).toHaveBeenCalledExactlyOnceWith(organizationId, 1);
    expect(m.access).toHaveBeenCalledWith(
      organizationId,
      userId,
      expect.any(Function)
    );
    expect(m.init).toHaveBeenCalledTimes(1);
    expect(m.put).toHaveBeenCalledTimes(1);
  });
});
