import { beforeEach, expect, test, vi } from "vitest";

const { requireRole, publish, audit } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  publish: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_context: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: requireRole,
}));
vi.mock("@/lib/blog/store", () => ({ publishPost: publish }));
vi.mock("@/lib/db/queries", () => ({
  appendAgentMessage: audit,
  getAgentHistory: vi.fn(),
  getWorkspaceBilling: vi.fn(),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  isGoogleDriveConfigured: vi.fn(),
}));
vi.mock("@/lib/integrations/live-status", () => ({
  getLiveIntegrationStatus: vi.fn(),
}));
vi.mock("@/lib/media/gateway-image", () => ({ generateStoredImage: vi.fn() }));
vi.mock("@/lib/agents/command-center", () => ({ createTask: vi.fn() }));
vi.mock("@/lib/agents/emergency", () => ({
  EMERGENCY_STOP: "EMERGENCY_STOP",
  EMERGENCY_RESUME: "EMERGENCY_RESUME",
  isEmergencyStopped: vi.fn(),
  recordEmergency: vi.fn(),
}));
vi.mock("@/lib/evolution/project", () => ({ ensureEvolutionProject: vi.fn() }));

import { commandCatalogue, runCommand } from "@/lib/agent/commands";

const input = {
  organizationId: "workspace-a",
  userId: "owner-a",
  role: "owner" as const,
  text: 'انشر مقال "عنوان جديد" هذا محتوى تجريبي كاف للاختبار المحلي فقط.',
};

beforeEach(() => vi.resetAllMocks());

test("workspace ownership alone cannot write shared platform content", async () => {
  requireRole.mockResolvedValue(null);
  expect(await runCommand(input)).toMatchObject({
    ok: false,
    error: "forbidden_role",
  });
  expect(publish).not.toHaveBeenCalled();
  expect(requireRole).toHaveBeenCalledWith("super_admin", "agent.blog.create");
  expect(audit).toHaveBeenCalledTimes(2);
});

test("the platform grant must belong to the authenticated workspace actor", async () => {
  requireRole.mockResolvedValue({ role: "super_admin", userId: "other-owner" });
  expect(await runCommand(input)).toMatchObject({
    ok: false,
    error: "forbidden_role",
  });
  expect(publish).not.toHaveBeenCalled();
});

test("a matching platform super admin can execute and the catalogue reports the requirement", async () => {
  requireRole.mockResolvedValue({ role: "super_admin", userId: input.userId });
  expect(await runCommand(input)).toMatchObject({
    ok: true,
    command: "blog.create",
  });
  expect(publish).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: "published" })
  );
  expect(
    commandCatalogue().find(({ id }) => id === "blog.create")
  ).toMatchObject({ minimumPlatformRole: "super_admin" });
});

test("words in an article body cannot silently turn a draft into a publication", async () => {
  requireRole.mockResolvedValue({ role: "super_admin", userId: input.userId });
  const result = await runCommand({
    ...input,
    text: 'اكتب مقال "عنوان جديد" هذا مثال يذكر كلمة publish ضمن نص المقال فقط.',
  });
  expect(result).toMatchObject({ ok: true, data: { status: "draft" } });
  expect(publish).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: "draft" })
  );
});
