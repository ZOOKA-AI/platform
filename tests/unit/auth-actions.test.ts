import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  getUser: vi.fn(),
  createUser: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/app/(auth)/auth", () => ({ signIn: mocks.signIn }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
}));
// after() needs a live request scope; run the deferred work inline in tests.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    Promise.resolve().then(task);
  },
}));
vi.mock("@/lib/affiliate", () => ({
  REFERRAL_COOKIE: "referral",
  recordReferralEvent: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => ({
  getUser: mocks.getUser,
  createUser: mocks.createUser,
  consumePasswordResetToken: vi.fn(),
  createPasswordResetToken: vi.fn(),
}));
vi.mock("@/lib/email/send", () => ({
  sendWelcomeEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
  sendExistingAccountNotice: vi.fn(),
}));

import { login, register } from "@/app/(auth)/actions";
import { DatabaseUnavailableError } from "@/lib/db/diagnostics";

function form(email = " User@Example.Test ") {
  const data = new FormData();
  data.set("email", email);
  data.set("password", "valid-password");
  return data;
}
beforeEach(() => vi.resetAllMocks());
test("login trims email and keeps password errors separate from database outages", async () => {
  mocks.signIn.mockResolvedValueOnce(undefined);
  expect(await login({ status: "idle" }, form())).toEqual({
    status: "success",
  });
  expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
    email: "User@Example.Test",
    password: "valid-password",
    redirect: false,
  });
  mocks.signIn.mockRejectedValueOnce(new Error("CredentialsSignin"));
  expect(await login({ status: "idle" }, form())).toEqual({ status: "failed" });
  mocks.signIn.mockRejectedValueOnce({
    cause: { err: new DatabaseUnavailableError() },
  });
  expect(await login({ status: "idle" }, form())).toEqual({
    status: "unavailable",
  });
});
test.each(["012345", "a".repeat(32)])(
  "embedded login forwards a supplied factor unchanged and preserves password whitespace",
  async (code) => {
    const data = form();
    data.set("password", "  synthetic password  ");
    data.set("factorCode", code);
    await login({ status: "idle" }, data);
    expect(mocks.signIn).toHaveBeenCalledWith("credentials", {
      email: "User@Example.Test",
      password: "  synthetic password  ",
      factorCode: code,
      redirect: false,
    });
  }
);
test("embedded login allows an empty factor and rejects oversized input before authentication", async () => {
  const data = form();
  data.set("factorCode", "");
  expect(await login({ status: "idle" }, data)).toEqual({ status: "success" });
  expect(mocks.signIn.mock.calls[0][1]).not.toHaveProperty("factorCode");
  data.set("factorCode", "a".repeat(33));
  expect(await login({ status: "idle" }, data)).toEqual({
    status: "invalid_data",
  });
  expect(mocks.signIn).toHaveBeenCalledOnce();
});
test("registration reports database unavailability without attempting login", async () => {
  mocks.getUser.mockRejectedValueOnce(new DatabaseUnavailableError());
  expect(await register({ status: "idle" }, form())).toEqual({
    status: "unavailable",
  });
  expect(mocks.signIn).not.toHaveBeenCalled();
});
test("oversized account emails fail validation before database access", async () => {
  expect(
    await login({ status: "idle" }, form(`${"a".repeat(65)}@example.test`))
  ).toEqual({ status: "invalid_data" });
  expect(mocks.signIn).not.toHaveBeenCalled();
});

test("registration gives the same answer whether or not the address is taken", async () => {
  // First read: no account. Second read (after createUser): the new row.
  mocks.getUser
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ id: "u2", email: "user@example.test" }]);
  const fresh = await register({ status: "idle" }, form());

  mocks.createUser.mockReset();
  mocks.getUser.mockResolvedValue([{ id: "u1", email: "user@example.test" }]);
  const taken = await register({ status: "idle" }, form());

  expect(fresh).toEqual({ status: "check_email" });
  expect(taken).toEqual({ status: "check_email" });
  expect(mocks.signIn).not.toHaveBeenCalled();
});

test("a cookie store that cannot be read never fails a sign-up", async () => {
  // The attribution read is optional: outside a request scope `cookies()` throws, and
  // registration must still create the account rather than returning an error.
  const { cookies } = await import("next/headers");
  (
    cookies as unknown as { mockImplementationOnce: (fn: () => never) => void }
  ).mockImplementationOnce(() => {
    throw new Error("cookies() was called outside a request scope");
  });
  mocks.getUser
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ id: "u9", email: "user@example.test" }]);

  expect(await register({ status: "idle" }, form())).toEqual({
    status: "check_email",
  });
  expect(mocks.createUser).toHaveBeenCalledWith(
    "user@example.test",
    "valid-password",
    null
  );
});
