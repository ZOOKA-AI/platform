import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  fetch: vi.fn(),
  assign: vi.fn(),
  track: vi.fn(),
  billing: { lang: "en" as "ar" | "en", organizationId: "workspace-one" as string | null, isGuest: false },
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
}));
vi.mock("next-auth/react", () => ({ getSession: mocks.session }));
vi.mock("@vercel/analytics", () => ({ track: mocks.track }));
vi.mock("@/components/billing-provider", () => ({ useBilling: () => mocks.billing }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => React.createElement("a", props),
}));

import { PricingCheckoutButton } from "@/components/pricing-checkout-button";

let states: unknown[];
let cursor: number;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockReset().mockResolvedValue({ user: { type: "regular" } });
  mocks.fetch.mockReset();
  mocks.billing.lang = "en";
  mocks.billing.organizationId = "workspace-one";
  mocks.billing.isGuest = false;
  states = [];
  cursor = 0;
  vi.stubGlobal("window", { location: { assign: mocks.assign } });
  vi.stubGlobal("fetch", mocks.fetch);
  vi.mocked(React.useState).mockImplementation(((initial: unknown) => {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index], (value: unknown) => {
      states[index] = typeof value === "function" ? value(states[index]) : value;
    }];
  }) as typeof React.useState);
});

afterEach(() => { vi.unstubAllGlobals(); });

function render() {
  cursor = 0;
  return PricingCheckoutButton({ plan: "business", label: "Choose Business" });
}

function button(node: React.ReactNode): React.ComponentProps<"button"> | undefined {
  let result: React.ComponentProps<"button"> | undefined;
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(child) || result) return;
    result = child.type === "button" ? child.props : button(child.props.children);
  });
  return result;
}

async function click(status: number, body: unknown) {
  mocks.fetch.mockResolvedValueOnce(Response.json(body, { status }));
  const action = button(render());
  expect(action?.disabled).toBe(false);
  await action?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
  expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith("/api/billing/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: "business" }),
  });
  return renderToStaticMarkup(render());
}

// Exercise the component's real click handler and rendered recovery state.
// Session, analytics, and fetch are isolated; no payment or portal is opened.
describe("pricing checkout recovery", () => {
  it("sends a confirmed existing subscription to the billing page's portal UI", async () => {
    await click(409, { error: "This workspace already has a paid subscription" });
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("/workspace/billing");
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalledWith("checkout_started", expect.anything());
  });

  it("does not treat an unrelated conflict as an existing subscription", async () => {
    const html = await click(409, { error: "Another checkout request is pending" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(html).toContain("Another checkout request is pending");
  });

  it.each(["ar", "en"] as const)("explains a signed-in member's billing restriction (%s)", async (lang) => {
    mocks.billing.lang = lang;
    const html = await click(403, { error: "Workspace admin access required" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(html).toContain(lang === "ar" ? "مالكي مساحة العمل ومسؤوليها" : "workspace owners and admins");
    expect(html).not.toContain("/register");
  });

  it.each(["ar", "en"] as const)("explains the launch restriction without asking for another account (%s)", async (lang) => {
    mocks.billing.lang = lang;
    const html = await click(403, { error: "launch_allowlist_only" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(html).toContain(lang === "ar" ? "أثناء الإطلاق" : "during the launch");
    expect(html).not.toContain("launch_allowlist_only");
  });

  it.each([null, { user: { type: "guest" } }])("preserves sign-up for a visitor receiving the ambiguous 403 (%j)", async (session) => {
    mocks.billing.organizationId = null;
    mocks.billing.isGuest = true;
    mocks.session.mockResolvedValue(session);
    await click(403, { error: "Workspace admin access required" });
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("/register?next=%2Fpricing");
  });

  it("still sends a guest with their own workspace to registration", async () => {
    mocks.billing.organizationId = "guest-workspace";
    mocks.billing.isGuest = true;
    mocks.session.mockResolvedValue({ user: { type: "guest" } });
    await click(403, { error: "Workspace admin access required" });
    expect(mocks.session).toHaveBeenCalledOnce();
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("/register?next=%2Fpricing");
  });

  it("preserves sign-up for an unauthenticated 401", async () => {
    mocks.billing.organizationId = null;
    mocks.billing.isGuest = true;
    mocks.session.mockResolvedValue(null);
    await click(401, { error: "unauthorized" });
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("/register?next=%2Fpricing");
  });

  it.each([401, 403])("helps a registered user with no workspace instead of looping through registration (%i)", async (status) => {
    mocks.billing.organizationId = null;
    mocks.billing.isGuest = true;
    const html = await click(status, { error: status === 401 ? "unauthorized" : "Workspace admin access required" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(html).toContain('href="/workspace"');
    expect(html).toContain("Open your workspace");
    expect(html).not.toContain("/register");
  });

  it("does not turn an unknown authorization failure into registration", async () => {
    const html = await click(403, { error: "other_access_restriction" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(html).toContain("not allowed to start checkout");
  });

  it("keeps successful new checkout navigation unchanged", async () => {
    await click(200, { url: "https://checkout.example.test/session" });
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("https://checkout.example.test/session");
    expect(mocks.track).toHaveBeenCalledWith("checkout_started", { plan: "business" });
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it.each(["transport", "http", "json"] as const)("keeps a known regular member out of registration when NextAuth returns null after a %s failure", async (failure) => {
    const actualAuth = await vi.importActual<typeof import("next-auth/react")>("next-auth/react");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      if (failure === "transport") {
        mocks.fetch.mockRejectedValueOnce(new Error("session unavailable"));
      } else if (failure === "http") {
        mocks.fetch.mockResolvedValueOnce(Response.json({ message: "session unavailable" }, { status: 503 }));
      } else {
        mocks.fetch.mockResolvedValueOnce(new Response("invalid session JSON"));
      }
      // Installed NextAuth swallows these failures and returns null; it does
      // not reject. Preserve that actual result at the component boundary.
      const failedSession = await actualAuth.getSession({ broadcast: false });
      expect(failedSession).toBeNull();
      expect(mocks.fetch).toHaveBeenCalledOnce();
      mocks.session.mockResolvedValue(failedSession);
    } finally {
      log.mockRestore();
    }
    mocks.fetch.mockReset();
    const html = await click(403, { error: "Workspace admin access required" });
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(html).toContain("workspace owners and admins");
    expect(button(render())?.disabled).toBe(false);
  });

  it("rechecks a previously regular account's session after a true 401", async () => {
    mocks.session.mockResolvedValue(null);
    await click(401, { error: "unauthorized" });
    expect(mocks.session).toHaveBeenCalledOnce();
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith("/register?next=%2Fpricing");
  });
});
