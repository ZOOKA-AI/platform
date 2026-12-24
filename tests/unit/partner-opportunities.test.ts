import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PartnerOpportunities } from "@/app/(chat)/workspace/admin/growth/partner-opportunities";

const officialPrograms = [
  "https://www.cloudflare.com/startups/",
  "https://vercel.com/startups/credits",
  "https://cloud.google.com/startup/pre-funded",
  "https://supabase.com/partners",
  "https://stripe.com/partners/become-a-partner",
  "https://aws.amazon.com/startups/credits/",
  "https://tiec.gov.eg/English/Programs/Start-IT/Pages/default.aspx",
];

describe("partner opportunities", () => {
  it.each([
    ["ar", "rtl", "تحتاج مراجعة أهلية زوكا", "تابع إعلان الدورة التالية"],
    ["en", "ltr", "subject to ZOOKA", "Check for the next call"],
  ] as const)(
    "renders prospect evidence in %s",
    (lang, dir, notice, nextCall) => {
      const html = renderToStaticMarkup(
        createElement(PartnerOpportunities, { lang })
      );

      expect(html).toContain(`dir="${dir}"`);
      expect(html).toContain(notice);
      expect(html).toContain(nextCall);
      expect(html).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}"/i);
      expect(html.match(/<li /g)).toHaveLength(officialPrograms.length);
      for (const href of officialPrograms) {
        expect(html).toContain(`href="${href}"`);
      }
      expect(html).toContain('href="/admin/referrals"');
    }
  );
});
