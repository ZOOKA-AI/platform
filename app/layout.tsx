import type { Metadata, Viewport } from "next";
import { Cairo, Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { Toaster } from "sonner";
import {
  GlobalSiteComponents,
  PublicSiteHeader,
} from "@/components/global-site-components";
import { PwaRegister } from "@/components/pwa-register";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { APP_STORE_NAME, PRODUCT_NAME_AR } from "@/lib/brand";
import { dirOf, getLang } from "@/lib/i18n";
import { jsonLd } from "@/lib/seo/json-ld";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site";
import { SITE_YEAR } from "@/lib/site-year";

import "./globals.css";
import "@/styles/zooka-tokens-v2.css";
import { SessionProvider } from "next-auth/react";
import { OFFICIAL_SAME_AS } from "@/lib/social-accounts";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: `%s | ${PRODUCT_NAME_AR}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  alternates: { canonical: "./" },
  verification: {
    other: {
      "p:domain_verify": "f6cbf0cf80175d361a3df212368f409d",
    },
  },
  icons: {
    icon: [
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/brand/apple-touch-icon-180.png",
  },
  openGraph: {
    type: "website",
    url: "./",
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: "ar_AR",
    alternateLocale: ["en_US"],
    images: [
      {
        url: "/brand/og-1200x630.png",
        width: 1200,
        height: 630,
        type: "image/png",
        alt: SITE_TITLE,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: "@zooka_ai",
    creator: "@zooka_ai",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ["/brand/og-1200x630.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
};

const cairo = Cairo({
  subsets: ["arabic", "latin"],
  display: "swap",
  variable: "--font-cairo",
});

const geist = Geist({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist-mono",
});

const LIGHT_THEME_COLOR = "hsl(0 0% 100%)";
const DARK_THEME_COLOR = "hsl(240deg 10% 3.92%)";
const THEME_COLOR_SCRIPT = `\
(function() {
  var html = document.documentElement;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  function updateThemeColor() {
    var isDark = html.classList.contains('dark');
    meta.setAttribute('content', isDark ? '${DARK_THEME_COLOR}' : '${LIGHT_THEME_COLOR}');
  }
  var observer = new MutationObserver(updateThemeColor);
  observer.observe(html, { attributes: true, attributeFilter: ['class'] });
  updateThemeColor();
})();`;

export const instant = false;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const lang = await getLang();

  return (
    <html
      className={`${geist.variable} ${geistMono.variable} ${cairo.variable}`}
      // `next-themes` injects an extra classname to the body element to avoid
      // visual flicker before hydration. Hence the `suppressHydrationWarning`
      // prop is necessary to avoid the React hydration mismatch warning.
      // https://github.com/pacocoursey/next-themes?tab=readme-ov-file#with-app
      dir={dirOf(lang)}
      lang={lang}
      suppressHydrationWarning
    >
      <head>
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: "Required"
          dangerouslySetInnerHTML={{
            __html: THEME_COLOR_SCRIPT,
          }}
        />
        <script
          // Sitewide entity so every page references one Organization node.
          dangerouslySetInnerHTML={{
            __html: jsonLd({
              "@context": "https://schema.org",
              "@type": "Organization",
              "@id": `${SITE_URL}/#organization`,
              name: SITE_NAME,
              alternateName: [SITE_NAME, APP_STORE_NAME],
              slogan: "تقنية بإيمان، تقدّم بأخلاق",
              url: SITE_URL,
              logo: `${SITE_URL}/brand/app-icon-512.png`,
              description: SITE_DESCRIPTION,
              // Every live official profile, from the same source as /social and the footer.
              sameAs: OFFICIAL_SAME_AS,
            }),
          }}
          type="application/ld+json"
        />
      </head>
      <body className="zk-neural-shell antialiased">
        <ThemeProvider
          attribute="class"
          // The approved identity is the dark neural canvas with breathing
          // cyan/plum neon, so it is the default rather than an option.
          defaultTheme="dark"
          disableTransitionOnChange
          enableSystem
        >
          <TooltipProvider>
            <Toaster position="top-center" />
            <SessionProvider>
              <Suspense fallback={null}>
                <PublicSiteHeader lang={lang} />
              </Suspense>
              {children}
            </SessionProvider>
            <PwaRegister />
            <GlobalSiteComponents lang={lang} year={SITE_YEAR} />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
