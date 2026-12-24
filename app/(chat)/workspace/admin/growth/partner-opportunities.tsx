import Link from "next/link";
import { dirOf, type Lang } from "@/lib/i18n";

const REVIEWED_ON = "2026-12-05";

const programs = [
  {
    name: "Cloudflare for Startups",
    href: "https://www.cloudflare.com/startups/",
    ar: "أرصدة سحابية محتملة. راجع أهلية التمويل ومتطلبات بطاقة الدفع ورسوم التجاوز.",
    en: "Potential cloud credits. Check funding eligibility, card requirements, and overage fees.",
  },
  {
    name: "Vercel for Startups",
    href: "https://vercel.com/startups/credits",
    ar: "أرصدة لاستضافة المشروع. راجع شرط الجهة الداعمة المعتمدة والتزامات عقد Enterprise.",
    en: "Potential hosting credits. Check the approved sponsor requirement and Enterprise terms.",
  },
  {
    name: "Google Cloud for Startups — Start",
    href: "https://cloud.google.com/startup/pre-funded",
    ar: "أرصدة للشركات قبل التمويل. راجع عمر الشركة وسجل الأرصدة وخطة التمويل.",
    en: "Credits for pre-funded startups. Check company age, prior credits, and fundraising plans.",
  },
  {
    name: "Supabase Partner Catalog",
    href: "https://supabase.com/partners",
    ar: "فرصة إدراج تكامل. راجع جاهزية الموصل وتوثيقه ومتطلبات الشراكة.",
    en: "Integration listing opportunity. Check connector readiness, documentation, and partner requirements.",
  },
  {
    name: "Stripe Partner Ecosystem",
    href: "https://stripe.com/partners/become-a-partner",
    ar: "فرصة شراكة تقنية. جهّز وصفًا لتكامل يمكن اختباره وراجع شروط الاتفاق.",
    en: "Technology partnership opportunity. Prepare a verifiable Stripe integration and review the terms.",
  },
  {
    name: "AWS Activate Founders",
    href: "https://aws.amazon.com/startups/credits/",
    ar: "أرصدة سحابية محتملة. راجع عمر الشركة ومرحلة التمويل وسجل الأرصدة ومتطلبات الفوترة.",
    en: "Potential cloud credits. Check company age, funding stage, prior credits, and billing requirements.",
  },
  {
    name: "TIEC Start IT",
    href: "https://tiec.gov.eg/English/Programs/Start-IT/Pages/default.aspx",
    ar: "برنامج احتضان في مصر. انتهت الدورة التي رُوجعت. تابع إعلان الدورة التالية.",
    en: "Incubation in Egypt. The reviewed cycle has ended. Check for the next call.",
  },
] as const;

export function PartnerOpportunities({ lang }: { lang: Lang }) {
  const ar = lang === "ar";

  return (
    <section
      aria-labelledby="partner-opportunities-heading"
      className="bg-card space-y-3 rounded-2xl border p-4"
      dir={dirOf(lang)}
    >
      <div>
        <h2 className="font-semibold" id="partner-opportunities-heading">
          {ar ? "فرص الشراكات والدعم" : "Partnership and funding opportunities"}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {ar
            ? "فرص مرصودة تحتاج مراجعة أهلية زوكا وقرار الجهة المانحة."
            : "Potential opportunities are subject to ZOOKA's eligibility and the provider's decision."}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          {ar ? "تاريخ مراجعة المصادر" : "Sources reviewed"}{" "}
          <time dateTime={REVIEWED_ON} dir="ltr">
            {REVIEWED_ON}
          </time>
        </p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {programs.map(({ href, name, ...detail }) => (
          <li className="min-w-0 rounded-lg border p-3" key={href}>
            <h3 className="text-sm font-medium">
              <a className="underline underline-offset-2" href={href}>
                <bdi>{name}</bdi>
              </a>
            </h3>
            <p className="text-muted-foreground mt-1 text-xs">{detail[lang]}</p>
          </li>
        ))}
      </ul>
      <Link
        className="inline-flex min-h-11 items-center text-sm underline"
        href="/admin/referrals"
      >
        {ar
          ? "عرض اشتراكات الإحالة وعمولاتها"
          : "View referral subscriptions and commissions"}
      </Link>
    </section>
  );
}
