import "server-only";

import type { NextResponse } from "next/server";

import { safeReturnPath } from "@/lib/integrations/settings-link";

/**
 * Bring the user back to the chat after the provider's consent screen.
 *
 * The agent sends a re-authorization link such as
 * `/api/integrations/github/connect?returnTo=/chat/<id>`. The connect route keeps the return path
 * in a short-lived httpOnly cookie, and the callback sends the user back to that chat with
 * `?connected=<provider>` (or `?connect_error=<provider>`), where the chat offers to resume the
 * task. Only a same-origin `/chat/<id>` path is accepted, so the parameter cannot be used as an
 * open redirect.
 */
export const RETURN_TO_COOKIE = "oauth_return_to";
const COOKIE_PATH = "/api/integrations";

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    maxAge,
    path: COOKIE_PATH,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
}

/** Called by a connect route on its redirect to the provider. */
export function rememberReturnTo(
  response: NextResponse,
  request: Request
): NextResponse {
  const path = safeReturnPath(
    new URL(request.url).searchParams.get("returnTo")
  );
  // Never inherit an old chat destination when a new flow starts from settings.
  response.cookies.set(
    RETURN_TO_COOKIE,
    path ?? "",
    cookieOptions(path ? 600 : 0)
  );
  return response;
}

function readCookie(request: Request): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    if (part.startsWith(`${RETURN_TO_COOKIE}=`)) {
      try {
        return safeReturnPath(
          decodeURIComponent(part.slice(RETURN_TO_COOKIE.length + 1))
        );
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Called by a callback route on its final redirect. Without a stored chat path the response is
 * returned unchanged, so the settings-page flow behaves exactly as before.
 */
export function applyReturnTo(
  response: NextResponse,
  request: Request,
  providerId: string,
  succeeded: boolean
): NextResponse {
  const path = readCookie(request);
  if (!path) {
    return response;
  }
  const target = new URL(path, new URL(request.url).origin);
  target.searchParams.set(
    succeeded ? "connected" : "connect_error",
    providerId
  );
  response.headers.set("location", target.toString());
  response.cookies.set(RETURN_TO_COOKIE, "", cookieOptions(0));
  return response;
}
