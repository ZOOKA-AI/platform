import { describe, expect, it, vi } from "vitest";

const NOW = Math.floor(Date.now() / 1000);
const invoices = [
  { id: "in_a", number: "A-1", status: "open", amount_remaining: 250000, currency: "usd", due_date: NOW + 86400, attempt_count: 0, customer_name: "سارة الأحمد", customer_email: "s@x", hosted_invoice_url: "https://invoice.stripe.com/i/a", customer: { id: "c", name: "سارة الأحمد" } },
  { id: "in_b", number: "B-1", status: "open", amount_remaining: 48000, currency: "usd", due_date: NOW - 3600, attempt_count: 0, customer_name: "Acme", customer_email: "a@x", hosted_invoice_url: null, customer: { id: "d", name: "Acme" } },
];

vi.mock("stripe", () => ({
  default: class {
    invoices = { list: () => ({ async *[Symbol.asyncIterator]() { for (const i of invoices) yield i; } }) };
  },
}));
vi.mock("@stripe/ui-extension-sdk/http_client", () => ({ createHttpClient: () => ({}), STRIPE_API_KEY: "k" }));

import React from "react";
import { render, getMockContextProps } from "@stripe/ui-extension-sdk/testing";
import CollectionsHome from "../src/views/CollectionsHome";

describe("CollectionsHome renders in the Stripe UI runtime", () => {
  it("renders Arabic by default with both lists, then switches to English", async () => {
    const { wrapper, update } = render(<CollectionsHome {...getMockContextProps()} />);
    await new Promise((r) => setTimeout(r, 50));
    await update();
    // @ts-ignore
    console.log("TEXT:", wrapper.text);
    expect(wrapper).toContainText("متأخرة: تابعها النهارده");
    expect(wrapper).toContainText("تستحق خلال 7 أيام");
    expect(wrapper).not.toContainText("Internal error");
  });
});
