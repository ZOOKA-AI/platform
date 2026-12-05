import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import PrivacyPage from "@/app/privacy/page";
import RefundPage from "@/app/refund/page";
import TermsPage from "@/app/terms/page";
import { LegalPage } from "@/components/legal-page";
import {
  CONTACT_EMAIL,
  fillLegalTokens,
  LEGAL_ADDRESS,
  LEGAL_ENTITY_NAME,
} from "@/lib/legal-entity";

const locale = vi.hoisted(() => ({ value: "ar" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "zooka_lang" ? { value: locale.value } : undefined,
  }),
}));

describe("legal pages name the operator", () => {
  for (const [page, Route] of [
    ["terms", TermsPage],
    ["privacy", PrivacyPage],
    ["refund", RefundPage],
  ] as const) {
    it.each(["ar", "en"] as const)(
      `${page} renders the operator in %s without relying on the footer`,
      async (lang) => {
        locale.value = lang;
        const policy = Route().props.children;
        expect(policy.type).toBe(LegalPage);
        expect(policy.props.page).toBe(page);
        const html = renderToStaticMarkup(await LegalPage({ page }));
        for (const field of [
          LEGAL_ENTITY_NAME[lang],
          LEGAL_ADDRESS[lang],
          CONTACT_EMAIL,
        ]) {
          const escaped = renderToStaticMarkup(
            createElement(Fragment, null, field)
          );
          // Assert booleans so a failure does not dump the licensed identity to CI logs.
          expect(escaped.length > 0 && html.includes(escaped)).toBe(true);
        }
        expect(/\[[A-Z_]{3,}\]/.test(html)).toBe(false);
      }
    );
  }

  it("the entity is the trading company, not a placeholder", () => {
    expect(/Royal Haroon/i.test(LEGAL_ENTITY_NAME.en)).toBe(true);
    expect(/Ras Al Khaimah/i.test(LEGAL_ADDRESS.en)).toBe(true);
    expect(/@zooka-ai\.com$/.test(CONTACT_EMAIL)).toBe(true);
  });

  it("fillLegalTokens leaves no raw token behind", () => {
    const out = fillLegalTokens(
      "[LEGAL_ENTITY_NAME] — [LEGAL_ADDRESS] — [CONTACT_EMAIL]",
      "ar"
    );
    expect(out.includes("[LEGAL_")).toBe(false);
    expect(out.includes(LEGAL_ENTITY_NAME.ar)).toBe(true);
  });
});
