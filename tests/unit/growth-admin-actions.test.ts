import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  platform: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: mocks.workspace,
}));
vi.mock("@/lib/auth/platform-role", () => ({
  requirePlatformRole: mocks.platform,
}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: () => ({ execute: mocks.execute }),
}));

import { revokeReward } from "@/app/(chat)/workspace/admin/growth/actions";

const USER_ID = "10000000-0000-4000-8000-000000000001";
const REWARD_ID = "20000000-0000-4000-8000-000000000002";

function rewardForm(id = REWARD_ID) {
  const form = new FormData();
  form.set("rewardId", id);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.mockResolvedValue({ role: "owner", user: { id: USER_ID } });
  mocks.platform.mockResolvedValue(null);
  mocks.execute.mockResolvedValue([]);
});

describe("growth reward revocation authorization", () => {
  it("refuses an ordinary workspace owner before writing any platform reward or audit row", async () => {
    await expect(revokeReward(rewardForm())).resolves.toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(mocks.workspace).toHaveBeenCalledWith("owner");
    expect(mocks.platform).toHaveBeenCalledWith(
      "admin",
      "action.admin.growth.revoke"
    );
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("still requires the workspace owner role even for a platform administrator", async () => {
    mocks.workspace.mockResolvedValue(null);
    mocks.platform.mockResolvedValue({ userId: USER_ID, role: "super_admin" });

    await expect(revokeReward(rewardForm())).resolves.toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(mocks.workspace).toHaveBeenCalledWith("owner");
    expect(mocks.platform).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it.each(["admin", "super_admin"])(
    "allows an authorized owner with platform role %s and records the same actor and reward",
    async (role) => {
      mocks.platform.mockResolvedValue({ userId: USER_ID, role });

      await expect(revokeReward(rewardForm())).resolves.toEqual({ ok: true });
      expect(mocks.platform).toHaveBeenCalledWith(
        "admin",
        "action.admin.growth.revoke"
      );
      expect(mocks.execute).toHaveBeenCalledTimes(2);
      const dialect = new PgDialect();
      const update = dialect.sqlToQuery(mocks.execute.mock.calls[0][0]);
      const audit = dialect.sqlToQuery(mocks.execute.mock.calls[1][0]);
      expect(update.sql).toContain('UPDATE "RewardLedger"');
      expect(update.params).toEqual([REWARD_ID]);
      expect(audit.sql).toContain('INSERT INTO "GrowthAudit"');
      expect(audit.params).toEqual([
        USER_ID,
        JSON.stringify({ rewardId: REWARD_ID }),
      ]);
    }
  );

  it("keeps malformed reward identifiers from reaching the database after authorization", async () => {
    mocks.platform.mockResolvedValue({ userId: USER_ID, role: "admin" });

    await expect(revokeReward(rewardForm("invalid"))).resolves.toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("does not report success when an authorized revocation fails", async () => {
    mocks.platform.mockResolvedValue({ userId: USER_ID, role: "admin" });
    mocks.execute.mockRejectedValueOnce(new Error("database unavailable"));

    await expect(revokeReward(rewardForm())).resolves.toEqual({
      ok: false,
      reason: "error",
    });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });
});
