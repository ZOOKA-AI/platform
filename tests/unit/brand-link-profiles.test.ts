import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import {
  BRAND_PROFILE_PATHS,
  BRAND_PROFILE_SLUGS,
  getBrandLinkProfile,
  profileCanonicalUrl,
  SECONDARY_PROFILE_SLUGS,
  zookaProfileSocialLinks,
} from "@/lib/marketing/brand-link-profiles";
import {
  isPublicProfileUrl,
  requestProfileLink,
} from "@/lib/marketing/brand-profile-share";
import { SOCIAL_ACCOUNTS } from "@/lib/social-accounts";

const read = (path: string) => readFileSync(path, "utf8");
const getProfiles = () =>
  BRAND_PROFILE_SLUGS.map((slug) => {
    const p = getBrandLinkProfile(slug);
    if (!p) {
      throw new Error(`Missing profile: ${slug}`);
    }
    return p;
  });

test("five independently named canonical link cards with existing social route only", () => {
  assert.deepEqual(BRAND_PROFILE_SLUGS, [
    "zooka",
    "royal",
    "abrar",
    "quran",
    "zekr",
  ]);
  assert.deepEqual(SECONDARY_PROFILE_SLUGS, [
    "royal",
    "abrar",
    "quran",
    "zekr",
  ]);
  assert.deepEqual(Object.values(BRAND_PROFILE_PATHS), [
    "/social",
    "/links/royal",
    "/links/abrar",
    "/links/quran",
    "/links/zekr",
  ]);
  assert.equal(getBrandLinkProfile("__proto__"), undefined);
  assert.equal(getBrandLinkProfile("unknown"), undefined);
  assert.equal(
    new Set(getProfiles().map((p) => profileCanonicalUrl(p.slug))).size,
    5
  );
});
test("brand domain destinations and Arabic/English copy are exact and distinct", () => {
  assert.deepEqual(
    getProfiles().map((p) => new URL(p.officialSite).origin),
    [
      "https://zooka-ai.com",
      "https://royalharoon.com",
      "https://abrarhomes.com",
      "https://quran.zekr.by.zooka-ai.com",
      "https://zekr.by.zooka-ai.com",
    ]
  );
  for (const p of getProfiles()) {
    assert.equal(p.links[0]?.href, p.officialSite);
    assert.ok(p.title.ar && p.title.en && p.bio.ar && p.bio.en);
    assert.equal(new Set(p.links.map((l) => l.id)).size, p.links.length);
    assert.ok(p.links.every((l) => l.label.ar && l.label.en));
  }
});
test("Quran and ZEKR direct links do not introduce login or payment gates", () => {
  for (const slug of ["quran", "zekr"] as const) {
    const profile = getBrandLinkProfile(slug);
    assert.ok(profile);
    assert.deepEqual(profile.links.map((l) => new URL(l.href).origin).sort(), [
      "https://quran.zekr.by.zooka-ai.com",
      "https://zekr.by.zooka-ai.com",
    ]);
    assert.ok(profile.links.every((l) => l.href.startsWith("https://")));
  }
});
test("source-confirmed Royal and Abrar contact links are exact, no message or guessed socials", () => {
  assert.deepEqual(
    getBrandLinkProfile("royal")?.links.map((l) => l.href),
    [
      "https://royalharoon.com/",
      "https://wa.me/971563177803",
      "tel:+971563177803",
      "https://www.instagram.com/royal_cleaning_uae/",
    ]
  );
  assert.deepEqual(
    getBrandLinkProfile("abrar")?.links.map((l) => l.href),
    [
      "https://abrarhomes.com/",
      "https://wa.me/201019635556",
      "tel:+201019635556",
      "https://www.facebook.com/profile.php?id=61574052772390",
    ]
  );
});
test("official Zooka social pills use canonical live registry and distinguish g.dev external reference", () => {
  const links = zookaProfileSocialLinks();
  assert.ok(links.length > 0);
  for (const link of links) {
    const canonical = SOCIAL_ACCOUNTS.find((a) => a.id === link.id);
    assert.ok(canonical);
    assert.equal(canonical.status, "live");
    assert.equal(link.href, canonical.href);
    assert.equal(link.iconPath, canonical.path);
  }
  assert.ok(links.some((l) => l.href === "https://github.com/ZOOKA-AI"));
  assert.ok(!links.some((l) => l.id === "gdev" || l.id === "reddit"));
  const gdev = getBrandLinkProfile("zooka")?.links.find(
    (l) => l.id === "gdev-reference"
  );
  assert.equal(gdev?.href, "https://g.dev/zooka-ai");
  assert.match(gdev?.detail?.en ?? "", /may be required/);
});
test("links are public direct sites, allowlisted local pages, or explicit business phone links", () => {
  const local = new Set(["/explore", "/blog", "/tv", "/login"]);
  for (const p of getProfiles()) {
    for (const l of p.links) {
      if (l.href.startsWith("/")) {
        assert.ok(local.has(l.href));
      } else if (l.href.startsWith("tel:")) {
        assert.match(l.href, /^tel:\+(?:971563177803|201019635556)$/);
      } else {
        const url = new URL(l.href);
        assert.equal(url.protocol, "https:");
        assert.equal(url.username, "");
        assert.equal(url.password, "");
        assert.equal(url.hash, "");
        assert.ok(
          !url.search ||
            l.href === "https://www.facebook.com/profile.php?id=61574052772390"
        );
      }
    }
  }
});
test("Abrar system sharing and Quran copying use their own canonical public URL", async () => {
  let shared: { title: string; url: string } | undefined;
  let copied = "";
  const b = {
    share: async (payload: { title: string; url: string }) => {
      shared = payload;
    },
    clipboard: {
      writeText: async (text: string) => {
        copied = text;
      },
    },
  };
  assert.equal(
    await requestProfileLink(
      b,
      "share",
      profileCanonicalUrl("abrar"),
      "Abrar Homes"
    ),
    "shared"
  );
  assert.deepEqual(shared, {
    title: "Abrar Homes",
    url: "https://zooka-ai.com/links/abrar",
  });
  assert.equal(
    await requestProfileLink(b, "copy", profileCanonicalUrl("quran"), "Quran"),
    "copied"
  );
  assert.equal(copied, "https://zooka-ai.com/links/quran");
});
test("share fallback, cancellation, unavailable or failed clipboard do not claim a false share", async () => {
  let copied = "";
  assert.equal(
    await requestProfileLink(
      {
        clipboard: {
          writeText: async (t) => {
            copied = t;
          },
        },
      },
      "share",
      profileCanonicalUrl("royal"),
      "Royal"
    ),
    "copied"
  );
  assert.equal(copied, "https://zooka-ai.com/links/royal");
  assert.equal(
    await requestProfileLink(
      {
        share: async () => {
          throw new DOMException("Canceled", "AbortError");
        },
      },
      "share",
      profileCanonicalUrl("zekr"),
      "ZEKR"
    ),
    "cancelled"
  );
  assert.equal(
    await requestProfileLink({}, "copy", profileCanonicalUrl("quran"), "Quran"),
    "unavailable"
  );
  assert.equal(
    await requestProfileLink(
      {
        clipboard: {
          writeText: async () => {
            throw new Error("No permission");
          },
        },
      },
      "copy",
      profileCanonicalUrl("quran"),
      "Quran"
    ),
    "failed"
  );
});
test("private and altered URL input is rejected before any clipboard or share call", async () => {
  const rejected = [
    "https://zooka-ai.com/workspace",
    "https://zooka-ai.com/social?session=fixture",
    "https://zooka-ai.com/social#hash",
    "https://other.test/social",
    "https://zooka-ai.com/links/zooka",
  ];
  let called = 0;
  const b = {
    share: async () => {
      called++;
    },
    clipboard: {
      writeText: async () => {
        called++;
      },
    },
  };
  for (const url of rejected) {
    assert.equal(isPublicProfileUrl(url), false);
    assert.equal(
      await requestProfileLink(b, "share", url, "fixture"),
      "failed"
    );
  }
  assert.equal(called, 0);
  assert.ok(
    BRAND_PROFILE_SLUGS.every((slug) =>
      isPublicProfileUrl(profileCanonicalUrl(slug))
    )
  );
});
test("public route metadata and share draw from the same record; no duplicate Zooka route", () => {
  const route = read("app/links/[brand]/page.tsx");
  assert.ok(route.includes("SECONDARY_PROFILE_SLUGS.map"));
  assert.ok(route.includes('profile.slug === "zooka"'));
  assert.ok(route.includes("profileCanonicalUrl(profile.slug)"));
  assert.ok(route.includes("alternates: { canonical }"));
  assert.ok(
    route.includes(
      'openGraph: { type: "website", title, description, url: canonical }'
    )
  );
  assert.ok(!route.includes("getWorkspaceContext"));
  const profile = read("components/marketing/brand-link-profile.tsx");
  assert.ok(profile.includes("url={profileCanonicalUrl(profile.slug)}"));
  const social = read("app/social/page.tsx");
  assert.ok(social.includes("SOCIAL_URL = profileCanonicalUrl(profile.slug)"));
  assert.ok(social.includes("sameAs: SAME_AS"));
  assert.ok(social.includes("...OFFICIAL_SAME_AS"));
  assert.ok(social.includes("<SocialHub compact lang={lang} />"));
  assert.ok(!social.includes("<SiteHeader"));
});
test("responsive profile source uses existing logo, five color themes, RTL and explicit native link behavior", () => {
  const profile = read("components/marketing/brand-link-profile.tsx");
  const css = read("components/marketing/brand-link-profile.module.css");
  assert.ok(profile.includes("<ZookaLogoV2 height={72} />"));
  assert.ok(profile.includes('dir={ar ? "rtl" : "ltr"}'));
  assert.ok(profile.includes('rel="noopener noreferrer"'));
  assert.ok(profile.includes("BRAND_PROFILE_SLUGS.map"));
  for (const slug of BRAND_PROFILE_SLUGS) {
    assert.ok(css.includes(`.${slug} {`));
  }
  assert.match(css, /min-height:\s*64px\b/);
  assert.match(css, /min-height:\s*44px\b/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)/);
  assert.match(css, /border-radius:\s*50%/);
});
test("existing full social accounts and pending details remain available in compact mode", () => {
  const hub = read("components/social-hub.tsx");
  assert.ok(hub.includes("HUB_ACCOUNTS.filter"));
  assert.ok(hub.includes('account.status === "live" && account.href'));
  assert.ok(hub.includes("compact={compact}"));
  assert.ok(hub.includes("{t.pending}"));
  assert.ok(hub.includes("{!compact &&"));
  assert.ok(hub.includes("navigator.clipboard.writeText(value)"));
});
test("public explore links render from common five paths and sitemap lists exactly all five", () => {
  const platform = read("components/platform/platform-site.tsx");
  assert.equal(
    (platform.match(/<BrandLinkNavigation lang=\{lang\} \/>/g) || []).length,
    1
  );
  assert.ok(platform.includes("<EcosystemCards lang={lang} />"));
  const sitemap = read("app/sitemap.ts");
  const all = [...sitemap.matchAll(/path: "([^"]+)"/g)].map((m) => m[1]);
  for (const path of Object.values(BRAND_PROFILE_PATHS)) {
    assert.equal(all.filter((x) => x === path).length, 1);
  }
  assert.ok(!all.includes("/links/zooka"));
  assert.equal(new Set(all).size, all.length);
  const proxy = read("proxy.ts");
  const protectedPaths = proxy.slice(
    proxy.indexOf("const PROTECTED_PREFIXES"),
    proxy.indexOf("];", proxy.indexOf("const PROTECTED_PREFIXES"))
  );
  assert.ok(
    !protectedPaths.includes('"/links"') &&
      !protectedPaths.includes('"/social"')
  );
});
