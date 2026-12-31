import {
  BookOpen,
  Briefcase,
  Code2,
  Globe,
  Link2,
  MessageCircle,
  Phone,
  Play,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ZookaLogoV2 } from "@/components/brand/zooka-logo";
import { LanguageToggle } from "@/components/language-toggle";
import type { Lang } from "@/lib/i18n";
import {
  BRAND_PROFILE_PATHS,
  BRAND_PROFILE_SLUGS,
  type BrandLinkIcon,
  type BrandLinkProfileData,
  type BrandProfileLink,
  type BrandSlug,
  getBrandLinkProfile,
  profileCanonicalUrl,
} from "@/lib/marketing/brand-link-profiles";
import styles from "./brand-link-profile.module.css";
import { BrandProfileShare } from "./brand-profile-share";

const icons = {
  website: Globe,
  book: BookOpen,
  message: MessageCircle,
  phone: Phone,
  social: Link2,
  developer: Code2,
  video: Play,
  work: Briefcase,
} satisfies Record<BrandLinkIcon, typeof Globe>;

export function BrandLinkNavigation({
  lang,
  active,
}: {
  lang: Lang;
  active?: BrandSlug;
}) {
  return (
    <nav
      aria-label={
        lang === "ar" ? "بطاقات روابط المنظومة" : "Ecosystem link cards"
      }
      className={styles.nav}
    >
      <p className={styles.navTitle}>
        {lang === "ar" ? "بطاقات الروابط" : "Link cards"}
      </p>
      <ul className={styles.navList}>
        {BRAND_PROFILE_SLUGS.map((slug) => {
          const p = getBrandLinkProfile(slug);
          if (!p) {
            return null;
          }
          return (
            <li key={slug}>
              <Link
                aria-current={slug === active ? "page" : undefined}
                className={styles.navLink}
                href={BRAND_PROFILE_PATHS[slug]}
                prefetch={false}
              >
                {p.title[lang]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ProfileLink({ link, lang }: { link: BrandProfileLink; lang: Lang }) {
  const Icon = icons[link.icon];
  const external = link.href.startsWith("https://");
  const content = (
    <>
      <span className={`${styles.icon} ${styles[link.tone]}`}>
        {link.iconPath ? (
          <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
            <path d={link.iconPath} />
          </svg>
        ) : (
          <Icon aria-hidden="true" />
        )}
      </span>
      <span className={styles.linkBody}>
        <span className={styles.linkTitle}>{link.label[lang]}</span>
        {link.detail && (
          <span className={styles.linkDetail}>
            <bdi>{link.detail[lang]}</bdi>
          </span>
        )}
        {external && (
          <span className="sr-only">
            {lang === "ar" ? "يفتح في نافذة جديدة" : "Opens in a new tab"}
          </span>
        )}
      </span>
      <span aria-hidden="true" className={styles.arrow}>
        {external ? "↗" : lang === "ar" ? "←" : "→"}
      </span>
    </>
  );
  if (external) {
    return (
      <a
        className={styles.link}
        href={link.href}
        rel="noopener noreferrer"
        target="_blank"
      >
        {content}
      </a>
    );
  }
  if (link.href.startsWith("tel:")) {
    return (
      <a className={styles.link} href={link.href}>
        {content}
      </a>
    );
  }
  return (
    <Link className={styles.link} href={link.href} prefetch={false}>
      {content}
    </Link>
  );
}

export function BrandLinkProfile({
  profile,
  lang,
  extra,
}: {
  profile: BrandLinkProfileData;
  lang: Lang;
  extra?: ReactNode;
}) {
  const ar = lang === "ar";
  return (
    <div
      className={`${styles.page} ${styles[profile.slug]}`}
      data-brand-link-profile={profile.slug}
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
    >
      <main className={styles.profile}>
        <div className={styles.top}>
          <Link
            className={styles.toolButton}
            href="/explore#ecosystem"
            prefetch={false}
          >
            {ar ? "المنظومة" : "Ecosystem"}
          </Link>
          <LanguageToggle className={styles.toolButton} lang={lang} />
        </div>
        <BrandProfileShare
          lang={lang}
          title={profile.title[lang]}
          url={profileCanonicalUrl(profile.slug)}
        />
        <header className={styles.hero}>
          <div aria-hidden="true" className={styles.emblem}>
            {profile.slug === "zooka" ? (
              <ZookaLogoV2 height={72} />
            ) : (
              profile.monogram
            )}
          </div>
          <h1 className={styles.title}>{profile.title[lang]}</h1>
          <p className={styles.bio}>{profile.bio[lang]}</p>
          <p className={styles.domain}>
            <bdi dir="ltr">{new URL(profile.officialSite).hostname}</bdi>
          </p>
        </header>
        <ul
          aria-label={ar ? "روابط الجهة" : "Profile links"}
          className={styles.list}
        >
          {profile.links.map((link) => (
            <li key={link.id}>
              <ProfileLink lang={lang} link={link} />
            </li>
          ))}
        </ul>
        {profile.note && <p className={styles.note}>{profile.note[lang]}</p>}
        {extra && (
          <details className={styles.details}>
            <summary>
              {ar
                ? "كل الحسابات الرسمية وحالة المراجعة"
                : "All official accounts and review status"}
            </summary>
            {extra}
          </details>
        )}
        <BrandLinkNavigation active={profile.slug} lang={lang} />
        <p className={styles.rules}>
          {ar ? "بطاقة روابط عامة" : "Public link card"} ·{" "}
          <Link href="/privacy" prefetch={false}>
            {ar ? "الخصوصية" : "Privacy"}
          </Link>{" "}
          ·{" "}
          <Link href="/terms" prefetch={false}>
            {ar ? "الشروط" : "Terms"}
          </Link>
        </p>
      </main>
    </div>
  );
}
