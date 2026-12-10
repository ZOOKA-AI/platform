import { headers } from "next/headers";

/**
 * The origin this request actually arrived on, for building links a person can click.
 *
 * Tools used to hand the model a relative `/api/files/...` and the model invented the host
 * (production 2026-12-03: `https://platform.zoka.ai/api/files/...`). The origin comes from the
 * proxy headers the request already carries, then the configured app URL, and never from model
 * text. `null` means "no trustworthy origin", and callers keep the relative link rather than
 * guess one.
 */
export async function requestOrigin(): Promise<string | null> {
  try {
    const incoming = await headers();
    const host = incoming.get("x-forwarded-host") ?? incoming.get("host");
    const proto = incoming.get("x-forwarded-proto") ?? "https";
    if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
      return `${proto === "http" ? "http" : "https"}://${host}`;
    }
  } catch {
    // Outside a request (tests, scripts): fall through to configuration.
  }
  const configured = process.env.NEXT_PUBLIC_APP_URL ?? process.env.AUTH_URL;
  if (!configured) {
    return null;
  }
  try {
    return new URL(configured).origin;
  } catch {
    return null;
  }
}
