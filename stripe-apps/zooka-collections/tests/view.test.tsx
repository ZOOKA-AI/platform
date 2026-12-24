import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

const NOW = Math.floor(Date.now() / 1000);
const invoices = [
  {
    id: "in_a",
    number: "A-1",
    status: "open",
    amount_remaining: 250_000,
    currency: "usd",
    due_date: NOW + 86_400,
    attempt_count: 0,
    customer_name: "سارة الأحمد",
    customer_email: "s@x",
    hosted_invoice_url: "https://invoice.stripe.com/i/a",
    customer: { id: "c", name: "سارة الأحمد" },
  },
  {
    id: "in_b",
    number: "B-1",
    status: "open",
    amount_remaining: 48_000,
    currency: "usd",
    due_date: NOW - 3600,
    attempt_count: 0,
    customer_name: "Acme",
    customer_email: "a@x",
    hosted_invoice_url: null,
    customer: { id: "d", name: "Acme" },
  },
];

vi.mock("stripe", () => ({
  default: class {
    invoices = {
      list: () => ({
        async *[Symbol.asyncIterator]() {
          for (const i of invoices) {
            yield i;
          }
        },
      }),
    };
  },
}));
vi.mock("@stripe/ui-extension-sdk/http_client", () => ({
  createHttpClient: () => ({}),
  STRIPE_API_KEY: "k",
}));

import { getMockContextProps, render } from "@stripe/ui-extension-sdk/testing";
import { Banner, ContextView } from "@stripe/ui-extension-sdk/ui";
import { dueSoonReason } from "../src/lib/rank";
import CollectionsHome from "../src/views/collections";

vi.mock("../src/lib/rank", async (original) => {
  const ranking = await original<typeof import("../src/lib/rank")>();
  return { ...ranking, dueSoonReason: vi.fn(ranking.dueSoonReason) };
});

describe("CollectionsHome renders in the Stripe UI runtime", () => {
  it("binds the default drawer to the exported Stripe view file", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../stripe-app.json", import.meta.url), "utf8")
    );
    const name = CollectionsHome.name;
    expect(name).toBe("collections");
    expect(manifest.ui_extension.views).toContainEqual({
      viewport: "stripe.dashboard.drawer.default",
      component: name,
    });
    expect(
      existsSync(new URL(`../src/views/${name}.tsx`, import.meta.url))
    ).toBe(true);
  });

  it("renders Arabic by default with both lists, then switches to English", async () => {
    const { wrapper, update } = render(
      createElement(CollectionsHome, getMockContextProps())
    );
    await vi.waitFor(async () => {
      await update();
      expect(wrapper).toContainText("متأخرة: تابعها النهارده");
    });
    expect(wrapper).toContainText("تستحق خلال 7 أيام");
    expect(wrapper).not.toContainText("Internal error");
    expect(wrapper.find(Banner, { type: "critical" })).toBeNull();
    const view = wrapper.find(ContextView);
    expect(view).not.toBeNull();
    await view?.triggerKeypath("actions.children[0].props.onPress");
    await update();
    expect(wrapper).toContainText("Overdue: follow up today");
    expect(wrapper).toContainText("Due within 7 days");
  });

  it("catches a render failure and keeps the error in the drawer", async () => {
    const message = "render failed ".repeat(40);
    const reason = vi.mocked(dueSoonReason);
    const originalReason = reason.getMockImplementation();
    reason.mockImplementation(() => {
      throw new Error(message);
    });
    try {
      const { wrapper, update } = render(
        createElement(CollectionsHome, getMockContextProps())
      );
      await vi.waitFor(async () => {
        await update();
        expect(wrapper.find(Banner)).toHaveProps({
          title: "خطأ داخلي / Internal error",
          description: `Error: ${message}`.slice(0, 300),
          type: "critical",
        });
      });
    } finally {
      if (originalReason) {
        reason.mockImplementation(originalReason);
      }
    }
  });
});
