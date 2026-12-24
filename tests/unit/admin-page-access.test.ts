import { describe, expect, it, vi } from "vitest";
import { adminPageDenial } from "@/lib/auth/admin-page-access";

const id = "6f1c2a7e-3b4d-4c5e-8f90-123456789abc";

describe("admin page status guard", () => {
  it.each(["/administer", "/workspace/admin", "/api/admin/users", "/"])(
    "leaves unrelated path %s alone",
    async (path) => {
      const read = vi.fn(async () => null);
      expect(await adminPageDenial(path, id, read)).toBeNull();
      expect(read).not.toHaveBeenCalled();
    }
  );

  for (const path of ["/admin", "/admin/users", "/admin/referrals"]) {
    it.each([null, "owner", "member", "unknown", "admin", "super_admin"])(
      `${path} checks authoritative role %s`,
      async (role) => {
        const read = vi.fn(async () => role);
        const audit = vi.fn(async () => undefined);
        const response = await adminPageDenial(path, id, read, audit);
        expect(read).toHaveBeenCalledExactlyOnceWith(id);
        if (role === "admin" || role === "super_admin") {
          expect(response).toBeNull();
          expect(audit).not.toHaveBeenCalled();
        } else {
          expect(response?.status).toBe(403);
          expect(response?.headers.get("cache-control")).toBe(
            "private, no-store"
          );
          expect(await response?.text()).toContain(
            "platform administrators only"
          );
          expect(audit).toHaveBeenCalledExactlyOnceWith(id);
        }
      }
    );
  }

  it.each([null, undefined, "invalid", {}])(
    "rejects malformed identity",
    async (actor) => {
      const read = vi.fn(async () => "admin");
      expect((await adminPageDenial("/admin", actor, read))?.status).toBe(403);
      expect(read).not.toHaveBeenCalled();
    }
  );

  it("denies even if the role lookup and the denial audit fail", async () => {
    const read = vi.fn(async () => {
      throw new Error("fixture");
    });
    const audit = vi.fn(async () => {
      throw new Error("fixture");
    });
    expect((await adminPageDenial("/admin", id, read, audit))?.status).toBe(
      403
    );
  });
});
