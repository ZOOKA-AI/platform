import { afterEach, beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  policy: vi.fn(),
  workspace: vi.fn(),
  scope: vi.fn(),
  audit: vi.fn(),
  reserve: vi.fn(),
  finish: vi.fn(),
  generate: vi.fn(),
  put: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/policy/owner-registry", () => ({
  paidGenerationDecision: m.policy,
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: m.workspace }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: m.scope }));
vi.mock("@/lib/auth/platform-role", () => ({ requirePlatformRole: vi.fn() }));
vi.mock("@/lib/blog/store", () => ({ publishPost: vi.fn() }));
vi.mock("@/lib/db/queries", () => ({
  appendAgentMessage: m.audit,
  getAgentHistory: vi.fn(),
  getWorkspaceBilling: vi.fn(),
  reserveGatewayImage: m.reserve,
  finishMediaJob: m.finish,
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: vi.fn(),
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: vi.fn(),
}));
vi.mock("@/lib/agents/command-center", () => ({ createTask: vi.fn() }));
vi.mock("@/lib/agents/emergency", () => ({
  EMERGENCY_STOP: "EMERGENCY_STOP",
  EMERGENCY_RESUME: "EMERGENCY_RESUME",
  isEmergencyStopped: vi.fn(),
  recordEmergency: vi.fn(),
}));
vi.mock("@/lib/evolution/project", () => ({ ensureEvolutionProject: vi.fn() }));
vi.mock("ai", () => ({ generateImage: m.generate }));
vi.mock("@ai-sdk/gateway", () => ({
  gateway: { imageModel: (id: string) => id },
}));
vi.mock("@vercel/blob", () => ({ put: m.put }));

import { POST } from "@/app/api/agent/commands/route";
import { runCommand } from "@/lib/agent/commands";

const owner = {
  organizationId: "workspace-a",
  userId: "owner-a",
  role: "owner" as const,
};
const text = "ارسم صورة لقطة تشرب قهوة";
const request = () =>
  new Request("https://example.test/api/agent/commands", {
    method: "POST",
    body: JSON.stringify({ command: text }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PAID_GENERATION_ENABLED", "true");
  vi.stubEnv("STUDIO_ALLOW_PAID_PROVIDERS", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-only-storage");
  m.policy.mockReturnValue("approved");
  m.workspace.mockResolvedValue({
    organizationId: owner.organizationId,
    user: { id: owner.userId, type: "regular" },
    role: owner.role,
  });
  m.scope.mockImplementation(async (_organizationId, work) => work());
  m.reserve.mockResolvedValue({ id: "reserved-image-job" });
  m.finish.mockResolvedValue({ id: "reserved-image-job" });
  m.generate.mockResolvedValue({
    images: [
      { mediaType: "image/png", uint8Array: new Uint8Array([137, 80, 78, 71]) },
    ],
  });
  m.put.mockResolvedValue({
    pathname: "workspace-a/generated-media/reserved-image-job-random.png",
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each([
  ["disabled", "true"],
  ["approved", "false"],
])(
  "native command respects the paid gate (%s, %s) before quota or inference",
  async (decision, flag) => {
    m.policy.mockReturnValue(decision);
    vi.stubEnv("PAID_GENERATION_ENABLED", flag);
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: "paid_disabled",
    });
    expect(m.reserve).not.toHaveBeenCalled();
    expect(m.finish).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  }
);

test("member permission denial and unauthenticated callers never admit an image", async () => {
  expect(await runCommand({ ...owner, role: "member", text })).toMatchObject({
    ok: false,
    error: "forbidden_role",
  });
  m.workspace.mockResolvedValue(null);
  const response = await POST(request());
  expect([401, 403]).toContain(response.status);
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.put).not.toHaveBeenCalled();
});

test.each(["owner", "admin"] as const)(
  "%s images use the existing tenant admission and persisted job ID",
  async (role) => {
    const result = await runCommand({ ...owner, role, text });
    expect(result).toMatchObject({
      ok: true,
      command: "image.generate",
      data: {
        jobId: "reserved-image-job",
        url: "/api/files/workspace-a/generated-media/reserved-image-job-random.png",
      },
    });
    expect(m.reserve).toHaveBeenCalledExactlyOnceWith({
      organizationId: "workspace-a",
      actionType: "IMAGE",
      prompt: "صورة لقطة تشرب قهوة",
    });
    expect(m.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      m.generate.mock.invocationCallOrder[0]
    );
    expect(m.put.mock.calls[0]?.[0]).toBe(
      "workspace-a/generated-media/reserved-image-job.png"
    );
    expect(m.put.mock.calls[0]?.[2].access).toBe("private");
    expect(m.finish).toHaveBeenCalledExactlyOnceWith({
      id: "reserved-image-job",
      status: "succeeded",
      assetUrl:
        "/api/files/workspace-a/generated-media/reserved-image-job-random.png",
    });
  }
);

test("authenticated route derives tenant and actor from its context", async () => {
  const response = await POST(
    new Request("https://example.test/api/agent/commands", {
      method: "POST",
      body: JSON.stringify({
        command: text,
        organizationId: "other-tenant",
        userId: "other-user",
      }),
    })
  );
  expect(response.status).toBe(200);
  expect(m.scope).toHaveBeenCalledWith(
    { organizationId: "workspace-a", userId: "owner-a" },
    expect.any(Function)
  );
  expect(m.reserve).toHaveBeenCalledWith(
    expect.objectContaining({ organizationId: "workspace-a" })
  );
});

test("cartoon commands share image admission and the same one-image provider path", async () => {
  const result = await runCommand({ ...owner, text: "ارسم صورة كرتون لقطة" });
  expect(result.ok).toBe(true);
  expect(m.reserve).toHaveBeenCalledWith(
    expect.objectContaining({
      actionType: "CARTOON",
      organizationId: "workspace-a",
    })
  );
  expect(m.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      n: 1,
      prompt: expect.stringMatching(/^Cartoon illustration\./),
    })
  );
});

test("a helper policy refusal after admission closes the job without provider spending", async () => {
  m.policy.mockReturnValueOnce("approved").mockReturnValue("disabled");
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    ok: false,
    error: "paid_disabled",
    data: { jobId: "reserved-image-job" },
  });
  expect(m.finish).toHaveBeenCalledExactlyOnceWith({
    id: "reserved-image-job",
    status: "failed",
    error: "paid_disabled",
  });
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.put).not.toHaveBeenCalled();
});

