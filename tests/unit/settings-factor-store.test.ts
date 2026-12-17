import { beforeEach, expect, it, vi } from "vitest";

const execute = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({
  adminDb: vi.fn(() => ({
    execute,
    transaction: (fn: (db: { execute: typeof execute }) => unknown) =>
      fn({ execute }),
  })),
}));
vi.mock("@/lib/workspace/secrets/crypto", () => ({
  decryptWorkspaceSecret: () =>
    Buffer.from("12345678901234567890").toString("hex"),
  encryptWorkspaceSecret: vi.fn(),
}));

import { checkPasswordFactor, factorState } from "@/lib/auth/password-factor";
import { adminDb } from "@/lib/db/queries";

beforeEach(() => {
  execute.mockReset();
});

it("allows legacy accounts before installation but never ignores a filtered store", async () => {
  execute.mockResolvedValueOnce([{ installed: false, filtered: null }]);
  expect(await checkPasswordFactor("a", "")).toBe(true);
  execute
    .mockResolvedValueOnce([{ installed: true }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ allowed: false, actor: "a" }]);
  await expect(checkPasswordFactor("a", "")).rejects.toThrow(
    "factor_store_unavailable"
  );
  execute.mockRejectedValueOnce(new Error("offline"));
  await expect(checkPasswordFactor("a", "")).rejects.toThrow("offline");
});

it("requires a successful atomic step claim and denies replay", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(59_000);
  try {
    for (const first of [true, false]) {
      execute
        .mockResolvedValueOnce([{ installed: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ allowed: true, actor: "b" }])
        .mockResolvedValueOnce([{ user_id: "b" }])
        .mockResolvedValueOnce([{ envelope: "test" }])
        .mockResolvedValueOnce(first ? [{ user_id: "b" }] : []);
      expect(await checkPasswordFactor("b", "287082")).toBe(first);
    }
  } finally {
    now.mockRestore();
  }
});

it("reports a missing service binding to the settings page and denies login", async () => {
  const missing = () => {
    throw new Error("service binding unavailable");
  };
  vi.mocked(adminDb)
    .mockImplementationOnce(missing)
    .mockImplementationOnce(missing);
  expect(await factorState("a").catch(() => "unavailable")).toBe("unavailable");
  await expect(checkPasswordFactor("a", "")).rejects.toThrow(
    "service binding unavailable"
  );
  expect(execute).not.toHaveBeenCalled();
});
