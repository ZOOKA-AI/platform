import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/account/export/route";
import { ACCOUNT_EXPORT_FORMAT } from "@/lib/account/export";

const f = vi.hoisted(() => ({
  context: vi.fn(),
  rows: vi.fn(),
  profile: vi.fn(),
  tenant: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: f.context }));
vi.mock("@/lib/db/account-export", () => ({ readAccountExportRows: f.rows }));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantTransaction: f.tenant }));
vi.mock("@/lib/settings/profile-action", () => ({ loadProfile: f.profile }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/ratelimit", () => ({ checkIpRateLimit: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const user = {
  id: "u1",
  type: "regular",
  email: "u1@example.test",
  organizationId: "o1",
};
const download = () =>
  GET(
    new Request(
      "https://example.invalid/api/account/export?userId=u2&organizationId=o2"
    )
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  f.tenant.mockImplementation((_scope, work) => work());
  f.context.mockResolvedValue({ user });
  f.rows.mockResolvedValue({
    user,
    memberships: [],
    chats: [],
    messages: [],
    documents: [],
    usageEvents: [],
    memories: [],
  });
});
afterEach(() => vi.unstubAllEnvs());

const jpeg = "data:image/jpeg;base64,/9j/AAAA";
it.each([
  { name: "علي", photo: jpeg },
  { name: "علي", photo: "" },
  { name: "", photo: jpeg },
])(
  "exports only the signed-in user's custom profile (%j)",
  async ({ name, photo }) => {
    f.profile.mockResolvedValue({ name, photo, other: "not exported" });
    const response = await download();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(f.tenant).toHaveBeenCalledWith(
      { userId: user.id, organizationId: user.organizationId },
      expect.any(Function)
    );
    expect(f.rows).toHaveBeenCalledWith(user.id);
    expect(f.profile).toHaveBeenCalledWith(user.id);
    const result = await response.json();
    expect(result.format).toBe(ACCOUNT_EXPORT_FORMAT);
    expect(result.account).toEqual({
      id: user.id,
      email: user.email,
      displayName: name,
      photo,
    });
  }
);

it.each([null, { name: "", photo: "" }])(
  "keeps the original export when the profile is unavailable or reset (%j)",
  async (profile) => {
    f.profile.mockResolvedValue(profile);
    const response = await download();
    expect(response.status).toBe(200);
    expect((await response.json()).account).toEqual({
      id: user.id,
      email: user.email,
    });
  }
);

it("never looks up profile data for a guest", async () => {
  f.context.mockResolvedValue({ user: { ...user, type: "guest" } });
  expect((await download()).status).toBe(401);
  expect(f.profile).not.toHaveBeenCalled();
});