test("exhausted daily admission returns429 and no provider or storage call", async () => {
  m.reserve.mockResolvedValue(null);
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({
    ok: false,
    error: "daily_image_limit",
  });
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.put).not.toHaveBeenCalled();
  expect(m.finish).not.toHaveBeenCalled();
});

test("missing Blob configuration refuses before admission or provider spending", async () => {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    ok: false,
    error: "image_storage_not_configured",
  });
  expect(m.reserve).not.toHaveBeenCalled();
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.put).not.toHaveBeenCalled();
});

test("failed admission never contacts the provider or reveals database details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  m.reserve.mockRejectedValue(new Error("PRIVATE_DATABASE_DETAIL"));
  const result = await runCommand({ ...owner, text });
  expect(result).toMatchObject({ ok: false, error: "handler_failed" });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_DATABASE_DETAIL");
  expect(JSON.stringify(log.mock.calls)).not.toContain(
    "PRIVATE_DATABASE_DETAIL"
  );
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.put).not.toHaveBeenCalled();
});

test.each(["provider", "storage", "persistence"])(
  "%s failure records the admitted attempt and never claims success",
  async (stage) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    if (stage === "provider") {
      m.generate.mockRejectedValue(new Error("PRIVATE_PROVIDER_DETAIL"));
    }
    if (stage === "storage") {
      m.put.mockRejectedValue(new Error("PRIVATE_STORAGE_DETAIL"));
    }
    if (stage === "persistence") {
      m.finish.mockResolvedValueOnce(null);
    }
    const result = await runCommand({ ...owner, text });
    expect(result).toMatchObject({
      ok: false,
      error: "handler_failed",
      data: { jobId: "reserved-image-job" },
    });
    expect(m.finish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "reserved-image-job",
        status: "failed",
        error: expect.stringContaining(`Image ${stage} failed.`),
      })
    );
    expect(JSON.stringify(result)).not.toContain("PRIVATE_");
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_");
    expect(JSON.stringify(result)).not.toContain("/api/files/");
  }
);

test("a secondary failure to persist failure keeps a safe unsuccessful result", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  m.generate.mockRejectedValue(new Error("PRIVATE_PROVIDER_DETAIL"));
  m.finish.mockRejectedValue(new Error("PRIVATE_DATABASE_DETAIL"));
  const result = await runCommand({ ...owner, text });
  expect(result).toMatchObject({
    ok: false,
    error: "handler_failed",
    data: { jobId: "reserved-image-job" },
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_");
  expect(m.generate).toHaveBeenCalledTimes(1);
});
