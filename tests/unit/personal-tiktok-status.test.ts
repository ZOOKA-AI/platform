import assert from "node:assert/strict";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  userId: "user-a",
  phase: null as { organizationId: string; userId: string } | null,
  ownsUpload: vi.fn(),
  access: vi.fn(),
  status: vi.fn(),
  update: vi.fn(),
  revoke: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () => ({
    organizationId: "workspace-a",
    role: "member",
    user: { id: m.userId, type: "regular" },
  }),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (
    actor: typeof m.phase,
    work: () => Promise<unknown>
  ) => {
    m.phase = actor;
    try {
      return await work();
    } finally {
      m.phase = null;
    }
  },
}));
vi.mock("@/lib/integrations/tiktok/store", () => ({
  hasTiktokUpload: m.ownsUpload,
  getTiktokAccess: m.access,
  updateUploadStatus: m.update,
  deleteTiktokConnection: m.remove,
}));
vi.mock("@/lib/integrations/tiktok/api", () => ({
  fetchPublishStatus: m.status,
  revokeToken: m.revoke,
}));

import { POST as disconnect } from "@/app/api/integrations/tiktok/disconnect/route";
import { GET } from "@/app/api/integrations/tiktok/upload/[publishId]/route";

beforeEach(() => {
  vi.clearAllMocks();
  m.userId = "user-a";
  m.phase = null;
  m.ownsUpload.mockImplementation(
    async (org: string, user: string, publishId: string) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, { organizationId: org, userId: user });
      return (
        org === "workspace-a" && user === "user-a" && publishId === "publish-a"
      );
    }
  );
  m.access.mockImplementation(
    async (org: string, user: string, runDb: { actor: unknown }) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.equal(m.phase, null);
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(runDb.actor, { organizationId: org, userId: user });
      return { accessToken: `synthetic-personal-access-${user}` };
    }
  );
  m.status.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return {
      ok: true,
      value: { status: "PROCESSING_UPLOAD", uploadedBytes: 16 },
    };
  });
  m.update.mockImplementation(
    async (input: { organizationId: string; userId: string }) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, {
        organizationId: input.organizationId,
        userId: input.userId,
      });
      return true;
    }
  );
  m.revoke.mockImplementation(async () => {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    assert.equal(m.phase, null);
    return true;
  });
  m.remove.mockImplementation(
    async (organizationId: string, userId: string) => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      assert.deepEqual(m.phase, { organizationId, userId });
      return true;
    }
  );
});

const requestStatus = () =>
  GET(
    new Request(
      "https://preview.example/api/integrations/tiktok/upload/publish-a?userId=user-a"
    ),
    { params: Promise.resolve({ publishId: "publish-a" }) }
  );

describe("personal TikTok upload and revoke routes", () => {
  it("refuses another member's publish id before reading a token or contacting TikTok", async () => {
    m.userId = "user-b";
    const response = await requestStatus();
    expect(response.status).toBe(404);
    expect(m.ownsUpload).toHaveBeenCalledExactlyOnceWith(
      "workspace-a",
      "user-b",
      "publish-a"
    );
    expect(m.access).not.toHaveBeenCalled();
    expect(m.status).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("reads the owner's upload outside DB phases and records status only for that owner", async () => {
    const response = await requestStatus();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(m.status).toHaveBeenCalledExactlyOnceWith(
      "synthetic-personal-access-user-a",
      "publish-a"
    );
    expect(m.update).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "workspace-a",
        userId: "user-a",
        publishId: "publish-a",
      })
    );
  });

  it("revokes and deletes only the current member's own authorization", async () => {
    m.userId = "user-b";
    const response = await disconnect();
    expect(response.status).toBe(200);
    expect(m.revoke).toHaveBeenCalledExactlyOnceWith(
      "synthetic-personal-access-user-b"
    );
    expect(m.remove).toHaveBeenCalledExactlyOnceWith("workspace-a", "user-b");
  });

  it("reports local removal separately when provider revocation cannot be confirmed", async () => {
    m.revoke.mockResolvedValue(false);
    expect(await (await disconnect()).json()).toEqual({
      disconnected: true,
      revokedAtProvider: false,
    });
  });

  it("does not report success if local removal failed", async () => {
    m.remove.mockResolvedValue(false);
    const response = await disconnect();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disconnect_failed" });
  });
});
