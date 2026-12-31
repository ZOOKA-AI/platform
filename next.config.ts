import type { NextConfig } from "next";
import { getPlatformOrphansBinding } from "@/lib/orphans/bridge-binding";

const mediaPermissions = {
  key: "Permissions-Policy",
  value: "camera=(), microphone=(self), display-capture=(self), geolocation=()",
};
const firstPartyCameraPermissions = {
  ...mediaPermissions,
  value:
    "camera=(self), microphone=(self), display-capture=(self), geolocation=()",
};

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The browser runtime loads a Chromium driver at request time through a computed import, which
  // the bundler cannot trace. Keeping it external makes the package part of the deployed function;
  // without this the import resolves to nothing inside the lambda.
  // ExcelJS's Node reader loads unzipper's optional S3 adapter only when used.
  // Native loading preserves that boundary instead of bundling the unused AWS client.
  serverExternalPackages: ["playwright-core", "exceljs"],
  // Media under public/ is served by the CDN and never read by server code. Some routes use
  // dynamic filesystem paths, which makes tracing pull the whole project (public included) into
  // every function; excluding the videos keeps the brand clips out of the function bundles.
  // playwright-core 1.65 reads browsers.json with a computed require when it loads. The tracer does
  // not follow it, and the production build of the 2026-11-23 release shipped without the file:
  // every function that imports the browser runtime (including /api/chat) failed at load with
  // "Cannot find module .../playwright-core/browsers.json". Listing it keeps it in every bundle.
  outputFileTracingIncludes: {
    "*": [
      "./node_modules/playwright-core/browsers.json",
      "./node_modules/.pnpm/playwright-core@*/node_modules/playwright-core/browsers.json",
    ],
    // The PDF exporter embeds a real Arabic font read from disk at request time. Tracing cannot
    // see a path built with path.join, so the font is listed explicitly or /api/export would fail
    // at runtime with ENOENT while every test passes locally.
    "/api/export": ["./assets/fonts/**"],
  },
  outputFileTracingExcludes: {
    "*": ["public/videos/**"],
  },
  // Standalone output is what the self-hosted web image runs (see deploy/docker). It is
  // opt-in so the hosted build is byte-for-byte what it was before this package existed:
  // Vercel never sets this variable.
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Clickjacking protection: only this site may frame its own pages.
          // A full script/style CSP is deliberately not enforced here (GA,
          // Stripe and Vercel Analytics need an audited allowlist first).

          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          mediaPermissions,
        ],
      },
      {
        source: "/:path((?!orphansservice/assistant/?$).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        source: "/orphansservice/assistant",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `frame-ancestors ${getPlatformOrphansBinding()?.portalOrigin ?? "'none'"}; base-uri 'self'; object-src 'none'; form-action 'none'`,
          },
        ],
      },
      // Next.js uses the last matching header value. Only the live chat console
      // and the authenticated workspace QR scanner may request the camera;
      // /embed and other workspace routes stay denied.
      { source: "/", headers: [firstPartyCameraPermissions] },
      { source: "/chat/:id", headers: [firstPartyCameraPermissions] },
      { source: "/workspace/agents", headers: [firstPartyCameraPermissions] },
    ];
  },
  async redirects() {
    return [
      { source: "/privacy-policy", destination: "/privacy", permanent: true },
      { source: "/terms-of-use", destination: "/terms", permanent: true },
      // Google OAuth verification checks a terms-of-service URL; /terms-of-use was covered
      // but /terms-of-service returned a hard 404 on every host.
      { source: "/terms-of-service", destination: "/terms", permanent: true },
    ];
  },
  images: {
    remotePatterns: [
      {
        hostname: "avatar.vercel.sh",
      },
      {
        protocol: "https",
        //https://nextjs.org/docs/messages/next-image-unconfigured-host
        hostname: "*.public.blob.vercel-storage.com",
      },
    ],
  },
};

export default nextConfig;
