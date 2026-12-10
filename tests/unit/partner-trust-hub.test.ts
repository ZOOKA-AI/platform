import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import PartnerJoinPage, {
  metadata as joinMetadata,
} from "@/app/(chat)/partners/join/page";
import PartnersPage, {
  metadata as partnersMetadata,
} from "@/app/(chat)/partners/page";
import { GET as redirectToWhatsApp } from "@/app/wa/route";

const { getCookie } = vi.hoisted(() => ({ getCookie: vi.fn() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: getCookie }),
}));

vi.mock("@/components/marketing/site-header", () => ({
  SiteHeader: () => null,
}));

describe("public partner and trust pages", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    { dir: "rtl", heading: "الشركاء والثقة", lang: "ar" },
    { dir: "ltr", heading: "Partners and Trust", lang: "en" },
  ])(
    "exposes the partner and security resources in $lang",
    async ({ dir, heading, lang }) => {
      getCookie.mockReturnValue({ value: lang });
      const markup = renderToStaticMarkup(await PartnersPage());
      const policy = readFileSync("SECURITY.md", "utf8");

      expect(markup).toContain(`dir="${dir}" lang="${lang}"`);
      expect(markup).toContain(heading);
      expect(markup).toContain('id="trust"');
      for (const href of [
        "#trust",
        "/partners/join",
        "/developer",
        "/pricing",
        "/contact",
        "/privacy",
        "/terms",
        "/.well-known/security.txt",
        "https://github.com/ZOOKA-AI/platform/blob/main/SECURITY.md",
      ]) {
        expect(markup).toContain(`href="${href}"`);
      }

      expect(policy).toContain("Email: security@zooka-ai.com");
      expect(markup).toContain('href="mailto:security@zooka-ai.com"');
      expect(markup).not.toContain("20%");
      expect(partnersMetadata.description).not.toContain("20%");
    }
  );

  it.each(["ar", "en"])(
    "opens the appropriate email draft and available contact paths in %s",
    async (lang) => {
      vi.stubEnv("SUPPORT_WHATSAPP_PHONE", "+1 (202) 555-0191");
      getCookie.mockReturnValue({ value: lang });
      const markup = renderToStaticMarkup(await PartnerJoinPage());

      const href = markup.match(/href="(mailto:[^"]+)"/)?.[1];
      const draft = new URL(href?.replaceAll("&amp;", "&") ?? "");
      expect(draft.pathname).toBe("info@zooka-ai.com");
      expect(draft.searchParams.get("subject")).toBe(
        lang === "ar" ? "طلب شراكة مع زوكا" : "ZOOKA AI partnership request"
      );
      expect(markup).toContain(
        `href="/wa?intent=partnership&amp;lang=${lang}"`
      );
      expect(markup).toContain('href="/contact"');
      expect(markup).toContain('href="/partners"');
      const visibleCopy = markup.replace(/<[^>]*>/g, " ");
      expect(visibleCopy).not.toMatch(
        /20%|خلال يوم عمل|within one business day/
      );
      expect(joinMetadata.description).not.toContain("20%");
    }
  );

  it.each([
    { lang: "ar", phrase: "مناقشة شراكة مع زوكا" },
    { lang: "en", phrase: "discuss a partnership with ZOOKA AI" },
  ])("opens the appropriate partnership draft in $lang", ({ lang, phrase }) => {
    vi.stubEnv("SUPPORT_WHATSAPP_PHONE", "+1 (202) 555-0191");
    const url = new URL("/wa?intent=partnership", "https://zooka-ai.com");
    url.searchParams.set("lang", lang);
    const response = redirectToWhatsApp(new Request(url));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin).toBe("https://wa.me");
    expect(location.pathname).toBe("/12025550191");
    expect(location.searchParams.get("text")).toContain(phrase);
  });

  it("preserves the default pricing draft", () => {
    vi.stubEnv("SUPPORT_WHATSAPP_PHONE", "+1 (202) 555-0191");
    const response = redirectToWhatsApp(new Request("https://zooka-ai.com/wa"));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("text")).toBe(
      "مرحبًا، عايز أعرف باقات ZOOKA-AI والتسعير."
    );
  });

  it("uses the contact page when WhatsApp is not configured", () => {
    vi.stubEnv("SUPPORT_WHATSAPP_PHONE", "");
    const response = redirectToWhatsApp(
      new Request("https://zooka-ai.com/wa?intent=partnership")
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://zooka-ai.com/contact"
    );
  });

  it("only offers the WhatsApp action when it is configured", async () => {
    vi.stubEnv("SUPPORT_WHATSAPP_PHONE", "");
    getCookie.mockReturnValue({ value: "en" });
    const markup = renderToStaticMarkup(await PartnerJoinPage());
    expect(markup).toContain("Send a request by email");
    expect(markup).not.toContain("/wa?intent=partnership");
  });

  it("publishes the official security disclosure contact and policy", () => {
    const fields = Object.fromEntries(
      readFileSync("public/.well-known/security.txt", "utf8")
        .trim()
        .split("\n")
        .map((line) => {
          const colon = line.indexOf(":");
          return [line.slice(0, colon), line.slice(colon + 1).trim()];
        })
    );
    const policy = readFileSync("SECURITY.md", "utf8");
    expect(fields.Contact).toBe("mailto:security@zooka-ai.com");
    expect(policy).toContain(fields.Contact.replace("mailto:", "Email: "));
    expect(fields.Canonical).toBe(
      "https://zooka-ai.com/.well-known/security.txt"
    );
    expect(fields.Policy).toBe(
      "https://github.com/ZOOKA-AI/platform/blob/main/SECURITY.md"
    );
    expect(fields["Preferred-Languages"]).toBe("ar, en");
    expect(Number.isNaN(Date.parse(fields.Expires))).toBe(false);
  });
});
