import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import IntegrationsPage from "@/app/(chat)/admin/integrations/page";

const fixture = vi.hoisted(() => ({
  userId: "22222222-2222-4222-8222-222222222222",
  allowed: true,
  read: vi.fn(),
  phase: vi.fn(),
}));
const organizationId = "11111111-1111-4111-8111-111111111111";
vi.mock("@/lib/admin/page-guard", () => ({
  adminPageContext: () =>
    fixture.allowed
      ? { organizationId, userId: fixture.userId, lang: "en" }
      : null,
  AdminDenied: () => "Admin denied",
}));
vi.mock("@/lib/admin/sections", () => ({ getIntegrations: fixture.read }));
vi.mock("@/lib/integrations/db-phase", () => ({
  integrationDbPhases: fixture.phase,
}));

beforeEach(() => {
  vi.clearAllMocks();
  fixture.allowed = true;
  fixture.read.mockResolvedValue({ metrics: [], tables: [] });
  fixture.phase.mockImplementation(
    () => async (work: () => Promise<unknown>) => work()
  );
});

it.each([
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
])(
  "passes the current admin member and database phase, not just workspace (%s)",
  async (userId) => {
    fixture.userId = userId;
    renderToStaticMarkup(await IntegrationsPage());
    expect(fixture.phase).toHaveBeenCalledExactlyOnceWith({
      organizationId,
      userId,
    });
    expect(fixture.read).toHaveBeenCalledExactlyOnceWith(
      organizationId,
      userId,
      expect.any(Function)
    );
  }
);

it("refuses access before reading personal connection metadata", async () => {
  fixture.allowed = false;
  expect(renderToStaticMarkup(await IntegrationsPage())).toContain(
    "Admin denied"
  );
  expect(fixture.read).not.toHaveBeenCalled();
  expect(fixture.phase).not.toHaveBeenCalled();
});
