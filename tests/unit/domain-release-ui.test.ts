import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { DomainOrder } from "@/components/domain-order";
import { DomainsPanel } from "@/components/domains-panel";
import { SiteEditor } from "@/components/site-editor";
import { domainWriteAccess } from "@/lib/domains/release";

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
}));

function state(...values: unknown[]) {
  for (const value of values) {
    vi.mocked(useState).mockReturnValueOnce([value, vi.fn()]);
  }
}
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

const domain = "example.com";
const draft = "<p>Draft</p>";
const site = "example";

test.each(["ar", "en"] as const)(
  "quotes and verification stay available without payment or publish in %s",
  (lang) => {
    vi.stubEnv("VERCEL_ENV", "production");
    const writes = domainWriteAccess();
    state(
      10,
      "",
      {
        id: "offer",
        price: "10.00",
        icannFee: "0.20",
        account: "sample",
        domain,
        operation: "REGISTER",
        years: 10,
      },
      false,
      ""
    );
    const quote = renderToStaticMarkup(
      createElement(DomainOrder, {
        lang,
        domain,
        site,
        live: writes.orders,
        launch: writes.hosting && writes.dns,
      })
    );
    expect(quote).toContain("102.00");
    expect(quote).toContain(
      lang === "ar" ? "سعر التسجيل" : "Registration quote"
    );
    expect(quote).not.toMatch(
      /name="(consent|launch|FirstName)"|type="submit"/
    );
    state(
      domain,
      [],
      site,
      [],
      undefined,
      { host: "_zooka.example.com", value: "proof" },
      "",
      false
    );
    const panel = renderToStaticMarkup(
      createElement(DomainsPanel, {
        lang,
        owner: true,
        sandbox: null,
        dnsWrites: writes.dns,
        live: writes.orders,
      })
    );
    expect(panel).toContain("_zooka.example.com TXT proof");
    expect(panel).not.toContain("Vercel DNS");
    expect(panel).not.toMatch(/Namecheap جديد|empty Namecheap zone/);
    state(
      [],
      site,
      "",
      "",
      draft,
      { version: 1, history: [draft], deployment: "dpl_example" },
      domain,
      "",
      false,
      ""
    );
    const editor = renderToStaticMarkup(
      createElement(SiteEditor, { lang, publish: writes.hosting })
    );
    expect(editor).toMatch(
      /<button[^>]* disabled=""[^>]*>(نشر النسخة المحفوظة|Publish saved revision)<\/button>/
    );
    expect(editor).toMatch(
      /<button[^>]* disabled=""[^>]*>(تفعيل النطاق وHTTPS|Enable domain and HTTPS)<\/button>/
    );
    expect(editor).toMatch(
      /<button(?![^>]*disabled=)[^>]*>(تحقق من النشر والشهادة|Verify release and TLS)<\/button>/
    );
  }
);
