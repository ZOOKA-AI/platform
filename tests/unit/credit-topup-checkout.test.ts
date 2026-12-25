import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireTestFixture } from "./require-test-fixture";

const mocks = vi.hoisted(() => ({
  balance: vi.fn(),
  create: vi.fn(),
  workspace: vi.fn(),
  selectedWorkspace: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
  requireWorkspaceRole: mocks.workspace,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
  withTenantPage: (page: unknown) => page,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => mocks.selectedWorkspace() }),
}));
vi.mock("@/lib/saas/credits", () => ({ creditBalance: mocks.balance }));
vi.mock("@/lib/saas/credit-topup", async (original) => ({
  ...(await original<typeof import("@/lib/saas/credit-topup")>()),
  getTopupStripe: () => ({ checkout: { sessions: { create: mocks.create } } }),
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));

import { POST } from "@/app/(chat)/api/credits/topup/route";
import CreditsPage from "@/app/(chat)/workspace/billing/credits/page";

const admin = {
  organizationId: "workspace-a",
  role: "admin",
  user: { type: "regular", id: "user-a" },
};
function checkout(
  id?: string,
  pack = "mini",
  displayedOrganizationId: string | null = admin.organizationId
) {
  return POST(
    new Request("https://example.test/api/credits/topup", {
      method: "POST",
      headers: id === undefined ? {} : { "Idempotency-Key": id },
      body: JSON.stringify({
        pack,
        ...(displayedOrganizationId === null
          ? {}
          : { displayedOrganizationId }),
      }),
    })
  );
}
const page = async () =>
  renderToStaticMarkup(
    await CreditsPage({ searchParams: Promise.resolve({}) })
  );
const providerKeys = () =>
  mocks.create.mock.calls.map(([, options]) => options.idempotencyKey);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("CREDITS_TOPUP_ENABLED", "true");
  vi.stubEnv("STRIPE_SECRET_KEY_TEST", "sk_test_fixture");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET_TEST", "whsec_fixture");
  mocks.workspace.mockResolvedValue(admin);
  mocks.balance.mockResolvedValue(0);
  mocks.create.mockResolvedValue({
    id: "cs_test",
    livemode: false,
    url: "https://checkout.stripe.com/test",
  });
});
afterEach(() => vi.unstubAllEnvs());

it("blocks both entry points when the ledger is unreadable", async () => {
  mocks.balance.mockRejectedValue(new Error("ledger unavailable"));
  const html = await page();
  expect(html).toContain("Test credit checkout is unavailable");
  expect(html).not.toContain("<form");
  const response = await checkout();
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: "credits_ledger_unavailable",
  });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("shows the form and creates a session with an empty, readable ledger", async () => {
  const html = await page();
  expect(html).toContain("<form");
  expect(html).toContain("Test balance: 0");
  const response = await checkout();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ balance: 0, credits: 500 });
  expect(mocks.balance).toHaveBeenCalledWith(admin.organizationId);
});

it("reuses the provider key after an ambiguous failure and isolates each new attempt, actor, workspace and pack", async () => {
  const id = randomUUID();
  mocks.create.mockRejectedValueOnce(new Error("lost session response"));
  expect((await checkout(id)).status).toBe(502);
  expect((await checkout(id)).status).toBe(200);
  await checkout(randomUUID());
  await checkout(id, "basic");
  mocks.workspace.mockResolvedValue({
    ...admin,
    user: { ...admin.user, id: "user-b" },
  });
  await checkout(id);
  mocks.workspace.mockResolvedValue({
    ...admin,
    organizationId: "workspace-b",
  });
  await checkout(id, "mini", "workspace-b");
  const [failedKey, retryKey, ...otherKeys] = providerKeys();
  expect(failedKey).toBe(retryKey);
  expect(new Set([retryKey, ...otherKeys]).size).toBe(5);
});

it("treats requests without an idempotency key as new purchases and returns the identifier for retries", async () => {
  mocks.create.mockRejectedValueOnce(new Error("lost session response"));
  const failed = await checkout();
  const retryId = failed.headers.get("Idempotency-Key");
  expect(retryId).toBeTruthy();
  expect((await checkout(requireTestFixture(retryId))).status).toBe(200);
  expect((await checkout()).status).toBe(200);
  const [first, retry, second] = providerKeys();
  expect(first).toBe(retry);
  expect(first).not.toBe(second);
});

it("rejects malformed caller keys before creating a session", async () => {
  expect((await checkout("invalid")).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
});

it.each(["workspace-b", null])(
  "refuses a mismatched or missing displayed workspace before ledger/provider calls (%s)",
  async (displayedOrganizationId) => {
    const response = await checkout(undefined, "mini", displayedOrganizationId);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "workspace_selection_changed",
    });
    expect(mocks.balance).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  }
);
it("refuses a stale explicit workspace selection before ledger/provider calls", async () => {
  mocks.selectedWorkspace.mockReturnValue({ value: "expired-workspace" });
  const response = await checkout();
  expect(response.status).toBe(409);
  expect(mocks.balance).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
